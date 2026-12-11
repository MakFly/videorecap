import asyncio
import json
from dataclasses import dataclass, field

import pytest

from videorecap.jobs.queue import Queue
from videorecap.jobs.store import TranscriptSource, UrlSource, create_job, job_dir, read_job
from videorecap.pipeline.media import MAX_FRAMES, Frame, parse_readings
from videorecap.pipeline.run import Deps
from videorecap.pipeline.whisper import NoSpeechError

pytestmark = pytest.mark.anyio

TRANSCRIPT = "[00:00] bonjour\n[00:05] on parle de PRM\n[31:29] deux branches\n"


@dataclass
class Call:
    system: str
    text: str
    images: list


@dataclass
class Calls:
    download: int = 0
    transcribe: int = 0
    hints: list[str] = field(default_factory=list)
    frames: int = 0
    prompts: list[Call] = field(default_factory=list)


class FakeEngine:
    label = "faux moteur"

    def __init__(self, calls, answer, context_tokens):
        self.calls = calls
        self.answer = answer
        self.context_tokens = context_tokens

    async def complete(self, system, text, images=None):
        call = Call(system, text, images or [])
        self.calls.prompts.append(call)
        return self.answer(call)


def fake_deps(calls: Calls, answer, context_tokens=None) -> Deps:
    engine = FakeEngine(calls, answer, context_tokens)

    async def download(_url, folder, _with_video):
        calls.download += 1
        (folder / "source.mp4").write_text("video")
        return "Titre de la vidéo"

    async def transcribe(_media, out, _model, hint, on_event):
        calls.transcribe += 1
        calls.hints.append(hint)
        on_event({"event": "start", "device": "cuda", "model": "large-v3", "duration": 1900})
        out.write_text(TRANSCRIPT)
        on_event({"event": "done", "language": "fr", "segments": 3})

    async def extract_frames(_source, folder):
        calls.frames += 1
        (folder / "frames").mkdir(parents=True, exist_ok=True)
        frames: list[Frame] = [{"t": 5, "file": "t00005.jpg"}]
        (folder / "frames" / "t00005.jpg").write_text("jpg")
        (folder / "frames" / "index.json").write_text(json.dumps(frames))
        return frames

    return Deps(
        download=download,
        transcribe=transcribe,
        extract_frames=extract_frames,
        engine=lambda _s, _p: engine,
    )


def url_job(images=False, hint=None, type="reunion"):
    return create_job(
        title="https://example.com/v",
        source=UrlSource(url="https://example.com/v"),
        type=type,
        images=images,
        hint=hint,
    )


async def run(deps, images=False, hint=None):
    job = url_job(images, hint)
    queue = Queue(deps)
    queue.enqueue(job)
    await queue.drained()
    return read_job(job.id) or job


async def test_a_url_job_runs_every_step_and_writes_a_report_with_snapped_stamps():
    calls = Calls()
    job = await run(fake_deps(calls, lambda _: "# Titre\n\n- [31:31] deux branches"))
    assert job.status == "done"
    assert job.title == "Titre de la vidéo"
    assert job.language == "fr"
    assert "[31:29] deux branches" in (job_dir(job.id) / "report.md").read_text()
    prompt = calls.prompts[0]
    assert "## Decisions" in prompt.system
    assert "Source: Titre de la vidéo (https://example.com/v)" in prompt.text


async def test_the_jobs_proper_nouns_reach_whisper_a_job_without_them_sends_an_empty_hint():
    calls = Calls()
    await run(fake_deps(calls, lambda _: "# CR"), hint="Kévin, Bun")
    await run(fake_deps(calls, lambda _: "# CR"))
    assert calls.hints == ["Kévin, Bun", ""]


async def test_a_transcript_job_runs_only_the_report_step_on_the_given_transcript():
    calls = Calls()
    job = create_job(
        title="cours", source=TranscriptSource(filename="cours.txt"), type="cours", images=False
    )
    (job_dir(job.id) / "transcript.txt").write_text(TRANSCRIPT)
    queue = Queue(fake_deps(calls, lambda _: "# CR\n\n- [31:31] deux branches"))
    queue.enqueue(job)
    await queue.drained()
    assert (read_job(job.id) or job).status == "done"
    assert calls.download + calls.transcribe == 0
    assert "[31:29]" in (job_dir(job.id) / "report.md").read_text()


