import os
import threading
from dataclasses import dataclass

# Antes de importar chromadb: Settings lee el entorno, así otros clientes en el mismo path coinciden.
os.environ.setdefault("ANONYMIZED_TELEMETRY", "False")

import chromadb  # noqa: E402


class EmbeddingModelMismatch(ValueError):
    pass


@dataclass
class SearchHit:
    id: str
    text: str
    score: float
    metadata: dict


class ChromaStore:
    def __init__(self, path: str):
        self._client = chromadb.PersistentClient(path=path)
        self._lock = threading.Lock()

    def _col(self, name: str):
        return self._client.get_collection(name, embedding_function=None)

    def ensure_collection(self, name: str, embedding_model: str, dimensions: int):
        with self._lock:
            self._ensure_collection(name, embedding_model, dimensions)

    def _ensure_collection(self, name: str, embedding_model: str, dimensions: int):
        existing = {c.name for c in self._client.list_collections()}
        if name in existing:
            md = self._col(name).metadata or {}
            if md.get("embedding_model") != embedding_model or md.get("dimensions") != dimensions:
                raise EmbeddingModelMismatch(
                    f"La colección '{name}' usa {md.get('embedding_model')} "
                    f"({md.get('dimensions')} dims); se pidió {embedding_model} ({dimensions} dims)"
                )
            return
        self._client.create_collection(
            name,
            metadata={
                "embedding_model": embedding_model,
                "dimensions": dimensions,
                "hnsw:space": "cosine",
            },
            embedding_function=None,
        )

    def upsert(self, name, ids, vectors, documents, metadatas):
        clean = [{k: v for k, v in m.items() if v is not None} for m in metadatas]
        col, step = self._col(name), self._client.get_max_batch_size()
        for i in range(0, len(ids), step):
            s = slice(i, i + step)
            col.upsert(
                ids=ids[s], embeddings=vectors[s], documents=documents[s], metadatas=clean[s]
            )

    def search(self, name, query_vector, top_k=5) -> list[SearchHit]:
        r = self._col(name).query(query_embeddings=[query_vector], n_results=top_k)
        hits = [
            SearchHit(i, d, 1 - dist, m)
            for i, d, dist, m in zip(
                r["ids"][0], r["documents"][0], r["distances"][0], r["metadatas"][0]
            )
        ]
        return sorted(hits, key=lambda h: h.score, reverse=True)

    def count(self, name) -> int:
        return self._col(name).count()

    def has_document(self, name, doc_id) -> int:
        return len(self._col(name).get(where={"doc_id": doc_id})["ids"])

    def document_filename(self, name, doc_id) -> str | None:
        r = self._col(name).get(where={"doc_id": doc_id}, limit=1, include=["metadatas"])
        return r["metadatas"][0].get("filename") if r["metadatas"] else None

    def delete_document(self, name, doc_id) -> int:
        col = self._col(name)
        ids = col.get(where={"doc_id": doc_id})["ids"]
        if ids:
            col.delete(ids=ids)
        return len(ids)

    def _info(self, name: str) -> dict:
        col = self._col(name)
        md = col.metadata or {}
        return {
            "name": name,
            "embedding_model": md.get("embedding_model"),
            "dimensions": md.get("dimensions"),
            "count": col.count(),
        }

    def list_collections(self) -> list[dict]:
        return [self._info(c.name) for c in self._client.list_collections()]

    def collection_info(self, name: str) -> dict | None:
        if name not in {c.name for c in self._client.list_collections()}:
            return None
        return self._info(name)
