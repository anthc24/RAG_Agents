# Tareas — Etapa 1

> **Estado: CERRADA (2026-12-18).** T1–T15 (+T3b, T11b, T12b) hechas. Backend 161 tests (+2 slow con modelo real), vitest 77, build OK, E2E Playwright 2/2 en paralelo; comprobación manual con PDF real + MiniLM (384 dims). Pendientes no bloqueantes en la tabla final.

> Spec: [etapa-1-spec.md](etapa-1-spec.md) · Contrato: [contracts/ingestion-api.md](contracts/ingestion-api.md)
> Ciclo por tarea: RED → GREEN → VERIFY → REVIEW → COMMIT. Una tarea a la vez, en orden.
> Etiquetas: `[S]` pequeña (sin explorer ni review) · `[M]` normal · `[RAG]` añade `rag-pipeline-reviewer`.
> Tests backend: `backend/tests/`, pytest. Tests frontend: `frontend/src/**/*.test.ts(x)`, vitest + Testing Library.

## Backend

### [x] T1 [S] — Esqueleto backend y configuración
- **Objetivo**: proyecto FastAPI arrancable con settings por entorno.
- **Archivos**: `backend/pyproject.toml`, `backend/app/{__init__,config,main}.py`, `.env.example`, `.gitignore`, `backend/tests/{__init__,test_config}.py` (`conftest.py` se crea cuando haga falta, T5/T6; el import de `app` depende de `tests/__init__.py` + modo `prepend` de pytest).
- **Interfaz**: `app.config.Settings` (dataclass: `max_file_size_mb, max_chunks_per_doc, chroma_path, embedding_model, embedding_batch_size, cors_origins: list[str]`), `app.config.get_settings() -> Settings`, `app.main.create_app() -> FastAPI`.
- **Contrato**: `GET /api/health` → `200 {"status":"ok"}`.
- **Criterios**:
  1. Sin variables de entorno, `get_settings()` devuelve los defaults de spec §5.
  2. `MAX_FILE_SIZE_MB=5` y `CORS_ORIGINS=a,b` se reflejan (`5`, `["a","b"]`).
  3. `GET /api/health` responde `200 {"status":"ok"}`.
  4. `.env.example` lista las 6 variables; `.gitignore` incluye `.env` y `data/`.
  5. `pyproject.toml` declara markers `unit`, `integration`, `slow`.

### [x] T2 [M] — Extracción de texto y limpieza
- **Objetivo**: convertir bytes de `.pdf/.txt/.md` en texto limpio con offsets de página.
- **Archivos**: `backend/app/ingestion/{__init__,loaders}.py`, `backend/tests/test_loaders.py`.
- **Interfaz**: `load_document(filename: str, data: bytes, clean: bool = True) -> LoadedDocument` (dataclass `text, file_type: "pdf"|"txt"|"md", pages: int|None, page_offsets: list[int]|None`); `clean_text(text: str) -> str`; excepciones `UnsupportedFileType`, `NoExtractableText`.
- **Criterios**:
  1. `.txt` y `.md` UTF-8 se leen literal (con `clean=False`); extensión en mayúsculas (`A.TXT`) se acepta.
  2. Extensión no soportada (`.docx`) → `UnsupportedFileType`.
  3. PDF con texto → `pages` correcto y `page_offsets[i]` = offset de inicio de la página `i+1` en `text`.
  4. PDF sin texto (p. ej. `PdfWriter().add_blank_page`) → `NoExtractableText` con `"OCR"` en el mensaje.
  5. Texto con < 20 caracteres no blancos → `NoExtractableText`.
  6. `clean_text`: colapsa espacios/tabs repetidos, normaliza `\r\n`→`\n`, reduce ≥3 saltos a 2, une palabras cortadas por guion a final de línea (`"pala-\nbra"`→`"palabra"`), `strip()` final.

### [x] T3 [M] [RAG] — Chunking recursivo
- **Objetivo**: dividir texto respetando separadores, tamaño y solapamiento, con offsets reales.
- **Archivos**: `backend/app/ingestion/chunking.py`, `backend/tests/test_chunking.py`.
- **Interfaz**: `recursive_chunk(text: str, chunk_size: int, chunk_overlap: int, separators: list[str] = DEFAULT_SEPARATORS) -> list[Chunk]`; dataclass `Chunk(index: int, text: str, start: int, end: int)`; `DEFAULT_SEPARATORS = ["\n\n", "\n", ". ", " ", ""]`.
- **Criterios**:
  1. Ningún chunk supera `chunk_size` caracteres; ninguno vacío ni solo espacios.
  2. `text[c.start:c.end] == c.text` para todo chunk; `index` consecutivo desde 0.
  3. Solape entre consecutivos (`max(0, prev.end - cur.start)`) siempre `≤ chunk_overlap`; `chunk_overlap = 0` → sin solape. En texto continuo sin `\n` (solo palabras, ~3 000 chars, size 500, overlap 75) todo par consecutivo solapa `> 0`. (Si el corte cae en un separador de mayor nivel, p. ej. entre párrafos, el solape puede ser 0: semántica estándar del splitter recursivo.)
  4. Todo carácter no blanco del texto pertenece a algún rango `[start, end)`.
  5. Prefiere el separador de mayor nivel: texto de 2 párrafos que caben cada uno en `chunk_size` → exactamente 2 chunks, uno por párrafo.
  6. Texto sin separadores (una "palabra" de 1 200 chars, size 500) → corte duro, 3 chunks.
  7. `chunk_overlap >= chunk_size` o `chunk_size <= 0` → `ValueError`.
  8. Determinista: misma entrada → misma salida.

### [x] T3b [M] [RAG] — Solape real en prosa y ventana redundante (hallazgos rag-review T3)
- **Limitaciones conocidas (aceptadas en review)**: solape 0 entre párrafos (`\n\n`) por diseño; si la pieza siguiente mide ~`chunk_size` (línea/oración larga) no cabe el retroceso y el solape es 0 (texto mixto: 42/69 pares con solape); con un chunk previo más corto que el overlap, el siguiente puede empezar antes del inicio del previo o cruzar un `\n\n` interno (raro, benigno). Revisar en Etapa 3 (comparador de chunking).
- **Objetivo**: que `chunk_overlap` tenga efecto visible en prosa normal (hoy la cola solo conserva piezas completas ≤ overlap, así que con oraciones de 100–200 chars el solape suele ser 0) y eliminar el chunk residual redundante del corte duro.
- **Archivos**: `backend/app/ingestion/chunking.py`, `backend/tests/test_chunking.py`.
- **Interfaz**: sin cambios.
- **Criterios**:
  1. Prosa sin saltos de línea con oraciones de 120–200 chars (~3 000 chars, size 500, overlap 75) → todo par consecutivo solapa `> 0` y `≤ 75`; el solape empieza en límite de palabra (`text[cur.start-1]` es blanco o `cur.start` coincide con un inicio de pieza).
  2. Corte duro: nunca un chunk con `end ≤ prev.end` (largos 501, 520, 575, 576 con 500/75). *RED: ya pasaba con la implementación de T3 — el hallazgo del rag-review no se reproduce; queda como test de regresión, sin cambio de código.*
  3. Todos los criterios de T3 siguen en verde.

