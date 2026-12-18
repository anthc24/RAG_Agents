# RAG Visual

Aplicación interactiva para entender un sistema RAG. **Etapa 1 completada**: subida de documentos, ingesta con parámetros configurables, animación en vivo `Documento → Chunks → Embeddings → Base Vectorial` y persistencia real en ChromaDB.

## Requisitos

- Python ≥ 3.11 con un venv `.venv` en la raíz.
- Node ≥ 20.

## Instalación del backend

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -e "backend[dev]"
```

### Opcional: GPU NVIDIA

Instala torch con CUDA **antes** que sentence-transformers (es decir, antes del `pip install` anterior):

```powershell
pip install torch --index-url https://download.pytorch.org/whl/cu128
python -c "import torch; print(torch.cuda.is_available())"
```

Debe imprimir `True`. Sin NVIDIA la app funciona igual en CPU.

## Configuración (`.env`)

```powershell
Copy-Item .env.example .env
```

| Variable | Descripción |
| :--- | :--- |
| `MAX_FILE_SIZE_MB` | Tamaño máximo de archivo subido (20). |
| `MAX_CHUNKS_PER_DOC` | Máximo de chunks por documento (2000). |
| `CHROMA_PATH` | Carpeta donde ChromaDB persiste los vectores (`./data/chroma`). |
| `EMBEDDING_MODEL` | Modelo de embeddings por defecto (`all-MiniLM-L6-v2`, 384 dims). |
| `EMBEDDING_BATCH_SIZE` | Chunks por lote al generar embeddings (32). |
| `CORS_ORIGINS` | Orígenes permitidos, separados por comas (`http://localhost:5173`). |

## Arranque

Backend (puerto 8000), desde la raíz con el venv activo:

```powershell
uvicorn app.main:app --app-dir backend --port 8000
```

Frontend (el proxy de `/api` ya apunta a `localhost:8000`):

```powershell
cd frontend
npm install
npm run dev
```

Abre http://localhost:5173.

## Tests

```powershell
pytest backend              # rápidos, sin red ni modelos (desde la raíz)
pytest backend -m slow        # modelo real; descarga ~90 MB la primera vez
cd frontend
npm test
npm run build
npm run test:e2e   # E2E con Playwright (desde frontend/). Antes para tus servidores en :8000 y :5173.
```

## Checklist manual (criterio de "Hecho")

Con backend y frontend arrancados:

1. Abre la app y sube un PDF real con texto, modelo `all-MiniLM-L6-v2`.
2. Verifica que la animación recorre las 4 etapas: Documento (nombre, tamaño, páginas), Chunks (tarjetas; clic muestra texto y overlap resaltado), Embeddings (`embedded/total`, dimensión **384**, muestra del vector y norma) y Base Vectorial (contador de vectores guardados).
3. Con 2000 chunks, comprueba que la UI sigue fluida (si no, memoizar la tarjeta de chunk).
4. Reinicia el backend y vuelve a subir el mismo archivo: debe mostrar "Documento ya indexado".
5. Sube un PDF escaneado: debe aparecer un error claro (sin texto extraíble).
6. Con el backend apagado, el envío debe mostrar un error de conexión.

## Limitaciones conocidas

- No hay LLM ni consulta en la Etapa 1.
- Solo chunking recursivo; duplicados solo `omitir`; solo animación `normal`.
- No hay OCR: los PDF escaneados se rechazan.
- Tope de 2000 chunks por documento.
- El backend debe ejecutarse con **un único worker** de uvicorn (sin `--workers N`): los locks que protegen las ingestas concurrentes son por proceso.
