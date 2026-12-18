import { describe, it, expect } from "vitest";
import { queryReducer, initialQueryState } from "./queryReducer";
import type { QueryEvent } from "../api/contract";

/*
Supuestos de interfaz (la spec no fija las acciones):
 { type: "start", question, model }  -> añade un Turn nuevo (retrieving)
 { type: "event", event: QueryEvent } -> aplica {stage, payload} al ÚLTIMO turno
Turn inicial: hits [], answer "", citations [], abstained false, status "retrieving".
*/

const start = (question = "q1", model = "demo") => ({ type: "start" as const, question, model });
const event = (stage: string, payload: object) => ({ type: "event" as const, event: { stage, payload } as QueryEvent });
const hit = { rank: 1, id: "d:0", doc_id: "d", filename: "a.txt", chunk_index: 0, page: null, page_end: null, start: 0, end: 5, score: 0.9, text: "hola" };
const retrieval = event("retrieval", { collection: "default", embedding_model: "fake", top_k: 4, score_threshold: 0.25, discarded: 0, hits: [hit] });

describe("queryReducer", () => {
  it("estado inicial sin turnos", () => {
    expect(initialQueryState.turns).toEqual([]);
  });

  it("start crea un turno retrieving", () => {
    const s = queryReducer(initialQueryState, start("¿hola?", "demo"));
    expect(s.turns).toHaveLength(1);
    expect(s.turns[0]).toMatchObject({
      question: "¿hola?", model: "demo", hits: [], answer: "", citations: [], abstained: false, status: "retrieving",
    });
  });

  it("retrieval guarda hits y pasa a streaming", () => {
    const s = queryReducer(queryReducer(initialQueryState, start()), retrieval);
    expect(s.turns[0].hits).toEqual([hit]);
    expect(s.turns[0].status).toBe("streaming");
  });

  it("token concatena deltas", () => {
    let s = queryReducer(queryReducer(initialQueryState, start()), retrieval);
    s = queryReducer(s, event("token", { delta: "Según " }));
    s = queryReducer(s, event("token", { delta: "[1]" }));
    expect(s.turns[0].answer).toBe("Según [1]");
    expect(s.turns[0].status).toBe("streaming");
  });

  it("done fija answer, citations, abstained y status done", () => {
    let s = queryReducer(queryReducer(initialQueryState, start()), retrieval);
    s = queryReducer(s, event("token", { delta: "parcial" }));
    s = queryReducer(s, event("done", { answer: "Según [1]", citations: [1], abstained: false, model: "demo" }));
    expect(s.turns[0]).toMatchObject({ answer: "Según [1]", citations: [1], abstained: false, status: "done" });
    const a = queryReducer(queryReducer(initialQueryState, start()), event("done", { answer: "No encuentro", citations: [], abstained: true, model: "demo" }));
    expect(a.turns[0]).toMatchObject({ abstained: true, status: "done" });
  });

  it("error guarda el error y status error (conserva lo ya recibido)", () => {
    let s = queryReducer(queryReducer(initialQueryState, start()), retrieval);
    s = queryReducer(s, event("token", { delta: "abc" }));
    s = queryReducer(s, event("error", { code: "rate_limited", message: "cuota" }));
    expect(s.turns[0].status).toBe("error");
    expect(s.turns[0].error).toMatchObject({ code: "rate_limited", message: "cuota" });
    expect(s.turns[0].answer).toBe("abc");
  });

  it("solo cambia el último turno", () => {
    let s = queryReducer(initialQueryState, start("q1"));
    s = queryReducer(s, retrieval);
    s = queryReducer(s, event("done", { answer: "r1", citations: [1], abstained: false, model: "demo" }));
    const first = s.turns[0];
    s = queryReducer(s, start("q2", "gemini:x"));
    s = queryReducer(s, retrieval);
    s = queryReducer(s, event("token", { delta: "hola" }));
    expect(s.turns).toHaveLength(2);
    expect(s.turns[0]).toEqual(first);
    expect(s.turns[1]).toMatchObject({ question: "q2", model: "gemini:x", answer: "hola", status: "streaming" });
  });

  it("es puro: no muta el estado de entrada", () => {
    let s = queryReducer(initialQueryState, start());
    s = queryReducer(s, retrieval);
    const snap = structuredClone(s);
    const frozen = JSON.stringify(s);
    for (const a of [start("otra"), event("token", { delta: "x" }), event("done", { answer: "x", citations: [], abstained: false, model: "demo" }), event("error", { code: "internal_error", message: "m" })]) {
      const next = queryReducer(s, a);
      expect(next).not.toBe(s);
      expect(s).toEqual(snap);
      expect(JSON.stringify(s)).toBe(frozen);
    }
    expect(initialQueryState.turns).toEqual([]);
  });
});
