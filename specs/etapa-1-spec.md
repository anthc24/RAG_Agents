# Spec — Etapa 1: Núcleo Visual e Ingesta

> Deriva de `AGENTS.md` §10 (se asume aprobada). Contrato API/SSE: [contracts/ingestion-api.md](contracts/ingestion-api.md). Tareas: [tasks.md](tasks.md).

## 1. Objetivo
Subir un `.pdf`/`.txt`/`.md`, configurar la ingesta, y ver animarse con **datos reales** el flujo `Documento → Chunks → Embeddings → ChromaDB`, quedando los vectores persistidos en disco.

## 2. Dentro de alcance
- Backend FastAPI: extracción (`pypdf`, lectura directa txt/md), limpieza básica, chunking **recursivo**, embeddings (`all-MiniLM-L6-v2` real + `FakeEmbedder` determinista), ChromaDB persistente, stream SSE.
- Duplicados: solo **omitir** (por hash del archivo).
- Regla **colección = un modelo de embeddings** (rechazo con `409`).
- Límites por `.env`: 20 MB por archivo, 2 000 chunks por documento.
- PDF sin texto → evento `error` con mención a OCR.
- Frontend React + Vite (TypeScript): formulario con presets, lienzo animado de 4 etapas conectado al SSE real, inspector de chunk con overlap resaltado y muestra de vector.
- Animación solo modo `normal`.

## 3. Fuera de alcance (no implementar)
LLM y consulta por UI · otros chunkings (párrafos, fijo, semántico) · duplicados `reemplazar`/`versionar` · modos de animación `paso a paso`/`rápido` · `tags`/`language` · OCR · `.docx/.csv/.html`/URLs · mapa 2D/3D · inspector/borrado de colecciones en UI · auth.

## 4. Arquitectura y layout

```text
backend/
  pyproject.toml            # deps + pytest markers: unit, integration, slow
  app/
    config.py               # Settings (dataclass + os.getenv), get_settings()
    main.py                 # create_app(), CORS, router
    api.py                  # endpoints /api/* (finos)
    pipeline.py             # ingest(...) -> Iterator[dict] (eventos del contrato)
    vector_store.py         # ChromaStore
    embeddings.py           # Embedder, FakeEmbedder, SentenceTransformerEmbedder, get_embedder
    ingestion/
      loaders.py            # load_document(), clean_text()
      chunking.py           # recursive_chunk()
  tests/                    # pytest; conftest con tmp CHROMA_PATH y FakeEmbedder
frontend/
  package.json, vite.config.ts (vitest + jsdom)
  src/
    api/contract.ts         # tipos TS espejo del contrato
    api/ingestClient.ts     # parseSSE(), streamIngest()
    state/pipelineReducer.ts
    presets.ts
    components/IngestForm.tsx, PipelineCanvas.tsx, ChunkInspector.tsx
    App.tsx
```

- `pipeline.ingest` es **síncrono** (embedding es CPU-bound); el endpoint lo envuelve en `StreamingResponse` (Starlette lo itera en threadpool).
- El pipeline no conoce FastAPI: recibe `bytes`, parámetros, `Embedder` y `ChromaStore` → testeable sin HTTP.

## 5. Variables de entorno (`.env.example`)
| Variable | Default |
| :--- | :--- |
| `MAX_FILE_SIZE_MB` | `20` |
| `MAX_CHUNKS_PER_DOC` | `2000` |
| `CHROMA_PATH` | `./data/chroma` |
| `EMBEDDING_MODEL` | `all-MiniLM-L6-v2` |
| `EMBEDDING_BATCH_SIZE` | `32` |
| `CORS_ORIGINS` | `http://localhost:5173` (lista separada por comas) |

## 6. Presets de ingesta (frontend)
| Preset | `chunk_size` | `chunk_overlap` |
| :--- | :--- | :--- |
| Equilibrado *(default)* | 500 | 75 |
| Alta precisión | 400 | 60 |
| Documentos largos | 800 | 120 |

## 7. Criterio de "Hecho" de la Etapa 1 (AGENTS §10.4)
1. **Automático** (`backend/tests/test_e2e_stage1.py`, sin red): `POST /api/ingest` con `.txt` y `embedding_model=fake` → stream termina en `completed` → se crea un **nuevo** `ChromaStore` sobre el mismo `CHROMA_PATH` → `search(FakeEmbedder.embed([texto_de_un_chunk]))` devuelve ese chunk en primera posición.
2. **Manual** (documentado en `README.md`): subir un PDF real con `all-MiniLM-L6-v2` y ver las 4 etapas con nº de chunks, dimensión `384` y muestra del vector.
3. Suite completa backend (`pytest -m "not slow"`) y frontend (`vitest run`) en verde.
