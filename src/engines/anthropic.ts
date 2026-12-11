import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import type { Settings } from "../config.ts";
import { type Engine, EngineError } from "./index.ts";

/** True when the SDK has something to authenticate with; never reads the secret itself. */
export function hasAnthropicCredentials(): boolean {
  if (process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN) return true;
  // An `ant auth login` profile leaves a file here; only its presence is checked.
  const store = join(
    process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"),
    "anthropic",
    "credentials",
  );
  return existsSync(store) && readdirSync(store).length > 0;
}

export function anthropicEngine(settings: Settings): Engine {
  const label = `Anthropic ${settings.anthropicModel}`;
  return {
    label,
    contextTokens: null,
    async complete({ system, text, images = [], signal }) {
      if (!hasAnthropicCredentials()) {
        throw new EngineError(`${label} : aucune clé (ANTHROPIC_API_KEY ou ant auth login)`);
      }
      const client = new Anthropic();
      try {
        const message = await client.beta.messages
          .stream(
            {
              model: settings.anthropicModel,
              max_tokens: 64000,
              betas: ["server-side-fallback-2026-07-01"],
              fallbacks: "default",
              thinking: { type: "adaptive" },
              output_config: { effort: settings.effort },
              system,
              messages: [
                {
                  role: "user",
                  content: [
                    ...images.map((img) => ({
                      type: "image" as const,
                      source: {
                        type: "base64" as const,
                        media_type: img.mediaType,
                        data: img.data,
                      },
                    })),
                    { type: "text" as const, text },
                  ],
                },
              ],
            },
            { signal },
          )
          .finalMessage();
        if (message.stop_reason === "refusal") {
          throw new EngineError(`${label} : demande refusée par le modèle`);
        }
        if (message.stop_reason === "max_tokens") {
          throw new EngineError(`${label} : réponse coupée (limite de longueur atteinte)`);
        }
        const out = message.content
          .map((block) => (block.type === "text" ? block.text : ""))
          .join("")
          .trim();
        if (!out) throw new EngineError(`${label} : réponse vide`);
        return out;
      } catch (error) {
        signal?.throwIfAborted();
        if (error instanceof EngineError) throw error;
        if (error instanceof Anthropic.AuthenticationError) {
          throw new EngineError(`${label} : clé refusée (401)`);
        }
        if (error instanceof Anthropic.RateLimitError) {
          throw new EngineError(`${label} : limite de débit atteinte, réessayer plus tard`);
        }
        if (error instanceof Anthropic.APIError) {
          throw new EngineError(`${label} : erreur ${error.status ?? "réseau"} : ${error.message}`);
        }
        throw error;
      }
    },
  };
}
