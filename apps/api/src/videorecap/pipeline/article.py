import re
from pathlib import Path

import httpx2
import trafilatura
from trafilatura.utils import load_html

from ..files import write_atomic

MAX_PAGE_BYTES = 20 * 1024 * 1024
# Below this, what came out is a menu or a cookie banner, not an article.
MIN_ARTICLE_CHARS = 200
# A generic browser-like name: some sites refuse unknown clients. No personal data.
USER_AGENT = "Mozilla/5.0 (X11; Linux x86_64) videorecap/0.1"


class ArticleError(Exception):
    pass


async def fetch_page(url: str, folder: Path) -> None:
    """Downloads the page into source.html, 20 MB at most."""
    try:
        async with (
            httpx2.AsyncClient(
                timeout=60, follow_redirects=True, headers={"user-agent": USER_AGENT}
            ) as client,
            client.stream("GET", url) as res,
        ):
            if res.status_code >= 400:
                raise ArticleError(f"téléchargement : erreur {res.status_code}")
            body = bytearray()
            async for chunk in res.aiter_bytes():
                body.extend(chunk)
                if len(body) > MAX_PAGE_BYTES:
                    raise ArticleError("téléchargement : page trop lourde (plus de 20 Mo)")
    except httpx2.HTTPError as error:
        raise ArticleError(f"téléchargement : {error}") from error
    write_atomic(folder / "source.html", bytes(body))


def extract_article(html: bytes) -> tuple[str | None, str]:
    """Main text of a page as Markdown (menus, ads and comments left out), and its title."""
    # One parse with charset detection, shared by the text and the metadata.
    tree = load_html(html)
    if tree is None:
        raise ArticleError("aucun texte d'article trouvé : coller le texte")
    text = trafilatura.extract(
        tree,
        output_format="markdown",
        include_formatting=True,
        include_tables=True,
        favor_recall=True,
    )
    if not text or len(text.strip()) < MIN_ARTICLE_CHARS:
        raise ArticleError("aucun texte d'article trouvé : coller le texte")
    meta = trafilatura.extract_metadata(tree)
    return (meta.title if meta and meta.title else None), text.strip() + "\n"


def split_blocks(markdown: str) -> list[str]:
    """Blocks separated by a blank line; a fenced code block stays whole and is a block of its
    own, even when text touches its fences (trafilatura writes them that way)."""
    blocks: list[str] = []
    current: list[str] = []
    fenced = False
    for line in markdown.split("\n"):
        if re.match(r"^\s*(```|~~~)", line):
            fenced = not fenced
            if fenced and current:
                blocks.append("\n".join(current))
                current = []
            if not fenced:
                current.append(line)
                blocks.append("\n".join(current))
                current = []
                continue
        if not fenced and not line.strip():
            if current:
                blocks.append("\n".join(current))
                current = []
            continue
        current.append(line)
    if current:
        blocks.append("\n".join(current))
    return blocks


def pack(blocks: list[str], max_chars: float) -> list[str]:
    """Groups blocks into chunks under max_chars; a bigger block becomes its own chunk."""
    chunks: list[str] = []
    current = ""
    for block in blocks:
        if current and len(current) + len(block) + 2 > max_chars:
            chunks.append(current)
            current = ""
        current = f"{current}\n\n{block}" if current else block
    if current:
        chunks.append(current)
    return chunks
