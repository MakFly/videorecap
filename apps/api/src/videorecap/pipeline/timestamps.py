import re

_STAMP = re.compile(r"\[(\d+):(\d{2})\]")


def format_stamp(seconds: float) -> str:
    s = max(0, int(seconds))
    return f"[{s // 60:02d}:{s % 60:02d}]"


def transcript_stamps(transcript: str) -> list[int]:
    """Seconds of every line-leading [mm:ss] stamp in a transcript, sorted and unique."""
    found = re.findall(r"^\[(\d+):(\d{2})\]", transcript, re.MULTILINE)
    return sorted({int(m) * 60 + int(s) for m, s in found})


def snap_stamps(text: str, known: list[int]) -> str:
    """Models sometimes round a stamp ([31:31] for [31:29]). Each stamp that is not a
    transcript line moves to the closest earlier line (the first one if none)."""
    if not known:
        return text
    known_set = set(known)

    def snap(m: re.Match[str]) -> str:
        t = int(m.group(1)) * 60 + int(m.group(2))
        if t in known_set:
            return format_stamp(t)
        best = known[0]
        for k in known:
            if k <= t:
                best = k
        return format_stamp(best)

    return _STAMP.sub(snap, text)
