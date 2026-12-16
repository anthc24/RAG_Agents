import tomllib
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
VARS = ["MAX_FILE_SIZE_MB", "MAX_CHUNKS_PER_DOC", "CHROMA_PATH",
        "EMBEDDING_MODEL", "EMBEDDING_BATCH_SIZE", "CORS_ORIGINS"]


def _settings():
    from app import config
    if hasattr(config.get_settings, "cache_clear"):
        config.get_settings.cache_clear()
    return config.get_settings()


@pytest.mark.unit
def test_defaults(monkeypatch):
    for v in VARS:
        monkeypatch.delenv(v, raising=False)
    s = _settings()
    assert s.max_file_size_mb == 20
    assert s.max_chunks_per_doc == 2000
    assert s.chroma_path == "./data/chroma"
    assert s.embedding_model == "all-MiniLM-L6-v2"
    assert s.embedding_batch_size == 32
    assert s.cors_origins == ["http://localhost:5173"]


@pytest.mark.unit
def test_env_overrides(monkeypatch):
    monkeypatch.setenv("MAX_FILE_SIZE_MB", "5")
    monkeypatch.setenv("CORS_ORIGINS", "a,b")
    s = _settings()
    assert s.max_file_size_mb == 5
    assert s.cors_origins == ["a", "b"]


@pytest.mark.unit
def test_health():
    from fastapi.testclient import TestClient
    from app.main import create_app
    r = TestClient(create_app()).get("/api/health")
    assert r.status_code == 200
    assert r.json() == {"status": "ok"}


@pytest.mark.unit
def test_env_example_and_gitignore():
    env = (ROOT / ".env.example").read_text(encoding="utf-8")
    for v in VARS:
        assert v in env
    lines = [l.strip() for l in (ROOT / ".gitignore").read_text(encoding="utf-8").splitlines()]
    assert ".env" in lines and "data/" in lines


@pytest.mark.unit
def test_pytest_markers():
    cfg = tomllib.loads((ROOT / "backend" / "pyproject.toml").read_text(encoding="utf-8"))
    markers = " ".join(cfg["tool"]["pytest"]["ini_options"]["markers"])
    for m in ("unit", "integration", "slow"):
        assert m in markers
