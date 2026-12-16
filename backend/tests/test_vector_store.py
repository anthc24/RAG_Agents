import chromadb
import pytest

from app.embeddings import FakeEmbedder
from app.vector_store import ChromaStore, EmbeddingModelMismatch

pytestmark = pytest.mark.integration

TEXTS = [f"texto distinto numero {i}" for i in range(5)]


@pytest.fixture
def store(tmp_path):
    return ChromaStore(str(tmp_path / "chroma"))


def _fill(store, name="col", doc="doc-x", n=5, metas=None):
    emb = FakeEmbedder()
    store.ensure_collection(name, "fake", 384)
    vecs = emb.embed(TEXTS[:n])
    store.upsert(
        name,
        [f"{doc}:{i}" for i in range(n)],
        vecs,
        TEXTS[:n],
        metas or [{"doc_id": doc, "chunk_index": i} for i in range(n)],
    )
    return vecs


def test_ensure_collection_metadata_and_idempotent(store, tmp_path):
    store.ensure_collection("col", "fake", 384)
    store.ensure_collection("col", "fake", 384)
    cols = store.list_collections()
    assert cols == [{"name": "col", "embedding_model": "fake", "dimensions": 384, "count": 0}]
    c = chromadb.PersistentClient(path=str(tmp_path / "chroma")).get_collection("col")
    assert c.metadata["embedding_model"] == "fake"
    assert c.metadata["dimensions"] == 384
    assert c.metadata["hnsw:space"] == "cosine"
    assert store.count("col") == 0


def test_idempotent_keeps_count(store):
    _fill(store)
    store.ensure_collection("col", "fake", 384)
    assert store.count("col") == 5


def test_mismatch_other_model(store):
    store.ensure_collection("col", "fake", 384)
    with pytest.raises(EmbeddingModelMismatch) as e:
        store.ensure_collection("col", "all-MiniLM-L6-v2", 384)
    assert "fake" in str(e.value) and "all-MiniLM-L6-v2" in str(e.value)


def test_mismatch_other_dimensions(store):
    store.ensure_collection("col", "fake", 384)
    with pytest.raises(EmbeddingModelMismatch):
        store.ensure_collection("col", "fake", 768)


def test_search_ranking_and_top_k(store):
    vecs = _fill(store)
    hits = store.search("col", vecs[2], top_k=3)
    assert len(hits) == 3
    assert hits[0].id == "doc-x:2"
    assert hits[0].text == TEXTS[2]
    assert hits[0].score == pytest.approx(1.0, abs=1e-3)
    scores = [h.score for h in hits]
    assert scores == sorted(scores, reverse=True)
    assert len(store.search("col", vecs[2], top_k=1)) == 1


def test_persistence_new_store(tmp_path):
    path = str(tmp_path / "chroma")
    s1 = ChromaStore(path)
    vecs = _fill(s1)
    s2 = ChromaStore(path)
    assert s2.count("col") == 5
    hits = s2.search("col", vecs[4], top_k=2)
    assert hits[0].id == "doc-x:4"
    assert s2.list_collections()[0]["embedding_model"] == "fake"


def test_none_metadata_dropped(store):
    metas = [{"doc_id": "doc-x", "page": None, "chunk_index": i} for i in range(2)]
    vecs = _fill(store, n=2, metas=metas)
    hit = store.search("col", vecs[0], top_k=1)[0]
    assert "page" not in hit.metadata
    assert hit.metadata["doc_id"] == "doc-x"


def test_has_document_delete_list(store):
    _fill(store, doc="a", n=3)
    emb = FakeEmbedder()
    store.upsert(
        "col",
        ["b:0", "b:1"],
        emb.embed(["otro uno", "otro dos"]),
        ["otro uno", "otro dos"],
        [{"doc_id": "b", "chunk_index": i} for i in range(2)],
    )
    assert store.count("col") == 5
    assert store.has_document("col", "a") == 3
    assert store.has_document("col", "b") == 2
    assert store.has_document("col", "zzz") == 0
    assert store.list_collections()[0]["count"] == 5
    assert store.delete_document("col", "a") == 3
    assert store.has_document("col", "a") == 0
    assert store.has_document("col", "b") == 2
    assert store.count("col") == 2


def test_persistence_other_process(tmp_path):
    import json
    import os
    import subprocess
    import sys
    from pathlib import Path

    backend = Path(__file__).resolve().parents[1]
    path = str(tmp_path / "chroma")
    vecs = _fill(ChromaStore(path))
    code = (
        "import json,sys;from app.vector_store import ChromaStore;"
        "s=ChromaStore(sys.argv[1]);q=json.loads(sys.argv[2]);"
        "print(json.dumps({'count':s.count('col'),'top':s.search('col',q,top_k=1)[0].id}))"
    )
    env = {**os.environ, "PYTHONPATH": str(backend)}
    r = subprocess.run(
        [sys.executable, "-c", code, path, json.dumps([float(x) for x in vecs[3]])],
        cwd=backend, env=env, capture_output=True, text=True, timeout=120,
    )
    assert r.returncode == 0, r.stderr[-500:]
    out = json.loads(r.stdout.strip().splitlines()[-1])
    assert out == {"count": 5, "top": "doc-x:3"}


def test_cosine_metric_orthogonal_score_zero(store):
    store.ensure_collection("col4", "fake", 4)
    store.upsert(
        "col4", ["a", "b"], [[1, 0, 0, 0], [0, 1, 0, 0]], ["a", "b"],
        [{"doc_id": "d"}, {"doc_id": "d"}],
    )
    hits = store.search("col4", [1, 0, 0, 0], top_k=2)
    assert hits[0].id == "a" and hits[0].score == pytest.approx(1.0, abs=1e-3)
    assert hits[1].id == "b" and abs(hits[1].score) <= 1e-3


def test_upsert_splits_over_max_batch_size(store):
    # Chroma 1.5.9 valida el tope en el binding Rust (no parcheable desde Python):
    # se usa el tope real +1 para que, sin troceo, Chroma rechace el lote.
    n = store._client.get_max_batch_size() + 1
    store.ensure_collection("big", "fake", 4)
    store.upsert(
        "big",
        [f"id{i}" for i in range(n)],
        [[1.0, 0.0, 0.0, 0.0]] * n,
        ["t"] * n,
        [{"doc_id": "d", "chunk_index": i} for i in range(n)],
    )
    assert store.count("big") == n


def test_search_top_k_greater_than_count(store):
    vecs = _fill(store)
    assert len(store.search("col", vecs[0], top_k=100)) == 5
    store.ensure_collection("empty", "fake", 384)
    assert store.search("empty", vecs[0], top_k=5) == []
