import httpx2

from . import EngineError, EngineImage


class LocalEngine:
    """Any OpenAI-compatible server (Ollama, LM Studio, llama.cpp)."""

    def __init__(self, base_url: str, model: str, context_tokens: int) -> None:
        self.base_url = base_url
        self.model = model
        self.context_tokens: int | None = context_tokens
        self.label = f"serveur local {model} ({base_url})"

    async def complete(
        self, system: str, text: str, images: list[EngineImage] | None = None
    ) -> str:
        body = {
            "model": self.model,
            "temperature": 0.2,
            "stream": False,
            "messages": [
                {"role": "system", "content": system},
                {
                    "role": "user",
                    "content": [
                        {"type": "text", "text": text},
                        *(
                            {
                                "type": "image_url",
                                "image_url": {
                                    "url": f"data:{img['media_type']};base64,{img['data']}"
                                },
                            }
                            for img in images or []
                        ),
                    ],
                },
            ],
        }
        try:
            async with httpx2.AsyncClient(timeout=30 * 60) as client:
                res = await client.post(f"{self.base_url}/chat/completions", json=body)
        except httpx2.HTTPError as error:
            raise EngineError(f"{self.label} : injoignable ({error})") from error
        if res.status_code >= 400:
            raise EngineError(f"{self.label} : erreur {res.status_code} : {res.text[:300]}")
        choices = res.json().get("choices") or [{}]
        out = ((choices[0].get("message") or {}).get("content") or "").strip()
        if not out:
            raise EngineError(f"{self.label} : réponse vide")
        return out


async def list_local_models(base_url: str) -> list[str]:
    async with httpx2.AsyncClient(timeout=5) as client:
        res = await client.get(f"{base_url}/models")
    res.raise_for_status()
    return [m["id"] for m in res.json().get("data") or []]
