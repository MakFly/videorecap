#!/usr/bin/env bun
import { copyFileSync, existsSync, readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { loadSettings } from "./config.ts";
import { runDoctor } from "./doctor.ts";
import { makeEngine } from "./engines/index.ts";
import { writeAtomic } from "./files.ts";
import { Queue } from "./jobs/queue.ts";
import { createJob, jobDir, readJob } from "./jobs/store.ts";
import { log } from "./logger.ts";
import { findType } from "./prompts.ts";

const USAGE = `usage :
  videorecap <url|fichier|transcription.txt> [--type <id>] [--images] [--hint <noms>] [--out <fichier.md>]
  videorecap doctor

Écrit le compte rendu Markdown, affiche son chemin en dernière ligne.
Une transcription .txt (lignes « [mm:ss] texte ») saute la transcription.
--hint : noms propres attendus, pour l'orthographe de Whisper.
Types : generique (défaut), reunion, cours, tutoriel, ou un fichier de <données>/types/.`;

function fail(message: string, code = 1): never {
  console.error(message);
  process.exit(code);
}

const { values, positionals } = (() => {
  try {
    return parseArgs({
      allowPositionals: true,
      options: {
        type: { type: "string", default: "generique" },
        images: { type: "boolean", default: false },
        hint: { type: "string", default: "" },
        out: { type: "string" },
        help: { type: "boolean", short: "h", default: false },
      },
    });
  } catch (e) {
    return fail(`${(e as Error).message}\n\n${USAGE}`, 2);
  }
})();

// The CLI prints its own progress; logs only for warnings unless LOG_LEVEL says otherwise.
log.level = process.env.LOG_LEVEL ?? "warn";

const [target] = positionals;
if (values.help) {
  console.log(USAGE);
  process.exit(0);
}
if (!target) fail(USAGE, 2);

if (target === "doctor") {
  const { checks, localModels } = await runDoctor(await loadSettings());
  for (const c of checks) console.log(`${c.ok ? "ok    " : "ERREUR"} ${c.label} : ${c.detail}`);
  if (localModels.length) console.log(`modèles locaux : ${localModels.join(", ")}`);
  process.exit(checks.every((c) => c.ok) ? 0 : 1);
}

if (!findType(values.type)) fail(`type de compte rendu inconnu : ${values.type}`, 2);
const settings = await loadSettings();
try {
  makeEngine(settings, "text");
  if (values.images) makeEngine(settings, "vision");
} catch (e) {
  fail((e as Error).message);
}

const isFile = existsSync(target);
if (!isFile && !/^https?:\/\//i.test(target)) fail(`ni fichier ni URL http(s) : ${target}`, 2);
const ext = /\.([a-z0-9]{1,5})$/i.exec(target)?.[1]?.toLowerCase() ?? "bin";
const transcript = isFile && ext === "txt" ? readFileSync(target, "utf8") : null;
if (transcript !== null && !transcript.trim()) fail(`transcription vide : ${target}`);
const filename = basename(target);

const job = await createJob({
  title: isFile ? filename.replace(/\.[^.]+$/, "") : target,
  source: !isFile
    ? { kind: "url", url: target }
    : transcript !== null
      ? { kind: "transcript", filename }
      : { kind: "file", filename },
  type: values.type,
  images: transcript === null && values.images,
  hint: values.hint.trim().slice(0, 500),
});
if (transcript !== null) await writeAtomic(join(jobDir(job.id), "transcript.txt"), transcript);
else if (isFile) copyFileSync(resolve(target), join(jobDir(job.id), `source.${ext}`));

const queue = new Queue();
let lastLine = "";
const timer = setInterval(async () => {
  const j = await readJob(job.id);
  const line = j?.step
    ? `${j.step}${j.progress !== null ? ` ${Math.round(j.progress * 100)} %` : ""}`
    : "";
  if (line && line !== lastLine) {
    lastLine = line;
    console.error(line);
  }
}, 1000);
await queue.enqueue(job);
await queue.drained();
clearInterval(timer);

const done = await readJob(job.id);
if (done?.status !== "done") fail(`échec (traitement ${job.id}) : ${done?.error ?? "inconnu"}`);
const safe =
  done.title
    .replace(/[\\/:*?"<>|\n\r]+/g, "-")
    .slice(0, 120)
    .trim() || job.id;
const out = resolve(values.out ?? `${safe}.md`);
copyFileSync(join(jobDir(job.id), "report.md"), out);
console.error(`transcription : ${join(jobDir(job.id), "transcript.txt")}`);
console.log(out);
