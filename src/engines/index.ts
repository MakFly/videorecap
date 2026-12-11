import type { Settings } from "../config.ts";
import { anthropicEngine } from "./anthropic.ts";
import { claudeCodeEngine } from "./claude-code.ts";
import { localEngine } from "./local.ts";

export interface EngineImage {
  mediaType: "image/jpeg";
  /** Base64, no data: prefix. */
  data: string;
}

export interface CompleteInput {
  system: string;
  text: string;
  images?: EngineImage[];
  /** Aborts the request when the user stops the job. */
  signal?: AbortSignal;
}

export interface Engine {
  /** Shown in errors and in the job view, e.g. "Anthropic claude-opus-5-5". */
  label: string;
  /** Token budget of one request; null means the whole transcript fits. */
  contextTokens: number | null;
  complete(input: CompleteInput): Promise<string>;
}

export class EngineError extends Error {}

export function makeEngine(settings: Settings, purpose: "text" | "vision" = "text"): Engine {
  if (settings.engine === "anthropic") return anthropicEngine(settings);
  if (settings.engine === "claude-code") return claudeCodeEngine(settings);
  const model = purpose === "vision" ? settings.localVisionModel : settings.localModel;
  if (!model) {
    throw new EngineError(
      purpose === "vision" ? "aucun modèle de vision réglé" : "aucun modèle local réglé",
    );
  }
  return localEngine(settings.localUrl, model, settings.localContextTokens);
}
