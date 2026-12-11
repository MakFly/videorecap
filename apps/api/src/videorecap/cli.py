"""videorecap <url|fichier|transcription.txt> [--type <id>] [--images] [--hint <noms>] [--out <f.md>]"""

import argparse
import asyncio
import os
import re
import shutil
import sys
from pathlib import Path
from typing import NoReturn

from .config import load_settings, output_language
from .doctor import run_doctor
from .engines import make_engine
from .files import write_atomic
from .jobs.queue import Queue
from .jobs.store import FileSource, TranscriptSource, UrlSource, create_job, job_dir, read_job
from .logger import log
from .prompts import find_type

USAGE = """usage :
  videorecap <url|fichier|transcription.txt> [--type <id>] [--images] [--hint <noms>] [--out <fichier.md>]
  videorecap doctor

Écrit le compte rendu Markdown, affiche son chemin en dernière ligne.
Une transcription .txt (lignes « [mm:ss] texte ») saute la transcription.
--hint : noms propres attendus, pour l'orthographe de Whisper.
Types : generique (défaut), reunion, cours, tutoriel, ou un fichier de <données>/types/."""


def fail(message: str, code: int = 1) -> NoReturn:
    print(message, file=sys.stderr)
    sys.exit(code)


class _Parser(argparse.ArgumentParser):
    def error(self, message: str) -> NoReturn:
        fail(f"{message}\n\n{USAGE}", 2)


async def _doctor() -> int:
    result = await run_doctor(load_settings())
    for c in result["checks"]:
        print(f"{'ok    ' if c['ok'] else 'ERREUR'} {c['label']} : {c['detail']}")
    if result["localModels"]:
        print(f"modèles locaux : {', '.join(result['localModels'])}")
    return 0 if all(c["ok"] for c in result["checks"]) else 1


async def _run(target: str, type_id: str, images: bool, hint: str, out: str | None) -> None:
    if find_type(type_id) is None:
        fail(f"type de compte rendu inconnu : {type_id}", 2)
    settings = load_settings()
    try:
        make_engine(settings, "text")
        if images:
            make_engine(settings, "vision")
    except Exception as e:
        fail(str(e))

    path = Path(target)
    is_file = path.exists()
    if not is_file and not re.match(r"https?://", target, re.IGNORECASE):
        fail(f"ni fichier ni URL http(s) : {target}", 2)
    ext_match = re.search(r"\.([a-z0-9]{1,5})$", target, re.IGNORECASE)
    ext = ext_match.group(1).lower() if ext_match else "bin"
    transcript = path.read_text("utf-8") if is_file and ext == "txt" else None
    if transcript is not None and not transcript.strip():
        fail(f"transcription vide : {target}")

    if not is_file:
        source = UrlSource(url=target)
    elif transcript is not None:
        source = TranscriptSource(filename=path.name)
    else:
        source = FileSource(filename=path.name)
    job = create_job(
        title=re.sub(r"\.[^.]+$", "", path.name) if is_file else target,
        source=source,
        type=type_id,
        images=transcript is None and images,
        hint=hint.strip()[:500],
        target_language=output_language(None, settings),
    )
    if transcript is not None:
        write_atomic(job_dir(job.id) / "transcript.txt", transcript)
    elif is_file:
        shutil.copyfile(path.resolve(), job_dir(job.id) / f"source.{ext}")

    queue = Queue()
    queue.enqueue(job)

    async def progress() -> None:
        last = ""
        while True:
            await asyncio.sleep(1)
            j = read_job(job.id)
            line = ""
            if j and j.step:
                line = j.step + (f" {round(j.progress * 100)} %" if j.progress is not None else "")
            if line and line != last:
                last = line
                print(line, file=sys.stderr)

    ticker = asyncio.create_task(progress())
    await queue.drained()
    ticker.cancel()

    done = read_job(job.id)
    if done is None or done.status != "done":
        fail(f"échec (traitement {job.id}) : {(done and done.error) or 'inconnu'}")
    safe = re.sub(r'[\\/:*?"<>|\n\r]+', "-", done.title)[:120].strip() or job.id
    dest = Path(out or f"{safe}.md").resolve()
    shutil.copyfile(job_dir(job.id) / "report.md", dest)
    print(f"transcription : {job_dir(job.id) / 'transcript.txt'}", file=sys.stderr)
    print(dest)


def main() -> None:
    parser = _Parser(prog="videorecap", add_help=False)
    parser.add_argument("target", nargs="?")
    parser.add_argument("--type", default="generique")
    parser.add_argument("--images", action="store_true")
    parser.add_argument("--hint", default="")
    parser.add_argument("--out")
    parser.add_argument("-h", "--help", action="store_true")
    args = parser.parse_args()
    if args.help:
        print(USAGE)
        return
    if not args.target:
        fail(USAGE, 2)
    # The CLI prints its own progress; logs only for warnings unless LOG_LEVEL says otherwise.
    log.set_level(os.environ.get("LOG_LEVEL", "warn"))
    if args.target == "doctor":
        sys.exit(asyncio.run(_doctor()))
    asyncio.run(_run(args.target, args.type, args.images, args.hint, args.out))
