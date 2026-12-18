import type { Hit, QueryErrorPayload, QueryEvent } from "../api/contract";

export interface Turn {
  question: string;
  model: string;
  hits: Hit[];
  answer: string;
  citations: number[];
  abstained: boolean;
  status: "retrieving" | "streaming" | "done" | "error";
  error?: QueryErrorPayload;
}

export interface QueryState {
  turns: Turn[];
}

export type QueryAction =
  | { type: "start"; question: string; model: string }
  | { type: "event"; event: QueryEvent };

export const initialQueryState: QueryState = { turns: [] };

function applyEvent(t: Turn, e: QueryEvent): Turn {
  switch (e.stage) {
    case "retrieval":
      return { ...t, hits: e.payload.hits, status: "streaming" };
    case "token":
      return { ...t, answer: t.answer + e.payload.delta, status: "streaming" };
    case "done":
      return { ...t, answer: e.payload.answer, citations: e.payload.citations, abstained: e.payload.abstained, status: "done" };
    case "error":
      return { ...t, error: e.payload, status: "error" };
  }
}

export function queryReducer(state: QueryState, action: QueryAction): QueryState {
  if (action.type === "start") {
    const turn: Turn = { question: action.question, model: action.model, hits: [], answer: "", citations: [], abstained: false, status: "retrieving" };
    return { turns: [...state.turns, turn] };
  }
  if (state.turns.length === 0) return state;
  const last = state.turns.length - 1;
  return { turns: state.turns.map((t, i) => (i === last ? applyEvent(t, action.event) : t)) };
}
