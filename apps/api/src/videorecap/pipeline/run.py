import asyncio
import base64
import json
import re
import shutil
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Any

from ..config import Settings, output_language
from ..engines import Engine, EngineImage, Purpose, make_engine
from ..files import write_atomic
from ..jobs.store import (
    Job,
    PageSource,
    StepName,
    UrlSource,
    is_step_done,
    job_dir,
    step_output,
    steps_of,
)
from ..logger import log
from ..prompts import (
    article_prompt,
    find_action,
    find_type,
    notes_prompt,
    system_prompt,
    vision_prompt,
)
from .article import extract_article, fetch_page, pack, split_blocks
from .chunks import chunk_chars, split_lines
from .media import Frame, Reading, download_url, extract_frames, parse_readings
from .timestamps import format_stamp, snap_stamps, transcript_stamps
from .whisper import WhisperEvent, transcribe

Update = Callable[..., None]


@dataclass
class Deps:
    """Side effects the pipeline needs; tests swap them for fakes."""

    download: Callable[[str, Path, bool], Awaitable[str]]
    transcribe: Callable[[Path, Path, str, str, Callable[[WhisperEvent], None]], Awaitable[None]]
    extract_frames: Callable[[Path, Path], Awaitable[list[Frame]]]
    engine: Callable[[Settings, Purpose], Engine]
    fetch: Callable[[str, Path], Awaitable[None]] = fetch_page


def real_deps() -> Deps:
    return Deps(
        download=download_url,
        transcribe=transcribe,
        extract_frames=extract_frames,
        engine=make_engine,
    )


VISION_BATCH = 6
# Article characters per translation call when the engine takes the whole text: keeps each
# answer well under the output limit.
TRANSLATE_CHARS = 20_000


def _source_path(job: Job) -> Path:
    file = step_output(job, "source")
    if file is None:
        raise RuntimeError("source absente")
    return job_dir(job.id) / file


def _source_label(job: Job) -> str:
    if isinstance(job.source, UrlSource | PageSource):
        return f"{job.title} ({job.source.url})"
    return job.title


def _language(job: Job, settings: Settings) -> str:
    """Set on the job at creation; jobs made before that follow the settings."""
    return job.target_language or output_language(None, settings)


def _read_json(path: Path) -> Any:
    return json.loads(path.read_text("utf-8"))


async def _run_step(
    step: StepName, job: Job, settings: Settings, deps: Deps, update: Update
) -> None:
    folder = job_dir(job.id)
    if job.is_article:
        await _run_article_step(step, job, settings, deps, update)
        return
    match step:
        case "source":
            if job.source.kind != "url":
                raise RuntimeError("fichier source absent")
            update(title=await deps.download(job.source.url, folder, job.images))

        case "transcript":
            duration = 0.0
            last = 0.0

            def on_event(e: WhisperEvent) -> None:
                nonlocal duration, last
                if e["event"] == "start":
                    duration = e["duration"]
                    log.info(
                        "transcription",
                        job=job.id,
                        device=e["device"],
                        model=e["model"],
                        audioS=round(duration),
                    )
                    update(device=f"{e['device']} ({e['model']})")
                elif e["event"] == "progress" and duration > 0 and time.monotonic() - last > 1:
                    last = time.monotonic()
                    update(progress=min(1, e["t"] / duration))
                elif e["event"] == "done":
                    update(language=e["language"])

            await deps.transcribe(
                _source_path(job),
                folder / "transcript.txt",
                settings.whisper_model,
                job.hint or "",
                on_event,
            )

        case "frames":
            await deps.extract_frames(_source_path(job), folder)

        case "vision":
            frames: list[Frame] = _read_json(folder / "frames" / "index.json")
            engine = deps.engine(settings, "vision")
            readings: list[Reading] = []
            for i in range(0, len(frames), VISION_BATCH):
                batch = frames[i : i + VISION_BATCH]
                images: list[EngineImage] = [
                    {
                        "media_type": "image/jpeg",
                        "data": base64.b64encode(
                            (folder / "frames" / f["file"]).read_bytes()
                        ).decode(),
                    }
                    for f in batch
                ]
                answer = await engine.complete(
                    vision_prompt(),
                    f"Frames, in order: {' '.join(format_stamp(f['t']) for f in batch)}",
                    images,
                )
                readings.extend(parse_readings(answer, batch))
                update(progress=min(1, (i + len(batch)) / len(frames)))
            write_atomic(
                folder / "frames.json",
                json.dumps(readings, ensure_ascii=False, separators=(",", ":")),
            )

        case "report":
            report_type = find_type(job.type)
            if report_type is None:
                raise RuntimeError(f"type de compte rendu inconnu : {job.type}")
            engine = deps.engine(settings, "text")
            transcript = (folder / "transcript.txt").read_text("utf-8")
            screen = ""
            if (folder / "frames.json").exists():
                screen = "\n".join(
                    f"{format_stamp(r['t'])} (screen) {r['text']}"
                    for r in _read_json(folder / "frames.json")
                )
            body = transcript
            limit = chunk_chars(engine.context_tokens) if engine.context_tokens else float("inf")
            if len(transcript) + len(screen) > limit:
                # Too long for one request on this engine: notes per chunk, each kept on disk
                # for resume.
                (folder / "notes").mkdir(parents=True, exist_ok=True)
                chunks = split_lines(transcript, limit)
                notes: list[str] = []
                for i, chunk in enumerate(chunks):
                    path = folder / "notes" / f"{i + 1:02d}.md"
                    if not path.exists():
                        write_atomic(
                            path,
                            await engine.complete(notes_prompt(_language(job, settings)), chunk),
                        )
                    notes.append(path.read_text("utf-8"))
                    update(progress=(i + 1) / (len(chunks) + 1))
                body = "Timestamped notes, chunk by chunk:\n\n" + "\n\n".join(notes)
            parts = [f"Source: {_source_label(job)}", f"Transcript:\n{body}"]
            if screen:
                parts.append(f"Screen readings:\n{screen}")
            answer = await engine.complete(
                f"{system_prompt(_language(job, settings))}\n\n{report_type.body}",
                "\n\n".join(parts),
            )
            unfenced = re.sub(r"\A```(?:markdown)?\n(.*)\n```\Z", r"\1", answer, flags=re.DOTALL)
            report = snap_stamps(unfenced, transcript_stamps(transcript))
            write_atomic(folder / "report.md", f"{report.strip()}\n")


