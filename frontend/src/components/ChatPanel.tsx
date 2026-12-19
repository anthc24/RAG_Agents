import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Turn } from "../state/queryReducer";
import { SourcesPanel } from "./SourcesPanel";

// El texto del LLM no es de confianza: solo se emiten nodos de texto y botones, nunca HTML.
function renderAnswer(text: string, max: number, onCite: (n: number) => void): ReactNode[] {
  return text.split(/(\[\d+\])/).map((part, i) => {
    const m = /^\[(\d+)\]$/.exec(part);
    const n = m ? Number(m[1]) : 0;
    return n >= 1 && n <= max
      ? <button key={i} type="button" className="cite" onClick={() => onCite(n)}>{part}</button>
      : part;
  });
}

function TurnView({ turn }: { turn: Turn }) {
  const [highlighted, setHighlighted] = useState<number>();
  const ref = useRef<HTMLElement>(null);
  const select = (n: number) => {
    setHighlighted(n);
    ref.current?.querySelector(`[data-testid="source-${n}"]`)?.scrollIntoView({ block: "nearest" });
  };
  const busy = turn.status === "retrieving" || turn.status === "streaming";
  return (
    <article ref={ref} className="turn" aria-busy={busy}>
      <p className="turn-question">{turn.question}</p>
      <p className="turn-model">{turn.model}</p>
      <div
        data-testid="answer"
        className="answer"
        aria-live="polite"
        data-abstained={turn.abstained ? "true" : undefined}
      >
        {renderAnswer(turn.answer, turn.hits.length, select)}
      </div>
      {busy && turn.answer === "" && <p role="status" className="generating">Generando respuesta…</p>}
      {turn.status === "done" && !turn.abstained && turn.citations.length === 0 && (
        <p className="answer-warning">Respuesta sin citas verificables</p>
      )}
      {turn.error && <p role="alert" className="error">{turn.error.message}</p>}
      <SourcesPanel hits={turn.hits} citations={turn.citations} highlighted={highlighted} onSelect={select} />
    </article>
  );
}

export function ChatPanel({ turns }: { turns: Turn[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const prev = useRef(turns.length);
  useEffect(() => {
    if (turns.length > prev.current) {
      ref.current?.lastElementChild?.scrollIntoView?.({ block: "start", behavior: "smooth" });
    }
    prev.current = turns.length;
  }, [turns.length]);
  return <div className="chat" ref={ref}>{turns.map((t, i) => <TurnView key={i} turn={t} />)}</div>;
}
