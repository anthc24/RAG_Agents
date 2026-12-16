from dataclasses import replace

import pytest

from app.config import Settings
from app.embeddings import FakeEmbedder
from app.vector_store import ChromaStore


@pytest.fixture
def store(tmp_path):
    return ChromaStore(str(tmp_path / "chroma"))


@pytest.fixture
def embedder():
    return FakeEmbedder()


@pytest.fixture
def settings(tmp_path):
    return Settings(
        max_file_size_mb=20,
        max_chunks_per_doc=2000,
        chroma_path=str(tmp_path / "chroma"),
        embedding_model="fake",
        embedding_batch_size=4,
        cors_origins=["http://localhost:5173"],
    )
