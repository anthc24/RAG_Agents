"""T19: proveedores LLM y catálogo (sin red: httpx.MockTransport)."""
import json

import httpx
import pytest

from app.llm import (DemoProvider, LLMProvider, OpenAICompatibleProvider,
                     ProviderError, get_provider, list_models)
from app.retrieval import build_messages

KEY = "SECRET-KEY-123"
GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta/openai"


def _settings(monkeypatch, key="", models=None):
    from app import config
    monkeypatch.setenv("GEMINI_API_KEY", key)
    if models is None:
        monkeypatch.delenv("GEMINI_MODELS", raising=False)
    else:
        monkeypatch.setenv("GEMINI_MODELS", models)
    if hasattr(config.get_settings, "cache_clear"):
        config.get_settings.cache_clear()
    return config.get_settings()


def _hit(rank, text):
    return {"rank": rank, "id": f"d:{rank}", "doc_id": "d", "filename": "a.txt",
            "chunk_index": rank, "page": None, "page_end": None,
            "start": 0, "end": len(text), "score": 0.5, "text": text}


def _sse(*payloads, done=True):
    lines = [f"data: {p if isinstance(p, str) else json.dumps(p)}\n\n" for p in payloads]
    if done:
        lines.append("data: [DONE]\n\n")
    return "".join(lines).encode()


def _delta(content=None, **extra):
    d = {} if content is None else {"content": content}
    d.update(extra)
    return {"choices": [{"delta": d}]}


def _provider(handler, api_key=None, timeout=60):
    return OpenAICompatibleProvider("x", "http://llm.test/v1", "m1", api_key=api_key,
                                    timeout=timeout, transport=httpx.MockTransport(handler))


MSGS = [{"role": "system", "content": "s"}, {"role": "user", "content": "u"}]


def _boom(request):
    raise AssertionError("no debe haber llamadas de red")


# --- Criterio 1: DemoProvider ---------------------------------------------

@pytest.mark.unit
def test_demo_extractivo_determinista_por_palabra():
    text = "El gato duerme en el sofa de la sala"
    msgs = build_messages("¿Qué hace el gato?", [_hit(1, text), _hit(2, "otro texto")])
    p = DemoProvider()
    assert p.id == "demo"
    a, b = list(p.stream(msgs, 0.2)), list(p.stream(msgs, 0.9))
    assert a == b
    assert "".join(a) == "Según [1]: " + text
    assert len(a) >= len(text.split())


@pytest.mark.unit
def test_demo_trunca_a_300_caracteres_del_source_1():
    text = "palabra " * 100
    msgs = build_messages("q", [_hit(1, text), _hit(2, "SEGUNDA")])
    out = "".join(DemoProvider().stream(msgs, 0.2))
    assert out.startswith("Según [1]: ")
    body = out[len("Según [1]: "):]
    assert 0 < len(body) <= 300
    assert "SEGUNDA" not in out


# --- Criterio 2: OpenAICompatibleProvider ---------------------------------

@pytest.mark.unit
def test_openai_envia_payload_y_concatena_hasta_done():
    seen = {}

    def handler(request):
        seen["url"] = str(request.url)
        seen["body"] = json.loads(request.content)
        seen["headers"] = request.headers
        return httpx.Response(200, content=_sse(
            _delta("Hola"), _delta(" mundo"), "[DONE]", _delta("NO LLEGA"), done=False))

    out = list(_provider(handler).stream(MSGS, 0.7))
    assert "".join(out) == "Hola mundo"
    assert seen["url"] == "http://llm.test/v1/chat/completions"
    assert seen["body"]["stream"] is True
    assert seen["body"]["model"] == "m1"
    assert seen["body"]["temperature"] == 0.7
    assert seen["body"]["messages"] == MSGS


@pytest.mark.unit
def test_openai_ignora_deltas_sin_content():
    def handler(request):
        return httpx.Response(200, content=_sse(
            _delta(role="assistant"), _delta("A"), _delta(), {"choices": [{"delta": {}}]},
            _delta("B")))

    assert "".join(_provider(handler).stream(MSGS, 0.2)) == "AB"


@pytest.mark.unit
def test_openai_authorization_solo_con_api_key():
    heads = []

    def handler(request):
        heads.append(request.headers.get("authorization"))
        return httpx.Response(200, content=_sse(_delta("x")))

    list(_provider(handler).stream(MSGS, 0.2))
    list(_provider(handler, api_key=KEY).stream(MSGS, 0.2))
    assert heads == [None, f"Bearer {KEY}"]


# --- Criterio 3: mapeo de errores ------------------------------------------

def _raise_connect(request):
    raise httpx.ConnectError("boom", request=request)


def _raise_timeout(request):
    raise httpx.ReadTimeout("slow", request=request)


