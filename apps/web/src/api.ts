import type { Settings } from "../config.ts";
import type { Check } from "../doctor.ts";
import type { JobView } from "../jobs/store.ts";

export type { Check, JobView, Settings };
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
  text: (id: string, kind: "report" | "transcript") => call<string>(`/api/jobs/${id}/${kind}`),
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
