from typing import Literal, Protocol, TypedDict

from ..config import Settings

Purpose = Literal["text", "vision"]


class EngineImage(TypedDict):
    media_type: Literal["image/jpeg"]
    # Base64, no data: prefix.
    data: str


class EngineError(Exception):
    pass


class Engine(Protocol):
    @property
    def label(self) -> str:
        """Shown in errors and in the job view, e.g. "Anthropic claude-opus-5-5"."""
        ...

    @property
    def context_tokens(self) -> int | None:
        """Token budget of one request; None means the whole transcript fits."""
        ...

    async def complete(
        self, system: str, text: str, images: list[EngineImage] | None = None
    ) -> str: ...


def make_engine(settings: Settings, purpose: Purpose = "text") -> Engine:
    from .anthropic import AnthropicEngine
    from .claude_code import ClaudeCodeEngine
    from .local import LocalEngine

    if settings.engine == "anthropic":
        return AnthropicEngine(settings)
    if settings.engine == "claude-code":
        return ClaudeCodeEngine(settings)
    model = settings.local_vision_model if purpose == "vision" else settings.local_model
    if not model:
        raise EngineError(
            "aucun modèle de vision réglé" if purpose == "vision" else "aucun modèle local réglé"
        )
    return LocalEngine(settings.local_url, model, settings.local_context_tokens)
