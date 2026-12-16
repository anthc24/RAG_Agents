"""T6: pipeline de ingesta (generador de eventos)."""
import bisect
import hashlib
import io
import math
from dataclasses import replace

import pytest
from pypdf import PdfWriter

from app.ingestion.chunking import recursive_chunk
from app.ingestion.loaders import load_document
from app.pipeline import IngestParams, compute_doc_id, ingest

from .test_loaders import make_pdf

pytestmark = pytest.mark.integration

TXT = " ".join(f"Frase numero {i} del documento de prueba con contenido variado." for i in range(50)).encode()
KEYS = {"stage", "progress", "doc_id", "payload"}
PAYLOAD_KEYS = {
    "parsing": {"filename", "file_type", "size_bytes", "pages", "chars", "collection"},
    "chunking": {"total_chunks", "chunk_size", "chunk_overlap", "chunks"},
    "embedding": {"batch_index", "batch_size", "embedded", "total_chunks",
                  "embedding_model", "vector_dimensions", "vectors"},
    "storing": {"stored", "total_chunks", "collection", "collection_count"},
    "completed": {"doc_id", "total_chunks", "vector_dimensions", "collection",
                  "collection_count", "skipped", "reason"},
    "error": {"code", "message"},
}


def run(name, data, embedder, store, settings, **kw):
    return list(ingest(name, data, IngestParams(**kw), embedder, store, settings))


def stored(store, col="default"):
    if col not in {c["name"] for c in store.list_collections()}:
        return 0
    return store.count(col)


class BadEmbedder:
    name = "fake"
    dimensions = 384

    def __init__(self, fn):
        self.embed = fn


def test_c1_order_and_progress(embedder, store, settings):
    ev = run("a.txt", TXT, embedder, store, settings)
    n = ev[1]["payload"]["total_chunks"]
    batches = math.ceil(n / 4)
    assert n > 4
    assert [e["stage"] for e in ev] == ["parsing", "chunking"] + ["embedding"] * batches + ["storing", "completed"]
    p = [e["progress"] for e in ev]
    assert p == sorted(p) and all(0 <= x <= 1 for x in p)
    assert ev[-1]["progress"] == 1.0


def test_c2_envelope_and_payload_keys(embedder, store, settings):
    ev = run("a.txt", TXT, embedder, store, settings)
    for e in ev:
        assert set(e) == KEYS
        assert set(e["payload"]) == PAYLOAD_KEYS[e["stage"]]
    assert ev[0]["payload"]["pages"] is None
    doc = load_document("a.txt", TXT)
    assert ev[0]["payload"]["chars"] == len(doc.text)
    expected = recursive_chunk(doc.text, 500, 75)
    got = ev[1]["payload"]["chunks"]
    assert [(c["index"], c["text"], c["start"], c["end"]) for c in got] == [
        (c.index, c.text, c.start, c.end) for c in expected
    ]
    assert all(c["page"] is None for c in got)
    assert all(set(c) == {"index", "text", "start", "end", "page", "page_end"} for c in got)


def test_c3_embedding_payload(embedder, store, settings):
    ev = [e for e in run("a.txt", TXT, embedder, store, settings) if e["stage"] == "embedding"]
    total = ev[0]["payload"]["total_chunks"]
    emb = [e["payload"]["embedded"] for e in ev]
    assert emb == sorted(emb) and emb[-1] == total
    for e in ev:
        pl = e["payload"]
        assert pl["vector_dimensions"] == 384 and pl["embedding_model"] == "fake"
        for v in pl["vectors"]:
            assert len(v["preview"]) == 8
            assert all(x == round(x, 3) for x in v["preview"])
            assert isinstance(v["norm"], float) and v["norm"] == pytest.approx(1.0, abs=1e-3)


