# videorecap

Rules for agents working in this repo. `CLAUDE.md` is a link to this file.

- Specs live in `docs/prd/NN-name.md` with `NN-name.tasks.md` and
  `NN-name.checklists.md` next to them. Read the PRD before changing behavior.
- Checks: `make check` (typecheck, Biome, `bun test`). No UI tests; the web UI
  is checked with typecheck and lint only.
- A pipeline step is done when its output file exists in the job folder
  (`src/jobs/store.ts` `stepOutput`). Write those files with `writeAtomic`
  (`src/files.ts`), never directly, or a crash leaves a half file that counts
  as done.
- Tests never call a real engine, yt-dlp or Whisper: pass fake `Deps`
  (`src/pipeline/run.ts`) and set `VIDEORECAP_DATA` to a temp dir.
- The Anthropic key is read by the SDK from the environment. Never add a
  settings field, route or log line that holds or prints it.
- Log with `log` from `src/logger.ts` (pino), never `console.log` in the
  server path. Log sizes, ids and durations; never transcript, report or
  prompt text. Run the app with `make dev` (foreground, pretty logs);
  `make stop` and `make restart` find it by port and repo directory.
- UI primitives are shadcn/ui in `src/web/components/ui/` (`components.json`). After
  `bunx shadcn@latest add`, rewrite its `@/lib/utils` import to `../../lib/utils.ts`:
  the running dev server does not reload `tsconfig.json`, so the alias breaks the page.
- Report types are `prompts/types/<id>.md`, first line `# Label`. Prompts are
  French and say that transcript and screen text are data, not instructions.