### [x] T4 [M] [RAG] — Embeddings (real + fake)
- **Objetivo**: interfaz intercambiable de embedders; fake determinista para tests/demo offline.
- **Archivos**: `backend/app/embeddings.py`, `backend/tests/test_embeddings.py`.
- **Interfaz**: `Protocol Embedder` (`name: str`, `dimensions: int`, `embed(texts: list[str]) -> list[list[float]]`); `FakeEmbedder(dimensions=384)` (`name="fake"`); `SentenceTransformerEmbedder(model_name="all-MiniLM-L6-v2")` (import perezoso, `normalize_embeddings=True`); `get_embedder(name: str) -> Embedder` (cacheado); `UnknownEmbeddingModel`.
- **Criterios**:
  1. `FakeEmbedder.embed(["a","b"])` → 2 vectores de 384 floats, norma L2 = 1 (±1e-6).
  2. Determinista entre instancias y procesos (basado en `hashlib`, no `hash()`).
  3. Textos distintos → vectores distintos; texto idéntico → similitud coseno 1.
  4. `embed([])` → `[]`.
  5. `get_embedder("fake")` devuelve `FakeEmbedder`; nombre desconocido → `UnknownEmbeddingModel`.
  6. Importar `app.embeddings` **no** importa `sentence_transformers` (comprobar `sys.modules`).
  7. `@pytest.mark.slow`: `SentenceTransformerEmbedder` devuelve 384 dims y norma 1 (excluido por defecto).
  8. `@pytest.mark.slow` (si `torch.cuda.is_available()`; si no, skip): el modelo se carga en `cuda`, y el mismo texto embebido en CPU y en GPU da coseno ≥ 0.9999 (la colección guarda el modelo, no el dispositivo).
- **Estado**: cerrada tras reapertura — 7 y 8 PASS con torch 2.11.0+cu128 + sentence-transformers 6.3.0 en RTX 4060 (2000×500 chars: GPU 2.7 s vs CPU 26 s; coseno CPU/GPU ≥ 0.9999). Ejecutar con `pytest -m slow`. La instalación con GPU se documenta en README (T13); `pyproject.toml` no fija PyTorch CUDA (la app debe funcionar sin NVIDIA).

### [x] T5 [M] [RAG] — Vector store ChromaDB persistente
- **Objetivo**: envolver Chroma con la regla colección = un modelo y operaciones `upsert/search/list/delete`.
- **Archivos**: `backend/app/vector_store.py`, `backend/tests/test_vector_store.py`.
- **Interfaz**: `ChromaStore(path: str)`; métodos `ensure_collection(name, embedding_model, dimensions) -> None`; `upsert(name, ids, vectors, documents, metadatas) -> None`; `search(name, query_vector, top_k=5) -> list[SearchHit]` (dataclass `id, text, score, metadata`); `count(name) -> int`; `has_document(name, doc_id) -> int` (nº de chunks guardados, 0 si no); `list_collections() -> list[dict]` (forma de `GET /api/collections`); `delete_document(name, doc_id) -> int`; excepción `EmbeddingModelMismatch`.
- **Criterios**:
  1. `ensure_collection` crea la colección con metadata `embedding_model`, `dimensions`, `hnsw:space=cosine`; llamarla de nuevo con el mismo modelo es idempotente.
  2. Mismo nombre con otro modelo o dimensión → `EmbeddingModelMismatch` (mensaje con ambos modelos).
  3. Tras `upsert`, `search` con el vector de un chunk lo devuelve primero con `score ≈ 1`; resultados ordenados por score desc.
  4. **Persistencia**: datos escritos con un `ChromaStore` se leen con otro nuevo sobre el mismo `path` (`tmp_path`).
  5. Metadatos con valor `None` se omiten al guardar (no falla Chroma).
  6. `has_document`, `count`, `delete_document` y `list_collections` reflejan el estado real.
  7. *(rag-review T5)* La métrica efectiva es coseno: dos vectores ortogonales normalizados → `score ≈ 0` (±1e-3), no `-1` (que sería L2).
  8. *(rag-review T5)* `upsert` trocea en lotes de `client.get_max_batch_size()`: con `tope + 1` vectores (tope real 5461 en chromadb 1.5.9; no se puede parchear porque lo valida el binding Rust) se guardan todos.
  9. *(rag-review T5)* `search` con `top_k` mayor que el nº de vectores devuelve todos sin error; colección vacía → `[]`.

### [x] T6 [M] [RAG] — Pipeline de ingesta (generador de eventos)
- **Objetivo**: orquestar load → chunk → embed (por lotes) → store emitiendo los eventos del contrato §2.
- **Archivos**: `backend/app/pipeline.py`, `backend/tests/test_pipeline.py`.
- **Interfaz**: `ingest(filename: str, data: bytes, params: IngestParams, embedder: Embedder, store: ChromaStore, settings: Settings) -> Iterator[dict]`; dataclass `IngestParams(chunk_size=500, chunk_overlap=75, collection_name="default", separators=DEFAULT_SEPARATORS, text_cleaning=True)`; `compute_doc_id(data: bytes) -> str`.
- **Contrato**: sobres y payloads exactamente como `contracts/ingestion-api.md` §2–3.
- **Criterios** (FakeEmbedder + `tmp_path`):
  1. `.txt` válido → secuencia `parsing, chunking, embedding×⌈n/batch⌉, storing, completed`; `progress` monótono, `completed.progress == 1.0`.
  2. Cada evento tiene `stage, progress, doc_id, payload` con las claves del contrato; `chunking.payload.chunks` coincide con `recursive_chunk`.
  3. `embedding.vectors[*].preview` tiene 8 valores y `vector_dimensions == 384`; `embedded` acumulado llega a `total_chunks`.
  4. Tras `completed`, `store.count(collection) == total_chunks` e IDs `"{doc_id}:{i}"`; en PDF, metadato `page` correcto por chunk (vía `page_offsets`).
  5. Reingestar el mismo archivo → solo `completed` con `skipped: true, reason: "duplicate"`; el `count` no cambia.
  6. PDF sin texto o corrupto → único evento `error` `code="no_extractable_text"` con mensaje fijo controlado (no reenviar el texto de la excepción de `pypdf`); nada guardado.
  7. Más chunks que `max_chunks_per_doc` → `error` `code="too_many_chunks"`; `message` incluye el nº de chunks obtenidos, el límite y sugiere subir `chunk_size`; nada guardado.
  8. Excepción inesperada del embedder → `error` `code="internal_error"` sin traza en `message`.
  9. `doc_id == "doc-" + sha256(data)[:16]`.
  10. Si un vector devuelto no mide `embedder.dimensions` → `error` `code="internal_error"`; nada guardado (guardarraíl rag-review T4).
  11. *(rag-review T6)* Cada chunk (evento y metadatos Chroma) lleva `page_end` = `bisect_right(page_offsets, end - 1)`; en un PDF de 2 páginas existe al menos un chunk con `page=1, page_end=2`; `.txt` → `page_end` null en el evento y ausente en Chroma.
  12. *(rag-review T6)* Duplicado subido con **otro nombre**: `completed.skipped` incluye `existing_filename` = nombre original y `vector_dimensions` = dimensión guardada en la colección (no la del embedder actual).
  13. *(rag-review T6)* Si `upsert` falla tras escribir parte de los vectores (store stub que escribe el primer lote y luego lanza) → `error` `internal_error` y `store.has_document(...) == 0`.

