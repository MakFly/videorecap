/** Shapes of the Python API's JSON (apps/api/src/videorecap). Keep both sides in step. */
export interface Settings {
  engine: "anthropic" | "local" | "claude-code";
  anthropicModel: string;
  effort: "low" | "medium" | "high";
  localUrl: string;
  localModel: string;
  localVisionModel: string;
  localContextTokens: number;
  whisperModel: string;
  language: string;
}

export interface Check {
  id: string;
  label: string;
  ok: boolean;
  detail: string;
}

export type StepName = "source" | "transcript" | "frames" | "vision" | "text" | "report";

export interface JobView {
  id: string;
  createdAt: string;
  title: string;
  source:
    | { kind: "url"; url: string }
    | { kind: "file"; filename: string }
    | { kind: "transcript"; filename: string }
    | { kind: "page"; url: string }
    | { kind: "text"; filename: string };
  /** Report type of a video; for an article, the id of its action. */
  type: string;
  images: boolean;
  hint?: string;
  status: "queued" | "running" | "done" | "failed" | "interrupted" | "stopped";
  step: StepName | null;
  progress: number | null;
  error: string | null;
  device: string | null;
  language: string | null;
  /** Language an article action writes in; absent on videos. */
  targetLanguage?: string;
  steps: { name: StepName; state: "pending" | "running" | "done" | "failed" }[];
  /** Actions whose result exists, for an article; empty for a video. */
  outputs: string[];
  sizeBytes: number;
}

export const isArticle = (job: JobView) => job.source.kind === "page" || job.source.kind === "text";
export interface ReportTypeView {
  id: string;
  label: string;
}
export interface Reading {
  t: number;
  file: string;
  text: string;
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init);
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? `erreur ${res.status}`);
  }
  const type = res.headers.get("content-type") ?? "";
  return (type.includes("json") ? res.json() : res.text()) as Promise<T>;
}

export const api = {
  jobs: (signal?: AbortSignal) => call<JobView[]>("/api/jobs", { signal }),
  types: () => call<ReportTypeView[]>("/api/types"),
  actions: () => call<ReportTypeView[]>("/api/actions"),
  /** report, transcript, article, or outputs/<action>. */
  text: (id: string, kind: string) => call<string>(`/api/jobs/${id}/${kind}`),
  frames: (id: string) => call<Reading[]>(`/api/jobs/${id}/frames`),
  createUrl: (url: string, type: string, images: boolean, hint: string) =>
    call<{ id: string }>("/api/jobs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url, type, images, hint }),
    }),
  createFile: (file: File, type: string, images: boolean, hint: string) =>
    call<{ id: string }>(
      `/api/jobs?${new URLSearchParams({ filename: file.name, type, images: images ? "1" : "0", hint })}`,
      { method: "POST", body: file },
    ),
  createArticleUrl: (url: string, action: string, targetLanguage: string) =>
    call<{ id: string }>("/api/jobs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "article", url, action, targetLanguage }),
    }),
  createArticleText: (text: string, action: string, targetLanguage: string) =>
    call<{ id: string }>("/api/jobs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "article", text, action, targetLanguage }),
    }),
  createArticleFile: (file: File, action: string, targetLanguage: string) =>
    call<{ id: string }>(
      `/api/jobs?${new URLSearchParams({ filename: file.name, kind: "article", action, targetLanguage })}`,
      { method: "POST", body: file },
    ),
  resume: (id: string) => call<{ id: string }>(`/api/jobs/${id}/resume`, { method: "POST" }),
  redo: (id: string, type: string) =>
    call<{ id: string }>(`/api/jobs/${id}/redo`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ type }),
    }),
  stop: (id: string) => call<{ id: string }>(`/api/jobs/${id}/stop`, { method: "POST" }),
  remove: (id: string) => call<string>(`/api/jobs/${id}`, { method: "DELETE" }),
  settings: () => call<Settings>("/api/settings"),
  saveSettings: (s: Settings) =>
    call<Settings>("/api/settings", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(s),
    }),
  doctor: () => call<{ checks: Check[]; localModels: string[] }>("/api/doctor"),
};

export const STEP_LABELS: Record<string, string> = {
  source: "Source",
  transcript: "Transcription",
  frames: "Images",
  vision: "Lecture écran",
  text: "Extraction",
  report: "Rédaction",
};

export const STATUS_LABELS: Record<string, string> = {
  queued: "En attente",
  running: "En cours",
  done: "Prêt",
  failed: "Échec",
  interrupted: "Interrompu",
  stopped: "Arrêté",
};

export function formatBytes(n: number): string {
  if (n < 1024 ** 2) return `${Math.max(1, Math.round(n / 1024))} Ko`;
  if (n < 1024 ** 3) return `${Math.round(n / 1024 ** 2)} Mo`;
  return `${(n / 1024 ** 3).toFixed(1).replace(".", ",")} Go`;
}

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });
}
