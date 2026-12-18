import { describe, it, expect, vi, afterEach } from "vitest";
import { streamQuery, fetchModels, fetchCollections } from "./queryClient";
import type { QueryEvent, QueryRequest } from "./contract";

const body: QueryRequest = {
  question: "¿qué es un chunk?",
  collection: "default",
  model: "demo",
  top_k: 4,
  score_threshold: 0.25,
  temperature: 0.2,
};

const evs = [
  { stage: "retrieval", payload: { collection: "default", hits: [], discarded: 0 } },
  { stage: "token", payload: { delta: "canción " } },
  { stage: "token", payload: { delta: "ñandú" } },
  { stage: "done", payload: { answer: "canción ñandú", citations: [], abstained: false, model: "demo" } },
] as QueryEvent[];
const frame = (e: QueryEvent) => `event: ${e.stage}\ndata: ${JSON.stringify(e)}\n\n`;

function sseResponse(events: QueryEvent[]): Response {
  const bytes = new TextEncoder().encode(events.map(frame).join(""));
  const cut = bytes.findIndex((b) => b === 0xc3) + 1; // parte un carácter multibyte
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(bytes.slice(0, cut));
      c.enqueue(bytes.slice(cut));
      c.close();
    },
  });
  return new Response(stream, { status: 200, headers: { "Content-Type": "text/event-stream" } });
}

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });

afterEach(() => vi.unstubAllGlobals());

describe("streamQuery", () => {
  it("envía POST JSON a /api/query y emite eventos en orden", async () => {
    const fetchMock = vi.fn().mockResolvedValue(sseResponse(evs));
    vi.stubGlobal("fetch", fetchMock);
    const got: QueryEvent[] = [];
    await streamQuery(body, (e) => got.push(e));
    expect(got).toEqual(evs);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain("/api/query");
    expect(init.method).toBe("POST");
    expect(new Headers(init.headers).get("content-type")).toContain("application/json");
    expect(JSON.parse(init.body as string)).toEqual(body);
  });

  it("pasa el signal a fetch", async () => {
    const fetchMock = vi.fn().mockResolvedValue(sseResponse(evs));
    vi.stubGlobal("fetch", fetchMock);
    const ctrl = new AbortController();
    await streamQuery(body, () => {}, ctrl.signal);
    expect(fetchMock.mock.calls[0][1].signal).toBe(ctrl.signal);
  });

  it.each([404, 409, 422])("rechaza con {status, detail} en %i", async (status) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ detail: `error ${status}` }, status)));
    await expect(streamQuery(body, () => {})).rejects.toMatchObject({ status, detail: `error ${status}` });
  });
});

describe("fetchModels / fetchCollections", () => {
  it("fetchModels devuelve el catálogo desde GET /api/models", async () => {
    const models = [{ id: "demo", provider: "demo", label: "Demo", status: "ready" }];
    const fetchMock = vi.fn().mockResolvedValue(json(models));
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchModels()).resolves.toEqual(models);
    expect(String(fetchMock.mock.calls[0][0])).toContain("/api/models");
  });

  it("fetchCollections devuelve la lista desde GET /api/collections", async () => {
    const cols = [{ name: "default", embedding_model: "fake", dimensions: 384, count: 12 }];
    const fetchMock = vi.fn().mockResolvedValue(json(cols));
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchCollections()).resolves.toEqual(cols);
    expect(String(fetchMock.mock.calls[0][0])).toContain("/api/collections");
  });

  it("rechazan con {status, detail} si la respuesta no es 200", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ detail: "boom" }, 500)));
    await expect(fetchModels()).rejects.toMatchObject({ status: 500, detail: "boom" });
    await expect(fetchCollections()).rejects.toMatchObject({ status: 500, detail: "boom" });
  });
});
