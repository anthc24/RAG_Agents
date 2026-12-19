# Spec: Etapa 2, modelos gratuitos y consulta RAG

> Deriva de `AGENTS.md` §5, §7, §10 y del pendiente **P6** de la Etapa 1. Contrato API/SSE: [contracts/query-api.md](contracts/query-api.md). Tareas: [tasks.md](tasks.md) (sección Etapa 2).
> **Decisiones del usuario (2026-12-18)**:
> - Proveedor cloud: **Gemini (free tier)** vía su endpoint compatible con OpenAI.
> - **Sin modelo local en este proyecto**: Ollama queda fuera (la IA 100 % local irá en otro proyecto). Esto se aparta de AGENTS §10.2 ("Ollama + un proveedor cloud").
> - Modelo elegido por defecto al abrir la app: `demo`. API key solo en `.env`. Una sola vuelta, sin historial.

## 1. Objetivo
Con los documentos ya vectorizados, el usuario elige un modelo gratuito (`demo` o Gemini free tier), hace una pregunta y recibe en streaming una respuesta fundamentada con citas `[n]`. Cada cita enlaza al chunk recuperado (archivo, página y score). Si no hay evidencia suficiente, la app se abstiene.

## 2. Dentro de alcance
- **Backend**
  - `GET /api/models`: catálogo dinámico con estados `ready` y `needs_api_key`.
  - `POST /api/query`: SSE con los eventos `retrieval → token* → done | error`.
  - Retrieval con `top_k` y `score_threshold`. Usa el `embedding_model` de la colección y valida la dimensión del vector (P6, AGENTS §10.3.1).
  - Prompt con el contexto delimitado y neutralización de los delimitadores (mitigación de *indirect prompt injection*, AGENTS §7).
  - Abstención: sin hits no se llama al LLM. El modelo puede abstenerse respondiendo la frase fija.
  - Citas: se extraen los `[n]` y se validan contra los hits.
  - Proveedores: `demo` (extractivo, sin red) y uno genérico compatible con OpenAI, usado para Gemini. Añadir otro proveedor compatible después solo requiere una entrada más en el catálogo.
  - Las API keys solo se leen de `.env` (nunca se aceptan desde el cliente ni se devuelven).
- **Frontend**
  - Selector de modelo con su estado.
  - Formulario de consulta: colección, pregunta, `top_k`, `score_threshold` y `temperature`.
  - Chat con respuesta en streaming, panel de fuentes con score y citas clicables.
  - Se puede cambiar de modelo entre consultas: el historial de la sesión muestra qué modelo respondió cada pregunta. No se reindexa nada.

## 3. Fuera de alcance (no implementar)
- Animación de la búsqueda vectorial y preview del vector de la consulta (Etapa 3).
- Mapa 2D/3D e inspector o borrado de colecciones.
- Historial persistente y conversación multi-turno (cada pregunta es independiente).
- API keys introducidas desde la UI.
- Modelos locales (Ollama, LM Studio, llama.cpp, WebLLM) y los proveedores Groq, OpenRouter, Hugging Face y NVIDIA NIM. Tampoco se verifica la key contra el proveedor.
- Búsqueda híbrida, reranking, métricas y agentes.
- Pendientes P4, P5, P8, P11 y P12 de la Etapa 1.

## 4. Arquitectura y layout (añadidos)

```text
backend/app/
  retrieval.py   # CollectionNotFound, retrieve(), build_messages(), parse_citations(), ABSTENTION_MESSAGE
  llm.py         # LLMProvider (Protocol), DemoProvider, OpenAICompatibleProvider, ProviderError, list_models(), get_provider()
  query.py       # answer(...) -> Iterator[dict]  (eventos del contrato §2)
  api.py         # + GET /api/models, POST /api/query
  vector_store.py# + collection_info(name) -> dict | None
frontend/src/
  api/contract.ts      # + tipos de query/models
  api/queryClient.ts   # streamQuery(), fetchModels(), fetchCollections()
  api/ingestClient.ts  # parseSSE genérico (parseSSE<T>) reutilizado
  state/queryReducer.ts
  components/ModelSelector.tsx, QueryForm.tsx, ChatPanel.tsx, SourcesPanel.tsx
```
- `answer` es **síncrono**, igual que `ingest`: `httpx.Client` con `stream`, envuelto en `StreamingResponse`. No conoce FastAPI: recibe `store` y `provider` (firma de T20), y `retrieve` obtiene el embedder con `get_embedder(collection.embedding_model)`.
- **Validación previa al stream (T21)**: para poder responder `404`/`409` antes de abrir el SSE, el endpoint llama a `collection_info` y a `get_embedder(info["embedding_model"])` y compara `embedder.dimensions` con `info["dimensions"]`. Si el vector real no coincide ya dentro del stream (caso residual), se emite `error` con `internal_error`.
- El proveedor recibe el `transport` de httpx inyectable, de modo que los tests usan `httpx.MockTransport` y nunca la red.
- `httpx` pasa de dependencia `dev` a dependencia de runtime.

## 5. Variables de entorno nuevas (`.env.example`)
| Variable | Default |
| :--- | :--- |
| `GEMINI_API_KEY` | *(vacío)* |
| `GEMINI_MODELS` | `gemini-flash-latest,gemini-3.5-flash-lite` (lista separada por comas). *T29: `gemini-2.5-flash` devuelve 404 "no longer available to new users" con keys nuevas (comprobación manual, 2026-12-18).* |
| `LLM_TIMEOUT_S` | `60` |

## 6. Defaults de consulta (frontend)
`top_k = 4`, `score_threshold = 0.25`, `temperature = 0.2`, modelo `demo`.
- El umbral 0.25 está pensado para MiniLM y se ajustará en la comprobación manual.
- Si la colección usa `fake`, se muestra un aviso: solo una pregunta con el texto idéntico de un chunk supera el umbral.

## 7. Criterio de "Hecho" de la Etapa 2
1. **Automático** (`backend/tests/test_e2e_stage2.py`, sin red y con `fake` + `demo`):
   - Se ingesta un `.txt` y se crea una app nueva sobre el mismo `CHROMA_PATH`.
   - Hacer `POST /api/query` con `question` igual al texto del chunk `k` da:
     - `retrieval.hits[0].chunk_index == k` y `score ≈ 1`;
     - al menos un evento `token`;
     - `done.citations == [1]` y `abstained: false`.
   - Una pregunta no relacionada con `score_threshold=0.5` da `hits == []`, ningún `token` y `done.abstained: true`.
2. **Manual** (documentado en `README.md`):
   - Sin `GEMINI_API_KEY`, el selector muestra Gemini como `needs_api_key` y `demo` responde.
   - Con `GEMINI_API_KEY`, un PDF real y MiniLM, la respuesta de Gemini llega en streaming con citas clicables que señalan la página correcta. Después se cambia a `demo` y se repite la pregunta sin reindexar.
   - El README avisa de que, en la capa gratuita, los fragmentos enviados salen de la máquina y Google puede usarlos.
3. Suites `pytest -m "not slow"`, `vitest run`, `npm run build` y `npm run test:e2e` (stage1 + stage2) en verde.