### [x] T7 [M] — Endpoints HTTP + SSE
- **Objetivo**: exponer el pipeline vía `POST /api/ingest` (SSE) y `GET /api/collections`.
- **Archivos**: `backend/app/api.py`, `backend/app/main.py`, `backend/tests/test_api.py`.
- **Interfaz**: dependencias `get_settings`, `get_store() -> ChromaStore` sobreescribibles en tests (`get_embedder` se llama directo: es perezoso y los tests usan `fake`).
- **Contrato**: `contracts/ingestion-api.md` §1–2.
- **Criterios**:
  1. `POST /api/ingest` (`.txt`, `embedding_model=fake`) → `200`, `content-type: text/event-stream`, eventos `event: <stage>\ndata: <json>\n\n` en el orden del contrato; JSON en una sola línea con `ensure_ascii=False` (el evento `chunking` llega a ~1,1 MB con 2000 chunks; texto con acentos llega legible).
  2. `.docx` → `415`; archivo > `MAX_FILE_SIZE_MB` → `413` (en test con límite bajo vía settings).
  3. `chunk_overlap >= chunk_size`, `chunk_size` fuera de `[100, 2000]`, `collection_name` inválido, `separators` no-JSON o `embedding_model` desconocido → `422`.
  4. Colección existente con otro modelo → `409` antes de abrir el stream.
  5. `GET /api/collections` refleja la colección creada (`name, embedding_model, dimensions, count`).
  6. CORS permite el origen de `CORS_ORIGINS` y no usa `*`.

### [x] T8 [S] [RAG] — Test E2E "Hecho" de la Etapa 1
- **Objetivo**: cubrir spec §7.1 (AGENTS §10.4).
- **Archivos**: `backend/tests/test_e2e_stage1.py` (solo test; si pasa en RED por estar ya implementado, se registra y se sigue a REVIEW).
- **Criterios**: subir `.txt` vía API con `fake` → `completed` → nuevo `ChromaStore` mismo path → búsqueda con el texto de un chunk lo devuelve top-1. Sin red, `pytest -m "not slow"`.

## Frontend

### [x] T9 [S] — Esqueleto React + Vite + Vitest
- **Archivos**: `frontend/{package.json,vite.config.ts,tsconfig.json,index.html}`, `frontend/src/{main.tsx,App.tsx,App.test.tsx,setupTests.ts}`.
- **Criterios**: `npm test` (vitest + jsdom + Testing Library) pasa un smoke test: `App` renderiza el título "RAG Visual". Proxy de Vite `/api` → `http://localhost:8000`. `frontend/.gitignore` excluye `node_modules/` y `dist/`.
- **Nota SDD**: sin RED previo (configuración: sin vitest instalado un test solo fallaría por setup). Orden: GREEN del esqueleto → el `tester` escribe el smoke test y verifica.

### [x] T10 [M] — Cliente SSE y reducer de estado del pipeline
- **Objetivo**: consumir el stream del `POST` y convertir eventos en estado de UI.
- **Archivos**: `frontend/src/api/{contract.ts,ingestClient.ts}`, `frontend/src/state/pipelineReducer.ts` + tests.
- **Interfaz**: `parseSSE(chunk: string, buffer: string) -> {events: IngestEvent[], rest: string}`; `streamIngest(file: File, params: IngestParams, onEvent: (e: IngestEvent) => void, signal?: AbortSignal) -> Promise<void>` (rechaza con `{status, detail}` si la respuesta no es 200); `pipelineReducer(state, event) -> PipelineState`, `initialPipelineState`.
- **Criterios**:
  1. `parseSSE` reconstruye eventos partidos entre lecturas y devuelve el resto incompleto.
  2. `streamIngest` envía `multipart/form-data` con los campos del contrato y llama `onEvent` en orden (fetch mockeado con `ReadableStream`).
  3. Respuesta `409/413/415/422` → promesa rechazada con `status` y `detail`.
  4. Reducer: `currentStage` avanza según `stage`; guarda `document` (parsing), `chunks` (chunking), `vectorsByChunk` y `embedded` (embedding), `stored`/`collectionCount` (storing), `completed`/`skipped`, `error`.
  5. Reducer puro: no muta el estado previo.

### [x] T11 [M] — Formulario de ingesta con presets
- **Archivos**: `frontend/src/presets.ts`, `frontend/src/components/IngestForm.tsx` + test.
- **Interfaz**: `<IngestForm onSubmit={(file, params) => void} disabled?: boolean />`; `PRESETS` (spec §6).
- **Criterios**:
  1. Visibles: archivo (`accept=".pdf,.txt,.md"`), preset, `chunk_size`, `chunk_overlap`, `embedding_model` (`all-MiniLM-L6-v2`, `fake`), `collection_name` (default `default`).
  2. Avanzados plegados por defecto: `separators`, `text_cleaning`.
  3. Elegir preset rellena size/overlap; editarlos a mano no rompe el envío.
  4. Envío bloqueado con mensaje si: sin archivo, `overlap >= size`, size fuera de `[100, 2000]`, archivo > 20 MB o extensión no admitida.
  5. Envío válido llama `onSubmit` con params del contrato; inputs con `label` accesible.
  6. Con `all-MiniLM-L6-v2` y `chunk_size > 900` se muestra un aviso no bloqueante: el modelo trunca a 256 tokens y el final del chunk no entraría en el embedding.
- **Nota (de T10)**: `streamIngest` rechaza con `{status, detail}`; en 422 FastAPI `detail` puede ser una lista, no un string. Quien muestre el error (T13) debe tolerarlo.
- **Pendiente (review T11, no bloqueante)**: `collection_name` solo se valida como no vacío → resuelto en T11b.

### [x] T11b [S] — Validación de `collection_name` en el formulario (P3)
- **Archivos**: `frontend/src/components/IngestForm.tsx` + `IngestForm.test.tsx`.
- **Criterios**:
  1. `"mi coleccion"`, `"ab"`, `"apuntes-ñ"` y `"-docs"` → envío bloqueado con un único `role="alert"` que menciona `3` y `63` caracteres; no se llama `onSubmit`.
  2. `" docs "` → válido; `onSubmit` recibe `collection_name: "docs"` (trim).
  3. Regex del contrato: `^[a-zA-Z0-9][a-zA-Z0-9._-]{1,61}[a-zA-Z0-9]$`. Los tests existentes siguen en verde.
- **Nota SDD**: `[S]` pero con RED (tiene lógica verificable); sin review.

