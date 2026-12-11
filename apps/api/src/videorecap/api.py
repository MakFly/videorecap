import json
import os
import re
import shutil
import time
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager
from typing import Any
from urllib.parse import quote, urlsplit

from fastapi import FastAPI, Request, Response
from fastapi.responses import FileResponse, JSONResponse
from starlette.exceptions import HTTPException

from .config import data_dir, load_settings, output_language, save_settings
from .doctor import run_doctor
from .engines import make_engine
from .files import write_atomic, write_atomic_stream
from .jobs.queue import Queue
from .jobs.store import (
    FileSource,
    PageSource,
    TextSource,
    TranscriptSource,
    UrlSource,
    create_job,
    delete_job,
    job_dir,
    list_jobs,
    read_job,
    save_job,
    view_job,
)
from .logger import log
from .prompts import find_action, find_type, list_actions, list_types

API_PORT = int(os.environ.get("PORT", "4318"))
# The Bun server that serves the UI on this port proxies /api/* here.
WEB_PORT = int(os.environ.get("VIDEORECAP_WEB_PORT", "4317"))


def error(status: int, message: str) -> JSONResponse:
    return JSONResponse({"error": message}, status_code=status)


def guard(headers: dict[str, str], api_port: int, web_port: int) -> JSONResponse | None:
    """Refuses requests a foreign web page could send to this local server (CSRF, DNS
    rebinding)."""
    hosts = [f"127.0.0.1:{api_port}", f"localhost:{api_port}"]
    if headers.get("host", "") not in hosts:
        return error(403, "hôte refusé")
    origins = {f"http://{h}:{p}" for h in ("127.0.0.1", "localhost") for p in (api_port, web_port)}
    origin = headers.get("origin")
    if origin and origin not in origins:
        return error(403, "origine refusée")
    if headers.get("sec-fetch-site") == "cross-site":
        return error(403, "origine refusée")
    return None


def _valid_url(value: object) -> str | None:
    if not isinstance(value, str):
        return None
    try:
        url = urlsplit(value.strip())
    except ValueError:
        return None
    return url.geturl() if url.scheme in ("http", "https") and url.netloc else None


def _precheck(type_id: str, images: bool, article: bool = False) -> str | None:
    """Checks done before any work starts, so a doomed job is refused at once."""
    if article and find_action(type_id) is None:
        return f"action inconnue : {type_id}"
    if not article and find_type(type_id) is None:
        return f"type de compte rendu inconnu : {type_id}"
    settings = load_settings()
    try:
        make_engine(settings, "text")
        if images:
            make_engine(settings, "vision")
    except Exception as e:
        return str(e)
    return None


def _hint(value: object) -> str:
    """Whisper reads at most 224 tokens of initial prompt; 500 characters keeps well within it."""
    return value.strip()[:500] if isinstance(value, str) else ""


def _attachment(name: str, ext: str) -> str:
    base = re.sub(r'[\\/:*?"<>|\n\r]+', "-", name)[:120].strip() or "videorecap"
    return (
        f"attachment; filename=\"videorecap{ext}\"; filename*=UTF-8''{quote(base + ext, safe='')}"
    )


async def _json(request: Request) -> dict[str, Any]:
    try:
        body = await request.json()
    except (json.JSONDecodeError, UnicodeDecodeError):
        return {}
    return body if isinstance(body, dict) else {}


