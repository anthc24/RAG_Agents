import logging
from collections.abc import Iterator
from dataclasses import dataclass

from app.llm import ProviderError
from app.retrieval import ABSTENTION_MESSAGE, build_messages, parse_citations, retrieve


@dataclass
class QueryParams:
    collection: str = "default"
    top_k: int = 4
    score_threshold: float = 0.25
    temperature: float = 0.2


def answer(question: str, params: QueryParams, store, provider) -> Iterator[dict]:
    # CollectionNotFound / EmbeddingModelMismatch se propagan: el router los traduce a 404/409 antes del stream.
    res = retrieve(question, params.collection, params.top_k, params.score_threshold, store)
    hits = res.hits
    yield {
        "stage": "retrieval",
        "payload": {
            "collection": params.collection,
            "embedding_model": res.embedding_model,
            "top_k": params.top_k,
            "score_threshold": params.score_threshold,
            "discarded": res.discarded,
            "hits": [{**h, "score": round(h["score"], 3)} for h in hits],
        },
    }
    if not hits:
        yield _done(ABSTENTION_MESSAGE, [], True, provider.id)
        return
    parts: list[str] = []
    try:
        # build_messages usa los hits con score sin redondear (no afecta al prompt).
        for delta in provider.stream(build_messages(question, hits), params.temperature):
            parts.append(delta)
            yield {"stage": "token", "payload": {"delta": delta}}
    except ProviderError as e:
        yield {"stage": "error", "payload": {"code": e.code, "message": e.message}}
        return
    except Exception:
        yield {"stage": "error", "payload": {"code": "internal_error", "message": "Error interno al generar la respuesta."}}
        return
    text = "".join(parts)
    if not text.strip():
        logging.getLogger(__name__).warning("Salida vacia del proveedor %s; se abstiene", provider.id)
        yield _done(ABSTENTION_MESSAGE, [], True, provider.id)
        return
    yield _done(text, parse_citations(text, len(hits)), text.strip() == ABSTENTION_MESSAGE, provider.id)


def _done(text, citations, abstained, model) -> dict:
    return {"stage": "done", "payload": {"answer": text, "citations": citations, "abstained": abstained, "model": model}}