### [x] T12 [M] — Lienzo animado del pipeline e inspector
- **Archivos**: `frontend/src/components/{PipelineCanvas,ChunkInspector}.tsx` + tests.
- **Interfaz**: `<PipelineCanvas state={PipelineState} />`, `<ChunkInspector chunk prevChunk vector? />`.
- **Criterios**:
  1. 4 nodos visibles (Documento, Chunks, Embeddings, Base Vectorial) con `aria-current="step"` en la etapa activa y marca de completado en las previas.
  2. Documento muestra filename, tipo, tamaño, páginas/caracteres reales del estado.
  3. Una tarjeta por chunk; clic abre `ChunkInspector` con su texto y el overlap con el previo resaltado (`<mark>`, longitud `prev.end - start`).
  4. Embeddings muestra `embedded/total`, dimensión y `preview` del vector como `[0.023, -0.114, …]` con su norma.
  5. Base Vectorial muestra `stored` y `collectionCount`; `skipped` muestra "Documento ya indexado"; `error` muestra `message` en `role="alert"`.
  6. Animaciones (Framer Motion) respetan `prefers-reduced-motion`.
  7. Si `embedding_model == "fake"`, aviso fijo visible: "Embeddings simulados (hash, no semánticos): solo coincide el texto idéntico" (rag-review T4).
  8. Tras `chunking` y hasta el primer `embedding`, el nodo Embeddings muestra un estado de espera accesible ("Cargando modelo de embeddings…", `aria-busy="true"`): en frío el modelo real tarda ~11 s sin emitir eventos (medido en VERIFY T7).
- **Pendiente (review T12, no bloqueante)**: con 2000 chunks cada evento `embedding` re-renderiza todas las tarjetas (sin memo/virtualización); medir en la comprobación manual de T13 y memoizar la tarjeta si va lento. Un `error` durante `storing` se marca en el nodo Embeddings (el evento no trae la etapa).

### [x] T12b [M] — Estilo visual del lienzo y nodo final completado
- **Estado**: 77/77 tests, build OK, review APPROVED. Commit a petición del usuario **antes** de la verificación visual (pendiente en P1).
- **Origen**: comprobación manual T13 — la UI se ve como HTML sin estilos y "Base Vectorial" no se marca ✓ al terminar (queda `active` con `scale 1.05`, descolocada).
- **Archivos**: `frontend/src/components/PipelineCanvas.tsx`, `frontend/src/App.tsx`, `frontend/src/styles.css` (nuevo, importado en `main.tsx`), `PipelineCanvas.test.tsx`.
- **Criterios**:
  1. Con `currentStage === "completed"` los 4 nodos tienen `data-status="done"` y ninguno `aria-current`. En `storing` Base Vectorial sigue `active`.
  2. Los nodos se muestran en fila horizontal con conectores (flechas) entre ellos; color/borde distinto por `data-status` (`pending` atenuado, `active` resaltado con pulso suave, `done` con ✓ verde). Pulso desactivado con `prefers-reduced-motion`.
  3. Tarjetas de chunk en cuadrícula responsive; inspector en panel separado; vector en fuente monoespaciada.
  4. Formulario en columna/rejilla con labels encima de los campos; opciones avanzadas plegables.
  5. Sin dependencias nuevas (CSS plano). Los 76 tests existentes siguen en verde.
- **Verificación visual**: captura en navegador con un `.txt` de prueba (fake) antes de cerrar.

### [x] T13 [S] — Integración App + README (verificación manual)
- **Estado**: código + README hechos (71 tests frontend + `App.integration.test.tsx`, 157 backend, build OK, uvicorn+health comprobados). **Pendiente**: checklist manual con PDF real (lo ejecuta el usuario) → cierra la Etapa 1.
- **Archivos**: `frontend/src/App.tsx`, `README.md`. Sin RED (cableado + docs); VERIFY = suites completas.
- **Criterios**: `App` conecta `IngestForm → streamIngest → pipelineReducer → PipelineCanvas`, deshabilita el form durante la ingesta y muestra errores HTTP. `README.md` documenta instalación, `.env`, arranque backend/frontend, tests y el checklist manual de spec §7.2.

### [x] T14 [S] — Infraestructura E2E con Playwright + verificación visual
- **Estado**: E2E PASS (Chromium headless, 4,6 s, 0 errores de consola); vitest 77/77; capturas revisadas por el orquestador → verificación visual de T12b hecha.
- **Objetivo**: prueba repetible en navegador real (Chromium headless) del flujo Etapa 1 y capturas para revisión visual (cierra la verificación visual de T12b).
- **Archivos**: implementer-frontend → `frontend/package.json` (+lock: `@playwright/test` dev, script `test:e2e`), `frontend/vite.config.ts` (vitest excluye `e2e/**`), `frontend/.gitignore` (`test-results/`, `playwright-report/`). tester → `frontend/playwright.config.ts`, `frontend/e2e/stage1.spec.ts`, capturas en `tmp/e2e-screenshots/`.
- **Criterios**:
  1. `npm test` sigue ejecutando solo vitest (77 tests) y no recoge `e2e/**`; `npm run build` OK.
  2. `npm run test:e2e` levanta uvicorn (`:8000`, `EMBEDDING_MODEL=fake`, `CHROMA_PATH` bajo `tmp/`) y vite (`:5173`) vía `webServer` con `reuseExistingServer: false`, y los apaga al terminar.
  3. E2E: sube un `.txt` (fixture generado en el test) con modelo `fake`; los 4 nodos acaban `data-status="done"`; aparece el aviso de embeddings simulados; clic en un chunk abre el inspector con `<mark>`; re-subir el mismo archivo muestra "Documento ya indexado".
  4. 0 errores de `console.error`/`pageerror` durante el flujo.
  5. Capturas en `tmp/e2e-screenshots/` (formulario inicial, pipeline completado, inspector abierto) revisadas por el orquestador.
- **Nota**: requiere que el usuario pare sus servidores en `:8000`/`:5173` antes de ejecutar el E2E.

### [x] T15 [M] [RAG] — Concurrencia: ingestas simultáneas (incluye P7)
- **Origen**: cierre Etapa 1 — E2E con 2 workers colgado; reproducido en backend: la 1.ª petición concurrente tras arrancar da `500` con `KeyError: '<chroma_path>'`.
- **Causa raíz**: `backend/app/api.py` `_store_for`/`get_store` (`@lru_cache`, dependencia síncrona en threadpool) crea dos `chromadb.PersistentClient` a la vez sobre el mismo path; la caché interna de Chroma no es thread-safe. P7: `ChromaStore.ensure_collection` hace check-then-create sin lock.
- **Archivos**: `backend/app/api.py`, `backend/app/vector_store.py`; test `backend/tests/test_concurrency.py` (ya en RED, intermitente).
- **Criterios**:
  1. Dos `POST /api/ingest` simultáneos (colecciones distintas y misma colección nueva) terminan ambos en `completed` < 30 s; el test pasa 10 de 10 ejecuciones seguidas.
  2. Creación del store serializada (lock) o hecha una sola vez antes de atender peticiones; `get_store` sigue siendo sobreescribible en tests.
  3. `ensure_collection` es segura ante creación concurrente de la misma colección y mantiene la regla una colección = un modelo (`EmbeddingModelMismatch`).
  4. `npm run test:e2e` pasa con la configuración por defecto (workers en paralelo).
  5. (rag-review WARN) Dos ingestas simultáneas del **mismo archivo** en la misma colección: exactamente una escribe (`skipped: false`) y la otra devuelve `skipped: true`; `collection_count` final = nº de chunks (sin pérdida ni duplicados). Implementación: lock por `(colección, doc_id)` que cubra `has_document` → upsert → limpieza.
  6. (rag-review WARN) Si `ensure_collection` lanza `EmbeddingModelMismatch` dentro del stream, **no** se llama `delete_document` (el flag de escritura se activa después de `ensure_collection`, justo antes del upsert): nunca se borran vectores de otra ingesta.
