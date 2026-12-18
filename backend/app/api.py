import json
import threading
from functools import lru_cache
from pathlib import Path

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field, field_validator

from app.config import Settings, get_settings
from app.embeddings import EMBEDDING_MODELS, UnknownEmbeddingModel, get_embedder
from app.llm import get_provider, list_models
from app.pipeline import IngestParams, ingest
from app.query import QueryParams, answer
from app.vector_store import ChromaStore

router = APIRouter(prefix="/api")

COLLECTION_RE = r"^[a-zA-Z0-9][a-zA-Z0-9._-]{1,61}[a-zA-Z0-9]$"
ALLOWED_EXT ={".pdf", ".txt", ".md"}
DEFAULT_SEPARATORS = '["\\n\\n", "\\n", ". ", " ", ""]'


_store_lock = threading.Lock()


@lru_cache
def _store_for(path: str) -> ChromaStore:
    return ChromaStore(path)


def _locked_store_for(path: str) -> ChromaStore:
    # lru_cache no serializa fallos de caché concurrentes: Chroma lanza KeyError al crear 2 clientes.
    with _store_lock:
        return _store_for(path)


def get_store(settings: Settings = Depends(get_settings)) -> ChromaStore:
    return _locked_store_for(settings.chroma_path)


class CollectionOut(BaseModel):
    name: str
    embedding_model: str
    dimensions: int
    count: int


@router.get("/collections", response_model=list[CollectionOut])
def list_collections(store: ChromaStore = Depends(get_store)):
    return store.list_collections()


def _parse_separators(raw: str) -> list[str]:
    try:
        seps = json.loads(raw)
    except ValueError:
        seps = None
    if not isinstance(seps, list) or not seps or not all(isinstance(s, str) for s in seps):
        raise HTTPException(422, "separators debe ser una lista JSON de strings no vacía")
    return seps


@router.post("/ingest")
async def ingest_endpoint(
    file: UploadFile = File(...),
    chunk_size: int = Form(500, ge=100, le=2000),
    chunk_overlap: int = Form(75, ge=0),
    embedding_model: str | None = Form(None),
    collection_name: str = Form("default", pattern=r"^[a-zA-Z0-9][a-zA-Z0-9._-]{1,61}[a-zA-Z0-9]$"),
    separators: str = Form(DEFAULT_SEPARATORS),
    text_cleaning: bool = Form(True),
    settings: Settings = Depends(get_settings),
    store: ChromaStore = Depends(get_store),
):
    model = embedding_model or settings.embedding_model
    if model not in EMBEDDING_MODELS:
        raise HTTPException(422, f"embedding_model debe ser uno de {list(EMBEDDING_MODELS)}")
    if chunk_overlap >= chunk_size:
        raise HTTPException(422, "chunk_overlap debe ser menor que chunk_size")
    seps = _parse_separators(separators)
    filename = file.filename or ""
    if Path(filename).suffix.lower() not in ALLOWED_EXT:
        raise HTTPException(415, "Tipo de archivo no soportado (.pdf, .txt, .md)")
    limit = settings.max_file_size_mb * 1024 * 1024
    data = await file.read(limit + 1)
    if len(data) > limit:
        raise HTTPException(413, f"El archivo supera {settings.max_file_size_mb} MB")

    embedder = get_embedder(model)
    for c in store.list_collections():
        if c["name"] == collection_name and (
            c["embedding_model"] != embedder.name or c["dimensions"] != embedder.dimensions
        ):
            raise HTTPException(
                409,
                f"La colección '{collection_name}' usa el modelo '{c['embedding_model']}' "
                f"({c['dimensions']} dims); se pidió '{embedder.name}' ({embedder.dimensions} dims)",
            )

    params = IngestParams(chunk_size, chunk_overlap, collection_name, seps, text_cleaning)

    def gen():
        for e in ingest(filename, data, params, embedder, store, settings):
            yield f"event: {e['stage']}\ndata: {json.dumps(e, ensure_ascii=False)}\n\n"

    return StreamingResponse(gen(), media_type="text/event-stream", headers={"Cache-Control": "no-cache"})


def get_llm_transport():
    return None  # los tests inyectan httpx.MockTransport


@router.get("/models")
def models(settings: Settings = Depends(get_settings), transport=Depends(get_llm_transport)):
    return list_models(settings, transport)


class QueryIn(BaseModel):
    question: str = Field(min_length=1, max_length=2000)
    collection: str = Field("default", pattern=COLLECTION_RE)
    model: str = "demo"
    top_k: int = Field(4, ge=1, le=20)
    score_threshold: float = Field(0.25, ge=0, le=1)
    temperature: float = Field(0.2, ge=0, le=2)

    @field_validator("question")
    @classmethod
    def _strip(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("question no puede estar vacía")
        return v


@router.post("/query")
def query_endpoint(
    body: QueryIn,
    settings: Settings = Depends(get_settings),
    store: ChromaStore = Depends(get_store),
    transport=Depends(get_llm_transport),
):
    try:
        provider = get_provider(body.model, settings, transport)
    except ValueError as e:
        raise HTTPException(422, str(e))
    info = store.collection_info(body.collection)
    if info is None:
        raise HTTPException(404, f"La colección '{body.collection}' no existe")
    try:
        embedder = get_embedder(info["embedding_model"])
    except UnknownEmbeddingModel:
        raise HTTPException(409, f"La colección usa el modelo '{info['embedding_model']}', que este servidor no puede cargar")
    if embedder.dimensions != info["dimensions"]:
        raise HTTPException(
            409,
            f"La colección usa el modelo '{info['embedding_model']}' ({info['dimensions']} dims); "
            f"el embedder resuelto tiene {embedder.dimensions} dims",
        )
    params = QueryParams(body.collection, body.top_k, body.score_threshold, body.temperature)

    def gen():
        for e in answer(body.question, params, store, provider):
            yield f"event: {e['stage']}\ndata: {json.dumps(e, ensure_ascii=False)}\n\n"

    return StreamingResponse(gen(), media_type="text/event-stream", headers={"Cache-Control": "no-cache"})
