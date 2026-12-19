import { useEffect, useReducer, useRef, useState } from "react";
import type { CollectionInfo, IngestEvent, IngestParams, ModelInfo, QueryRequest } from "./api/contract";
import { fetchCollections, fetchModels, streamQuery } from "./api/queryClient";
import { ChatPanel } from "./components/ChatPanel";
import { QueryForm } from "./components/QueryForm";
import { initialQueryState, queryReducer } from "./state/queryReducer";
import { streamIngest } from "./api/ingestClient";
import { IngestForm } from "./components/IngestForm";
import { PipelineCanvas } from "./components/PipelineCanvas";
import { initialPipelineState, pipelineReducer, type PipelineState } from "./state/pipelineReducer";

type Action = IngestEvent | { type: "reset" };

function appReducer(state: PipelineState, a: Action): PipelineState {
  return "type" in a ? initialPipelineState : pipelineReducer(state, a);
}

// detail puede ser string o lista de errores de FastAPI ({msg, loc}).
function detailText(detail: unknown): string {
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail))
    return detail
      .map((d) => (d && typeof d === "object" && "msg" in d ? String((d as { msg: unknown }).msg) : String(d)))
      .join("; ");
  return "Error desconocido";
}

export default function App() {
  const [state, dispatch] = useReducer(appReducer, initialPipelineState);
  const [running, setRunning] = useState(false);
  const [httpError, setHttpError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const [models, setModels] = useState<ModelInfo[]>([]);
  const [collections, setCollections] = useState<CollectionInfo[]>([]);
  const [query, dispatchQuery] = useReducer(queryReducer, initialQueryState);
  const [ingested, setIngested] = useState<string>();
  const [asking, setAsking] = useState(false);
  const queryAbort = useRef<AbortController | null>(null);

  useEffect(() => () => { abortRef.current?.abort(); queryAbort.current?.abort(); }, []);

  // Errores de carga se ignoran: la lista queda vacía.
  const loadModels = () => { fetchModels().then(setModels).catch(() => {}); };
  const loadCollections = () => { fetchCollections().then(setCollections).catch(() => {}); };
  useEffect(loadModels, []);
  useEffect(loadCollections, [state.completed]);

  async function handleAsk(req: QueryRequest) {
    const ctrl = new AbortController();
    queryAbort.current = ctrl;
    dispatchQuery({ type: "start", question: req.question, model: req.model });
    setAsking(true);
    let ended = false;
    const fail = (message: string) =>
      dispatchQuery({ type: "event", event: { stage: "error", payload: { code: "internal_error", message } } });
    try {
      await streamQuery(req, (event) => {
        if (event.stage === "done" || event.stage === "error") ended = true;
        dispatchQuery({ type: "event", event });
      }, ctrl.signal);
      if (!ended && !ctrl.signal.aborted) fail("La respuesta se interrumpió");
    } catch (err) {
      if (ctrl.signal.aborted || ended) return;
      const e = err as { status?: number; detail?: unknown };
      fail(typeof e?.status === "number" ? detailText(e.detail) : "No se pudo conectar con el servidor.");
    } finally {
      if (queryAbort.current === ctrl) setAsking(false);
    }
  }

  async function handleSubmit(file: File, params: IngestParams) {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    dispatch({ type: "reset" });
    setHttpError(null);
    setRunning(true);
    try {
      await streamIngest(file, params, (e) => {
        if (e.stage === "completed") setIngested(e.payload.collection);
        dispatch(e);
      }, ctrl.signal);
    } catch (err) {
      if (ctrl.signal.aborted) return;
      const e = err as { status?: number; detail?: unknown };
      setHttpError(
        typeof e?.status === "number"
          ? `Error ${e.status}: ${detailText(e.detail)}`
          : "No se pudo conectar con el servidor.",
      );
    } finally {
      if (abortRef.current === ctrl) setRunning(false);
    }
  }

  return (
    <main>
      <h1>RAG Visual</h1>
      <IngestForm onSubmit={handleSubmit} disabled={running} />
      {httpError && <p role="alert" className="error">{httpError}</p>}
      <PipelineCanvas state={state} />
      <h2>3. Modelo</h2>
      <button type="button" onClick={loadModels}>Actualizar</button>
      <span>{models.filter((m) => m.status === "ready").length} de {models.length} modelos listos</span>
      <h2>4. Consulta</h2>
      <QueryForm collections={collections} models={models} onSubmit={handleAsk} disabled={asking} selectedCollection={ingested} />
      <ChatPanel turns={query.turns} />
    </main>
  );
}
