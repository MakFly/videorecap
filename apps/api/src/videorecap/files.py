import os
from collections.abc import AsyncIterable
from pathlib import Path


def _part(path: Path) -> Path:
    return path.with_name(f"{path.name}.part")


def write_atomic(path: Path, data: str | bytes) -> None:
    """Writes next to the target then renames, so a present file is always complete."""
    path.parent.mkdir(parents=True, exist_ok=True)
    part = _part(path)
    if isinstance(data, str):
        part.write_text(data, encoding="utf-8")
    else:
        part.write_bytes(data)
    os.replace(part, path)


async def write_atomic_stream(path: Path, chunks: AsyncIterable[bytes]) -> None:
    """Same as write_atomic for a body that arrives in pieces (an uploaded video)."""
    path.parent.mkdir(parents=True, exist_ok=True)
    part = _part(path)
    with part.open("wb") as f:
        async for chunk in chunks:
            f.write(chunk)
    os.replace(part, path)
