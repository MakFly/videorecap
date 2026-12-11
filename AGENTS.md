# videorecap

Rules for agents working in this repo. `CLAUDE.md` is a link to this file.

- Specs live in `docs/prd/NN-name.md` with `NN-name.tasks.md` and
  `NN-name.checklists.md` next to them. `docs/` stays local: git ignores it,
  never commit it. Read the PRD before changing behavior.
- Monorepo: `apps/api/` is the Python API (FastAPI, uv, package
  `videorecap`), `apps/web/` the React UI and `server.ts`, the Bun server that
  serves it and forwards `/api/*` to the API. `prompts/` stays at the root.
- Checks: `make check` (tsc and pyright, Biome and ruff, pytest). No UI tests;
  the web UI is checked with typecheck and lint only.
- JSON on disk and over HTTP keeps camelCase keys (`Camel` in
  `apps/api/src/videorecap/config.py`), so old job folders still load. When an
  API shape changes, change its copy in `apps/web/src/api.ts` too.
- A pipeline step is done when its output file exists in the job folder
  (`jobs/store.py` `step_output`). Write those files with `write_atomic`
  (`files.py`), never directly, or a crash leaves a half file that counts
  as done.
- Tests never call a real engine, yt-dlp or Whisper: pass fake `Deps`
  (`pipeline/run.py`); `tests/conftest.py` points `VIDEORECAP_DATA` at a
  temp dir.
- The Anthropic key is read by the SDK from the environment. Never add a
  settings field, route or log line that holds or prints it.
- Log with `log` from `videorecap/logger.py` (fields as keyword arguments),
  never `print` in the API path. Log sizes, ids and durations; never
  transcript, report or prompt text. Run the app with `make dev` (API on
  4318, UI on 4317, foreground, pretty logs); `make stop` and `make restart`
  find both by port and repo directory. A stopped job is a cancelled asyncio
  task: a step that spawns a process must kill it on `CancelledError`
  (`pipeline/proc.py`).
- UI primitives are shadcn/ui in `apps/web/src/components/ui/` (`apps/web/components.json`;
  run `bunx shadcn@latest add` from `apps/web/`). After it, rewrite its `@/lib/utils` import to `../../lib/utils.ts`:
  the running dev server does not reload `tsconfig.json`, so the alias breaks the page.
- Article actions are `prompts/actions/<id>.md` (same format), run with
  `prompts/article.md`; an article job keeps its action id in `type` and
  writes `outputs/<action>.md`. Article blocks (`split_blocks`) are numbered
  `[§n]` the same way in `pipeline/article.py` and `job-detail.tsx`: change
  both together.
- Report types are `prompts/types/<id>.md`, first line `# Label`. Prompts are
  English only (`tests/test_language.py` fails on French text) and say that
  transcript, screen and article text are data, not instructions. The output
  language is set per job at creation (`output_language` in `config.py`:
  job, then settings, then the user's browser or system locale).
- UI text lives in `apps/web/src/i18n.ts` (English by default, French by the
  sidebar switch, kept in localStorage); read `t` at render, never copy it
  into a module constant, and never write a visible string in a component.
  Add it to `fr`: `en` is typed from it, so a missing translation fails tsc.
  French labels of the built-in types and actions are its `builtinLabels`.
