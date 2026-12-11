import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { loadSettings, saveSettings } from "./config.ts";
import { runDoctor } from "./doctor.ts";
import { makeEngine } from "./engines/index.ts";
import { writeAtomic } from "./files.ts";
import type { Queue } from "./jobs/queue.ts";
import { createJob, deleteJob, jobDir, listJobs, readJob, saveJob, viewJob } from "./jobs/store.ts";
import { findType, listTypes } from "./prompts.ts";

const error = (status: number, message: string) => Response.json({ error: message }, { status });

/** Refuses requests a foreign web page could send to this local server (CSRF, DNS rebinding). */
export function guard(req: Request, port: number): Response | null {
  const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
  if (!hosts.includes(req.headers.get("host") ?? "")) return error(403, "hôte refusé");
  const origin = req.headers.get("origin");
  if (origin && !hosts.some((h) => origin === `http://${h}`)) return error(403, "origine refusée");
  if (req.headers.get("sec-fetch-site") === "cross-site") return error(403, "origine refusée");
  return null;
}

function validUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

/** Checks done before any work starts, so a doomed job is refused at once. */
async function precheck(type: string, images: boolean): Promise<string | null> {
  if (!findType(type)) return `type de compte rendu inconnu : ${type}`;
  const settings = await loadSettings();
  try {
    makeEngine(settings, "text");
    if (images) makeEngine(settings, "vision");
  } catch (e) {
    return (e as Error).message;
  }
  return null;
}

/** Whisper reads at most 224 tokens of initial prompt; 500 characters keeps well within it. */
function parseHint(value: unknown): string {
  return typeof value === "string" ? value.trim().slice(0, 500) : "";
}

function attachment(name: string, ext: string): string {
  const base =
    name
      .replace(/[\\/:*?"<>|\n\r]+/g, "-")
      .slice(0, 120)
      .trim() || "videorecap";
  return `attachment; filename="videorecap${ext}"; filename*=UTF-8''${encodeURIComponent(base + ext)}`;
}

async function createFromRequest(req: Request, url: URL, queue: Queue): Promise<Response> {
  if ((req.headers.get("content-type") ?? "").startsWith("application/json")) {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const source = validUrl(body.url);
    if (!source) return error(400, "URL invalide : http(s) attendu");
    const type = typeof body.type === "string" ? body.type : "generique";
    const images = body.images === true;
    const refused = await precheck(type, images);
    if (refused) return error(400, refused);
    const job = await createJob({
      title: source,
      source: { kind: "url", url: source },
      type,
      images,
      hint: parseHint(body.hint),
    });
    await queue.enqueue(job);
    return Response.json({ id: job.id }, { status: 201 });
  }
  const filename = url.searchParams.get("filename")?.trim();
  if (!filename || !req.body) return error(400, "fichier manquant");
  const type = url.searchParams.get("type") ?? "generique";
  const ext = /\.([a-z0-9]{1,5})$/i.exec(filename)?.[1]?.toLowerCase() ?? "bin";
  const isTranscript = ext === "txt";
  // A transcript has no picture to read.
  const images = !isTranscript && url.searchParams.get("images") === "1";
  const refused = await precheck(type, images);
  if (refused) return error(400, refused);
  const title = filename.replace(/\.[^.]+$/, "");
  if (isTranscript) {
    const text = await req.text();
    if (!text.trim()) return error(400, "transcription vide");
    const job = await createJob({ title, source: { kind: "transcript", filename }, type, images });
    await writeAtomic(join(jobDir(job.id), "transcript.txt"), text);
    await queue.enqueue(job);
    return Response.json({ id: job.id }, { status: 201 });
  }
  const hint = parseHint(url.searchParams.get("hint"));
  const job = await createJob({ title, source: { kind: "file", filename }, type, images, hint });
  await writeAtomic(join(jobDir(job.id), `source.${ext}`), new Response(req.body));
  await queue.enqueue(job);
  return Response.json({ id: job.id }, { status: 201 });
}

export async function handleApi(req: Request, queue: Queue): Promise<Response> {
  const url = new URL(req.url);
  const parts = url.pathname.split("/").filter(Boolean).slice(1); // drop "api"
  const [head, id, sub, file] = parts;
  const method = req.method;

  if (head === "types" && method === "GET")
    return Response.json(listTypes().map(({ id, label }) => ({ id, label })));
  if (head === "settings" && method === "GET") return Response.json(await loadSettings());
  if (head === "settings" && method === "PUT")
    return Response.json(await saveSettings(await req.json().catch(() => ({}))));
  if (head === "doctor" && method === "GET")
    return Response.json(await runDoctor(await loadSettings()));
  if (head !== "jobs") return error(404, "route inconnue");

  if (!id) {
    if (method === "GET") return Response.json((await listJobs()).map(viewJob));
    if (method === "POST") return createFromRequest(req, url, queue);
    return error(405, "méthode refusée");
  }

  const job = await readJob(id);
  if (!job) return error(404, "traitement introuvable");
  const dir = jobDir(id);
  const busy = queue.isBusy(id);

  if (!sub && method === "GET") return Response.json(viewJob(job));
  if (!sub && method === "DELETE") {
    if (busy) return error(409, "traitement en cours : attendre la fin");
    deleteJob(id);
    return new Response(null, { status: 204 });
  }
  if ((sub === "report" || sub === "transcript") && method === "GET") {
    const path = join(dir, sub === "report" ? "report.md" : "transcript.txt");
    if (!existsSync(path)) return error(404, "pas encore produit");
    const headers: Record<string, string> = { "content-type": "text/plain; charset=utf-8" };
    if (url.searchParams.get("download") === "1") {
      headers["content-disposition"] = attachment(
        sub === "report" ? job.title : `${job.title} (transcription)`,
        sub === "report" ? ".md" : ".txt",
      );
    }
    return new Response(Bun.file(path), { headers });
  }
  if (sub === "frames" && method === "GET") {
    if (!file) {
      const path = join(dir, "frames.json");
      return existsSync(path)
        ? new Response(Bun.file(path), { headers: { "content-type": "application/json" } })
        : Response.json([]);
    }
    if (!/^t\d{5}\.jpg$/.test(file) || !existsSync(join(dir, "frames", file)))
      return error(404, "image introuvable");
    return new Response(Bun.file(join(dir, "frames", file)));
  }
  if (sub === "stop" && method === "POST") {
    if (!(await queue.stop(id))) return error(409, "rien à arrêter : le traitement ne tourne pas");
    return Response.json({ id }, { status: 202 });
  }
  if ((sub === "resume" || sub === "redo") && method === "POST") {
    if (busy) return error(409, "traitement déjà en cours ou en attente");
    let next = job;
    if (sub === "redo") {
      const body = (await req.json().catch(() => ({}))) as { type?: unknown };
      const type = typeof body.type === "string" ? body.type : job.type;
      const refused = await precheck(type, false);
      if (refused) return error(400, refused);
      next = { ...job, type };
      await saveJob(next);
      rmSync(join(dir, "report.md"), { force: true });
    }
    await queue.enqueue(next);
    return Response.json({ id }, { status: 202 });
  }
  return error(404, "route inconnue");
}
