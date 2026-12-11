import json
import os
import re
import shutil
from pathlib import Path
from typing import TypedDict

from ..files import write_atomic
from .proc import run
from .timestamps import format_stamp

MAX_FRAMES = 60


class Frame(TypedDict):
    t: int
    file: str


class Reading(TypedDict):
    t: int
    file: str
    text: str


async def download_url(url: str, folder: Path, with_video: bool) -> str:
    """Downloads into dl/ first so yt-dlp's partial and per-stream files never look like a
    finished source."""
    dl = folder / "dl"
    shutil.rmtree(dl, ignore_errors=True)
    dl.mkdir(parents=True)
    fmt = "bv*[height<=1080]+ba/b[height<=1080]/b" if with_video else "bestaudio/b"
    out = await run(
        [
            "yt-dlp",
            "-q",
            "--no-warnings",
            "--no-playlist",
            "--no-simulate",
            "--print",
            "title",
            "-f",
            fmt,
            *(["--merge-output-format", "mp4"] if with_video else []),
            "-o",
            str(dl / "media.%(ext)s"),
            "--",
            url,
        ],
        "téléchargement",
    )
    names = sorted(p.name for p in dl.iterdir())
    file = next((n for n in names if n.startswith("media.") and not n.endswith(".part")), None)
    if file is None:
        raise RuntimeError("téléchargement : aucun fichier produit")
    os.replace(dl / file, folder / f"source{Path(file).suffix}")
    shutil.rmtree(dl, ignore_errors=True)
    return out.split("\n")[0].strip() or url


async def extract_frames(source: Path, folder: Path) -> list[Frame]:
    """Images where the picture changes (plus the first one), capped by keeping an even sample."""
    frames_dir = folder / "frames"
    shutil.rmtree(frames_dir, ignore_errors=True)
    frames_dir.mkdir(parents=True)
    output = await run(
        [
            "ffmpeg",
            "-hide_banner",
            "-i",
            str(source),
            "-vf",
            "select='eq(n\\,0)+gt(scene\\,0.05)',showinfo,scale='min(1280\\,iw)':-2",
            "-fps_mode",
            "vfr",
            "-q:v",
            "4",
            str(frames_dir / "raw%05d.jpg"),
        ],
        "extraction des images",
    )
    times = [float(t) for t in re.findall(r"pts_time:\s*([\d.]+)", output)]
    raw = sorted(p.name for p in frames_dir.iterdir() if p.name.startswith("raw"))
    frames: list[Frame] = []
    seen: set[int] = set()
    for i, file in enumerate(raw):
        t = int(times[i]) if i < len(times) else 0
        if t in seen:
            (frames_dir / file).unlink()
            continue
        seen.add(t)
        name = f"t{t:05d}.jpg"
        os.replace(frames_dir / file, frames_dir / name)
        frames.append({"t": t, "file": name})
    if len(frames) > MAX_FRAMES:
        keep = {round(i * (len(frames) - 1) / (MAX_FRAMES - 1)) for i in range(MAX_FRAMES)}
        for i, f in enumerate(frames):
            if i not in keep:
                (frames_dir / f["file"]).unlink()
        frames = [f for i, f in enumerate(frames) if i in keep]
    write_atomic(frames_dir / "index.json", json.dumps(frames, separators=(",", ":")))
    return frames


def parse_readings(answer: str, frames: list[Frame]) -> list[Reading]:
    """Parses "[mm:ss] text" answer lines from the vision prompt; EMPTY lines are dropped."""
    by_stamp = {format_stamp(f["t"]): f for f in frames}
    out: list[Reading] = []
    for stamp, text in re.findall(r"^\s*(\[\d+:\d{2}\])\s*(.+)$", answer, re.MULTILINE):
        frame = by_stamp.get(stamp)
        text = text.strip()
        if frame and text and text != "EMPTY":
            out.append({"t": frame["t"], "file": frame["file"], "text": text})
    return out