def _unfence(answer: str) -> str:
    """Drops a ```markdown fence the engine put around its whole answer."""
    return re.sub(r"\A```(?:markdown|md)\n(.*)\n```\Z", r"\1", answer.strip(), flags=re.DOTALL)


async def _run_article_step(
    step: StepName, job: Job, settings: Settings, deps: Deps, update: Update
) -> None:
    folder = job_dir(job.id)
    match step:
        case "source":
            if job.source.kind != "page":
                raise RuntimeError("article absent")
            await deps.fetch(job.source.url, folder)

        case "text":
            html = (folder / "source.html").read_bytes()
            title, text = await asyncio.to_thread(extract_article, html)
            write_atomic(folder / "article.md", text)
            log.info("article extrait", job=job.id, htmlBytes=len(html), chars=len(text))
            if title and job.source.kind == "page" and job.title == job.source.url:
                update(title=title)

        case "report":
            action = find_action(job.type)
            if action is None:
                raise RuntimeError(f"action inconnue : {job.type}")
            engine = deps.engine(settings, "text")
            blocks = split_blocks((folder / "article.md").read_text("utf-8"))
            translating = action.id == "traduire"
            if not translating:
                # Numbered so the result can point back to the original: [§n].
                blocks = [f"[§{i}] {b}" for i, b in enumerate(blocks, 1)]
            if engine.context_tokens:
                limit: float = chunk_chars(engine.context_tokens)
            else:
                limit = TRANSLATE_CHARS if translating else float("inf")
            chunks = pack(blocks, limit)
            system = f"{article_prompt(_language(job, settings))}\n\n{action.body}"
            out_dir = folder / "outputs"
            if len(chunks) == 1:
                text = chunks[0] if translating else f"Title: {job.title}\n\n{chunks[0]}"
                result = _unfence(await engine.complete(system, text))
            else:
                # One call per chunk, each kept on disk so a resume skips the finished ones.
                parts_dir = out_dir / f"{action.id}.parts"
                parts: list[str] = []
                for i, chunk in enumerate(chunks):
                    path = parts_dir / f"{i + 1:02d}.md"
                    if not path.exists():
                        head = f'Chunk {i + 1} of {len(chunks)} of the article "{job.title}".\n\n'
                        write_atomic(path, _unfence(await engine.complete(system, head + chunk)))
                    parts.append(path.read_text("utf-8").strip())
                    update(progress=(i + 1) / len(chunks))
                result = "\n\n".join(parts)
            write_atomic(out_dir / f"{action.id}.md", f"{result.strip()}\n")
            shutil.rmtree(out_dir / f"{action.id}.parts", ignore_errors=True)

        case _:
            raise RuntimeError(f"étape inattendue pour un article : {step}")


class _LoggedEngine:
    """Wraps an engine so each call logs its size and duration (never its content)."""

    def __init__(self, engine: Engine, job_id: str, purpose: Purpose) -> None:
        self.engine = engine
        self.job_id = job_id
        self.purpose = purpose
        self.label = engine.label
        self.context_tokens = engine.context_tokens

    async def complete(
        self, system: str, text: str, images: list[EngineImage] | None = None
    ) -> str:
        started = time.monotonic()
        out = await self.engine.complete(system, text, images)
        log.info(
            "appel moteur",
            job=self.job_id,
            engine=self.label,
            purpose=self.purpose,
            inChars=len(text),
            images=len(images or []),
            outChars=len(out),
            s=round(time.monotonic() - started),
        )
        return out


async def run_job(job: Job, settings: Settings, update: Update, deps: Deps | None = None) -> None:
    """Runs every step whose output file is missing, in order. Raises on the first failure."""
    deps = deps or real_deps()
    base_engine = deps.engine
    logged = replace(deps, engine=lambda s, p: _LoggedEngine(base_engine(s, p), job.id, p))
    current = job

    def track(**patch: Any) -> None:
        nonlocal current
        current = current.with_(**patch)
        update(**patch)

    for step in steps_of(job):
        if is_step_done(job, step):
            log.debug("étape déjà faite, sautée", job=job.id, step=step)
            continue
        track(step=step, progress=None)
        started = time.monotonic()
        log.info("étape démarrée", job=job.id, step=step)
        await _run_step(step, current, settings, logged, track)
        log.info("étape finie", job=job.id, step=step, s=round(time.monotonic() - started))
    track(step=None, progress=None)