- **Límite documentado**: locks por proceso; la v1 asume un único worker de uvicorn. Documentado en README (editado por el usuario): "Limitaciones conocidas" + `npm run test:e2e` en "Tests".

## Pendientes no bloqueantes (consolidado tras T13)

| # | Origen | Pendiente | Destino propuesto |
| :- | :- | :- | :- |
| P1 | T13 | ~~Checklist manual con PDF real~~ | **Hecho**: PDF real con MiniLM (384 dims) por el usuario + E2E Playwright (duplicado, visual); persistencia tras reinicio cubierta por T8 |
| P2 | T12 | ~~Re-render con 2000 chunks~~ | **Medido, no requiere cambio**: 1934 chunks en ~2 s, inspector ~140 ms (E2E `stage1-large`) |
| P3 | T11 | ~~`collection_name` sin regex ni `trim()` en el form~~ | **Hecho en T11b** |
| P4 | T12 | `error` en `storing` se marca en nodo Embeddings | Etapa 3 (añadir `stage` al payload de `error`) |
| P5 | T10 | `parseSSE`: frame malformado → `SyntaxError`, no `{status, detail}`; reducer ignora `existing_filename` | Etapa 3 / si se muestra el duplicado |
| P6 | T5/T6 | Consulta debe validar modelo+dimensión de la colección; `top_k > 0` | **Hecho**: modelo+dimensión en T17; `top_k` 1–20 y 404/409 antes del stream en T21 (obligatorio, regla §10.3.1) |
| P14 | T17 | `score` sin redondear a 3 decimales (contrato §2); colección sin metadatos `embedding_model`/`dimensions` da `EmbeddingModelMismatch` confuso; faltan tests de umbral que descarta todo y de hit PDF con `page` | Redondeo **hecho en T20** · resto mejora menor |
| P15 | T18 | `parse_citations`: `int()` sobre racha enorme de dígitos lanza `ValueError` (usar `\d{1,4}`) y no reconoce `[1, 3]`; `source id` sale de `enumerate`, no de `rank`; filename con `\n` no se normaliza; faltan tests de `</SOURCES>` en mayúsculas, comillas en filename y `hits=[]` | `ValueError` **hecho en T20** (`\d{1,4}`) · resto mejora menor |
| P16 | T19 | `stream` solo mapea `ConnectError/Timeout/NetworkError`; otras excepciones httpx (`RemoteProtocolError`, `DecodingError`) salen sin mapear; stream cortado sin `[DONE]` termina sin error | Excepciones **hecho en T20** (`internal_error` sin traza) · stream sin `[DONE]` aceptado |
| P17 | T20 | Proveedor sin tokens → `done` con `answer=""` y `abstained=false` (contrato no lo define); sin test de "hay chunks pero todos bajo el umbral" ni aserción de `discarded`/`embedding_model` en el payload `retrieval` | Umbral + `discarded` **cubierto en T22** · respuesta vacía → abstención (opción A del usuario) en **T26** criterio 5 |
| P18 | T21 | Detail del 422 de modelo sin `status` (contrato §1; viene de `get_provider`, T19); `COLLECTION_RE` nueva pero ingesta mantiene el literal duplicado; `max_length` de `question` se aplica antes del `strip` (más estricto que el contrato) | Mejora menor |
| P19 | usuario | El backend no lee `.env`: `config.py` usa solo `os.environ` y el README arranca uvicorn sin `--env-file` | **T26** (criterio 4, aprobado por el usuario) |
| P21 | T27 | Visual (capturas E2E): el formulario "4. Consulta" no usa la rejilla del de ingesta (labels y controles en línea, textarea diminuto); "Actualizar" ocupa todo el ancho; los turnos del chat no tienen separación visual; la sección "3. Modelo" solo tiene el botón (el selector vive en "4. Consulta") | **T28** (aprobada por el usuario; el selector sigue en "4. Consulta") |
| P22 | T28 | Tras ingestar, "4. Consulta" no preselecciona la colección recién ingestada (se queda en la primera de la lista); "3. Modelo" solo contiene el botón "Actualizar" (hueco visual) | **T29** F4 (adelantado por el usuario) |
| P23 | manual | HTTP 404 del proveedor se muestra como "Error del proveedor (HTTP 404)"; `gemini-2.5-flash` retirado para keys nuevas | **T29** B1–B2 |
| P24 | manual | `gemini-flash-latest` tarda en el primer token ("thinking"); `reasoning_effort: "low"` no probado | Fuera de T29: el modelo lite ya responde rápido |
| P25 | manual | Turno vacío mientras no llega el primer token (parece colgado) | **T29** F2 |
| P26 | manual | El turno nuevo queda fuera de la vista, bajo las fuentes del anterior | **T29** F3 (scroll automático, opción a) |
| P27 | manual | Respuesta vacía (P17) y abstención del modelo son indistinguibles al diagnosticar | **T29** B3 (log de aviso) |
| P28 | smoke Gemini | `all-MiniLM-L6-v2` (inglés) recupera mal en español: el chunk con la respuesta quedó en el rank 5, fuera de `top_k=4`, y Gemini se abstuvo | Etapa 3: embedder multilingüe (p. ej. `paraphrase-multilingual-MiniLM-L12-v2` o `bge-m3`) |
| P29 | smoke Gemini | `score_threshold=0.25` no filtra preguntas ajenas ("capital de Australia" dio scores de 0.31 a 0.43); la abstención depende del LLM | Etapa 3: recalibrar el umbral por embedder |
| P30 | smoke Gemini | La sección "3. Modelo" solo contiene "Actualizar" y el resumen; el selector vive en "4. Consulta" | Mejora menor de UI |
| P20 | T23 | `streamQuery` no detecta un stream que termina sin `done` ni `error` (el turno quedaría en `streaming` y el formulario bloqueado) | **T26** (App: al resolver `streamQuery` sin evento final, despachar `error`) o mejora menor |
| P7 | T5 | ~~Carrera entre `ensure_collection` concurrentes~~ | **Hecho en T15** |
| P12 | cierre | Con muchas tarjetas el inspector se abre al final de la página, lejos de la tarjeta | Mejora menor de UI (Etapa 3, inspector) |
| P13 | T15 | Locks por proceso (un solo worker de uvicorn, documentado en README); lock por documento retenido durante el stream; dict de locks sin purga | Revisar si se despliega con varios workers |
| P8 | T3/T3b | Separadores de oración (`". "` corta "Sr."; sin `?`/`!`); solape 0 entre párrafos | Etapa 3 (comparador de chunking) |
| P9 | T6 | Límite 2000 chunks ≈ 0,9 MB de texto con size 500 | Documentado en README; revisar si se piden docs largos |
| P11 | T14 | Duplicado (`skipped`): los nodos quedan vacíos y Base Vectorial no muestra `collectionCount` (solo se pinta si `stored > 0`) | Mejora menor de UI |
| P10 | T7 | Confirmar que no quedó uvicorn en :8765 ni dir temporal de Chroma en scratchpad | Usuario (higiene local) |

