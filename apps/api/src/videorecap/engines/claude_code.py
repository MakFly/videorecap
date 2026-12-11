import asyncio
import json
import tempfile
from typing import Any

from ..config import Settings
from ..pipeline.proc import kill, tail
from . import EngineError, EngineImage


class ClaudeCodeEngine:
    """Claude Code in print mode with the user's own login: no tools, no user settings, no saved
    session. Stream-json input carries the images for screen reading."""

    context_tokens: int | None = None

    def __init__(self, settings: Settings, bin: str = "claude") -> None:
        self.settings = settings
        self.bin = bin
        self.label = f"Claude Code {settings.anthropic_model}"

    async def complete(
        self, system: str, text: str, images: list[EngineImage] | None = None
    ) -> str:
        label = self.label
        content: list[Any] = [
            {
                "type": "image",
                "source": {"type": "base64", "media_type": img["media_type"], "data": img["data"]},
            }
            for img in images or []
        ]
        content.append({"type": "text", "text": text})
        message = {"type": "user", "message": {"role": "user", "content": content}}
        cmd = [
            self.bin,
            "-p",
            "--model",
            self.settings.anthropic_model,
            "--effort",
            self.settings.effort,
            "--tools",
            "",
            "--setting-sources",
            "project",
            "--no-session-persistence",
            "--system-prompt",
            system,
            "--input-format",
            "stream-json",
            "--output-format",
            "stream-json",
            "--verbose",
        ]
        # An empty folder: no CLAUDE.md or project settings get loaded.
        with tempfile.TemporaryDirectory(prefix="videorecap-claude-") as cwd:
            try:
                proc = await asyncio.create_subprocess_exec(
                    *cmd,
                    cwd=cwd,
                    stdin=asyncio.subprocess.PIPE,
                    stdout=asyncio.subprocess.PIPE,
                    stderr=asyncio.subprocess.PIPE,
                )
            except OSError as error:
                raise EngineError(f"{label} : claude introuvable ({error})") from error
            try:
                async with asyncio.timeout(30 * 60):
                    out, err = await proc.communicate(f"{json.dumps(message)}\n".encode())
            except (asyncio.CancelledError, TimeoutError):
                kill(proc)
                await proc.wait()
                raise
        result: dict[str, Any] | None = None
        for line in out.decode(errors="replace").split("\n"):
            try:
                event = json.loads(line)
            except json.JSONDecodeError:
                continue
            if isinstance(event, dict) and event.get("type") == "result":
                result = event
                break
        if result is None:
            raise EngineError(f"{label} : {tail(err, 2) or f'code {proc.returncode}'}")
        if result.get("is_error"):
            raise EngineError(
                f"{label} : {result.get('result') or result.get('subtype') or 'erreur'}"
            )
        answer = (result.get("result") or "").strip()
        if not answer:
            raise EngineError(f"{label} : réponse vide")
        return answer
