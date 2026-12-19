"""Proveedores LLM (demo extractivo y OpenAI-compatible) y catálogo de modelos."""
import json
import re
from typing import Iterator, Protocol

import httpx

GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta/openai"
_SOURCE1 = re.compile(r'<source id="1"[^>]*>\n?(.*?)\n?</source>', re.S)


class ProviderError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code, self.message = code, message


class LLMProvider(Protocol):
    id: str

    def stream(self, messages: list[dict], temperature: float) -> Iterator[str]: ...


class DemoProvider:
    id = "demo"

    def stream(self, messages, temperature):
        user = next((m["content"] for m in reversed(messages) if m["role"] == "user"), "")
        m = _SOURCE1.search(user)
        text = m.group(1)[:300] if m else ""
        yield "Según [1]: "
        yield from re.findall(r"\S+\s*", text)


class OpenAICompatibleProvider:
    def __init__(self, id, base_url, model, api_key=None, timeout=60, transport=None):
        self.id, self.base_url, self.model = id, base_url.rstrip("/"), model
        self.api_key, self.timeout, self.transport = api_key, timeout, transport

    def stream(self, messages, temperature):
        headers = {"Authorization": f"Bearer {self.api_key}"} if self.api_key else {}
        body = {"model": self.model, "temperature": temperature,
                "messages": messages, "stream": True}
        try:
            with httpx.Client(timeout=self.timeout, transport=self.transport) as c:
                with c.stream("POST", f"{self.base_url}/chat/completions",
                              json=body, headers=headers) as r:
                    if r.status_code != 200:
                        raise _http_error(r.status_code, self.model)
                    for line in r.iter_lines():
                        if not line.startswith("data:"):
                            continue
                        data = line[5:].strip()
                        if data == "[DONE]":
                            return
                        try:
                            content = json.loads(data)["choices"][0]["delta"].get("content")
                        except (ValueError, KeyError, IndexError, TypeError):
                            continue
                        if content:
                            yield content
        except (httpx.ConnectError, httpx.TimeoutException, httpx.NetworkError):
            raise ProviderError("provider_unavailable", "Proveedor no disponible") from None


def _http_error(status: int, model: str = "") -> ProviderError:
    if status == 404:
        return ProviderError("model_unavailable", f"El modelo {model} no está disponible para tu API key; revisa GEMINI_MODELS en .env.")
    if status in (401, 403):
        return ProviderError("provider_auth", "Credenciales rechazadas por el proveedor")
    if status == 429:
        return ProviderError("rate_limited", "Límite de peticiones del proveedor alcanzado")
    return ProviderError("internal_error", f"Error del proveedor (HTTP {status})")


def list_models(settings, transport=None) -> list[dict]:
    status = "ready" if settings.gemini_api_key else "needs_api_key"
    models = [{"id": "demo", "provider": "demo",
               "label": "Demo extractivo (sin LLM)", "status": "ready"}]
    models += [{"id": f"gemini:{m}", "provider": "gemini",
                "label": f"{m} (Gemini)", "status": status} for m in settings.gemini_models]
    return models


def get_provider(model_id: str, settings, transport=None) -> LLMProvider:
    entry = next((m for m in list_models(settings) if m["id"] == model_id), None)
    if entry is None or entry["status"] != "ready":
        raise ValueError(f"modelo no disponible: {model_id}")
    if model_id == "demo":
        return DemoProvider()
    return OpenAICompatibleProvider(model_id, GEMINI_BASE, model_id.split(":", 1)[1],
                                    api_key=settings.gemini_api_key, transport=transport,
                                    timeout=settings.llm_timeout_s)