def test_c4_count_ids_and_pdf_pages(embedder, store, settings):
    ev = run("a.txt", TXT, embedder, store, settings)
    doc_id = ev[0]["doc_id"]
    total = ev[1]["payload"]["total_chunks"]
    assert store.count("default") == total
    hits = store.search("default", embedder.embed(["Frase"])[0], top_k=total)
    assert {h.id for h in hits} == {f"{doc_id}:{i}" for i in range(total)}

    p1 = " ".join(f"alfa{i}" for i in range(40))
    p2 = " ".join(f"beta{i}" for i in range(40))
    pdf = make_pdf([p1, p2])
    ev = run("b.pdf", pdf, embedder, store, settings, chunk_size=100, chunk_overlap=10, collection_name="pdfcol")
    assert ev[-1]["stage"] == "completed"
    offs = load_document("b.pdf", pdf).page_offsets
    chunks = ev[1]["payload"]["chunks"]
    assert {c["page"] for c in chunks} == {1, 2}
    for c in chunks:
        assert c["page"] == bisect.bisect_right(offs, c["start"])
    hits = store.search("pdfcol", embedder.embed(["alfa"])[0], top_k=len(chunks))
    by_idx = {h.metadata["chunk_index"]: h.metadata for h in hits}
    for c in chunks:
        m = by_idx[c["index"]]
        assert m["page"] == c["page"] and m["start"] == c["start"] and m["end"] == c["end"]
        assert m["doc_id"] == ev[0]["doc_id"] and m["filename"] == "b.pdf"


def test_c5_duplicate(embedder, store, settings):
    first = run("a.txt", TXT, embedder, store, settings)
    n = store.count("default")
    ev = run("a.txt", TXT, embedder, store, settings)
    assert [e["stage"] for e in ev] == ["completed"]
    pl = ev[0]["payload"]
    assert pl["skipped"] is True and pl["reason"] == "duplicate"
    assert pl["total_chunks"] == first[1]["payload"]["total_chunks"]
    assert store.count("default") == n


def _blank_pdf():
    w = PdfWriter()
    w.add_blank_page(width=612, height=792)
    buf = io.BytesIO()
    w.write(buf)
    return buf.getvalue()


@pytest.mark.parametrize("data", [_blank_pdf(), b"esto no es un pdf" * 10], ids=["blank", "corrupt"])
def test_c6_no_extractable_text(data, embedder, store, settings):
    ev = run("a.pdf", data, embedder, store, settings)
    assert [e["stage"] for e in ev] == ["error"]
    pl = ev[0]["payload"]
    assert pl["code"] == "no_extractable_text" and "OCR" in pl["message"]
    for leak in ("PdfReadError", "EOF", "Traceback", "Error", "Exception"):
        assert leak not in pl["message"]
    assert stored(store) == 0


def test_c7_too_many_chunks(embedder, store, settings):
    s = replace(settings, max_chunks_per_doc=3)
    ev = run("a.txt", TXT, embedder, store, s)
    assert ev[-1]["stage"] == "error"
    assert {e["stage"] for e in ev[:-1]} <= {"parsing", "chunking"}
    pl = ev[-1]["payload"]
    n = len(recursive_chunk(load_document("a.txt", TXT).text, 500, 75))
    assert pl["code"] == "too_many_chunks"
    assert str(n) in pl["message"] and "3" in pl["message"] and "chunk_size" in pl["message"]
    assert stored(store) == 0


def test_c8_embedder_exception(store, settings):
    def boom(texts):
        raise RuntimeError("secreto interno /ruta/x")

    ev = run("a.txt", TXT, BadEmbedder(boom), store, settings)
    assert ev[-1]["stage"] == "error"
    pl = ev[-1]["payload"]
    assert pl["code"] == "internal_error"
    for leak in ("secreto", "/ruta", "RuntimeError"):
        assert leak not in pl["message"]
    assert stored(store) == 0


def test_c9_doc_id(embedder, store, settings):
    assert compute_doc_id(TXT) == "doc-" + hashlib.sha256(TXT).hexdigest()[:16]
    ev = run("a.txt", TXT, embedder, store, settings)
    assert {e["doc_id"] for e in ev} == {compute_doc_id(TXT)}


