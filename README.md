<p align="center"><img src="assets/logo.png" alt="videorecap logo" width="128"></p>

# videorecap

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![CI: none yet](https://img.shields.io/badge/CI-none%20yet-lightgrey.svg)
![Bun 1.4](https://img.shields.io/badge/bun-1.4-black.svg)
![Python 3.13](https://img.shields.io/badge/python-3.13-blue.svg)

> [!NOTE]
> Status: first version (0.1.0). Checked locally with `make check` (49 API tests), a full report of a 54-minute
> talk and a full translation of a 64,000-character article with the Anthropic API, and the web UI in a browser
> (desktop and 375 px). No CI runs on this repo.

videorecap turns a recorded talk, lecture, meeting or tutorial into a written report, and translates, simplifies
or explains an article. You drop a video file or
paste a URL in a local web page. The app transcribes it on your machine with
[faster-whisper](https://github.com/SYSTRAN/faster-whisper) (on your NVIDIA GPU when there is one, on the CPU
otherwise). It can also read the slides and code shown on screen. Then Claude, or a model served on your own
machine, writes a Markdown report in the shape you picked. Every `[mm:ss]` timestamp in the report points to a
real line of the transcript.

## Contents

- [What you get](#what-you-get)
- [Requirements](#requirements)
- [Install](#install)
- [Quick start](#quick-start)
- [Command line](#command-line)
- [Report types](#report-types)
- [Articles](#articles)
- [Engines](#engines)
- [Where files go](#where-files-go)
- [Update](#update)
- [Uninstall](#uninstall)
- [Known limits](#known-limits)
- [Development](#development)
- [License](#license)

## What you get

| Step | What happens | Runs on |
|---|---|---|
| Source | yt-dlp downloads the URL, or the dropped file is stored | your machine |
| Transcription | faster-whisper, `large-v3` on GPU, `small` on CPU | your machine |
| Images (option) | ffmpeg keeps the frames where the picture changes, 60 at most | your machine |
| Screen reading (option) | the engine reads the text on those frames | the engine |
| Report | the engine writes the report from the transcript and screen readings | the engine |

Jobs run one at a time in arrival order. Each step writes its own file, so a job that failed or was stopped
resumes at the first unfinished step: the transcription is never redone to rewrite a report.

## Requirements

| Tool | Why | Check |
|---|---|---|
| [Bun](https://bun.sh) 1.4 or later | UI server | `bun --version` |
| [uv](https://docs.astral.sh/uv/) | Python 3.13 environment for the API, the CLI and faster-whisper | `uv --version` |
| ffmpeg | audio decoding, frame extraction | `ffmpeg -version` |
| yt-dlp | URL downloads (not needed for files) | `yt-dlp --version` |
| NVIDIA driver (optional) | GPU transcription | `nvidia-smi` |
| An Anthropic API key, Claude Code, or a local server | writing the report | see [Engines](#engines) |

## Install

```sh
git clone <this repo> videorecap
cd videorecap
make install      # bun install + uv sync of apps/api
make doctor       # says what is found and what is missing
```

`uv sync` creates `apps/api/.venv/` with the API and faster-whisper. When `nvidia-smi` works it also installs
cuBLAS 12 and cuDNN 9, which faster-whisper needs on the GPU and does not bring itself. Whisper models download on
first use into `~/.cache/huggingface`.

## Quick start

```sh
echo 'ANTHROPIC_API_KEY=...' > .env   # loaded by uv into the API, ignored by git; or: ant auth login
make dev                              # http://127.0.0.1:4317, logs in this terminal, Ctrl-C stops
```

| Target | What it does |
|---|---|
| `make install` | `bun install` and the Python environment of the API |
| `make dev` | runs the API and the UI in the foreground, reloads on save, prints colored logs |
| `make api`, `make web` | runs one of the two alone |
| `make stop` | stops what this repo started on both ports, from any terminal |
| `make restart` | `make stop`, then `make dev` |

`PORT=4400 make dev` changes the UI port and `API_PORT=4400` the API port (pass the same values to `make stop`). `LOG_LEVEL=debug make dev` also logs
the UI's polling requests and skipped steps. Logs give each job's steps, durations, engine calls (sizes and
duration, never content) and failures; they never contain the API key.

Open <http://127.0.0.1:4317>, drop one or more videos or paste URLs (one per line), pick a report type and start.
A dropped `.txt` transcript (`[mm:ss] text` lines) skips the transcription. **Expected proper names** gives Whisper
the names it should spell right.
The queue on the left shows each job's step and progress. **Stop** on a running or waiting job kills its
download, transcription or engine call; **Resume** restarts it at the first unfinished step. Open a finished job to read the report, follow its
timestamps into the transcript, and download the `.md` or the `.txt` transcript. **Export as PDF** opens the
browser's print window with a print layout (the report alone, dark text on white, diagram and tables included):
pick "Save as PDF"; the file is named after the video title. **Settings** shows what the
machine has and lets you switch engine and models. The UI is in English; the **Language** switch at the bottom of
the sidebar turns it to French and the browser keeps the choice.

## Command line

```sh
alias videorecap="uv run --project $PWD/apps/api --env-file $PWD/.env videorecap"
videorecap talk.mp4 --type cours                  # writes ./talk.md
videorecap "https://www.youtube.com/watch?v=..." --type tutoriel --images --out notes.md
videorecap talk.mp4 --hint "Kévin, Bun, faster-whisper"   # proper nouns for Whisper
videorecap talk.txt                                # an existing transcript: report only
videorecap doctor
```

Without a `.env` (an `ant auth login` profile), leave out `--env-file`. Progress goes to stderr, the report path is the last line of stdout. Exit codes: 0 done, 1 a step failed, 2 bad
usage. The job stays in the queue, so the web UI can resume it.

## Report types

| Id | Label | Sections |
|---|---|---|
| `generique` | Générique | summary, key points, timeline, figures, tools and names, actions, open questions |
| `reunion` | Réunion | summary, participants, topics, decisions, action table, open items |
| `cours` | Cours ou conférence | summary, key notions, outline, examples, references, review questions |
| `tutoriel` | Tutoriel | goal, prerequisites, steps with exact commands, pitfalls, expected result, resources |

Every report also gets a **Schéma** section after its first section: a Mermaid diagram the engine picks for the
subject (flowchart for an architecture or a process, sequence for exchanges, mind map for a lecture, timeline for
a dated story), drawn in the app. If the engine writes a diagram Mermaid cannot read, the app shows its code
instead.

Each type is a Markdown file in [`prompts/types/`](prompts/types/), written in English; its first line `# Label`
names it (in French, the UI shows French names for the built-in ones). Add your own in `<data>/types/<id>.md` (same format; same
id overrides a built-in one). Reports are written in the user's language by default: French for a French browser (or
system locale, from the command line), English otherwise. Set another one in **Settings > Output language**.

## Articles

**New report > Article** takes an article URL (one per line), pasted text, or `.md`/`.txt` files, an action and the
language of the result (empty: the user's language, as for videos).

| Action | What you get |
|---|---|
| Traduire | the whole article, block by block, in the chosen language; code blocks stay as they are |
| Dégrossir | a short, plain version (about a quarter of the length) with its key points |
| Mieux expliquer | a teaching version: prerequisites, step by step, glossary, points to remember, limits |

The app downloads the page (20 MB at most), keeps its main text with
[trafilatura](https://github.com/adbar/trafilatura) in `article.md`, then runs the action. Dégrossir and Mieux
expliquer cite the original's blocks, shown as `#n` (`[§n]` in the .md); a click opens the **Original** tab on that block. On a finished
article, pick another action and **Lancer cette action**: the page is not downloaded again and earlier results
stay. A long translation runs in chunks of about 20,000 characters, each kept on disk, so a stopped job resumes
where it was. A paywalled or JavaScript-only page gives no text: paste the text instead. Actions are files in
[`prompts/actions/`](prompts/actions/).

## Engines

| Engine | Setting | What leaves the machine | Notes |
|---|---|---|---|
| Anthropic API (default) | model `claude-opus-5-5`, effort low, medium or high | transcript, kept frames, title | key from `ANTHROPIC_API_KEY` or `ant auth login`, never stored by the app |
| Claude Code | same model and effort as the API | transcript, kept frames, title | runs `claude -p` with your Claude Code login, no tools, no user settings, no saved session, from an empty folder |
| Local server | URL, text model, vision model, context size | nothing | any OpenAI-compatible `/v1` server: Ollama, LM Studio, llama.cpp, vLLM |

With a local server the app splits a transcript that does not fit the context size into chunks, writes notes for
each, then writes the report from the notes. Ollama ignores the context size sent on its OpenAI route: set it on the
server (`OLLAMA_CONTEXT_LENGTH=64000 ollama serve`) and enter the same value in Settings.

## Where files go

| Path | Content |
|---|---|
| `<data>/jobs/<id>/` | video: `job.json`, `source.*`, `transcript.txt`, `frames/`, `frames.json`, `notes/`, `report.md`; article: `job.json`, `source.html`, `article.md`, `outputs/<action>.md` |
| `<data>/settings.json` | engine and model settings (no key) |
| `<data>/types/` | your own report types |

`<data>` is `VIDEORECAP_DATA`, else `$XDG_DATA_HOME/videorecap`, else `~/.local/share/videorecap`. Delete a job
from the UI to free its disk space; the size is shown on each job.

## Update

```sh
git pull
make install
```

## Uninstall

```sh
rm -rf ~/.local/share/videorecap   # jobs, settings and your types
rm -rf videorecap                  # the clone, with apps/api/.venv/ and node_modules/
```

Whisper models stay in `~/.cache/huggingface/hub/models--Systran--faster-whisper-*`; delete them if no other tool
uses them.

## Known limits

- One job at a time: a batch of ten long videos runs one after the other.
- No speaker separation: faster-whisper does not provide it.
- Screen reading needs an engine that accepts images; with a local server, set a vision model.
- The UI server and the API listen on 127.0.0.1 only and reject requests from other origins. There are no accounts.
- Markdown export only (no Word or PDF).

## Development

```sh
make check       # tsc and pyright, Biome and ruff, pytest
```

| Path | What |
|---|---|
| `apps/api/` | Python API (FastAPI): routes, job queue, pipeline, engines, CLI, Whisper worker, tests |
| `apps/web/` | React UI and `server.ts`, the Bun server that serves it and forwards `/api/*` to the API |
| `prompts/` | report prompts and types, read by the API |

The browser only talks to the UI server (port 4317); the API (port 4318) also checks the Host and Origin headers
itself. JSON keys stay camelCase on both sides; the UI's copies of the API types are in `apps/web/src/api.ts`.

Agent rules: [`AGENTS.md`](AGENTS.md).

## License

[MIT](LICENSE)
