"""Embedders: SentenceTransformer (real) y Fake (determinista, offline)."""
import hashlib
import math
import struct
import threading
from functools import cache
from typing import Protocol

EMBEDDING_MODELS = ("all-MiniLM-L6-v2", "fake")


class UnknownEmbeddingModel(ValueError):
    pass


class Embedder(Protocol):
    name: str
    dimensions: int

    def embed(self, texts: list[str]) -> list[list[float]]: ...


class FakeEmbedder:
    def __init__(self, dimensions: int = 384):
        self.name = "fake"
        self.dimensions = dimensions

    def _one(self, text: str) -> list[float]:
        vals: list[float] = []
        counter = 0
        while len(vals) < self.dimensions:
            block = hashlib.sha256(f"{counter}:{text}".encode()).digest()
            # 8 x uint32 por bloque -> [-1, 1]
            vals += [u / 2**31 - 1 for u in struct.unpack(">8I", block)]
            counter += 1
        vals = vals[: self.dimensions]
        norm = math.sqrt(sum(x * x for x in vals))
        return [float(x / norm) for x in vals]

    def embed(self, texts: list[str]) -> list[list[float]]:
        return [self._one(t) for t in texts]


class SentenceTransformerEmbedder:
    def __init__(self, model_name: str = "all-MiniLM-L6-v2"):
        self.name = model_name
        self.dimensions = 384
        self._model = None
        self._lock = threading.Lock()

    def embed(self, texts: list[str]) -> list[list[float]]:
        if not texts:
            return []
        with self._lock:
            if self._model is None:
                from sentence_transformers import SentenceTransformer

                self._model = SentenceTransformer(self.name)
            model = self._model
        return model.encode(texts, normalize_embeddings=True).tolist()


@cache
def get_embedder(name: str) -> Embedder:
    if name == "fake":
        return FakeEmbedder()
    if name == "all-MiniLM-L6-v2":
        return SentenceTransformerEmbedder()
    raise UnknownEmbeddingModel(
        f"Modelo de embeddings desconocido: {name!r}. Válidos: {', '.join(EMBEDDING_MODELS)}"
    )
