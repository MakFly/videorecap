import json
import os
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict
from pydantic.alias_generators import to_camel

from .files import write_atomic

# apps/api/src/videorecap/config.py -> repository root, where prompts/ lives.
ROOT = Path(__file__).resolve().parents[4]

EngineName = Literal["anthropic", "local", "claude-code"]
Effort = Literal["low", "medium", "high"]


class Camel(BaseModel):
    """JSON on disk and over HTTP keeps the camelCase keys the UI and old job folders use."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)

    def dump(self) -> dict[str, Any]:
        return self.model_dump(mode="json", by_alias=True)


class Settings(Camel):
    engine: EngineName = "anthropic"
    anthropic_model: str = "claude-opus-5-5"
    effort: Effort = "medium"
    local_url: str = "http://127.0.0.1:11434/v1"
    local_model: str = ""
    local_vision_model: str = ""
    local_context_tokens: int = 8192
    whisper_model: str = "auto"
    # "auto": the user's language (browser, else system locale), French or English.
    language: str = "auto"


DEFAULT_SETTINGS = Settings()


def data_dir() -> Path:
    env = os.environ.get("VIDEORECAP_DATA")
    base = Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local" / "share")
    path = Path(env) if env else base / "videorecap"
    (path / "jobs").mkdir(parents=True, exist_ok=True)
    return path


def _tokens(value: object) -> int | None:
    if isinstance(value, bool):
        return None
    try:
        number = float(value)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return None
    return int(number) if number.is_integer() and number >= 2048 else None


def parse_settings(raw: object) -> Settings:
    """Keeps only known keys with the right type; anything else falls back to the default."""
    data: dict[str, Any] = raw if isinstance(raw, dict) else {}
    d = DEFAULT_SETTINGS

    def text(key: str, default: str) -> str:
        value = data.get(key)
        return value.strip() if isinstance(value, str) else default

    engine = data.get("engine")
    effort = data.get("effort")
    return Settings(
        engine=engine if engine in ("local", "claude-code") else "anthropic",
        anthropic_model=text("anthropicModel", d.anthropic_model) or d.anthropic_model,
        effort=effort if effort in ("low", "medium", "high") else d.effort,
        local_url=text("localUrl", d.local_url).rstrip("/") or d.local_url,
        local_model=text("localModel", ""),
        local_vision_model=text("localVisionModel", ""),
        local_context_tokens=_tokens(data.get("localContextTokens")) or d.local_context_tokens,
        whisper_model=text("whisperModel", "auto") or "auto",
        language=text("language", d.language) or d.language,
    )


def user_language(locale: str | None = None) -> str:
    """French for a French browser or system locale, English otherwise."""
    if locale is None:
        locale = next(
            (os.environ[v] for v in ("LC_ALL", "LC_MESSAGES", "LANG") if os.environ.get(v)), ""
        )
    return "French" if locale.strip().lower().startswith("fr") else "English"


def output_language(requested: object, settings: Settings, browser: object = None) -> str:
    """Language a job writes in: the one asked for, else the settings, else the user's own
    (the browser's when the UI sends it, else the system locale)."""
    for value in (requested, settings.language):
        if isinstance(value, str) and value.strip() and value.strip().lower() != "auto":
            return value.strip()[:40]
    if isinstance(browser, str) and browser.strip():
        return user_language(browser)
    return user_language()


def load_settings() -> Settings:
    path = data_dir() / "settings.json"
    return parse_settings(json.loads(path.read_text("utf-8")) if path.exists() else {})


def save_settings(raw: object) -> Settings:
    settings = parse_settings(raw)
    write_atomic(
        data_dir() / "settings.json", json.dumps(settings.dump(), indent=2, ensure_ascii=False)
    )
    return settings
