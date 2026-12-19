import json
from dataclasses import replace

import httpx
import pytest
from fastapi.testclient import TestClient

from app.config import get_settings
from app.embeddings import FakeEmbedder
from app.pipeline import IngestParams, ingest

KEY = "SENTINEL-KEY-9f8e7d6c"
GEMINI = "gemini:gemini-flash-latest"
TEXT = "\n\n".join(f"Párrafo {i}: " + ("palabra%d " % i) * 30 for i in range(8))


@pytest.fixture
def make_client(store, settings, monkeypatch):
    """make(transport=None, **settings_overrides) -> TestClient con store, settings y transport inyectados."""
    monkeypatch.setenv("CORS_ORIGINS", "http://localhost:5173")
    get_settings.cache_clear()
    from app import api
    from app.main import create_app

    app = create_app()

    def make(transport=None, **overrides):
        s = replace(settings, **overrides)
        app.dependency_overrides[api.get_store] = lambda: store
        app.dependency_overrides[get_settings] = lambda: s
        app.dependency_overrides[api.get_llm_transport] = lambda: transport
        return TestClient(app)

    yield make
    app.dependency_overrides.clear()
    get_settings.cache_clear()


@pytest.fixture
def populated(store, settings):
    params = IngestParams(chunk_size=200, chunk_overlap=20, collection_name="docs")
    evs = list(ingest("a.txt", TEXT.encode(), params, FakeEmbedder(), store, settings))
    assert evs[-1]["stage"] == "completed"
    hits = store.search("docs", FakeEmbedder().embed(["x"])[0], top_k=50)
    return {h.metadata["chunk_index"]: h.text for h in hits}


def parse_sse(body: str):
    out = []
    for block in body.split("\n\n"):
        if not block.strip():
            continue
        lines = block.split("\n")
        assert len(lines) == 2, block[:200]
        assert lines[0].startswith("event: ") and lines[1].startswith("data: ")
        out.append((lines[0][7:], json.loads(lines[1][6:]), lines[1]))
    return out


def q(client, populated=None, **kw):
    body = {"question": "palabra3", "collection": "docs", "score_threshold": 0.0}
    body.update(kw)
    return client.post("/api/query", json=body)


def assert_no_stream(r):
    assert r.status_code != 200
    assert not r.headers["content-type"].startswith("text/event-stream")


# 1
def test_models_catalog(make_client):
    r = make_client().get("/api/models")
    assert r.status_code == 200
    models = r.json()
    assert models[0]["id"] == "demo" and models[0]["status"] == "ready"
    assert any(m["id"] == GEMINI for m in models)
    assert all(m["status"] in ("ready", "needs_api_key") for m in models)
    assert next(m for m in models if m["id"] == GEMINI)["status"] == "needs_api_key"


# 2
def test_query_demo_stream_order_and_format(make_client, populated):
    r = q(make_client(), question=populated[2], top_k=3)
    assert r.status_code == 200
    assert r.headers["content-type"].startswith("text/event-stream")
    events = parse_sse(r.text)
    for ev, env, _ in events:
        assert ev == env["stage"]
    stages = [e[0] for e in events]
    assert stages[0] == "retrieval" and stages[-1] == "done"
    assert stages.count("retrieval") == 1 and stages.count("done") == 1 and "error" not in stages
    mid = stages[1:-1]
    assert mid and set(mid) == {"token"}
    done = events[-1][1]["payload"]
    assert done["answer"] == "".join(e[1]["payload"]["delta"] for e in events if e[0] == "token")
    assert done["model"] == "demo" and done["abstained"] is False
    assert events[0][1]["payload"]["hits"][0]["text"] == populated[2]


def test_query_sse_json_not_ascii_escaped(make_client, populated):
    r = q(make_client(), question=populated[2])
    raw = "\n".join(e[2] for e in parse_sse(r.text))
    assert "Según" in raw and "\\u00" not in raw


# 3
def test_query_collection_not_found_404(make_client):
    r = q(make_client(), collection="no-existe")
    assert r.status_code == 404
    assert_no_stream(r)
    assert "detail" in r.json()


# 4
def test_query_unloadable_embedding_model_409(make_client, store):
    store._client.create_collection(
        "raro", metadata={"embedding_model": "modelo-inexistente", "dimensions": 384, "hnsw:space": "cosine"},
        embedding_function=None,
    )
    r = q(make_client(), collection="raro")
    assert r.status_code == 409
    assert_no_stream(r)
    assert "modelo-inexistente" in r.json()["detail"]


def test_query_dimension_mismatch_409(make_client, populated, monkeypatch):
    other = lambda name: FakeEmbedder(dimensions=16)  # noqa: E731
    monkeypatch.setattr("app.retrieval.get_embedder", other)
    monkeypatch.setattr("app.api.get_embedder", other, raising=False)
    r = q(make_client())
    assert r.status_code == 409
    assert_no_stream(r)
    assert "fake" in r.json()["detail"]


# 5
@pytest.mark.parametrize(
    "bad",
    [
        {"question": ""},
        {"question": "   "},
        {"question": "x" * 2001},
        {"top_k": 0},
        {"top_k": 21},
        {"score_threshold": 1.5},
        {"score_threshold": -0.1},
        {"temperature": 3},
        {"model": "no-existe"},
        {"model": GEMINI},  # sin key
    ],
)
def test_query_invalid_params_422(make_client, populated, bad):
    r = q(make_client(), **bad)
    assert r.status_code == 422
    assert_no_stream(r)


# 6
def test_key_never_leaks(make_client, populated):
    c = make_client(gemini_api_key=KEY)
    models = c.get("/api/models")
    assert models.status_code == 200 and KEY not in models.text
    assert next(m for m in models.json() if m["id"] == GEMINI)["status"] == "ready"
    assert KEY not in q(c, question=populated[2]).text
    for r in (q(c, collection="no-existe"), q(c, top_k=0), q(c, model="no-existe")):
        assert r.status_code in (404, 422) and KEY not in r.text


@pytest.mark.parametrize("status,code", [(401, "provider_auth"), (500, "internal_error")])
def test_key_never_leaks_on_provider_error(make_client, populated, status, code):
    def handler(request):
        # el proveedor eco-ea la key en cabecera y cuerpo: el backend no debe propagarla
        return httpx.Response(status, text=f"boom {KEY} {request.headers.get('authorization')}")

    c = make_client(transport=httpx.MockTransport(handler), gemini_api_key=KEY)
    r = q(c, model=GEMINI, question=populated[2])
    assert r.status_code == 200
    events = parse_sse(r.text)
    assert events[-1][0] == "error" and events[-1][1]["payload"]["code"] == code
    assert "done" not in [e[0] for e in events]
    assert KEY not in r.text
