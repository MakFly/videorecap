import os

os.environ.setdefault("LOG_LEVEL", "silent")

import pytest  # noqa: E402


@pytest.fixture
def anyio_backend() -> str:
    return "asyncio"


@pytest.fixture(autouse=True)
def data(tmp_path, monkeypatch):
    """Every test gets its own empty data folder; nothing touches the user's jobs."""
    monkeypatch.setenv("VIDEORECAP_DATA", str(tmp_path / "data"))
    return tmp_path / "data"