@pytest.mark.unit
@pytest.mark.parametrize("status,code", [
    (401, "provider_auth"), (403, "provider_auth"), (429, "rate_limited"),
    (500, "internal_error"), (404, "model_unavailable"),
])
def test_errores_http_mapeados_sin_filtrar_key_ni_cuerpo(status, code):
    body = "CUERPO-SENSIBLE-xyz"

    def handler(request):
        return httpx.Response(status, text=f"{body} {KEY}")

    with pytest.raises(ProviderError) as ei:
        list(_provider(handler, api_key=KEY).stream(MSGS, 0.2))
    assert ei.value.code == code
    assert ei.value.message
    assert KEY not in ei.value.message and body not in ei.value.message
    assert KEY not in str(ei.value) and body not in str(ei.value)


@pytest.mark.unit
def test_404_model_unavailable_mensaje_exacto_sin_key_ni_cuerpo():
    body = "models/gemini-x is not found for API version v1beta"

    def handler(request):
        return httpx.Response(404, text=f"{body} {KEY}")

    p = OpenAICompatibleProvider("gemini:gemini-x", "http://llm.test/v1", "gemini-x", api_key=KEY,
                                 timeout=60, transport=httpx.MockTransport(handler))
    with pytest.raises(ProviderError) as ei:
        list(p.stream(MSGS, 0.2))
    assert ei.value.code == "model_unavailable"
    assert ei.value.message == ("El modelo gemini-x no está disponible para tu API key; "
                                "revisa GEMINI_MODELS en .env.")
    assert KEY not in ei.value.message and "not found" not in ei.value.message


@pytest.mark.unit
@pytest.mark.parametrize("handler", [_raise_connect, _raise_timeout])
def test_conexion_y_timeout_son_provider_unavailable(handler):
    with pytest.raises(ProviderError) as ei:
        list(_provider(handler, api_key=KEY).stream(MSGS, 0.2))
    assert ei.value.code == "provider_unavailable"
    assert KEY not in ei.value.message


# --- Criterio 4: demo siempre primero y listo, sin red ---------------------

@pytest.mark.unit
def test_demo_primero_y_ready_sin_llamadas_de_red(monkeypatch):
    s = _settings(monkeypatch)
    models = list_models(s, transport=httpx.MockTransport(_boom))
    assert models[0] == {"id": "demo", "provider": "demo",
                         "label": "Demo extractivo (sin LLM)", "status": "ready"}
    assert [m["id"] for m in models].count("demo") == 1


# --- Criterio 5: catálogo Gemini -------------------------------------------

@pytest.mark.unit
def test_gemini_needs_api_key_sin_key(monkeypatch):
    s = _settings(monkeypatch, key="", models="a,b")
    g = [m for m in list_models(s) if m["id"].startswith("gemini:")]
    assert [m["id"] for m in g] == ["gemini:a", "gemini:b"]
    assert all(m["status"] == "needs_api_key" and m["provider"] == "gemini" for m in g)


@pytest.mark.unit
def test_gemini_ready_con_key_y_key_no_expuesta(monkeypatch):
    s = _settings(monkeypatch, key=KEY, models="a,b")
    models = list_models(s)
    g = [m for m in models if m["id"].startswith("gemini:")]
    assert len(g) == 2 and all(m["status"] == "ready" for m in g)
    assert all(m["status"] in ("ready", "needs_api_key") for m in models)
    assert KEY not in json.dumps(models)


# --- Criterio 6: get_provider ----------------------------------------------

@pytest.mark.unit
def test_get_provider_gemini_sin_key_o_desconocido_lanza_valueerror(monkeypatch):
    s = _settings(monkeypatch, key="", models="a")
    with pytest.raises(ValueError):
        get_provider("gemini:a", s)
    with pytest.raises(ValueError):
        get_provider("no-existe", s)
    s2 = _settings(monkeypatch, key=KEY, models="a")
    with pytest.raises(ValueError):
        get_provider("gemini:zzz", s2)


@pytest.mark.unit
def test_get_provider_gemini_con_key_usa_base_del_contrato(monkeypatch):
    s = _settings(monkeypatch, key=KEY, models="a")
    seen = {}

    def handler(request):
        seen["url"] = str(request.url)
        seen["auth"] = request.headers.get("authorization")
        seen["model"] = json.loads(request.content)["model"]
        return httpx.Response(200, content=_sse(_delta("ok")))

    p = get_provider("gemini:a", s, transport=httpx.MockTransport(handler))
    assert isinstance(p, OpenAICompatibleProvider)
    assert p.id == "gemini:a"
    assert "".join(p.stream(MSGS, 0.2)) == "ok"
    assert seen == {"url": f"{GEMINI_BASE}/chat/completions",
                    "auth": f"Bearer {KEY}", "model": "a"}


@pytest.mark.unit
def test_get_provider_demo_sin_red(monkeypatch):
    s = _settings(monkeypatch)
    p = get_provider("demo", s, transport=httpx.MockTransport(_boom))
    assert isinstance(p, DemoProvider)
    assert list(p.stream(build_messages("q", [_hit(1, "hola")]), 0.2))
    assert hasattr(LLMProvider, "stream")


@pytest.mark.unit
def test_get_provider_gemini_propaga_llm_timeout_s(monkeypatch):
    monkeypatch.setenv("LLM_TIMEOUT_S", "5")
    s = _settings(monkeypatch, key=KEY, models="a")
    assert s.llm_timeout_s == 5.0
    assert get_provider("gemini:a", s).timeout == 5.0
