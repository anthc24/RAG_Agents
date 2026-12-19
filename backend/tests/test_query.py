"""T20: motor de consulta (generador de eventos). Sin red: stubs de proveedor + embedder fake."""
import httpx
import pytest

from app.embeddings import FakeEmbedder
from app.llm import ProviderError
from app.pipeline import IngestParams, ingest
from app.query import QueryParams, answer
from app.retrieval import ABSTENTION_MESSAGE, build_messages, parse_citations, retrieve

TEXT = "\n\n".join(f"Párrafo {i}: " + ("palabra%d " % i) * 30 for i in range(8))


class Stub:
    id = "stub:m"

    def __init__(self, tokens=("Hola [1] ", "y [2] ", "[99]"), fail=None):
        self.tokens, self.fail, self.calls = tokens, fail, []

    def stream(self, messages, temperature):
        self.calls.append((messages, temperature))
        yield from self.tokens
        if self.fail:
            raise self.fail


class Forbidden:
    id = "nope"

    def stream(self, messages, temperature):
        raise AssertionError("el proveedor no debe invocarse")
        yield  # pragma: no cover


@pytest.fixture
def docs(store, settings):
    p = IngestParams(chunk_size=200, chunk_overlap=20, collection_name="docs")
    evs = list(ingest("a.txt", TEXT.encode(), p, FakeEmbedder(), store, settings))
    assert evs[-1]["stage"] == "completed"
    return store


def _params(**kw):
    return QueryParams(collection="docs", top_k=3, score_threshold=-1.0, **kw)


def _stages(evs):
    return [e["stage"] for e in evs]


def test_sequence_and_answer_is_concat_of_deltas(docs):
    evs = list(answer("palabra3", _params(), docs, Stub()))
    st = _stages(evs)
    assert st[0] == "retrieval" and st[-1] == "done"
    assert st[1:-1] == ["token"] * 3
    assert evs[-1]["payload"]["answer"] == "".join(e["payload"]["delta"] for e in evs[1:-1])


def test_no_hits_abstains_without_calling_provider(store):
    store.ensure_collection("vacia", "fake", 384)
    evs = list(answer("hola", QueryParams(collection="vacia"), store, Forbidden()))
    assert _stages(evs) == ["retrieval", "done"]
    assert evs[0]["payload"]["hits"] == []
    d = evs[-1]["payload"]
    assert d["abstained"] is True and d["answer"] == ABSTENTION_MESSAGE


def test_provider_abstention_with_spaces_is_abstained(docs):
    evs = list(answer("palabra3", _params(), docs, Stub(tokens=("  " + ABSTENTION_MESSAGE + " \n",))))
    assert evs[-1]["stage"] == "done" and evs[-1]["payload"]["abstained"] is True


def test_citations_and_model(docs):
    evs = list(answer("palabra3", _params(), docs, Stub()))
    d = evs[-1]["payload"]
    n = len(evs[0]["payload"]["hits"])
    assert d["citations"] == parse_citations(d["answer"], n) and 1 in d["citations"]
    assert 99 not in d["citations"]
    assert d["model"] == "stub:m" and d["abstained"] is False


def _check_error(evs, code=None):
    st = _stages(evs)
    assert st[0] == "retrieval" and st[-1] == "error"
    assert "done" not in st and st.count("error") == 1
    assert set(st[1:-1]) <= {"token"}
    return evs[-1]["payload"]


def test_provider_error_midstream_keeps_code(docs):
    err = ProviderError("rate_limited", "cuota agotada")
    p = _check_error(list(answer("palabra3", _params(), docs, Stub(fail=err))))
    assert p["code"] == "rate_limited"


@pytest.mark.parametrize("exc", [httpx.RemoteProtocolError("SECRETO-xyz peer closed"),
                                 RuntimeError("SECRETO-xyz")])
def test_generic_exception_is_internal_error_without_trace(docs, exc):
    p = _check_error(list(answer("palabra3", _params(), docs, Stub(fail=exc))))
    assert p["code"] == "internal_error"
    assert "SECRETO-xyz" not in p["message"] and "Traceback" not in p["message"]


def test_provider_receives_messages_and_temperature(docs):
    stub = Stub()
    params = _params(temperature=0.7)
    evs = list(answer("palabra3", params, docs, stub))
    hits = evs[0]["payload"]["hits"]
    assert stub.calls == [(build_messages("palabra3", hits), 0.7)]


def test_retrieval_scores_rounded_to_3_decimals(docs):
    raw = retrieve("palabra3", "docs", 3, -1.0, docs).hits
    assert any(h["score"] != round(h["score"], 3) for h in raw), "fixture sin scores largos"
    hits = list(answer("palabra3", _params(), docs, Stub()))[0]["payload"]["hits"]
    assert hits and all(h["score"] == round(h["score"], 3) for h in hits)


@pytest.mark.parametrize("tokens", [(), ("  ", "\n")])
def test_b3_empty_output_logs_warning_with_provider_id_only(docs, caplog, tokens):
    with caplog.at_level("WARNING"):
        list(answer("palabra3", _params(), docs, Stub(tokens=tokens)))
    warns = [r for r in caplog.records if r.levelname == "WARNING"]
    assert any("stub:m" in r.getMessage() for r in warns)
    assert all("palabra3" not in r.getMessage() for r in caplog.records)


def test_b3_normal_answer_no_warning(docs, caplog):
    with caplog.at_level("WARNING"):
        list(answer("palabra3", _params(), docs, Stub()))
    assert not [r for r in caplog.records if r.levelname == "WARNING"]


@pytest.mark.parametrize("tokens", [(), ("  ", "\n")])
def test_p17_empty_or_whitespace_output_abstains(docs, tokens):
    evs = list(answer("palabra3", _params(), docs, Stub(tokens=tokens)))
    st = _stages(evs)
    assert st[0] == "retrieval" and st[-1] == "done" and st[1:-1] == ["token"] * len(tokens)
    d = evs[-1]["payload"]
    assert d["answer"] == ABSTENTION_MESSAGE and d["abstained"] is True and d["citations"] == []
