# Contrato — API de Ingesta y Eventos SSE (Etapa 1)

> **Fuente única** del contrato Backend ↔ Frontend. Si cambia, se cambia aquí primero.
> Base URL: `http://localhost:8000`. Prefijo: `/api`.

## 1. Endpoints

### `GET /api/health`
`200` → `{"status": "ok"}`

### `GET /api/collections`
`200` → lista de colecciones existentes:
```json
[{"name": "default", "embedding_model": "fake", "dimensions": 384, "count": 12}]
```

### `POST /api/ingest`
`multipart/form-data`. Responde **directamente** con `text/event-stream` (sin job id). El frontend lo consume con `fetch` + `ReadableStream` (no `EventSource`, que solo admite GET).

| Campo | Tipo | Default | Validación |
| :--- | :--- | :--- | :--- |
| `file` | archivo | — | extensión `.pdf`, `.txt`, `.md` (case-insensitive) → si no, `415`; tamaño ≤ `MAX_FILE_SIZE_MB` → si no, `413` |
| `chunk_size` | int | `500` | `100 ≤ x ≤ 2000` |
| `chunk_overlap` | int | `75` | `0 ≤ x < chunk_size` |
| `embedding_model` | str | env `EMBEDDING_MODEL` | `"all-MiniLM-L6-v2"` \| `"fake"` |
| `collection_name` | str | `"default"` | regex `^[a-zA-Z0-9][a-zA-Z0-9._-]{1,61}[a-zA-Z0-9]$` |
| `separators` | str (JSON list) | `["\n\n", "\n", ". ", " ", ""]` | lista JSON de strings no vacía |
| `text_cleaning` | bool | `true` | — |

**Errores antes de abrir el stream** (cuerpo JSON `{"detail": "..."}`):
- `413` archivo demasiado grande · `415` tipo no soportado · `422` parámetros inválidos
- `409` la colección ya existe con otro `embedding_model` (detail menciona ambos modelos)

## 2. Formato SSE

Cada evento:
```text
event: <stage>
data: <JSON del sobre en una línea>

```

### Sobre (envelope) común
```json
{ "stage": "parsing|chunking|embedding|storing|completed|error",
  "progress": 0.0,
  "doc_id": "doc-<16 hex>",
  "payload": { } }
```
- `doc_id` = `"doc-" + sha256(bytes del archivo)[:16]` (determinista; sirve también para duplicados).
- `progress` ∈ `[0, 1]`, **monótono no decreciente** dentro de un stream; `completed` siempre `1.0`.
- Orden normal: `parsing` (1) → `chunking` (1) → `embedding` (≥1, uno por lote) → `storing` (1) → `completed` (1).
- Tras `error` o `completed` el stream se cierra. Nunca ambos.

### Payload por etapa

**`parsing`** (≙ `document_loaded`)
```json
{"filename": "a.pdf", "file_type": "pdf", "size_bytes": 10240, "pages": 3, "chars": 5400, "collection": "default"}
```
`pages` es `null` para `.txt`/`.md`. `chars` = longitud del texto tras limpieza.

**`chunking`** (≙ `chunks_created`)
```json
{"total_chunks": 12, "chunk_size": 500, "chunk_overlap": 75,
 "chunks": [{"index": 0, "text": "...", "start": 0, "end": 498, "page": 1, "page_end": 2}]}
```
`start`/`end`: offsets en el texto **tal como se procesó** (limpio si `text_cleaning=true`; `end` exclusivo) — la UI debe mostrar/resaltar sobre esos mismos chunks, no sobre el archivo original. Overlap con el anterior = `max(0, prev.end - cur.start)`. `page` = página del inicio del chunk, `page_end` = página de su último carácter (iguales si no cruza páginas); ambos `null` si no es PDF.

**`embedding`** (≙ `embedding_batch_progress`, uno por lote)
```json
{"batch_index": 0, "batch_size": 32, "embedded": 12, "total_chunks": 12,
 "embedding_model": "fake", "vector_dimensions": 384,
 "vectors": [{"chunk_index": 0, "preview": [0.023, -0.114, 0.489, -0.052, 0.1, 0.0, 0.3, -0.2], "norm": 1.0}]}
```
`preview` = primeros 8 valores redondeados a 3 decimales. `embedded` = acumulado.

**`storing`** (≙ `vectors_stored`)
```json
{"stored": 12, "total_chunks": 12, "collection": "default", "collection_count": 40}
```

**`completed`**
```json
{"doc_id": "doc-…", "total_chunks": 12, "vector_dimensions": 384,
 "collection": "default", "collection_count": 40, "skipped": false, "reason": null}
```
Duplicado (mismo `doc_id` ya en la colección, aunque el nombre de archivo difiera): el stream emite **solo** `completed` con `skipped: true`, `reason: "duplicate"`, `total_chunks` = chunks ya guardados, `vector_dimensions` = la de la colección guardada, y además `existing_filename` = nombre con el que se indexó (en el resto de casos `existing_filename` no aparece). El duplicado se decide por contenido: re-subir con otro `chunk_size` también se omite.

**`error`**
```json
{"code": "no_extractable_text|too_many_chunks|internal_error", "message": "texto legible para el usuario"}
```
- `no_extractable_text`: mensaje contiene `"OCR"` (PDF escaneado o archivo casi vacío: < 20 caracteres no blancos).
- `too_many_chunks`: supera `MAX_CHUNKS_PER_DOC`; no se guarda nada.
- `internal_error`: no expone trazas ni rutas.

## 3. Persistencia en Chroma
- Cliente `PersistentClient(path=CHROMA_PATH)`. Colección con `metadata = {"embedding_model", "dimensions", "hnsw:space": "cosine"}`.
- ID de cada vector: `"{doc_id}:{chunk_index}"`.
- Metadatos por chunk: `doc_id, filename, chunk_index, start, end, page, page_end` (`page`/`page_end` omitidos si `null`; Chroma no admite `None`).
- Si el guardado falla tras escribir parte de los vectores, se borran los de ese `doc_id` antes de emitir `error` (un reintento no debe verse como duplicado truncado).
- `score` de búsqueda = `1 - distance` (similitud coseno).
