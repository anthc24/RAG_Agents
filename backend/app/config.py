import os
from dataclasses import dataclass, field
from functools import lru_cache


@dataclass(frozen=True)
class Settings:
    max_file_size_mb: int
    max_chunks_per_doc: int
    chroma_path: str
    embedding_model: str
    embedding_batch_size: int
    cors_origins: list[str]
    gemini_api_key: str = ""
    gemini_models: list[str] = field(default_factory=lambda: ["gemini-flash-latest", "gemini-3.5-flash-lite"])
    llm_timeout_s: float = 60.0


@lru_cache
def get_settings() -> Settings:
    e = os.environ.get
    return Settings(
        max_file_size_mb=int(e("MAX_FILE_SIZE_MB", 20)),
        max_chunks_per_doc=int(e("MAX_CHUNKS_PER_DOC", 2000)),
        chroma_path=e("CHROMA_PATH", "./data/chroma"),
        embedding_model=e("EMBEDDING_MODEL", "all-MiniLM-L6-v2"),
        embedding_batch_size=int(e("EMBEDDING_BATCH_SIZE", 32)),
        cors_origins=[o.strip() for o in e("CORS_ORIGINS", "http://localhost:5173").split(",") if o.strip()],
        gemini_api_key=e("GEMINI_API_KEY", ""),
        gemini_models=[m.strip() for m in e("GEMINI_MODELS", "gemini-flash-latest,gemini-3.5-flash-lite").split(",") if m.strip()],
        llm_timeout_s=float(e("LLM_TIMEOUT_S", 60)),
    )
