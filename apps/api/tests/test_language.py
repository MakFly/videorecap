import asyncio
import re
from typing import Any

import httpx2
import pytest

from videorecap.api import create_app
from videorecap.config import DEFAULT_SETTINGS, ROOT, output_language, user_language
from videorecap.jobs.queue import Queue
from videorecap.pipeline.run import Deps

pytestmark = pytest.mark.anyio


def test_the_users_language_is_french_for_a_french_locale_and_english_otherwise(monkeypatch):
    assert user_language("fr-FR") == "French"
    assert user_language("en-US") == "English"
    assert user_language("de-DE") == "English"
    monkeypatch.setenv("LC_ALL", "")
    monkeypatch.setenv("LC_MESSAGES", "")
    monkeypatch.setenv("LANG", "fr_FR.UTF-8")
    assert user_language() == "French"


def test_the_job_language_wins_then_the_settings_then_the_user():
    auto = DEFAULT_SETTINGS
    german = DEFAULT_SETTINGS.model_copy(update={"language": "German"})
    assert output_language("Spanish", german, "fr-FR") == "Spanish"
    assert output_language(None, german, "fr-FR") == "German"
    assert output_language("", auto, "fr-FR") == "French"
    assert output_language(None, auto, "en-GB") == "English"
    assert DEFAULT_SETTINGS.language == "auto"


def test_prompts_hold_no_french():
    for path in (ROOT / "prompts").rglob("*.md"):
        text = path.read_text("utf-8")
        assert not re.search(r"[àâçéèêëîïôûùüœ«»]", text), path


async def _hang(*_args: Any) -> Any:
    await asyncio.Event().wait()


class _Engine:
    label = "x"
    context_tokens = None

    async def complete(self, system: str, text: str, images=None) -> str:
        return ""


async def test_a_video_from_a_french_browser_is_written_in_french(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test-not-a-real-key")
    queue = Queue(
        Deps(
            download=_hang,
            transcribe=_hang,
            extract_frames=_hang,
            engine=lambda _s, _p: _Engine(),
        )
    )
    transport = httpx2.ASGITransport(app=create_app(queue, 4318, 4317))
    async with httpx2.AsyncClient(transport=transport, base_url="http://127.0.0.1:4318") as c:
        fr = await c.post("/api/jobs", json={"url": "https://e.x/v", "userLanguage": "fr-FR"})
        en = await c.post("/api/jobs", json={"url": "https://e.x/w", "userLanguage": "en-US"})
        assert (await c.get(f"/api/jobs/{fr.json()['id']}")).json()["targetLanguage"] == "French"
        assert (await c.get(f"/api/jobs/{en.json()['id']}")).json()["targetLanguage"] == "English"
    for job_id in [fr.json()["id"], en.json()["id"]]:
        queue.stop(job_id)
    await queue.drained()
