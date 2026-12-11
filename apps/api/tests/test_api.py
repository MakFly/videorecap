import asyncio

import httpx2
import pytest

from videorecap.api import create_app, guard
from videorecap.jobs.queue import Queue
from videorecap.jobs.store import job_dir
from videorecap.pipeline.run import Deps

pytestmark = pytest.mark.anyio

API, WEB = 4318, 4317


async def _hang(*_args):
    await asyncio.Event().wait()
    return ""


async def _nothing(*_args):
    return None


async def _no_frames(*_args):
    return []


class _Engine:
    label = "x"
    context_tokens = None

    async def complete(self, system: str, text: str, images=None) -> str:
        return "# ok"


def idle() -> Deps:
    return Deps(
        download=_hang,
        transcribe=_nothing,
        extract_frames=_no_frames,
        engine=lambda _s, _p: _Engine(),
    )


@pytest.fixture
async def client(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test-not-a-real-key")
    queue = Queue(idle())
    app = create_app(queue, API, WEB)
    transport = httpx2.ASGITransport(app=app)
    async with httpx2.AsyncClient(transport=transport, base_url=f"http://127.0.0.1:{API}") as c:
        yield c
    for job_id in list(queue._waiting) + [queue._current or ""]:
        queue.stop(job_id)
    await queue.drained()


def test_a_foreign_origin_a_foreign_host_or_a_cross_site_fetch_gets_403():
    host = {"host": f"127.0.0.1:{API}"}
    for headers in [
        {**host, "origin": "https://evil.example"},
        {"host": f"evil.example:{API}"},
        {**host, "sec-fetch-site": "cross-site"},
    ]:
        refused = guard(headers, API, WEB)
        assert refused is not None and refused.status_code == 403
    assert guard({**host, "origin": f"http://127.0.0.1:{WEB}"}, API, WEB) is None
    assert guard({**host, "origin": f"http://127.0.0.1:{API}"}, API, WEB) is None
    assert guard({"host": f"localhost:{API}"}, API, WEB) is None


async def test_the_app_refuses_a_foreign_host(client):
    res = await client.get("/api/jobs", headers={"host": "evil.example"})
    assert res.status_code == 403


async def test_a_url_that_is_not_http_s_or_starts_with_a_dash_is_refused(client):
    for url in ["-o /etc/passwd", "file:///etc/passwd", "javascript:alert(1)"]:
        assert (await client.post("/api/jobs", json={"url": url})).status_code == 400


async def test_an_unknown_type_is_refused_before_any_work(client):
    res = await client.post("/api/jobs", json={"url": "https://example.com/v", "type": "nope"})
    assert res.status_code == 400
    assert "nope" in res.json()["error"]


async def test_an_uploaded_file_streams_to_source_ext_and_the_job_is_listed(client):
    res = await client.post(
        "/api/jobs",
        params={"filename": "Ma réunion.MP4", "type": "reunion"},
        content=b"video-bytes",
    )
    assert res.status_code == 201
    job_id = res.json()["id"]
    assert (job_dir(job_id) / "source.mp4").read_bytes() == b"video-bytes"
    jobs = (await client.get("/api/jobs")).json()
    assert jobs[0]["title"] == "Ma réunion"
    assert "sizeBytes" in jobs[0]


async def test_an_uploaded_txt_becomes_the_transcript_and_keeps_only_the_report_step(client):
    res = await client.post(
        "/api/jobs", params={"filename": "cours.txt", "images": "1"}, content=b"[00:00] bonjour\n"
    )
    assert res.status_code == 201
    job_id = res.json()["id"]
    assert (job_dir(job_id) / "transcript.txt").read_text() == "[00:00] bonjour\n"
    job = (await client.get(f"/api/jobs/{job_id}")).json()
    assert job["images"] is False
    assert [s["name"] for s in job["steps"]] == ["report"]


async def test_an_empty_txt_is_refused(client):
    res = await client.post("/api/jobs", params={"filename": "vide.txt"}, content=b" \n ")
    assert res.status_code == 400
    assert res.json()["error"] == "transcription vide"


async def test_the_proper_nouns_hint_is_kept_on_the_job_trimmed(client):
    res = await client.post(
        "/api/jobs", json={"url": "https://example.com/v", "hint": "  Kévin, Bun  "}
    )
    job = (await client.get(f"/api/jobs/{res.json()['id']}")).json()
    assert job["hint"] == "Kévin, Bun"


async def test_the_report_downloads_with_its_title_as_file_name_a_running_job_cannot_be_deleted(
    client,
):
    res = await client.post("/api/jobs", json={"url": "https://example.com/v"})
    job_id = res.json()["id"]
    (job_dir(job_id) / "report.md").write_text("# CR")
    dl = await client.get(f"/api/jobs/{job_id}/report", params={"download": "1"})
    assert dl.text == "# CR"
    assert "filename*=UTF-8''https-example.com-v.md" in dl.headers["content-disposition"]
    assert (await client.delete(f"/api/jobs/{job_id}")).status_code == 409


async def test_a_frame_name_outside_tnnnnn_jpg_is_refused(client):
    res = await client.post("/api/jobs", json={"url": "https://example.com/v"})
    job_id = res.json()["id"]
    assert (await client.get(f"/api/jobs/{job_id}/frames/..%2Fjob.json")).status_code == 404
    assert (await client.get(f"/api/jobs/{job_id}/frames/x.jpg")).status_code == 404


async def test_settings_never_keep_an_unknown_field(client):
    res = await client.put("/api/settings", json={"engine": "local", "apiKey": "secret"})
    assert res.json()["engine"] == "local"
    assert "apiKey" not in (await client.get("/api/settings")).json()


async def test_an_unknown_route_answers_json(client):
    res = await client.get("/api/nope")
    assert res.status_code == 404
    assert res.json() == {"error": "route inconnue"}
