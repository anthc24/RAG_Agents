import json
from dataclasses import replace

import pytest
from fastapi.testclient import TestClient

from app.config import get_settings

ORIGIN = "http://localhost:5173"
TEXT = ("La canción del ñandú suena en la pradera. " * 50).encode("utf-8")  # ~2 KB


@pytest.fixture
def make_client(store, settings, monkeypatch):
    """Devuelve make(**settings_overrides) -> TestClient con store y settings inyectados."""
    clients = []
    monkeypatch.setenv("CORS_ORIGINS", ORIGIN)
    get_settings.cache_clear()
    from app import api
    from app.main import create_app

    app = create_app()

    def make(**overrides):
        s = replace(settings, **overrides)
        app.dependency_overrides[api.get_store] = lambda: store
        app.dependency_overrides[get_settings] = lambda: s
        c = TestClient(app)
        clients.append(c)
        return c

    yield make
    app.dependency_overrides.clear()
    get_settings.cache_clear()


@pytest.fixture
def client(make_client):
    return make_client()


def form(**kw):
    d = {"embedding_model": "fake", "chunk_size": "200", "chunk_overlap": "20"}
    d.update(kw)
    return d


def post(client, data=None, name="a.txt", content=TEXT):
    return client.post("/api/ingest", files={"file": (name, content, "text/plain")}, data=data or form())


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


# 1
def test_ingest_stream_format_and_order(client):
    r = post(client)
    assert r.status_code == 200
    assert r.headers["content-type"].startswith("text/event-stream")
    events = parse_sse(r.text)
    for ev, env, _ in events:
        assert ev == env["stage"]
    stages = [e[0] for e in events]
    assert stages[:2] == ["parsing", "chunking"]
    assert stages[-2:] == ["storing", "completed"]
    mid = stages[2:-2]
    assert mid and set(mid) == {"embedding"}


def test_ingest_accents_literal(client):
    r = post(client)
    chunking = next(raw for ev, _, raw in parse_sse(r.text) if ev == "chunking")
    assert "canción" in chunking and "ñandú" in chunking
    assert "\\u00f3" not in chunking


# 2
def test_unsupported_extension_415(client):
    r = post(client, name="a.docx", content=b"x" * 100)
    assert r.status_code == 415
    assert r.headers["content-type"].startswith("application/json")
    assert "detail" in r.json()


def test_file_too_large_413(make_client):
    c = make_client(max_file_size_mb=1)
    r = post(c, content=b"a" * int(1.2 * 1024 * 1024))
    assert r.status_code == 413
    assert r.headers["content-type"].startswith("application/json")
    assert "detail" in r.json()


# 3
@pytest.mark.parametrize(
    "bad",
    [
        {"chunk_size": "200", "chunk_overlap": "200"},
        {"chunk_size": "200", "chunk_overlap": "300"},
        {"chunk_size": "50", "chunk_overlap": "0"},
        {"chunk_size": "2500", "chunk_overlap": "0"},
        {"collection_name": "a"},
        {"collection_name": "con espacio"},
        {"collection_name": "-mal-"},
        {"separators": "no-json"},
        {"separators": "[]"},
        {"embedding_model": "nope"},
    ],
)
def test_invalid_params_422(client, bad):
    r = post(client, data=form(**bad))
    assert r.status_code == 422
    assert not r.headers["content-type"].startswith("text/event-stream")


# 4
def test_model_mismatch_409(client, store):
    store.ensure_collection("default", "all-MiniLM-L6-v2", 384)
    r = post(client)
    assert r.status_code == 409
    assert not r.headers["content-type"].startswith("text/event-stream")
    d = r.json()["detail"]
    assert "fake" in d and "all-MiniLM-L6-v2" in d
    assert store.count("default") == 0


# 5
def test_collections_listing(client):
    assert post(client).status_code == 200
    r = client.get("/api/collections")
    assert r.status_code == 200
    cols = r.json()
    assert len(cols) == 1
    c = cols[0]
    assert set(c) >= {"name", "embedding_model", "dimensions", "count"}
    assert c["name"] == "default" and c["embedding_model"] == "fake"
    assert c["dimensions"] == 384 and c["count"] > 0


# 6
def test_cors_allowed_origin(client):
    r = client.options(
        "/api/ingest",
        headers={"Origin": ORIGIN, "Access-Control-Request-Method": "POST"},
    )
    assert r.headers.get("access-control-allow-origin") == ORIGIN


def test_cors_foreign_origin_denied(client):
    r = client.options(
        "/api/ingest",
        headers={"Origin": "http://evil.example", "Access-Control-Request-Method": "POST"},
    )
    assert r.headers.get("access-control-allow-origin") not in ("http://evil.example", "*")