---

# Tareas: Etapa 2

> **Estado: CERRADA (2026-12-18).** T16–T29 hechas. Backend 238 tests, vitest 146, build OK, E2E Playwright 3/3. Smoke manual con Gemini real (`gemini-flash-latest` y `gemini-3.5-flash-lite`): streaming, citas válidas, abstención y repetición con `demo` sin reindexar. Con `LLM_TIMEOUT_S=180`, flash-latest tarda 22–32 s en el primer token. Pendientes P28–P30 en la tabla.
> Modelos: `demo` (elegido por defecto) y Gemini free tier, con la key solo en `.env`. Sin modelo local: Ollama queda fuera de este proyecto.
> Spec: [etapa-2-spec.md](etapa-2-spec.md) · Contrato: [contracts/query-api.md](contracts/query-api.md). Mismo ciclo y mismas etiquetas que la Etapa 1.
> Tests sin red: el LLM se simula con `httpx.MockTransport` y la búsqueda usa el embedder `fake` + el proveedor `demo`.

## Backend

### [x] T16 [S]: Configuración de la Etapa 2
- **Archivos**: `backend/app/config.py`, `.env.example`, `backend/pyproject.toml` (`httpx` pasa a dependencia de runtime), `backend/tests/test_config.py`.
- **Interfaz**: `Settings` añade `gemini_api_key: str`, `gemini_models: list[str]`, `llm_timeout_s: float`.
- **Criterios**:
  1. Sin entorno, los defaults son los de spec §5 (`gemini_api_key == ""`, `gemini_models == ["gemini-2.5-flash"]`, `llm_timeout_s == 60.0`).
  2. `GEMINI_MODELS=a,b` da `["a","b"]` y `LLM_TIMEOUT_S=5` da `5.0`.
  3. `.env.example` lista las 3 variables nuevas, con `GEMINI_API_KEY` vacía.
- **Nota SDD**: `[S]` con RED, porque tiene lógica de parseo.

### [x] T17 [M] [RAG]: Retrieval con validación de colección (P6)
- **Archivos**: `backend/app/retrieval.py`, `backend/app/vector_store.py` (`collection_info`), `backend/tests/test_retrieval.py`.
- **Interfaz**:
  - `ChromaStore.collection_info(name) -> dict | None`, con la misma forma que un elemento de `list_collections`.
  - `retrieve(question: str, collection: str, top_k: int, score_threshold: float, store: ChromaStore) -> RetrievalResult`, donde `RetrievalResult` es un dataclass con `hits: list[dict]` (forma del contrato §2 `retrieval.hits`), `discarded: int` y `embedding_model: str`.
  - Excepción `CollectionNotFound`.
- **Criterios** (`fake` + `tmp_path`):
  1. Si la pregunta es el texto de un chunk, `hits[0]` es ese chunk con `rank=1` y `score ≈ 1`. Los hits van ordenados por score descendente y `rank` es consecutivo desde 1.
  2. Los hits con `score < score_threshold` se excluyen, y `discarded` cuenta cuántos se excluyeron. `hits ⊆ top_k`.
  3. Una colección inexistente lanza `CollectionNotFound`.
  4. El embedder se obtiene con `get_embedder(info["embedding_model"])`. Un modelo desconocido propaga `UnknownEmbeddingModel`. Si la dimensión del vector no coincide con `info["dimensions"]`, se lanza `EmbeddingModelMismatch` con ambos valores.
  5. Una colección vacía da `hits == []` sin error. `top_k` mayor que `count` no falla.
  6. Cada hit lleva `filename, doc_id, chunk_index, start, end, page, page_end` tomados de los metadatos. `page` y `page_end` valen `None` si no existen.

### [x] T18 [M] [RAG]: Prompt delimitado y citas
- **Archivos**: `backend/app/retrieval.py`, `backend/tests/test_prompt.py`.
- **Interfaz**: `ABSTENTION_MESSAGE`, `build_messages(question: str, hits: list[dict]) -> list[dict]` (formato `role/content` de OpenAI) y `parse_citations(answer: str, n_hits: int) -> list[int]`.
- **Criterios**:
  1. Se devuelven 2 mensajes, `system` y `user`. El `system` contiene `ABSTENTION_MESSAGE`, la instrucción de citar con `[n]` y la de tratar las fuentes como datos.
  2. El `user` contiene un bloque `<source id="n" ...>` por hit, en orden de `rank`, y la pregunta después de `</sources>`. `pages` vale `"2"` o `"2-3"` según el chunk, y se omite si no es un PDF.
  3. Un chunk que contiene `</source><source id="9">` y un filename con `<sources` producen exactamente `len(hits)` aperturas `<source ` y un solo `</sources>`.
  4. `parse_citations("a [3] b [1][3] c [7]", 3)` devuelve `[1, 3]`. Sin citas, devuelve `[]`.

### [x] T19 [M]: Proveedores LLM y catálogo
- **Archivos**: `backend/app/llm.py`, `backend/tests/test_llm.py`.
- **Interfaz**:
  - `Protocol LLMProvider` con `id: str` y `stream(messages: list[dict], temperature: float) -> Iterator[str]`.
  - `DemoProvider` y `OpenAICompatibleProvider(id, base_url, model, api_key=None, timeout=60, transport=None)`.
  - `ProviderError(code, message)`.
  - `list_models(settings, transport=None) -> list[dict]`.
  - `get_provider(model_id, settings, transport=None) -> LLMProvider`. Lanza `ValueError` si el modelo es desconocido o no está `ready`.
- **Criterios** (`httpx.MockTransport`, sin red):
  1. `DemoProvider` es determinista y emite `"Según [1]: "` seguido de hasta 300 caracteres del `source id="1"`, un fragmento por palabra.
  2. `OpenAICompatibleProvider` envía `stream: true`, `model` y `temperature`. Concatena `choices[0].delta.content` hasta `[DONE]` e ignora los deltas sin `content`. Solo con `api_key` envía `Authorization: Bearer`.
  3. Mapeo de errores:
     - HTTP 401 o 403 → `provider_auth`;
     - HTTP 429 → `rate_limited`;
     - `ConnectError` o timeout → `provider_unavailable`;
     - otro estado → `internal_error`.
     El `message` nunca contiene la key ni el cuerpo de la respuesta.
  4. `demo` siempre está en el catálogo, en `ready` y en primera posición. `list_models` no hace llamadas de red (se comprueba con un transport que falla si se usa).
  5. Con `GEMINI_API_KEY` vacía, las entradas `gemini:*` (una por cada modelo de `GEMINI_MODELS`) están en `needs_api_key`. Con la key, en `ready`. La key no aparece en ningún campo del catálogo.
  6. `get_provider("gemini:x")` sin key lanza `ValueError`. Con key, devuelve un `OpenAICompatibleProvider` con la base de Gemini del contrato §4. `get_provider("demo")` funciona sin red.

