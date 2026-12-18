from dataclasses import dataclass

from app.embeddings import get_embedder
from app.vector_store import ChromaStore, EmbeddingModelMismatch


class CollectionNotFound(LookupError):
    pass


@dataclass
class RetrievalResult:
    hits: list[dict]
    discarded: int
    embedding_model: str


def retrieve(
    question: str, collection: str, top_k: int, score_threshold: float, store: ChromaStore
) -> RetrievalResult:
    info = store.collection_info(collection)
    if info is None:
        raise CollectionNotFound(f"La colección '{collection}' no existe")
    model = info["embedding_model"]
    embedder = get_embedder(model)
    vector = embedder.embed([question])[0]
    if len(vector) != info["dimensions"]:
        raise EmbeddingModelMismatch(
            f"La colección '{collection}' usa {model} ({info['dimensions']} dims); "
            f"la consulta produjo {len(vector)} dims"
        )
    if info["count"] == 0:
        return RetrievalResult([], 0, model)
    found = store.search(collection, vector, top_k=min(top_k, info["count"]))
    kept = [h for h in found if h.score >= score_threshold]
    hits = []
    for rank, h in enumerate(kept, 1):
        m = h.metadata
        hits.append(
            {
                "rank": rank,
                "id": h.id,
                "doc_id": m.get("doc_id"),
                "filename": m.get("filename"),
                "chunk_index": m.get("chunk_index"),
                "page": m.get("page"),
                "page_end": m.get("page_end"),
                "start": m.get("start"),
                "end": m.get("end"),
                "score": h.score,
                "text": h.text,
            }
        )
    return RetrievalResult(hits, len(found) - len(kept), model)
