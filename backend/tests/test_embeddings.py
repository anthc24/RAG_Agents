"""T4: embeddings (real + fake)."""
import json
import math
import os
import subprocess
import sys
from pathlib import Path

import pytest

from app.embeddings import (
    FakeEmbedder,
    SentenceTransformerEmbedder,
    UnknownEmbeddingModel,
    get_embedder,
)

BACKEND = Path(__file__).resolve().parents[1]


def _norm(v):
    return math.sqrt(sum(x * x for x in v))


def _cos(a, b):
    return sum(x * y for x, y in zip(a, b)) / (_norm(a) * _norm(b))


def _run(code: str, **env) -> str:
    e = {**os.environ, **env}
    r = subprocess.run([sys.executable, "-c", code], cwd=BACKEND, env=e,
                       capture_output=True, text=True, check=True)
    return r.stdout.strip()


@pytest.mark.unit
def test_fake_shape_norm_and_float_type():
    vecs = FakeEmbedder().embed(["a", "b"])
    assert len(vecs) == 2
    for v in vecs:
        assert len(v) == 384
        assert all(type(x) is float for x in v)
        assert abs(_norm(v) - 1) < 1e-6
    assert FakeEmbedder().name == "fake" and FakeEmbedder().dimensions == 384
    e8 = FakeEmbedder(dimensions=8)
    assert len(e8.embed(["a"])[0]) == 8 and e8.dimensions == 8


@pytest.mark.unit
def test_fake_deterministic_across_instances_and_processes():
    a = FakeEmbedder().embed(["hola mundo"])[0]
    assert a == FakeEmbedder().embed(["hola mundo"])[0]
    code = ("import json; from app.embeddings import FakeEmbedder; "
            "print(json.dumps(FakeEmbedder().embed(['hola mundo'])[0][:5]))")
    out = json.loads(_run(code, PYTHONHASHSEED="123"))
    assert out == a[:5]


@pytest.mark.unit
def test_fake_distinct_texts_differ_identical_cosine_one():
    e = FakeEmbedder()
    v1, v2, v3 = e.embed(["gato", "perro", "gato"])
    assert v1 != v2
    assert abs(_cos(v1, v3) - 1) < 1e-6


@pytest.mark.unit
def test_embed_empty_list():
    assert FakeEmbedder().embed([]) == []


@pytest.mark.unit
def test_get_embedder_fake_cached_and_unknown():
    e = get_embedder("fake")
    assert isinstance(e, FakeEmbedder)
    assert get_embedder("fake") is e
    with pytest.raises(UnknownEmbeddingModel):
        get_embedder("nope")
    assert issubclass(UnknownEmbeddingModel, ValueError)


@pytest.mark.unit
def test_import_and_construction_do_not_import_sentence_transformers():
    assert _run("import app.embeddings, sys; "
                "print('sentence_transformers' in sys.modules)") == "False"
    code = ("import sys; from app.embeddings import SentenceTransformerEmbedder, get_embedder; "
            "e = SentenceTransformerEmbedder(); g = get_embedder('all-MiniLM-L6-v2'); "
            "print(e.name, e.dimensions, 'sentence_transformers' in sys.modules)")
    assert _run(code) == "all-MiniLM-L6-v2 384 False"


@pytest.mark.slow
def test_sentence_transformer_real_model():
    pytest.importorskip("sentence_transformers")
    v = SentenceTransformerEmbedder().embed(["hola"])[0]
    assert len(v) == 384
    assert abs(_norm(v) - 1) < 1e-3


@pytest.mark.slow
def test_sentence_transformer_gpu_matches_cpu():
    torch = pytest.importorskip("torch")
    st = pytest.importorskip("sentence_transformers")
    if not torch.cuda.is_available():
        pytest.skip("CUDA no disponible")
    texts = [
        "La capital de Francia es París.",
        "El gato duerme sobre el sofá durante toda la tarde.",
        "Los embeddings representan el significado del texto como vectores.",
        "Mañana lloverá en la costa, según el pronóstico del tiempo.",
    ]
    emb = SentenceTransformerEmbedder()
    gpu = emb.embed(texts)
    assert next(emb._model.parameters()).device.type == "cuda"
    cpu = st.SentenceTransformer("all-MiniLM-L6-v2", device="cpu").encode(
        texts, normalize_embeddings=True
    )
    for g, c in zip(gpu, cpu):
        assert _cos(g, [float(x) for x in c]) >= 0.9999
