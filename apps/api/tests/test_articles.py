import asyncio

import httpx2
import pytest

from videorecap.api import create_app
from videorecap.jobs.queue import Queue
from videorecap.jobs.store import PageSource, create_job, job_dir, read_job, view_job
from videorecap.pipeline.article import ArticleError, extract_article, pack, split_blocks
from videorecap.pipeline.run import Deps

pytestmark = pytest.mark.anyio

PARAGRAPHS = [
    "Retrieval augmented generation grounds a language model in documents it can cite.",
    "At ten million documents the index must live on disk and answer in milliseconds.",
    "Every sentence of the answer carries a citation, or the system abstains instead.",
]
HTML = f"""<html><head><title>RAG at scale</title></head><body>
<nav>Home | About | Subscribe</nav>
<article><h1>RAG at scale</h1>
{"".join(f"<p>{p} {p}</p>" for p in PARAGRAPHS)}
<pre><code>def answer(q):

    return retrieve(q)</code></pre>
</article><footer>Cookie settings</footer></body></html>""".encode()


class Engine:
    label = "faux moteur"

    def __init__(self, context_tokens=None, fail_after=None):
        self.context_tokens = context_tokens
        self.calls: list[tuple[str, str]] = []
        self.fail_after = fail_after

    async def complete(self, system, text, images=None):
        if self.fail_after is not None and len(self.calls) >= self.fail_after:
            raise RuntimeError("moteur injoignable")
        self.calls.append((system, text))
        return f"TRADUIT({text.split(chr(10))[-1][:20]})"


def deps(engine, fetched: list[str]) -> Deps:
    async def fetch(url, folder):
        fetched.append(url)
        (folder / "source.html").write_bytes(HTML)

    async def unused(*_args):
        raise AssertionError("pas d'étape vidéo pour un article")

    return Deps(
        download=unused,
        transcribe=unused,
        extract_frames=unused,
        engine=lambda _s, _p: engine,
        fetch=fetch,
    )


def page_job(action="traduire"):
    url = "https://example.com/rag"
    return create_job(
        title=url, source=PageSource(url=url), type=action, images=False, target_language="French"
    )


async def run(job, d):
    queue = Queue(d)
    queue.enqueue(job)
    await queue.drained()
    return read_job(job.id) or job


def test_blocks_split_on_blank_lines_but_a_code_block_stays_whole():
    md = "# T\n\npara one\n\n```\ncode a\n\ncode b\n```\n\npara two\n"
    assert split_blocks(md) == ["# T", "para one", "```\ncode a\n\ncode b\n```", "para two"]
    assert pack(["aaaa", "bbbb", "cccc"], 10) == ["aaaa\n\nbbbb", "cccc"]


def test_text_touching_a_code_fence_is_its_own_block():
    md = "before\n```\ncode\n```\nafter\nmore"
    assert split_blocks(md) == ["before", "```\ncode\n```", "after\nmore"]


def test_the_main_text_is_extracted_without_menus_and_with_its_title():
    title, text = extract_article(HTML)
    assert title == "RAG at scale"
    assert PARAGRAPHS[1] in text
    assert "Cookie settings" not in text


def test_a_page_without_article_text_fails_with_a_clear_message():
    with pytest.raises(ArticleError, match="coller le texte"):
        extract_article(b"<html><body><nav>Menu</nav></body></html>")


async def test_a_page_is_fetched_extracted_and_translated_whole_in_chunks():
    engine = Engine(context_tokens=60)  # about 100 characters per call
    fetched: list[str] = []
    job = await run(page_job(), deps(engine, fetched))
    assert job.status == "done", job.error
    assert job.title == "RAG at scale"
    folder = job_dir(job.id)
    blocks = split_blocks((folder / "article.md").read_text())
    assert len(engine.calls) > 1
    sent = "\n\n".join(text for _, text in engine.calls)
    for block in blocks:
        assert block in sent
    assert "Write in French" in engine.calls[0][0]
    assert "[§1]" not in sent
    assert (folder / "outputs" / "traduire.md").exists()
    assert not (folder / "outputs" / "traduire.parts").exists()
    assert view_job(job)["outputs"] == ["traduire"]


