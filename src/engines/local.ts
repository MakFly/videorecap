import { type Engine, EngineError } from "./index.ts";

interface ChatResponse {
  choices?: { message?: { content?: string | null } }[];
}

export function localEngine(baseUrl: string, model: string, contextTokens: number): Engine {
  const label = `serveur local ${model} (${baseUrl})`;
  return {
    label,
    contextTokens,
    async complete({ system, text, images = [], signal }) {
      let res: Response;
      try {
        res = await fetch(`${baseUrl}/chat/completions`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          signal: AbortSignal.any([
            AbortSignal.timeout(30 * 60 * 1000),
            ...(signal ? [signal] : []),
          ]),
          body: JSON.stringify({
            model,
            temperature: 0.2,
            stream: false,
            messages: [
              { role: "system", content: system },
              {
                role: "user",
                content: [
                  { type: "text", text },
                  ...images.map((img) => ({
                    type: "image_url",
                    image_url: { url: `data:${img.mediaType};base64,${img.data}` },
                  })),
                ],
              },
            ],
          }),
        });
      } catch (error) {
        signal?.throwIfAborted();
        throw new EngineError(`${label} : injoignable (${(error as Error).message})`);
      }
      if (!res.ok) {
        throw new EngineError(
          `${label} : erreur ${res.status} : ${(await res.text()).slice(0, 300)}`,
        );
      }
      const body = (await res.json()) as ChatResponse;
      const out = body.choices?.[0]?.message?.content?.trim();
      if (!out) throw new EngineError(`${label} : réponse vide`);
      return out;
    },
  };
}

export async function listLocalModels(baseUrl: string): Promise<string[]> {
  const res = await fetch(`${baseUrl}/models`, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`erreur ${res.status}`);
  const body = (await res.json()) as { data?: { id: string }[] };
  return (body.data ?? []).map((m) => m.id);
}
