# About 3.5 characters per token for French and English text.
CHARS_PER_TOKEN = 3.5


def chunk_chars(context_tokens: int) -> int:
    """Max transcript characters one request may carry: half the context, the rest for prompt
    and answer."""
    return int(context_tokens * 0.5 * CHARS_PER_TOKEN)


def split_lines(text: str, max_chars: float) -> list[str]:
    """Splits on line boundaries; a single line longer than the limit becomes its own chunk."""
    chunks: list[str] = []
    current = ""
    for line in text.split("\n"):
        if not line.strip():
            continue
        if current and len(current) + len(line) + 1 > max_chars:
            chunks.append(current)
            current = ""
        current += f"{line}\n"
    if current:
        chunks.append(current)
    return chunks