async def test_a_failed_report_resumes_without_downloading_or_transcribing_again():
    calls = Calls()
    state = {"fail": True}

    def answer(_):
        if state["fail"]:
            raise RuntimeError("moteur injoignable")
        return "# ok"

    deps = fake_deps(calls, answer)
    failed = await run(deps)
    assert failed.status == "failed"
    assert failed.error == "moteur injoignable"
    transcript = (job_dir(failed.id) / "transcript.txt").read_bytes()

    state["fail"] = False
    queue = Queue(deps)
    queue.enqueue(failed)
    await queue.drained()
    assert (read_job(failed.id) or failed).status == "done"
    assert calls.download == 1
    assert calls.transcribe == 1
    assert (job_dir(failed.id) / "transcript.txt").read_bytes() == transcript


async def test_a_transcript_larger_than_the_local_context_goes_through_notes_kept_on_disk():
    calls = Calls()
    deps = fake_deps(calls, lambda c: "- [00:00] note" if "notes" in c.system else "# CR", 10)
    job = await run(deps)
    assert job.status == "done"
    assert (job_dir(job.id) / "notes" / "01.md").exists()
    assert "Timestamped notes" in calls.prompts[-1].text


async def test_with_images_screen_readings_reach_the_writer():
    calls = Calls()
    job = await run(
        fake_deps(calls, lambda c: "[00:05] PRM 800k" if c.images else "# CR"), images=True
    )
    assert job.status == "done"
    assert calls.frames == 1
    assert "[00:05] (screen) PRM 800k" in calls.prompts[-1].text


async def test_no_speech_fails_the_job_with_a_clear_message_and_no_engine_call():
    calls = Calls()
    deps = fake_deps(calls, lambda _: "# CR")

    async def no_speech(*_args):
        raise NoSpeechError("aucune parole détectée")

    deps.transcribe = no_speech
    job = await run(deps)
    assert job.status == "failed"
    assert job.error == "aucune parole détectée"
    assert calls.prompts == []


def test_vision_answers_keep_only_known_stamps_and_drop_empty():
    frames: list[Frame] = [{"t": 5, "file": "t00005.jpg"}, {"t": 65, "file": "t00065.jpg"}]
    assert parse_readings("[00:05] Slide 1\n[01:05] EMPTY\n[09:09] made up", frames) == [
        {"t": 5, "file": "t00005.jpg", "text": "Slide 1"}
    ]
    assert MAX_FRAMES == 60


def test_a_restart_marks_in_flight_jobs_as_interrupted():
    job = url_job(type="generique")
    Queue().recover()
    assert (read_job(job.id) or job).status == "interrupted"


async def test_stop_kills_the_running_step_and_marks_the_job_stopped_without_a_report():
    calls = Calls()
    deps = fake_deps(calls, lambda _: "# CR")
    started = asyncio.Event()

    async def hang(*_args):
        started.set()
        await asyncio.Event().wait()

    deps.transcribe = hang
    job = url_job(type="generique")
    queue = Queue(deps)
    queue.enqueue(job)
    await started.wait()
    assert queue.stop(job.id) is True
    await queue.drained()
    after = read_job(job.id)
    assert after is not None
    assert after.status == "stopped"
    assert after.error is None
    assert not (job_dir(job.id) / "report.md").exists()
    assert queue.is_busy(job.id) is False


async def test_stop_takes_a_waiting_job_out_of_the_queue_an_idle_job_has_nothing_to_stop():
    calls = Calls()
    deps = fake_deps(calls, lambda _: "# CR")

    async def hang(*_args):
        await asyncio.Event().wait()
        return ""

    deps.download = hang
    first = url_job(type="generique")
    second = url_job(type="generique")
    queue = Queue(deps)
    queue.enqueue(first)
    queue.enqueue(second)
    assert queue.stop(second.id) is True
    assert (read_job(second.id) or second).status == "stopped"
    assert queue.is_busy(second.id) is False
    assert queue.stop(second.id) is False
    queue.stop(first.id)
    await queue.drained()
