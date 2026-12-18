"""Dos ingestas simultaneas contra un uvicorn real (reproduce el cuelgue visto con Playwright)."""
import json
import os
import socket
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import httpx
import pytest

pytestmark = pytest.mark.integration
BACKEND = Path(__file__).resolve().parents[1]


@pytest.fixture
def server(tmp_path):
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    env = {**os.environ, "EMBEDDING_MODEL": "fake", "CHROMA_PATH": str(tmp_path / "chroma")}
    proc = subprocess.Popen(
        [sys.executable, "-m", "uvicorn", "app.main:app", "--port", str(port), "--log-level", "warning"],
        cwd=BACKEND, env=env, stdout=subprocess.DEVNULL, stderr=(tmp_path / "uvicorn.err").open("wb"),
    )
    url = f"http://127.0.0.1:{port}"
    try:
        for _ in range(100):
            try:
                if httpx.get(f"{url}/api/health", timeout=1).status_code == 200:
                    break
            except httpx.HTTPError:
                time.sleep(0.2)
        else:
            pytest.fail("uvicorn no arranco")
        yield url
    finally:
        proc.kill()
        print((tmp_path / "uvicorn.err").read_text(errors="replace")[-2500:])
        proc.wait()


def _ingest(url, name, text, collection):
    stages = []
    with httpx.stream(
        "POST", f"{url}/api/ingest", timeout=30,
        files={"file": (name, text.encode(), "text/plain")},
        data={"collection_name": collection, "embedding_model": "fake"},
    ) as r:
        assert r.status_code == 200, r.read()
        for line in r.iter_lines():
            if line.startswith("data:"):
                stages.append(json.loads(line[5:])["stage"])
    return stages


def _run(url, jobs):
    with ThreadPoolExecutor(len(jobs)) as ex:
        futs = [ex.submit(_ingest, url, *j) for j in jobs]
        return [f.result(timeout=30) for f in futs]


def _text(tag, n=2000):
    return " ".join(f"{tag} palabra{i} contenido de prueba." for i in range(n))


@pytest.mark.parametrize("same_collection", [False, True], ids=["colecciones_distintas", "misma_coleccion"])
def test_dos_ingestas_simultaneas_completan(server, same_collection):
    jobs = [
        ("a.txt", _text("alfa"), "col-uno"),
        ("b.txt", _text("beta"), "col-uno" if same_collection else "col-dos"),
    ]
    for stages in _run(server, jobs):
        assert stages[-1] == "completed", stages


# --- T15 criterios 5 y 6: carreras a nivel de ingest(), sin uvicorn ---
import threading  # noqa: E402

from app.embeddings import FakeEmbedder  # noqa: E402
from app.pipeline import IngestParams, ingest  # noqa: E402

_DATA = _text("gamma", 200).encode()


def _completed(events):
    return [e for e in events if e["stage"] == "completed"]


@pytest.mark.integration
def test_c5_misma_ingesta_concurrente_un_solo_escritor(store, embedder, settings, monkeypatch):
    barrier = threading.Barrier(2, timeout=1)
    orig = store.list_collections

    def gated():  # ambos hilos pasan el precheck antes de escribir (si no hay lock, el segundo espera <=1s)
        r = orig()
        try:
            barrier.wait()
        except threading.BrokenBarrierError:
            pass
        return r

    monkeypatch.setattr(store, "list_collections", gated)
    run = lambda: list(ingest("a.txt", _DATA, IngestParams(collection_name="col-t15"), embedder, store, settings))
    with ThreadPoolExecutor(2) as ex:
        results = [f.result(timeout=30) for f in [ex.submit(run), ex.submit(run)]]
    done = [_completed(r) for r in results]
    assert all(len(d) == 1 for d in done), results
    assert sorted(d[0]["payload"]["skipped"] for d in done) == [False, True]
    total = done[0][0]["payload"]["total_chunks"]
    assert store.count("col-t15") == total


@pytest.mark.integration
def test_c6_mismatch_en_carrera_no_borra_documento_existente(store, embedder, settings, monkeypatch):
    params = IngestParams(collection_name="col-t15")
    first = list(ingest("a.txt", _DATA, params, embedder, store, settings))
    doc_id, n = first[-1]["doc_id"], first[-1]["payload"]["total_chunks"]
    assert first[-1]["stage"] == "completed" and store.has_document("col-t15", doc_id) == n

    deleted = []
    orig_delete = store.delete_document
    monkeypatch.setattr(store, "delete_document", lambda *a: (deleted.append(a), orig_delete(*a))[1])
    monkeypatch.setattr(store, "list_collections", lambda: [])  # simula la carrera: el precheck no ve la coleccion
    other = FakeEmbedder()
    other.name = "otro-modelo"
    events = list(ingest("a.txt", _DATA, params, other, store, settings))

    assert events[-1]["stage"] == "error"
    assert deleted == []
    assert store.has_document("col-t15", doc_id) == n
