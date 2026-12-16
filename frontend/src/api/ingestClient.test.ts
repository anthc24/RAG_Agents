import { describe, it, expect, vi, afterEach } from "vitest";
import { parseSSE, streamIngest } from "./ingestClient";
import type { IngestEvent, IngestParams } from "./contract";

const env = (stage: string, payload: object = {}, progress = 0.5): IngestEvent =>
  ({ stage, progress, doc_id: "doc-0123456789abcdef", payload }) as IngestEvent;
const frame = (e: IngestEvent) => `event: ${e.stage}\ndata: ${JSON.stringify(e)}\n\n`;

describe("parseSSE", () => {
  it("parsea varios eventos en un chunk", () => {
    const a = env("parsing"), b = env("chunking");
    const { events, rest } = parseSSE(frame(a) + frame(b), "");
    expect(events).toEqual([a, b]);
    expect(rest).toBe("");
  });

  it("reconstruye un evento cortado a mitad del JSON", () => {
    const a = env("parsing", { filename: "a.txt" });
    const s = frame(a);
    const cut = s.indexOf("filename") + 3;
    const r1 = parseSSE(s.slice(0, cut), "");
    expect(r1.events).toEqual([]);
    const r2 = parseSSE(s.slice(cut), r1.rest);
    expect(r2.events).toEqual([a]);
    expect(r2.rest).toBe("");
  });

  it("reconstruye un evento cortado a mitad del separador \\n\\n", () => {
    const a = env("storing");
    const s = frame(a);
    const r1 = parseSSE(s.slice(0, -1), "");
    expect(r1.events).toEqual([]);
    const r2 = parseSSE(s.slice(-1), r1.rest);
    expect(r2.events).toEqual([a]);
  });

  it("devuelve el resto incompleto tras eventos completos", () => {
    const a = env("parsing"), b = env("chunking");
    const s = frame(b);
    const { events, rest } = parseSSE(frame(a) + s.slice(0, 10), "");
    expect(events).toEqual([a]);
    expect(rest).toBe(s.slice(0, 10));
  });

  it("conserva acentos y UTF-8", () => {
    const a = env("chunking", { chunks: [{ index: 0, text: "canción — año ñandú 日本" }] });
    const { events } = parseSSE(frame(a), "");
    expect(events).toEqual([a]);
  });
});

const params: IngestParams = {
  chunk_size: 300,
  chunk_overlap: 40,
  embedding_model: "fake",
  collection_name: "mi-col",
  separators: ["\n\n", " "],
  text_cleaning: false,
};

function sseResponse(events: IngestEvent[], splitAt: number[]): Response {
  const bytes = new TextEncoder().encode(events.map(frame).join(""));
  const cuts = [0, ...splitAt, bytes.length];
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      for (let i = 0; i < cuts.length - 1; i++) c.enqueue(bytes.slice(cuts[i], cuts[i + 1]));
      c.close();
    },
  });
  return new Response(stream, { status: 200, headers: { "Content-Type": "text/event-stream" } });
}

afterEach(() => vi.unstubAllGlobals());

describe("streamIngest", () => {
  it("envía FormData con archivo y campos, y emite eventos en orden (multibyte partido)", async () => {
    const evs = [
      env("parsing", { filename: "añ.txt" }, 0.1),
      env("chunking", { text: "canción" }, 0.3),
      env("completed", {}, 1),
    ];
    const full = new TextEncoder().encode(evs.map(frame).join(""));
    const ni = new TextDecoder().decode(full.slice(0, 0)); // noop
    void ni;
    // corta justo en medio de "ó" (2 bytes) y en medio de un separador
    const pos = full.findIndex((b) => b === 0xc3) + 1;
    const fetchMock = vi.fn().mockResolvedValue(sseResponse(evs, [pos, full.length - 1]));
    vi.stubGlobal("fetch", fetchMock);

    const got: IngestEvent[] = [];
    const file = new File(["hola"], "a.txt", { type: "text/plain" });
    await streamIngest(file, params, (e) => got.push(e));

    expect(got).toEqual(evs);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain("/api/ingest");
    expect(init.method).toBe("POST");
    const body = init.body as FormData;
    expect(body).toBeInstanceOf(FormData);
    expect((body.get("file") as File).name).toBe("a.txt");
    expect(body.get("chunk_size")).toBe("300");
    expect(body.get("chunk_overlap")).toBe("40");
    expect(body.get("embedding_model")).toBe("fake");
    expect(body.get("collection_name")).toBe("mi-col");
    expect(JSON.parse(body.get("separators") as string)).toEqual(["\n\n", " "]);
    expect(body.get("text_cleaning")).toBe("false");
    // no fijar Content-Type a mano (el boundary lo pone el navegador)
    const h = new Headers(init.headers);
    expect(h.get("content-type")).toBeNull();
  });

  it("pasa el mismo signal a fetch", async () => {
    const fetchMock = vi.fn().mockResolvedValue(sseResponse([env("completed", {}, 1)], []));
    vi.stubGlobal("fetch", fetchMock);
    const ctrl = new AbortController();
    await streamIngest(new File(["x"], "a.txt"), params, () => {}, ctrl.signal);
    expect(fetchMock.mock.calls[0][1].signal).toBe(ctrl.signal);
  });

  it.each([409, 413, 415, 422])("rechaza con {status, detail} en %i", async (status) => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ detail: `error ${status}` }), {
          status,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );
    const file = new File(["x"], "a.txt");
    await expect(streamIngest(file, params, () => {})).rejects.toMatchObject({
      status,
      detail: `error ${status}`,
    });
  });
});
