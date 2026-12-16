import { describe, it, expect } from "vitest";
import { pipelineReducer, initialPipelineState } from "./pipelineReducer";
import type { IngestEvent } from "../api/contract";

/*
PipelineState esperado:
 currentStage: "idle"|"parsing"|"chunking"|"embedding"|"storing"|"completed"|"error"
 progress: number
 docId: string|null
 document: payload de parsing | null
 chunks: payload.chunks de chunking ([]) ; totalChunks: number (0)
 vectorsByChunk: Record<number, {chunk_index, preview, norm}>
 embedded: number; vectorDimensions: number|null; embeddingModel: string|null
 stored: number; collectionCount: number|null
 completed: boolean; skipped: boolean; reason: string|null
 error: {code, message} | null
*/

const ev = (stage: string, payload: object, progress = 0.5): IngestEvent =>
  ({ stage, progress, doc_id: "doc-abc", payload }) as IngestEvent;

const parsing = ev("parsing", { filename: "a.txt", file_type: "txt", size_bytes: 10, pages: null, chars: 50, collection: "default" }, 0.1);
const chunk = (i: number) => ({ index: i, text: `t${i}`, start: i * 10, end: i * 10 + 10, page: null, page_end: null });
const chunking = ev("chunking", { total_chunks: 3, chunk_size: 500, chunk_overlap: 75, chunks: [chunk(0), chunk(1), chunk(2)] }, 0.3);
const vec = (i: number) => ({ chunk_index: i, preview: [0.1 * i, 0, 0, 0, 0, 0, 0, 0], norm: 1 });
const emb1 = ev("embedding", { batch_index: 0, batch_size: 2, embedded: 2, total_chunks: 3, embedding_model: "fake", vector_dimensions: 384, vectors: [vec(0), vec(1)] }, 0.6);
const emb2 = ev("embedding", { batch_index: 1, batch_size: 2, embedded: 3, total_chunks: 3, embedding_model: "fake", vector_dimensions: 384, vectors: [vec(2)] }, 0.8);
const storing = ev("storing", { stored: 3, total_chunks: 3, collection: "default", collection_count: 40 }, 0.9);
const completed = ev("completed", { doc_id: "doc-abc", total_chunks: 3, vector_dimensions: 384, collection: "default", collection_count: 40, skipped: false, reason: null }, 1);

const run = (events: IngestEvent[]) => events.reduce(pipelineReducer, initialPipelineState);

function deepFreeze<T>(o: T): T {
  if (o && typeof o === "object") {
    Object.freeze(o);
    Object.values(o as object).forEach(deepFreeze);
  }
  return o;
}

describe("pipelineReducer", () => {
  it("estado inicial en idle", () => {
    expect(initialPipelineState.currentStage).toBe("idle");
    expect(initialPipelineState.chunks).toEqual([]);
    expect(initialPipelineState.vectorsByChunk).toEqual({});
    expect(initialPipelineState.error).toBeNull();
    expect(initialPipelineState.completed).toBe(false);
  });

  it("avanza currentStage y progress según el evento", () => {
    let s = pipelineReducer(initialPipelineState, parsing);
    expect(s.currentStage).toBe("parsing");
    expect(s.progress).toBe(0.1);
    expect(s.docId).toBe("doc-abc");
    s = pipelineReducer(s, chunking);
    expect(s.currentStage).toBe("chunking");
    s = pipelineReducer(s, emb1);
    expect(s.currentStage).toBe("embedding");
    s = pipelineReducer(s, storing);
    expect(s.currentStage).toBe("storing");
    s = pipelineReducer(s, completed);
    expect(s.currentStage).toBe("completed");
    expect(s.progress).toBe(1);
  });

  it("guarda document y chunks", () => {
    const s = run([parsing, chunking]);
    expect(s.document).toMatchObject({ filename: "a.txt", chars: 50 });
    expect(s.chunks).toHaveLength(3);
    expect(s.chunks[1].text).toBe("t1");
    expect(s.totalChunks).toBe(3);
  });

  it("acumula vectorsByChunk entre lotes indexado por chunk_index", () => {
    const s = run([parsing, chunking, emb1, emb2]);
    expect(Object.keys(s.vectorsByChunk).sort()).toEqual(["0", "1", "2"]);
    expect(s.vectorsByChunk[2].preview[0]).toBeCloseTo(0.2);
    expect(s.embedded).toBe(3);
    expect(s.vectorDimensions).toBe(384);
    expect(s.embeddingModel).toBe("fake");
  });

  it("guarda stored y collectionCount en storing", () => {
    const s = run([parsing, chunking, emb1, emb2, storing]);
    expect(s.stored).toBe(3);
    expect(s.collectionCount).toBe(40);
  });

  it("completed marca completed y skipped=false", () => {
    const s = run([parsing, chunking, emb1, emb2, storing, completed]);
    expect(s.completed).toBe(true);
    expect(s.skipped).toBe(false);
  });

  it("completed duplicado marca skipped y reason", () => {
    const dup = ev("completed", { doc_id: "doc-abc", total_chunks: 3, vector_dimensions: 384, collection: "default", collection_count: 3, skipped: true, reason: "duplicate", existing_filename: "old.txt" }, 1);
    const s = pipelineReducer(initialPipelineState, dup);
    expect(s.completed).toBe(true);
    expect(s.skipped).toBe(true);
    expect(s.reason).toBe("duplicate");
    expect(s.collectionCount).toBe(3);
  });

  it("error guarda code y message", () => {
    const err = ev("error", { code: "no_extractable_text", message: "Se requiere OCR" }, 0.1);
    const s = run([parsing, err]);
    expect(s.currentStage).toBe("error");
    expect(s.error).toEqual({ code: "no_extractable_text", message: "Se requiere OCR" });
    expect(s.completed).toBe(false);
  });

  it("es puro: no muta el estado previo ni el evento", () => {
    let s = deepFreeze(run([parsing, chunking]));
    const snapshot = JSON.parse(JSON.stringify(s));
    const e = deepFreeze(JSON.parse(JSON.stringify(emb1)) as IngestEvent);
    expect(() => {
      s = pipelineReducer(s, e);
    }).not.toThrow();
    expect(JSON.parse(JSON.stringify(deepFreeze(initialPipelineState)))).toEqual(
      JSON.parse(JSON.stringify(initialPipelineState)),
    );
    expect(s).not.toBe(snapshot);
    const prev = deepFreeze(run([parsing, chunking]));
    const next = pipelineReducer(prev, emb1);
    expect(next).not.toBe(prev);
    expect(prev).toEqual(snapshot);
    expect(prev.vectorsByChunk).toEqual({});
  });
});
