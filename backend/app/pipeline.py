import hashlib
import logging
import math
import threading
from bisect import bisect_right
from collections.abc import Iterator
from dataclasses import dataclass, field

from app.config import Settings
from app.ingestion.chunking import DEFAULT_SEPARATORS, recursive_chunk
from app.ingestion.loaders import NoExtractableText, UnsupportedFileType, load_document

log = logging.getLogger(__name__)

_NO_TEXT = "El documento no contiene texto extraíble; si es un PDF escaneado se requiere OCR (no soportado)."
# shortcut: un lock por (coleccion, doc) que nunca se libera del dict; aceptable en v1, purgar si crece.
_locks: dict[tuple[str, str], threading.Lock] = {}
_locks_guard = threading.Lock()


def _doc_lock(col, doc_id):
    with _locks_guard:
        return _locks.setdefault((col, doc_id), threading.Lock())


_INTERNAL = "Error interno al procesar el documento."


@dataclass
class IngestParams:
    chunk_size: int = 500
    chunk_overlap: int = 75
    collection_name: str = "default"
    separators: list[str] = field(default_factory=lambda: list(DEFAULT_SEPARATORS))
    text_cleaning: bool = True


def compute_doc_id(data: bytes) -> str:
    return "doc-" + hashlib.sha256(data).hexdigest()[:16]


def _ev(stage, progress, doc_id, payload):
    return {"stage": stage, "progress": progress, "doc_id": doc_id, "payload": payload}


def _err(doc_id, code, message):
    return _ev("error", 1.0, doc_id, {"code": code, "message": message})


def ingest(filename, data, params: IngestParams, embedder, store, settings: Settings) -> Iterator[dict]:
    doc_id = compute_doc_id(data)
    col = params.collection_name
    writing = False
    lock = _doc_lock(col, doc_id)
    lock.acquire()  # serializa ingestas del mismo documento; el 2.º reintenta el precheck y salta
    try:
        cols = {c["name"]: c for c in store.list_collections()}
        if col in cols:
            n = store.has_document(col, doc_id)
            if n > 0:
                yield _ev("completed", 1.0, doc_id, {
                    "doc_id": doc_id, "total_chunks": n, "vector_dimensions": cols[col]["dimensions"],
                    "collection": col, "collection_count": store.count(col),
                    "skipped": True, "reason": "duplicate",
                    "existing_filename": store.document_filename(col, doc_id)})
                return

        try:
            doc = load_document(filename, data, clean=params.text_cleaning)
        except NoExtractableText:
            yield _err(doc_id, "no_extractable_text", _NO_TEXT)
            return
        yield _ev("parsing", 0.1, doc_id, {
            "filename": filename, "file_type": doc.file_type, "size_bytes": len(data),
            "pages": doc.pages, "chars": len(doc.text), "collection": col})

        chunks = recursive_chunk(doc.text, params.chunk_size, params.chunk_overlap, params.separators)
        total = len(chunks)
        if total > settings.max_chunks_per_doc:
            yield _err(doc_id, "too_many_chunks",
                       f"El documento genera {total} chunks y el límite es {settings.max_chunks_per_doc}; "
                       "aumenta chunk_size para reducirlos.")
            return
        pages = [bisect_right(doc.page_offsets, c.start) if doc.page_offsets else None for c in chunks]
        pages_end = [bisect_right(doc.page_offsets, c.end - 1) if doc.page_offsets else None for c in chunks]
        yield _ev("chunking", 0.2, doc_id, {
            "total_chunks": total, "chunk_size": params.chunk_size, "chunk_overlap": params.chunk_overlap,
            "chunks": [{"index": c.index, "text": c.text, "start": c.start, "end": c.end, "page": p, "page_end": pe}
                       for c, p, pe in zip(chunks, pages, pages_end)]})

        vectors, bs = [], settings.embedding_batch_size
        for b, i in enumerate(range(0, total, bs)):
            batch = chunks[i:i + bs]
            vecs = embedder.embed([c.text for c in batch])
            if len(vecs) != len(batch) or any(len(v) != embedder.dimensions for v in vecs):
                raise ValueError("embedding dimension mismatch")
            vectors += vecs
            yield _ev("embedding", 0.2 + 0.7 * len(vectors) / total, doc_id, {
                "batch_index": b, "batch_size": len(batch), "embedded": len(vectors), "total_chunks": total,
                "embedding_model": embedder.name, "vector_dimensions": embedder.dimensions,
                "vectors": [{"chunk_index": c.index, "preview": [round(float(x), 3) for x in v[:8]],
                             "norm": math.sqrt(sum(float(x) ** 2 for x in v))}
                            for c, v in zip(batch, vecs)]})

        store.ensure_collection(col, embedder.name, embedder.dimensions)
        writing = True  # tras ensure_collection: un mismatch no debe borrar el documento existente
        store.upsert(col, [f"{doc_id}:{c.index}" for c in chunks], vectors, [c.text for c in chunks],
                     [{"doc_id": doc_id, "filename": filename, "chunk_index": c.index,
                       "start": c.start, "end": c.end, "page": p, "page_end": pe}
                      for c, p, pe in zip(chunks, pages, pages_end)])
        count = store.count(col)
        yield _ev("storing", 0.95, doc_id, {
            "stored": total, "total_chunks": total, "collection": col, "collection_count": count})
        yield _ev("completed", 1.0, doc_id, {
            "doc_id": doc_id, "total_chunks": total, "vector_dimensions": embedder.dimensions,
            "collection": col, "collection_count": count, "skipped": False, "reason": None})
    except Exception:  # incluye UnsupportedFileType y EmbeddingModelMismatch: el router los valida antes
        log.exception("Fallo en la ingesta de %s", doc_id)
        if writing:  # limpia escritura parcial sin enmascarar el error original
            try:
                store.delete_document(col, doc_id)
            except Exception:
                log.exception("Fallo al limpiar %s", doc_id)
        yield _err(doc_id, "internal_error", _INTERNAL)
    finally:
        lock.release()