async def test_a_stopped_translation_resumes_without_redoing_finished_chunks():
    fetched: list[str] = []
    failing = Engine(context_tokens=60, fail_after=2)
    job = await run(page_job(), deps(failing, fetched))
    assert job.status == "failed"
    assert len(list((job_dir(job.id) / "outputs" / "traduire.parts").iterdir())) == 2
    engine = Engine(context_tokens=60)
    job = await run(job, deps(engine, fetched))
    assert job.status == "done"
    assert len(fetched) == 1
    sent_again = [text for _, text in engine.calls]
    assert all(text not in sent_again for _, text in failing.calls)


async def test_explain_gets_numbered_blocks_to_cite():
    engine = Engine()
    job = await run(page_job("expliquer"), deps(engine, []))
    assert job.status == "done", job.error
    system, text = engine.calls[0]
    assert "[§1] # RAG at scale" in text
    assert "[§2]" in text
    assert "Glossary" in system


async def test_another_action_reuses_the_article_and_keeps_the_first_result(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test-not-a-real-key")
    engine = Engine()
    fetched: list[str] = []
    queue = Queue(deps(engine, fetched))
    app = create_app(queue, 4318, 4317)
    transport = httpx2.ASGITransport(app=app)
    async with httpx2.AsyncClient(transport=transport, base_url="http://127.0.0.1:4318") as c:
        res = await c.post(
            "/api/jobs",
            json={
                "kind": "article",
                "url": "https://example.com/rag",
                "action": "traduire",
                "targetLanguage": "French",
            },
        )
        assert res.status_code == 201
        job_id = res.json()["id"]
        await queue.drained()
        res = await c.post(f"/api/jobs/{job_id}/redo", json={"type": "degrossir"})
        assert res.status_code == 202
        await queue.drained()
        view = (await c.get(f"/api/jobs/{job_id}")).json()
        assert view["outputs"] == ["degrossir", "traduire"]
        assert view["targetLanguage"] == "French"
        assert fetched == ["https://example.com/rag"]
        out = await c.get(f"/api/jobs/{job_id}/outputs/degrossir", params={"download": "1"})
        assert out.status_code == 200
        assert "Simplify" in out.headers["content-disposition"]
        assert (await c.get(f"/api/jobs/{job_id}/outputs/..%2Fjob")).status_code == 404
        assert (await c.get(f"/api/jobs/{job_id}/article")).status_code == 200


@pytest.fixture
async def client(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test-not-a-real-key")
    queue = Queue(deps(Engine(), []))
    transport = httpx2.ASGITransport(app=create_app(queue, 4318, 4317))
    async with httpx2.AsyncClient(transport=transport, base_url="http://127.0.0.1:4318") as c:
        yield c
    await queue.drained()


async def test_the_actions_are_listed_in_order(client):
    actions = (await client.get("/api/actions")).json()
    assert [a["id"] for a in actions] == ["traduire", "degrossir", "expliquer"]
    assert actions[1]["label"] == "Simplify"


async def test_a_bad_article_request_is_refused(client):
    for body in [
        {"kind": "article", "url": "file:///etc/passwd"},
        {"kind": "article", "url": "-o x"},
        {"kind": "article", "text": "  \n "},
        {"kind": "article", "url": "https://example.com", "action": "../types/cours"},
    ]:
        assert (await client.post("/api/jobs", json=body)).status_code == 400
    res = await client.post(
        "/api/jobs", params={"filename": "a.pdf", "kind": "article"}, content=b"x"
    )
    assert res.status_code == 400


async def test_pasted_text_is_the_article_and_only_the_action_runs(client):
    res = await client.post(
        "/api/jobs",
        json={"kind": "article", "text": "# Titre collé\n\nUn paragraphe.", "action": "expliquer"},
    )
    assert res.status_code == 201
    job = (await client.get(f"/api/jobs/{res.json()['id']}")).json()
    assert job["title"] == "Titre collé"
    assert [s["name"] for s in job["steps"]] == ["report"]
    await asyncio.sleep(0)
