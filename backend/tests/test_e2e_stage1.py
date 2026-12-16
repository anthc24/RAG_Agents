import json
import os
import subprocess
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app import api
from app.config import get_settings
from app.main import create_app

BACKEND = Path(__file__).resolve().parents[1]

CODE = """
import json, sys
from app.embeddings import FakeEmbedder
from app.vector_store import ChromaStore
path, text = sys.argv[1], sys.argv[2]
s = ChromaStore(path)
hit = s.search("e2e", FakeEmbedder().embed([text])[0], top_k=3)[0]
print(json.dumps({"count": s.count("e2e"), "id": hit.id, "text": hit.text, "score": hit.score}))
"""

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


@pytest.mark.integration
def test_e2e_ingest_restart_search(store, settings, tmp_path):
    app = create_app()
    app.dependency_overrides[api.get_store] = lambda: store
    app.dependency_overrides[get_settings] = lambda: settings
    try:
        r = TestClient(app).post(
            "/api/ingest",
            files={"file": ("e2e.txt", "\n\n".join(PARAS).encode("utf-8"), "text/plain")},
            data={"embedding_model": "fake", "chunk_size": "200", "chunk_overlap": "20",
                  "collection_name": "e2e"},
        )
    finally:
        app.dependency_overrides.clear()
    events = sse(r.text)
    stage, done = events[-1]
    assert stage == "completed" and done["payload"]["skipped"] is False
    total = done["payload"]["total_chunks"]
    assert total >= 5

    chunks = next(e for s, e in events if s == "chunking")["payload"]["chunks"]
    chosen = chunks[total // 2]
    doc_id = done["doc_id"]

    # Subproceso = cliente Chroma realmente nuevo sobre el mismo path en disco.
    p = subprocess.run(
        [sys.executable, "-c", CODE, settings.chroma_path, chosen["text"]],
        cwd=BACKEND, env={**os.environ, "PYTHONPATH": str(BACKEND)},
        capture_output=True, text=True, timeout=120,
    )
    assert p.returncode == 0, p.stderr[-500:]
    res = json.loads(p.stdout.strip().splitlines()[-1])
    assert res["count"] == total
    assert res["id"] == f"{doc_id}:{chosen['index']}"
    assert res["text"] == chosen["text"]
    assert res["score"] == pytest.approx(1.0, abs=1e-3)
