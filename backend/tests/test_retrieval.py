import pytest

from app.embeddings import FakeEmbedder, UnknownEmbeddingModel
from app.pipeline import IngestParams, ingest
from app.retrieval import CollectionNotFound, RetrievalResult, retrieve
from app.vector_store import EmbeddingModelMismatch

TEXT = "\n\n".join(f"Párrafo {i}: " + ("palabra%d " % i) * 30 for i in range(8))


def _populate(store, settings, name="docs", text=TEXT, filename="a.txt"):
    params = IngestParams(chunk_size=200, chunk_overlap=20, collection_name=name)
    evs = list(ingest(filename, text.encode(), params, FakeEmbedder(), store, settings))
    assert evs[-1]["stage"] == "completed"
    return evs


def _chunk_texts(store, name):
    return {h.metadata["chunk_index"]: h.text for h in store.search(name, FakeEmbedder().embed(["x"])[0], top_k=50)}


def test_collection_info_shape_and_none(store, settings):
    assert store.collection_info("nada") is None
    _populate(store, settings)
    info = store.collection_info("docs")
    assert info == next(c for c in store.list_collections() if c["name"] == "docs")
    assert info["embedding_model"] == "fake" and info["dimensions"] == 384


def test_question_equal_to_chunk_ranks_first(store, settings):
    _populate(store, settings)
    chunks = _chunk_texts(store, "docs")
    assert len(chunks) > 3
    idx, text = 2, chunks[2]
    res = retrieve(text, "docs", 5, 0.0, store)
    assert isinstance(res, RetrievalResult)
    assert res.embedding_model == "fake"
    assert res.hits[0]["chunk_index"] == idx and res.hits[0]["text"] == text
    assert res.hits[0]["rank"] == 1 and res.hits[0]["score"] == pytest.approx(1.0, abs=1e-3)


def test_hits_sorted_desc_and_rank_consecutive(store, settings):
    _populate(store, settings)
    res = retrieve("palabra3", "docs", 5, -1.0, store)
    scores = [h["score"] for h in res.hits]
    assert scores == sorted(scores, reverse=True)
    assert [h["rank"] for h in res.hits] == list(range(1, len(res.hits) + 1))


def test_threshold_excludes_and_counts_discarded(store, settings):
    _populate(store, settings)
    chunks = _chunk_texts(store, "docs")
    base = retrieve(chunks[1], "docs", 5, -1.0, store)
    assert len(base.hits) == 5 and base.discarded == 0
    res = retrieve(chunks[1], "docs", 5, 0.99, store)
    assert all(h["score"] >= 0.99 for h in res.hits)
    assert len(res.hits) >= 1
    assert len(res.hits) + res.discarded == 5


def test_top_k_limits_hits(store, settings):
    _populate(store, settings)
    assert len(retrieve("algo", "docs", 2, -1.0, store).hits) <= 2


def test_collection_not_found(store):
    with pytest.raises(CollectionNotFound):
        retrieve("hola", "no-existe", 4, 0.0, store)


def test_unknown_embedding_model_propagates(store):
    store.ensure_collection("raro", "modelo-inexistente", 384)
    with pytest.raises(UnknownEmbeddingModel):
        retrieve("hola", "raro", 4, 0.0, store)


def test_dimension_mismatch_raises(store, settings, monkeypatch):
    _populate(store, settings)
    monkeypatch.setattr("app.retrieval.get_embedder", lambda name: FakeEmbedder(dimensions=16))
    with pytest.raises(EmbeddingModelMismatch) as ei:
        retrieve("hola", "docs", 4, 0.0, store)
    assert "16" in str(ei.value) and "384" in str(ei.value)


def test_empty_collection_returns_no_hits(store):
    store.ensure_collection("vacia", "fake", 384)
    res = retrieve("hola", "vacia", 4, 0.0, store)
    assert res.hits == [] and res.discarded == 0


def test_top_k_greater_than_count_ok(store, settings):
    _populate(store, settings, text="Un texto corto sobre gatos.")
    res = retrieve("gatos", "docs", 50, -1.0, store)
    assert len(res.hits) == 1


def test_hit_metadata_fields_txt(store, settings):
    _populate(store, settings)
    h = retrieve("palabra1", "docs", 3, -1.0, store).hits[0]
    for k in ("rank", "id", "doc_id", "filename", "chunk_index", "start", "end", "page", "page_end", "score", "text"):
        assert k in h
    assert h["filename"] == "a.txt" and h["doc_id"].startswith("doc-")
    assert h["page"] is None and h["page_end"] is None
    assert h["end"] > h["start"] >= 0
