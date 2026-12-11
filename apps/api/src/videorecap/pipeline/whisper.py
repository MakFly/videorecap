import asyncio
import json
import os
import sys
import sysconfig
from collections.abc import Callable
from pathlib import Path
from typing import Any

from .proc import kill, tail

WhisperEvent = dict[str, Any]


class NoSpeechError(Exception):
    pass


def _env() -> dict[str, str]:
    """CTranslate2 does not find the CUDA libraries pip installed in the venv by itself."""
    site = Path(sysconfig.get_paths()["purelib"])
    libs = [str(site / "nvidia" / "cublas" / "lib"), str(site / "nvidia" / "cudnn" / "lib")]
    current = os.environ.get("LD_LIBRARY_PATH")
    return {**os.environ, "LD_LIBRARY_PATH": ":".join([*libs, *([current] if current else [])])}


def _worker(args: list[str]) -> list[str]:
    return [sys.executable, "-I", "-m", "videorecap.worker.transcribe", *args]


async def transcribe(
    media: Path, out: Path, model: str, hint: str, on_event: Callable[[WhisperEvent], None]
) -> None:
    # Empty language: Whisper detects it.
    proc = await asyncio.create_subprocess_exec(
        *_worker([str(media), str(out), model, "", hint]),
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
        env=_env(),
    )
    assert proc.stdout is not None and proc.stderr is not None
    stderr = asyncio.create_task(proc.stderr.read())
    try:
        async for line in proc.stdout:
            if line.strip():
                on_event(json.loads(line))
        code = await proc.wait()
    except asyncio.CancelledError:
        kill(proc)
        await proc.wait()
        raise
    err = await stderr
    if code == 3:
        raise NoSpeechError("aucune parole détectée")
    if code != 0:
        raise RuntimeError(f"transcription : {tail(err, 3) or f'code {code}'}")


async def probe_device() -> str:
    proc = await asyncio.create_subprocess_exec(
        *_worker(["--probe"]),
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
        env=_env(),
    )
    out, _ = await proc.communicate()
    if proc.returncode != 0:
        raise RuntimeError("worker Python introuvable ou cassé")
    return json.loads(out)["device"]
