import json
import re
import shutil
import uuid
from datetime import UTC, datetime
from pathlib import Path
from typing import Annotated, Any, Literal

from pydantic import Field

from ..config import Camel, data_dir
from ..files import write_atomic

StepName = Literal["source", "transcript", "frames", "vision", "text", "report"]
JobStatus = Literal["queued", "running", "done", "failed", "interrupted", "stopped"]
StepState = Literal["pending", "running", "done", "failed"]


class UrlSource(Camel):
    kind: Literal["url"] = "url"
    url: str


class FileSource(Camel):
    kind: Literal["file"] = "file"
    filename: str


class TranscriptSource(Camel):
    """A ready "[mm:ss] text" transcript: only the report step runs."""

    kind: Literal["transcript"] = "transcript"
    filename: str


class PageSource(Camel):
    """A web article to download and extract."""

    kind: Literal["page"] = "page"
    url: str


class TextSource(Camel):
    """An article given as text (pasted, or a .md/.txt file): only the action runs."""

    kind: Literal["text"] = "text"
    filename: str


JobSource = Annotated[
    UrlSource | FileSource | TranscriptSource | PageSource | TextSource,
    Field(discriminator="kind"),
]


class Job(Camel):
    """A video job, or an article job whose `type` is the id of its action."""

    id: str
    created_at: str
    title: str
    source: JobSource
    type: str
    images: bool
    # Proper nouns given to Whisper as initial prompt; absent in jobs made before it existed.
    hint: str | None = None
    status: JobStatus = "queued"
    step: StepName | None = None
    # 0 to 1 for the running step when known.
    progress: float | None = None
    error: str | None = None
    device: str | None = None
    language: str | None = None
    # Language the job writes in, set at creation; absent on older jobs.
    target_language: str | None = None

    @property
    def is_article(self) -> bool:
        return self.source.kind in ("page", "text")

    def dump(self) -> dict[str, Any]:
        out = super().dump()
        for key in ("hint", "targetLanguage"):
            if out[key] is None:
                del out[key]
        return out

    def with_(self, **patch: Any) -> "Job":
        return self.model_copy(update=patch)


def job_dir(job_id: str) -> Path:
    return data_dir() / "jobs" / job_id


def steps_of(job: Job) -> list[StepName]:
    if job.source.kind in ("transcript", "text"):
        return ["report"]
    if job.source.kind == "page":
        return ["source", "text", "report"]
    if job.images:
        return ["source", "transcript", "frames", "vision", "report"]
    return ["source", "transcript", "report"]


def step_output(job: Job, step: StepName) -> str | None:
    """The file whose presence means the step finished."""
    match step:
        case "source":
            names = sorted(p.name for p in job_dir(job.id).iterdir())
            return next(
                (n for n in names if n.startswith("source.") and not n.endswith(".part")), None
            )
        case "transcript":
            return "transcript.txt"
        case "frames":
            return "frames/index.json"
        case "vision":
            return "frames.json"
        case "text":
            return "article.md"
        case "report":
            return f"outputs/{job.type}.md" if job.is_article else "report.md"


def is_step_done(job: Job, step: StepName) -> bool:
    out = step_output(job, step)
    return out is not None and (job_dir(job.id) / out).exists()


def outputs_of(job: Job) -> list[str]:
    """Ids of the actions whose result exists, for an article job."""
    folder = job_dir(job.id) / "outputs"
    if not job.is_article or not folder.is_dir():
        return []
    return sorted(p.stem for p in folder.glob("*.md"))


def _new_id() -> str:
    return f"{datetime.now(UTC).strftime('%Y%m%d-%H%M%S')}-{uuid.uuid4().hex[:4]}"


def _now() -> str:
    return datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def create_job(
    *,
    title: str,
    source: Any,
    type: str,
    images: bool,
    hint: str | None = None,
    target_language: str | None = None,
) -> Job:
    job = Job(
        id=_new_id(),
        created_at=_now(),
        title=title,
        source=source,
        type=type,
        images=images,
        hint=hint,
        target_language=target_language,
    )
    save_job(job)
    return job


def save_job(job: Job) -> None:
    write_atomic(job_dir(job.id) / "job.json", json.dumps(job.dump(), indent=2, ensure_ascii=False))


def read_job(job_id: str) -> Job | None:
    if not re.fullmatch(r"[A-Za-z0-9_-]+", job_id):
        return None
    path = job_dir(job_id) / "job.json"
    if not path.exists():
        return None
    return Job.model_validate(json.loads(path.read_text("utf-8")))


def list_jobs() -> list[Job]:
    jobs = [read_job(p.name) for p in (data_dir() / "jobs").iterdir()]
    return sorted((j for j in jobs if j), key=lambda j: j.created_at, reverse=True)


def _size_of(path: Path) -> int:
    if not path.is_dir():
        return path.stat().st_size
    return sum(_size_of(p) for p in path.iterdir())


def view_job(job: Job) -> dict[str, Any]:
    steps = []
    for name in steps_of(job):
        state: StepState = "done" if is_step_done(job, name) else "pending"
        if state == "pending" and job.step == name:
            if job.status == "running":
                state = "running"
            elif job.status == "failed":
                state = "failed"
        steps.append({"name": name, "state": state})
    return {
        **job.dump(),
        "steps": steps,
        "outputs": outputs_of(job),
        "sizeBytes": _size_of(job_dir(job.id)),
    }


def delete_job(job_id: str) -> None:
    shutil.rmtree(job_dir(job_id), ignore_errors=True)