def create_app(
    queue: Queue | None = None, api_port: int = API_PORT, web_port: int = WEB_PORT
) -> FastAPI:
    jobs = queue or Queue()

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        if queue is None:
            jobs.recover()
        settings = load_settings()
        log.info(
            "videorecap démarré",
            api=f"http://127.0.0.1:{api_port}",
            ui=f"http://127.0.0.1:{web_port}",
            data=str(data_dir()),
            engine=settings.anthropic_model
            if settings.engine == "anthropic"
            else f"{settings.local_model} @ {settings.local_url}",
        )
        yield

    app = FastAPI(
        title="videorecap", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None
    )

    @app.middleware("http")
    async def frame(
        request: Request, call_next: Callable[[Request], Awaitable[Response]]
    ) -> Response:
        started = time.monotonic()
        path = request.url.path
        refused = guard(dict(request.headers), api_port, web_port)
        if refused:
            log.warning(
                "requête refusée (hôte ou origine)",
                method=request.method,
                path=path,
                host=request.headers.get("host"),
                origin=request.headers.get("origin"),
            )
            return refused
        try:
            res = await call_next(request)
        except Exception as e:
            log.error("erreur de l'API", err=repr(e), method=request.method, path=path)
            res = error(500, "erreur interne, voir les logs du serveur")
        # The UI polls the job list every 1.5 s: keep those lines at debug level.
        polling = request.method == "GET" and re.fullmatch(r"/api/jobs(/[\w-]+)?", path)
        (log.debug if polling and res.status_code < 400 else log.info)(
            "http",
            method=request.method,
            path=path,
            status=res.status_code,
            ms=round((time.monotonic() - started) * 1000),
        )
        return res

    @app.exception_handler(HTTPException)
    async def http_error(_: Request, exc: HTTPException) -> JSONResponse:
        if exc.status_code == 405:
            return error(405, "méthode refusée")
        return error(
            exc.status_code, "route inconnue" if exc.status_code == 404 else str(exc.detail)
        )

    @app.get("/api/types")
    async def types() -> Any:
        return [{"id": t.id, "label": t.label} for t in list_types()]

    @app.get("/api/actions")
    async def actions() -> Any:
        return [{"id": a.id, "label": a.label} for a in list_actions()]

    def create_text_article(text: str, title: str, filename: str, action: str, language: str):
        """An article given as text: it is the article, only the action runs."""
        job = create_job(
            title=title,
            source=TextSource(filename=filename),
            type=action,
            images=False,
            target_language=language,
        )
        write_atomic(job_dir(job.id) / "article.md", text)
        jobs.enqueue(job)
        return JSONResponse({"id": job.id}, status_code=201)

    def create_article(body: dict[str, Any]) -> Response:
        action = body["action"] if isinstance(body.get("action"), str) else "traduire"
        refused = _precheck(action, False, article=True)
        if refused:
            return error(400, refused)
        language = output_language(
            body.get("targetLanguage"), load_settings(), body.get("userLanguage")
        )
        if isinstance(body.get("text"), str):
            text = body["text"]
            if not text.strip():
                return error(400, "texte vide")
            heading = re.search(r"^#\s+(.+)$", text, re.MULTILINE)
            given = body.get("title")
            title = (given.strip() if isinstance(given, str) else "") or (
                heading.group(1).strip() if heading else "Texte collé"
            )
            return create_text_article(text, title[:200], "texte collé", action, language)
        source = _valid_url(body.get("url"))
        if source is None:
            return error(400, "URL invalide : http(s) attendu")
        job = create_job(
            title=source,
            source=PageSource(url=source),
            type=action,
            images=False,
            target_language=language,
        )
        jobs.enqueue(job)
        return JSONResponse({"id": job.id}, status_code=201)

    @app.get("/api/settings")
    async def get_settings() -> Any:
        return load_settings().dump()

    @app.put("/api/settings")
    async def put_settings(request: Request) -> Any:
        return save_settings(await _json(request)).dump()

    @app.get("/api/doctor")
    async def doctor() -> Any:
        return await run_doctor(load_settings())

    @app.get("/api/jobs")
    async def get_jobs() -> Any:
        return [view_job(j) for j in list_jobs()]

    @app.post("/api/jobs")
    async def post_job(request: Request) -> Response:
        if request.headers.get("content-type", "").startswith("application/json"):
            body = await _json(request)
            if body.get("kind") == "article":
                return create_article(body)
            source = _valid_url(body.get("url"))
            if source is None:
                return error(400, "URL invalide : http(s) attendu")
            type_id = body["type"] if isinstance(body.get("type"), str) else "generique"
            images = body.get("images") is True
            refused = _precheck(type_id, images)
            if refused:
                return error(400, refused)
            job = create_job(
                title=source,
                source=UrlSource(url=source),
                type=type_id,
                images=images,
                hint=_hint(body.get("hint")),
                target_language=output_language(None, load_settings(), body.get("userLanguage")),
            )
            jobs.enqueue(job)
            return JSONResponse({"id": job.id}, status_code=201)

        params = request.query_params
        filename = (params.get("filename") or "").strip()
        if not filename:
            return error(400, "fichier manquant")
        type_id = params.get("type") or "generique"
        ext_match = re.search(r"\.([a-z0-9]{1,5})$", filename, re.IGNORECASE)
        ext = ext_match.group(1).lower() if ext_match else "bin"
        if params.get("kind") == "article":
            if ext not in ("md", "txt"):
                return error(400, "article : fichier .md ou .txt attendu")
            action = params.get("action") or "traduire"
            refused = _precheck(action, False, article=True)
            if refused:
                return error(400, refused)
            text = (await request.body()).decode("utf-8", errors="replace")
            if not text.strip():
                return error(400, "texte vide")
            title = re.sub(r"\.[^.]+$", "", filename)
            language = output_language(
                params.get("targetLanguage"), load_settings(), params.get("userLanguage")
            )
            return create_text_article(text, title, filename, action, language)
        is_transcript = ext == "txt"
        # A transcript has no picture to read.
        images = not is_transcript and params.get("images") == "1"
        refused = _precheck(type_id, images)
        if refused:
            return error(400, refused)
        title = re.sub(r"\.[^.]+$", "", filename)
        language = output_language(None, load_settings(), params.get("userLanguage"))
        if is_transcript:
            text = (await request.body()).decode("utf-8", errors="replace")
            if not text.strip():
                return error(400, "transcription vide")
            job = create_job(
                title=title,
                source=TranscriptSource(filename=filename),
                type=type_id,
                images=images,
                target_language=language,
            )
            write_atomic(job_dir(job.id) / "transcript.txt", text)
        else:
            job = create_job(
                title=title,
                source=FileSource(filename=filename),
                type=type_id,
                images=images,
                hint=_hint(params.get("hint")),
                target_language=language,
            )
            await write_atomic_stream(job_dir(job.id) / f"source.{ext}", request.stream())
        jobs.enqueue(job)
        return JSONResponse({"id": job.id}, status_code=201)

    @app.get("/api/jobs/{job_id}")
    async def get_job(job_id: str) -> Response:
        job = read_job(job_id)
        return JSONResponse(view_job(job)) if job else error(404, "traitement introuvable")

    @app.delete("/api/jobs/{job_id}")
    async def remove_job(job_id: str) -> Response:
        if read_job(job_id) is None:
            return error(404, "traitement introuvable")
        if jobs.is_busy(job_id):
            return error(409, "traitement en cours : attendre la fin")
        delete_job(job_id)
        return Response(status_code=204)

    @app.get("/api/jobs/{job_id}/{kind}")
    async def get_text(job_id: str, kind: str, download: str | None = None) -> Response:
        job = read_job(job_id)
        if job is None:
            return error(404, "traitement introuvable")
        folder = job_dir(job_id)
        if kind == "frames":
            path = folder / "frames.json"
            return (
                FileResponse(path, media_type="application/json")
                if path.exists()
                else JSONResponse([])
            )
        if kind == "article":
            path = folder / "article.md"
            if not path.exists():
                return error(404, "pas encore produit")
            headers = {}
            if download == "1":
                headers["content-disposition"] = _attachment(f"{job.title} (original)", ".md")
            return FileResponse(path, media_type="text/plain; charset=utf-8", headers=headers)
        if kind not in ("report", "transcript"):
            return error(404, "route inconnue")
        path = folder / ("report.md" if kind == "report" else "transcript.txt")
        if not path.exists():
            return error(404, "pas encore produit")
        headers = {}
        if download == "1":
            headers["content-disposition"] = _attachment(
                job.title if kind == "report" else f"{job.title} (transcription)",
                ".md" if kind == "report" else ".txt",
            )
        return FileResponse(path, media_type="text/plain; charset=utf-8", headers=headers)

    @app.get("/api/jobs/{job_id}/outputs/{action_id}")
    async def get_output(job_id: str, action_id: str, download: str | None = None) -> Response:
        job = read_job(job_id)
        if job is None:
            return error(404, "traitement introuvable")
        action = find_action(action_id)
        path = job_dir(job_id) / "outputs" / f"{action_id}.md"
        if action is None or not path.exists():
            return error(404, "pas encore produit")
        headers = {}
        if download == "1":
            headers["content-disposition"] = _attachment(f"{job.title} ({action.label})", ".md")
        return FileResponse(path, media_type="text/plain; charset=utf-8", headers=headers)

    @app.get("/api/jobs/{job_id}/frames/{file}")
    async def get_frame(job_id: str, file: str) -> Response:
        if read_job(job_id) is None:
            return error(404, "traitement introuvable")
        path = job_dir(job_id) / "frames" / file
        if not re.fullmatch(r"t[0-9]{5}\.jpg", file) or not path.exists():
            return error(404, "image introuvable")
        return FileResponse(path, media_type="image/jpeg")

    @app.post("/api/jobs/{job_id}/stop")
    async def stop_job(job_id: str) -> Response:
        if read_job(job_id) is None:
            return error(404, "traitement introuvable")
        if not jobs.stop(job_id):
            return error(409, "rien à arrêter : le traitement ne tourne pas")
        return JSONResponse({"id": job_id}, status_code=202)

    @app.post("/api/jobs/{job_id}/{action}")
    async def resume_job(job_id: str, action: str, request: Request) -> Response:
        job = read_job(job_id)
        if job is None:
            return error(404, "traitement introuvable")
        if action not in ("resume", "redo"):
            return error(404, "route inconnue")
        if jobs.is_busy(job_id):
            return error(409, "traitement déjà en cours ou en attente")
        if action == "redo":
            body = await _json(request)
            type_id = body["type"] if isinstance(body.get("type"), str) else job.type
            refused = _precheck(type_id, False, article=job.is_article)
            if refused:
                return error(400, refused)
            job = job.with_(type=type_id)
            save_job(job)
            if job.is_article:
                # Only this action's result goes; the article and other results stay.
                outputs = job_dir(job_id) / "outputs"
                (outputs / f"{type_id}.md").unlink(missing_ok=True)
                shutil.rmtree(outputs / f"{type_id}.parts", ignore_errors=True)
            else:
                (job_dir(job_id) / "report.md").unlink(missing_ok=True)
        jobs.enqueue(job)
        return JSONResponse({"id": job_id}, status_code=202)

    return app


def main() -> None:
    import uvicorn

    uvicorn.run(
        create_app(), host="127.0.0.1", port=API_PORT, log_level="warning", access_log=False
    )