def test_c10_wrong_dimension(store, settings):
    ev = run("a.txt", TXT, BadEmbedder(lambda ts: [[0.1] * 10 for _ in ts]), store, settings)
    assert ev[-1]["stage"] == "error" and ev[-1]["payload"]["code"] == "internal_error"
    assert stored(store) == 0


def _pdf_run(embedder, store, settings):
    pdf = make_pdf([" ".join(f"alfa{i}" for i in range(12)), " ".join(f"beta{i}" for i in range(12))])
    ev = run("b.pdf", pdf, embedder, store, settings, chunk_size=150, chunk_overlap=15, collection_name="pdfcol")
    return pdf, ev


def test_c11_page_end(embedder, store, settings):
    pdf, ev = _pdf_run(embedder, store, settings)
    assert ev[-1]["stage"] == "completed"
    offs = load_document("b.pdf", pdf).page_offsets
    chunks = ev[1]["payload"]["chunks"]
    assert any(c["page"] == 1 and c["page_end"] == 2 for c in chunks)
    for c in chunks:
        assert c["page_end"] == bisect.bisect_right(offs, c["end"] - 1)
    hits = store.search("pdfcol", embedder.embed(["alfa"])[0], top_k=len(chunks))
    by_idx = {h.metadata["chunk_index"]: h.metadata for h in hits}
    assert all(by_idx[c["index"]]["page_end"] == c["page_end"] for c in chunks)


def test_c11_txt_no_page_end(embedder, store, settings):
    ev = run("a.txt", TXT, embedder, store, settings)
    assert all(c["page_end"] is None for c in ev[1]["payload"]["chunks"])
    for h in store.search("default", embedder.embed(["Frase"])[0], top_k=3):
        assert "page_end" not in h.metadata and "page" not in h.metadata


def test_c12_duplicate_existing_filename(embedder, store, settings):
    run("a.txt", TXT, embedder, store, settings)
    ev = run("b.txt", TXT, embedder, store, settings)
    pl = ev[0]["payload"]
    assert [e["stage"] for e in ev] == ["completed"]
    assert pl["existing_filename"] == "a.txt" and pl["vector_dimensions"] == 384
    assert set(pl) == PAYLOAD_KEYS["completed"] | {"existing_filename"}


def test_c12_duplicate_dims_from_collection(store, settings):
    from app.embeddings import FakeEmbedder

    run("a.txt", TXT, FakeEmbedder(dimensions=8), store, settings)
    ev = run("b.txt", TXT, FakeEmbedder(), store, settings)
    assert ev[0]["payload"]["skipped"] is True
    assert ev[0]["payload"]["vector_dimensions"] == 8
    assert ev[0]["payload"]["existing_filename"] == "a.txt"


def test_c13_cleanup_partial_write(embedder, store, settings):
    real = store.upsert

    def partial(name, ids, vectors, documents, metadatas):
        real(name, ids[:2], vectors[:2], documents[:2], metadatas[:2])
        raise RuntimeError("disco lleno")

    store.upsert = partial
    ev = run("a.txt", TXT, embedder, store, settings)
    assert ev[-1]["stage"] == "error" and ev[-1]["payload"]["code"] == "internal_error"
    assert store.has_document("default", compute_doc_id(TXT)) == 0


def test_c13_cleanup_keeps_other_docs(embedder, store, settings):
    other = b"Otro documento totalmente distinto sobre gatos y perros. " * 30
    run("o.txt", other, embedder, store, settings)
    oid, before = compute_doc_id(other), None
    before = store.has_document("default", oid)
    assert before > 0
    real = store.upsert

    def partial(name, ids, vectors, documents, metadatas):
        real(name, ids[:2], vectors[:2], documents[:2], metadatas[:2])
        raise RuntimeError("disco lleno")

    store.upsert = partial
    ev = run("a.txt", TXT, embedder, store, settings)
    assert ev[-1]["stage"] == "error"
    assert store.has_document("default", compute_doc_id(TXT)) == 0
    assert store.has_document("default", oid) == before
    assert store.count("default") == before
