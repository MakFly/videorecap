import asyncio
from collections.abc import Awaitable, Callable
from typing import Any

from .config import Settings
from .engines.anthropic import has_anthropic_credentials
from .engines.local import list_local_models
from .pipeline.whisper import probe_device


async def _version(*cmd: str) -> str:
    proc = await asyncio.create_subprocess_exec(
        *cmd, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE
    )
    out, _ = await proc.communicate()
    if proc.returncode != 0:
        raise RuntimeError("erreur")
    return out.decode(errors="replace").split("\n")[0].strip()


async def _check(
    id: str, label: str, fn: Callable[[], Awaitable[str]], hint: str
) -> dict[str, Any]:
    try:
        return {"id": id, "label": label, "ok": True, "detail": await fn()}
    except Exception:
        return {"id": id, "label": label, "ok": False, "detail": hint}


async def run_doctor(settings: Settings) -> dict[str, Any]:
    local_models: list[str] = []

    async def whisper() -> str:
        return (
            "GPU NVIDIA" if await probe_device() == "cuda" else "processeur (pas de GPU NVIDIA vu)"
        )

    async def anthropic_key() -> str:
        if not has_anthropic_credentials():
            raise RuntimeError
        return "clé trouvée dans l'environnement"

    async def local() -> str:
        nonlocal local_models
        local_models = await list_local_models(settings.local_url)
        return f"{len(local_models)} modèle(s) annoncé(s)"

    if settings.engine == "claude-code":
        engine = _check(
            "engine",
            f"Moteur : Claude Code {settings.anthropic_model}",
            lambda: _version("claude", "--version"),
            "introuvable : installer Claude Code et s'y connecter (claude), puis relancer l'app",
        )
    elif settings.engine == "anthropic":
        engine = _check(
            "engine",
            f"Moteur : Anthropic {settings.anthropic_model}",
            anthropic_key,
            "aucune clé : définir ANTHROPIC_API_KEY ou lancer ant auth login, puis relancer l'app",
        )
    else:
        engine = _check(
            "engine",
            f"Moteur : serveur local {settings.local_url}",
            local,
            f"injoignable : démarrer le serveur (Ollama, LM Studio...) sur {settings.local_url}",
        )
    checks = await asyncio.gather(
        _check(
            "ffmpeg",
            "ffmpeg",
            lambda: _version("ffmpeg", "-version"),
            "introuvable : installer ffmpeg",
        ),
        _check(
            "ytdlp",
            "yt-dlp",
            lambda: _version("yt-dlp", "--version"),
            "introuvable : installer yt-dlp (URL seulement)",
        ),
        _check("whisper", "Transcription", whisper, "environnement absent : lancer make install"),
        engine,
    )
    return {"checks": list(checks), "localModels": local_models}