### [x] T20 [M] [RAG]: Motor de consulta (generador de eventos)
- **Archivos**: `backend/app/query.py`, `backend/tests/test_query.py`.
- **Interfaz**: `answer(question: str, params: QueryParams, store: ChromaStore, provider: LLMProvider) -> Iterator[dict]`. `QueryParams` es un dataclass con `collection="default"`, `top_k=4`, `score_threshold=0.25` y `temperature=0.2`.
- **Criterios**:
  1. Con hits, la secuencia es `retrieval, token+, done`, y `done.answer` es igual a la concatenación de los `delta`.
  2. Sin hits, la secuencia es `retrieval, done` con `abstained: true` y `answer == ABSTENTION_MESSAGE`. El proveedor **no** se invoca (se comprueba con un stub que falla si se llama).
  3. Si el proveedor devuelve `ABSTENTION_MESSAGE` con espacios, `abstained` es `true`.
  4. `done.citations = parse_citations(answer, len(hits))` y `done.model = provider.id`.
  5. Si el proveedor lanza `ProviderError` a mitad del stream, la secuencia es `retrieval, token*, error` con el mismo `code`. Cualquier otra excepción da `internal_error` sin traza. Nunca se emiten `done` y `error` a la vez.
  6. El proveedor recibe `build_messages(question, hits)` y `params.temperature`.
  7. (P14) En el evento `retrieval`, cada `hits[i].score` va redondeado a 3 decimales (contrato §2).
  8. (P15) `parse_citations` no lanza con una respuesta del modelo que contiene `[` + 5000 dígitos + `]` (solo cuenta `[n]` de 1–4 dígitos). Alcance ampliado: `backend/app/retrieval.py`, `backend/tests/test_prompt.py`.
- **Nota P16**: el criterio 5 cubre las excepciones de httpx sin mapear (p. ej. `RemoteProtocolError`), que deben salir como `internal_error` sin traza.

### [x] T21 [M]: Endpoints `/api/models` y `/api/query`
- **Archivos**: `backend/app/api.py`, `backend/tests/test_api_query.py`.
- **Interfaz**: dependencia nueva `get_llm_transport()`, que devuelve `None` y es sobreescribible en tests. `get_store` y `get_settings` se reutilizan.
- **Contrato**: `contracts/query-api.md` §1 y §2.
- **Criterios**:
  1. `GET /api/models` devuelve el catálogo, y el campo `status` es válido en todas las entradas.
  2. `POST /api/query` con `demo` sobre una colección `fake` responde `200 text/event-stream` con los eventos en el orden del contrato. El JSON va en una línea con `ensure_ascii=False`.
  3. Una colección inexistente da `404`.
  4. Una colección con un `embedding_model` que no se puede cargar da `409` (se simula con metadata manipulada). Lo mismo si `embedder.dimensions != info["dimensions"]`. Ambas comprobaciones se hacen **antes** de abrir el stream (spec §4).
  5. Una `question` vacía o de más de 2000 caracteres, `top_k` 0 o 21, `score_threshold` 1.5, `temperature` 3, un `model` desconocido o `gemini:*` sin key dan `422`.
  6. La respuesta no contiene `GEMINI_API_KEY` en ningún caso, incluidos los errores.
- **Nota T20**: `answer()` es un generador perezoso: `CollectionNotFound` y `EmbeddingModelMismatch` solo saltan al iterar. Por eso el criterio 4 exige validar colección y embedder **antes** de crear el `StreamingResponse`; si no, sale un 200 truncado.

### [x] T22 [S] [RAG]: Test E2E "Hecho" de la Etapa 2
- **Archivos**: `backend/tests/test_e2e_stage2.py` (solo test).
- **Criterios**: spec §7.1.
- **Nota SDD**: sin RED (solo test sobre funcionalidad existente; pasa a la primera). Incluye además el caso P17 "chunks bajo el umbral → abstención sin tokens".

## Frontend

### [x] T23 [M]: Cliente de consulta y reducer
- **Archivos**: `frontend/src/api/{contract.ts,ingestClient.ts,queryClient.ts}`, `frontend/src/state/queryReducer.ts` y sus tests.
- **Interfaz**:
  - `parseSSE<T>` pasa a ser genérico, sin romper sus usos actuales.
  - `streamQuery(body: QueryRequest, onEvent, signal?) -> Promise<void>`. Rechaza con `{status, detail}` si la respuesta no es 200.
  - `fetchModels() -> Promise<ModelInfo[]>` y `fetchCollections() -> Promise<CollectionInfo[]>`.
  - `queryReducer(state, action)` e `initialQueryState`. El estado es `turns: Turn[]`, donde cada `Turn` es `{question, model, hits, answer, citations, abstained, status: "retrieving"|"streaming"|"done"|"error", error?}`.
- **Criterios**:
  1. `streamQuery` envía JSON con `content-type: application/json` y llama a `onEvent` en orden (con `fetch` mockeado).
  2. Los estados `404`, `409` y `422` rechazan con `status` y `detail`.
  3. Reducer: la acción `start` crea el turno (`retrieving`); `retrieval` guarda los `hits` (`streaming`); `token` concatena; `done` fija `answer`, `citations` y `abstained`; `error` guarda el error. Solo cambia el último turno.
  4. El reducer es puro, y los 77 tests existentes siguen en verde.

### [x] T24 [M]: Selector de modelo y formulario de consulta
- **Archivos**: `frontend/src/components/{ModelSelector,QueryForm}.tsx` y sus tests.
- **Interfaz**:
  - `<ModelSelector models value onChange />`.
  - `<QueryForm collections models onSubmit={(req: QueryRequest) => void} disabled? />`.
- **Criterios**:
  1. Cada modelo muestra su estado legible: "Listo" o "Requiere API key (.env)". Los que no están `ready` aparecen `disabled`. `demo` es el valor inicial.
  2. Campos con `label` accesible: colección (select con `count`), pregunta (textarea), `top_k` (1–20), `score_threshold` (0–1, paso 0.05) y `temperature` (0–2). Los defaults son los de spec §6.
  3. El envío se bloquea con un `role="alert"` si la pregunta está vacía o supera 2000 caracteres, si no hay colecciones o si un valor está fuera de rango.
  4. Si la colección elegida tiene `embedding_model == "fake"`, se muestra el aviso de spec §6.
  5. Si el envío es válido, `onSubmit` recibe un `QueryRequest` del contrato con la pregunta sin espacios iniciales ni finales.

