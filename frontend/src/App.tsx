import { useEffect, useReducer, useRef, useState } from "react";
import type { IngestEvent, IngestParams } from "./api/contract";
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

  useEffect(() => () => abortRef.current?.abort(), []);

  async function handleSubmit(file: File, params: IngestParams) {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    dispatch({ type: "reset" });
    setHttpError(null);
    setRunning(true);
    try {
      await streamIngest(file, params, dispatch, ctrl.signal);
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
    </main>
  );
}
