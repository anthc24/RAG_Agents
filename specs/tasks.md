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
| P6 | T5/T6 | Consulta debe validar modelo+dimensión de la colección; `top_k > 0` | **Etapa 2** (obligatorio, regla §10.3.1) |
| P7 | T5 | ~~Carrera entre `ensure_collection` concurrentes~~ | **Hecho en T15** |
| P12 | cierre | Con muchas tarjetas el inspector se abre al final de la página, lejos de la tarjeta | Mejora menor de UI (Etapa 3, inspector) |
| P13 | T15 | Locks por proceso (un solo worker de uvicorn, documentado en README); lock por documento retenido durante el stream; dict de locks sin purga | Revisar si se despliega con varios workers |
| P8 | T3/T3b | Separadores de oración (`". "` corta "Sr."; sin `?`/`!`); solape 0 entre párrafos | Etapa 3 (comparador de chunking) |
| P9 | T6 | Límite 2000 chunks ≈ 0,9 MB de texto con size 500 | Documentado en README; revisar si se piden docs largos |
| P11 | T14 | Duplicado (`skipped`): los nodos quedan vacíos y Base Vectorial no muestra `collectionCount` (solo se pinta si `stored > 0`) | Mejora menor de UI |
| P10 | T7 | Confirmar que no quedó uvicorn en :8765 ni dir temporal de Chroma en scratchpad | Usuario (higiene local) |