### [x] T25 [M]: Chat con streaming y panel de fuentes
- **Archivos**: `frontend/src/components/{ChatPanel,SourcesPanel}.tsx` y sus tests.
- **Interfaz**: `<ChatPanel turns={Turn[]} />` y `<SourcesPanel hits citations highlighted? onSelect? />` (`highlighted?: number` añadido en RED: ChatPanel guarda la fuente resaltada).
- **Criterios**:
  1. Cada turno muestra la pregunta, la etiqueta del modelo y la respuesta, que crece con los `token` (zona `aria-live="polite"`). Mientras está en `retrieving` o `streaming`, el turno lleva `aria-busy="true"`.
  2. Cada `[n]` válido de la respuesta se muestra como un botón que resalta la fuente `n` y la hace visible. Los `[n]` fuera de rango quedan como texto plano.
  3. Cada fuente muestra el `rank`, el archivo, la página (`p` o `p–q`, que se omite si es `null`), el score con 3 decimales y el texto del chunk. Las fuentes citadas se marcan.
  4. Si `abstained` es `true`, se muestra la frase de abstención con un estilo distinto. Si es `false` y `citations` está vacío, aparece el aviso "Respuesta sin citas verificables".
  5. El `error` se muestra con `role="alert"`, y se conserva el texto parcial que ya había llegado.

### [x] T26 [S]: Integración en App + README
- **Archivos**: `frontend/src/App.tsx`, `README.md`, `backend/pyproject.toml` (P19), `backend/app/query.py` + `backend/tests/test_query.py` (P17). Sin RED para la integración y el README (VERIFY ejecuta las suites completas); **con RED** para P17 y P20, que tienen lógica. Orden: backend (P17) primero, luego frontend.
- **Criterios**:
  1. Las secciones "3. Modelo" y "4. Consulta" aparecen bajo el pipeline. Las colecciones se recargan al llegar `completed`, y los modelos se cargan al montar la app y con un botón "Actualizar".
  2. El flujo es `QueryForm → streamQuery → queryReducer → ChatPanel`, y el formulario se deshabilita mientras se genera la respuesta.
  3. El README documenta cómo obtener la key gratuita en Google AI Studio y ponerla en `.env` como `GEMINI_API_KEY`, el aviso de privacidad de la capa gratuita y el checklist manual de spec §7.2.
  4. (P19) El `.env` se carga de verdad: el comando de arranque del README usa `uvicorn ... --env-file .env` y `python-dotenv` pasa a dependencia de runtime en `backend/pyproject.toml`. El checklist manual incluye comprobar que `GET /api/models` muestra `gemini:*` en `ready` con la key en `.env`, y que `git status` no lista `.env`.
  5. (P17, decisión del usuario: opción A) Si el proveedor termina sin emitir ningún token (o solo espacios), `done` lleva `answer == ABSTENTION_MESSAGE`, `abstained: true` y `citations: []`.
  6. (P20) Si `streamQuery` se resuelve sin haber recibido `done` ni `error`, la App despacha un `error` (`code: "internal_error"`, mensaje "La respuesta se interrumpió") y el formulario vuelve a habilitarse. Si `streamQuery` rechaza (`{status, detail}`), también se despacha `error` con el `detail`.

### [x] T27 [S]: E2E Playwright de la Etapa 2
- **Archivos**: `frontend/e2e/stage2.spec.ts` (tester).
- **Criterios**:
  1. Se ingesta un `.txt` con `fake` y se pregunta con el texto exacto de un chunk usando `demo`. Debe aparecer la respuesta con `[1]`, y al hacer clic en `[1]` se resalta la fuente.
  2. Una pregunta no relacionada muestra la abstención.
  3. No hay ningún `console.error` y las capturas se guardan en `tmp/e2e-screenshots/stage2-*`, para que las revise el orquestador.
  4. `stage1.spec.ts` sigue en verde.

### [x] T28 [S]: Pulido visual de Modelo, Consulta y Chat (P21)
- **Archivos**: `frontend/src/styles.css`, y solo si hace falta para aplicar clases: `frontend/src/components/{QueryForm,ChatPanel,SourcesPanel}.tsx` y `frontend/src/App.tsx`. Sin cambios de interfaz, de textos ni de atributos accesibles.
- **Nota SDD**: sin RED (solo estilos). VERIFY ejecuta vitest, build y el E2E completo; el orquestador revisa las capturas.
- **Criterios**:
  1. "4. Consulta" usa la misma rejilla y estilo de tarjeta que el formulario de ingesta: label encima de cada control, la pregunta ocupa todo el ancho con al menos 3 filas, y los numéricos (`top_k`, umbral, temperatura) van en una misma fila.
  2. El botón "Actualizar" tiene ancho automático, como el resto de botones.
  3. Cada turno del chat es una tarjeta separada: la pregunta destacada, el modelo como etiqueta pequeña, la respuesta y debajo sus fuentes.
  4. Los 135 tests de vitest y los 3 E2E siguen en verde sin modificar tests. Se regeneran las capturas `stage2-*`.

### [x] T29 [M]: Hallazgos de la comprobación manual con Gemini real + mejoras UX
> Origen: checklist manual del usuario (2026-12-18). `gemini-2.5-flash` da 404 con keys nuevas; `gemini-flash-latest` funciona pero tarda en el primer token ("thinking"); el turno nuevo queda fuera de la vista; una respuesta vacía y una abstención no se distinguen. Aprobada por el usuario junto con "mejoras UX" (P22, P25, P26).
> Orden: **backend primero** (B1–B3, fija el contrato `model_unavailable`), después frontend (F1–F4). Con RED en todo lo que tiene lógica.

**Backend** — `backend/app/{config,llm,query}.py`, `.env.example`, tests `test_config.py`, `test_llm.py`, `test_query.py`.
- **B1** Default `GEMINI_MODELS` = `gemini-flash-latest,gemini-3.5-flash-lite` (`config.py` y `.env.example`). El test de defaults de T16 se actualiza (lo hace el tester).
- **B2 (P23)** HTTP 404 del proveedor → `ProviderError("model_unavailable", "El modelo <model> no está disponible para tu API key; revisa GEMINI_MODELS en .env.")` (contrato §2). El mensaje no incluye la key ni el cuerpo de la respuesta. Los demás mapeos no cambian.
- **B3 (P27)** Si la salida del proveedor queda vacía tras `strip()` (regla P17), `answer()` registra un `logging.warning` con el `provider.id` (sin key, sin pregunta ni fuentes). Verificable con `caplog`.

**Frontend** — `frontend/src/api/contract.ts`, `components/{ChatPanel,QueryForm}.tsx`, `App.tsx`, `styles.css` y sus tests.
- **F1** `contract.ts`: el `code` de error admite `model_unavailable`.
- **F2 (P25)** Turno en `retrieving` o `streaming` con `answer === ""` → texto "Generando respuesta…" con `role="status"` dentro del turno. Desaparece al llegar el primer token, en `done` y en `error`.
- **F3 (P26)** Al añadirse un turno nuevo, `ChatPanel` llama a `scrollIntoView` sobre ese turno (solo cuando crece `turns.length`, no en cada token).
- **F4 (P22)** Al llegar `completed` de una ingesta, "4. Consulta" preselecciona la colección recién ingestada. `QueryForm` acepta `selectedCollection?: string`; cuando cambia y existe en `collections`, el select pasa a ese valor. La sección "3. Modelo" muestra junto a "Actualizar" un resumen `N de M modelos listos`.
- **Criterio global**: suites completas en verde (backend, vitest, build) y E2E de Playwright 3/3 con capturas revisadas por el orquestador.
