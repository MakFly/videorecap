import os
from pathlib import Path
from typing import Any

import anthropic

from ..config import Settings
from . import EngineError, EngineImage


def has_anthropic_credentials() -> bool:
    """True when the SDK has something to authenticate with; never reads the secret itself."""
    if os.environ.get("ANTHROPIC_API_KEY") or os.environ.get("ANTHROPIC_AUTH_TOKEN"):
        return True
    # An `ant auth login` profile leaves a file here; only its presence is checked.
    config = Path(os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config")
    store = config / "anthropic" / "credentials"
    return store.is_dir() and any(store.iterdir())


class AnthropicEngine:
    context_tokens: int | None = None

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.label = f"Anthropic {settings.anthropic_model}"

    async def complete(
        self, system: str, text: str, images: list[EngineImage] | None = None
    ) -> str:
        label = self.label
        if not has_anthropic_credentials():
            raise EngineError(f"{label} : aucune clé (ANTHROPIC_API_KEY ou ant auth login)")
        content: list[Any] = [
            {
                "type": "image",
                "source": {"type": "base64", "media_type": img["media_type"], "data": img["data"]},
            }
            for img in images or []
        ]
        content.append({"type": "text", "text": text})
        try:
            client = anthropic.AsyncAnthropic()
            async with (
                client,
                client.beta.messages.stream(
                    model=self.settings.anthropic_model,
                    max_tokens=64000,
                    betas=["server-side-fallback-2026-07-01"],
                    fallbacks="default",
                    thinking={"type": "adaptive"},
                    output_config={"effort": self.settings.effort},
                    system=system,
                    messages=[{"role": "user", "content": content}],
                ) as stream,
            ):
                message = await stream.get_final_message()
        except anthropic.AuthenticationError as error:
            raise EngineError(f"{label} : clé refusée (401)") from error
        except anthropic.RateLimitError as error:
            raise EngineError(f"{label} : limite de débit atteinte, réessayer plus tard") from error
        except anthropic.APIStatusError as error:
            raise EngineError(f"{label} : erreur {error.status_code} : {error.message}") from error
        except anthropic.APIError as error:
            raise EngineError(f"{label} : erreur réseau : {error.message}") from error
        if message.stop_reason == "refusal":
            raise EngineError(f"{label} : demande refusée par le modèle")
        if message.stop_reason == "max_tokens":
            raise EngineError(f"{label} : réponse coupée (limite de longueur atteinte)")
        out = "".join(block.text for block in message.content if block.type == "text").strip()
        if not out:
            raise EngineError(f"{label} : réponse vide")
        return out
