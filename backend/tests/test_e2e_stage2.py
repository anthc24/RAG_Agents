import json

import pytest
from fastapi.testclient import TestClient

from app import api
from app.config import get_settings
from app.main import create_app
from app.vector_store import ChromaStore

PARAS = [
    f"Párrafo {i}: la economía del altiplano depende del cultivo de papa, quinua y maíz en la región {i}. "
    "Los agricultores comparten semillas y conocimientos entre comunidades vecinas."
    for i in range(8)
]


def sse(body):
    out = []
    for block in body.split("\n\n"):
        if block.strip():
            ev, data = block.split("\n")
            out.append((ev[7:], json.loads(data[6:])))
    return out


def _client(store, settings):
    app = create_app()
    app.dependency_overrides[api.get_store] = lambda: store
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[api.get_llm_transport] = lambda: None
    return app, TestClient(app)


@pytest.mark.integration
def test_e2e_stage2_ingest_reopen_query(store, settings):
    # 1) ingesta con la primera app
    app1, c1 = _client(store, settings)
    try:
        r = c1.post(
            "/api/ingest",
            files={"file": ("e2e.txt", "\n\n".join(PARAS).encode("utf-8"), "text/plain")},
            data={"embedding_model": "fake", "chunk_size": "200", "chunk_overlap": "20",
                  "collection_name": "e2e"},
        )
    finally:
        app1.dependency_overrides.clear()
    events = sse(r.text)
    assert events[-1][0] == "completed"
    chunks = next(e for s, e in events if s == "chunking")["payload"]["chunks"]
    assert len(chunks) >= 5
    k = len(chunks) // 2
    chunk_k = chunks[k]

    # 2) app nueva + store nuevo sobre el mismo CHROMA_PATH
    app2, c2 = _client(ChromaStore(settings.chroma_path), settings)
    try:
        body = {"collection": "e2e", "model": "demo", "top_k": 3, "score_threshold": 0.0}

        # 3) pregunta = texto exacto del chunk k
        r = c2.post("/api/query", json={**body, "question": chunk_k["text"]})
        assert r.status_code == 200
        ev = sse(r.text)
        stages = [s for s, _ in ev]
        assert stages[0] == "retrieval" and stages[-1] == "done" and "error" not in stages
        hit0 = ev[0][1]["payload"]["hits"][0]
        assert hit0["chunk_index"] == chunk_k["index"] == k
        assert hit0["score"] == pytest.approx(1.0, abs=1e-3)
        assert stages.count("token") >= 1
        done = ev[-1][1]["payload"]
        assert done["citations"] == [1] and done["abstained"] is False

        # 4) pregunta sin relación con umbral 0.5 -> abstención
        r = c2.post("/api/query", json={**body, "question": "zzz qqq xyzzy 12345", "score_threshold": 0.5})
        ev = sse(r.text)
        assert [s for s, _ in ev] == ["retrieval", "done"]
        assert ev[0][1]["payload"]["hits"] == []
        assert ev[-1][1]["payload"]["abstained"] is True

        # 5) P17: hay chunks pero umbral altísimo -> descartados, sin tokens
        r = c2.post("/api/query", json={**body, "question": "zzz qqq xyzzy 12345", "score_threshold": 0.99})
        ev = sse(r.text)
        assert [s for s, _ in ev] == ["retrieval", "done"]
        assert ev[0][1]["payload"]["hits"] == []
        assert ev[0][1]["payload"]["discarded"] > 0
        assert ev[-1][1]["payload"]["abstained"] is True
    finally:
        app2.dependency_overrides.clear()
