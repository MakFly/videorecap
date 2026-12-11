import re
import unicodedata
from dataclasses import dataclass
from pathlib import Path

from .config import ROOT, data_dir


@dataclass(frozen=True)
class ReportType:
    id: str
    label: str
    body: str


def _prompt(name: str, language: str) -> str:
    return (ROOT / "prompts" / name).read_text("utf-8").replace("{{language}}", language)


def system_prompt(language: str) -> str:
    return _prompt("system.md", language)


def notes_prompt(language: str) -> str:
    return _prompt("notes.md", language)


def vision_prompt() -> str:
    return _prompt("vision.md", "")


def _sort_key(t: ReportType) -> tuple[bool, str]:
    plain = unicodedata.normalize("NFKD", t.label)
    return (
        t.id != "generique",
        "".join(c for c in plain if not unicodedata.combining(c)).casefold(),
    )


def article_prompt(language: str) -> str:
    return _prompt("article.md", language)


def _read_types(folders: tuple[Path, ...]) -> dict[str, ReportType]:
    by_id: dict[str, ReportType] = {}
    for folder in folders:
        if not folder.is_dir():
            continue
        for file in sorted(folder.glob("*.md")):
            text = file.read_text("utf-8")
            heading = re.search(r"^#\s+(.+)$", text, re.MULTILINE)
            label = heading.group(1).strip() if heading else file.stem
            body = re.sub(r"\A#\s+.+\n", "", text, count=1).strip()
            by_id[file.stem] = ReportType(file.stem, label, body)
    return by_id


def list_types() -> list[ReportType]:
    """Built-in types, then the user's own files in <data>/types/ (same id wins)."""
    by_id = _read_types((ROOT / "prompts" / "types", data_dir() / "types"))
    return sorted(by_id.values(), key=_sort_key)


# The order the UI offers them in.
ACTION_ORDER = ("traduire", "degrossir", "expliquer")


def list_actions() -> list[ReportType]:
    """What can be done with an article: one file per action in prompts/actions/."""
    by_id = _read_types((ROOT / "prompts" / "actions",))
    return sorted(
        by_id.values(),
        key=lambda a: (ACTION_ORDER.index(a.id) if a.id in ACTION_ORDER else 99, a.id),
    )


def find_action(action_id: str) -> ReportType | None:
    return next((a for a in list_actions() if a.id == action_id), None)


def find_type(type_id: str) -> ReportType | None:
    return next((t for t in list_types() if t.id == type_id), None)
