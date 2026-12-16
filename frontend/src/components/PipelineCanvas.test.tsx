import { render, screen, within, fireEvent } from "@testing-library/react";
import { PipelineCanvas } from "./PipelineCanvas";
import { initialPipelineState, pipelineReducer, type PipelineState } from "../state/pipelineReducer";
import type { IngestEvent } from "../api/contract";

// Selectores: data-testid node-document|node-chunks|node-embeddings|node-vectordb;
// cada nodo: data-status="done|active|pending"; activo además aria-current="step".
// Nombres de nodo (texto): Documento, Chunks, Embeddings, Base Vectorial.
// Tarjeta chunk: button con aria-label "Chunk N" (N = index). Clic -> region "Inspector de chunk".
// Nodo Embeddings: texto "2/4" y la dimensión; el vector vive en el inspector.
// Espera: dentro de node-embeddings texto "Cargando modelo de embeddings…" y aria-busy="true".
// Fake: aviso fijo (texto exacto abajo). Error: role="alert". Skipped: "Documento ya indexado".
const ev = (stage: string, payload: unknown, progress = 0.5): IngestEvent =>
  ({ stage, progress, doc_id: "d1", payload }) as IngestEvent;
const parsing = ev("parsing", { filename: "apuntes.pdf", file_type: "pdf", size_bytes: 2048, pages: 7, chars: 12345, collection: "default" });
const chunk = (i: number, s: number, e: number) => ({ index: i, text: `texto-${i}-` + "x".repeat(e - s - 8), start: s, end: e, page: null, page_end: null });
const chunking = ev("chunking", { total_chunks: 4, chunk_size: 500, chunk_overlap: 50, chunks: [chunk(0, 0, 20), chunk(1, 15, 35), chunk(2, 30, 50), chunk(3, 45, 65)] }) as Extract<IngestEvent, { stage: "chunking" }>;
const embedding = (model: string) =>
  ev("embedding", { batch_index: 0, batch_size: 2, embedded: 2, total_chunks: 4, embedding_model: model, vector_dimensions: 384,
    vectors: [{ chunk_index: 0, preview: [0.023, -0.114, 0.489], norm: 1 }, { chunk_index: 1, preview: [0.1, 0.2, 0.3], norm: 1 }] });
const storing = ev("storing", { stored: 4, total_chunks: 4, collection: "default", collection_count: 9 });
const completed = (skipped = false) => ev("completed", { doc_id: "d1", total_chunks: 4, vector_dimensions: 384, collection: "default", collection_count: 9, skipped, reason: skipped ? "duplicate" : null });
const build = (...es: IngestEvent[]): PipelineState => es.reduce(pipelineReducer, initialPipelineState);
const node = (id: string) => screen.getByTestId(`node-${id}`);

test("4 nodos con nombre (crit 1)", () => {
  render(<PipelineCanvas state={initialPipelineState} />);
  expect(node("document")).toHaveTextContent("Documento");
  expect(node("chunks")).toHaveTextContent("Chunks");
  expect(node("embeddings")).toHaveTextContent("Embeddings");
  expect(node("vectordb")).toHaveTextContent("Base Vectorial");
});

test.each([
  ["parsing", [parsing], "document", []],
  ["chunking", [parsing, chunking], "chunks", ["document"]],
  ["embedding", [parsing, chunking, embedding("minilm")], "embeddings", ["document", "chunks"]],
  ["storing", [parsing, chunking, embedding("minilm"), storing], "vectordb", ["document", "chunks", "embeddings"]],
])("etapa activa %s: aria-current=step y previas done (crit 1)", (_s, evs, active, done) => {
  render(<PipelineCanvas state={build(...(evs as IngestEvent[]))} />);
  expect(node(active as string)).toHaveAttribute("aria-current", "step");
  expect(document.querySelectorAll('[aria-current="step"]')).toHaveLength(1);
  (done as string[]).forEach((d) => expect(node(d)).toHaveAttribute("data-status", "done"));
});

test("completed: los 4 nodos done y sin aria-current (T12b crit 1)", () => {
  render(<PipelineCanvas state={build(parsing, chunking, embedding("minilm"), storing, completed())} />);
  ["document", "chunks", "embeddings", "vectordb"].forEach((n) => expect(node(n)).toHaveAttribute("data-status", "done"));
  expect(document.querySelector("[aria-current]")).toBeNull();
});

test("storing: vectordb sigue active con aria-current=step (T12b crit 1)", () => {
  render(<PipelineCanvas state={build(parsing, chunking, embedding("minilm"), storing)} />);
  expect(node("vectordb")).toHaveAttribute("data-status", "active");
  expect(node("vectordb")).toHaveAttribute("aria-current", "step");
});

test("Documento muestra metadatos reales (crit 2)", () => {
  render(<PipelineCanvas state={build(parsing)} />);
  const d = within(node("document"));
  expect(d.getByText(/apuntes\.pdf/)).toBeInTheDocument();
  expect(d.getByText(/pdf/i)).toBeInTheDocument();
  expect(node("document")).toHaveTextContent(/2(\.0)? ?KB|2048/i);
  expect(node("document")).toHaveTextContent(/7 páginas/i);
  expect(node("document")).toHaveTextContent(/12[.,]?345 caracteres/i);
});

test("una tarjeta button por chunk (crit 3)", () => {
  render(<PipelineCanvas state={build(parsing, chunking)} />);
  [0, 1, 2, 3].forEach((i) => expect(screen.getByRole("button", { name: `Chunk ${i}` })).toBeInTheDocument());
});

test("clic en chunk abre inspector con texto completo y overlap (crit 3)", () => {
  const { container } = render(<PipelineCanvas state={build(parsing, chunking)} />);
  fireEvent.click(screen.getByRole("button", { name: "Chunk 1" }));
  const r = screen.getByRole("region", { name: /inspector de chunk/i });
  expect(r).toHaveTextContent(chunking.payload.chunks[1].text);
  expect(container.querySelector("mark")!.textContent).toHaveLength(5); // 20-15
});

test("embeddings: embedded/total, dimension; vector y norma en inspector (crit 4)", () => {
  render(<PipelineCanvas state={build(parsing, chunking, embedding("minilm"))} />);
  expect(node("embeddings")).toHaveTextContent("2/4");
  expect(node("embeddings")).toHaveTextContent("384");
  fireEvent.click(screen.getByRole("button", { name: "Chunk 0" }));
  expect(screen.getByText(/\[0\.023, -0\.114, 0\.489, …\]/)).toBeInTheDocument();
  expect(screen.getByText(/norma:?\s*1\.000/i)).toBeInTheDocument();
});

test("Base Vectorial: stored y collectionCount (crit 5)", () => {
  render(<PipelineCanvas state={build(parsing, chunking, embedding("minilm"), storing)} />);
  expect(node("vectordb")).toHaveTextContent(/4/);
  expect(node("vectordb")).toHaveTextContent(/9/);
});

test("skipped muestra Documento ya indexado (crit 5)", () => {
  render(<PipelineCanvas state={build(parsing, completed(true))} />);
  expect(screen.getByText(/Documento ya indexado/)).toBeInTheDocument();
});

test("error muestra message en role=alert (crit 5)", () => {
  const s = build(parsing, ev("error", { code: "no_extractable_text", message: "el PDF no contiene texto extraíble" }));
  render(<PipelineCanvas state={s} />);
  expect(screen.getByRole("alert")).toHaveTextContent("el PDF no contiene texto extraíble");
});

test("prefers-reduced-motion activo: renderiza sin errores (crit 6)", () => {
  // shortcut: jsdom no ejecuta transiciones; solo se verifica que renderiza con reduce.
  window.matchMedia = ((q: string) => ({ matches: q.includes("reduce"), media: q, onchange: null,
    addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false })) as never;
  render(<PipelineCanvas state={build(parsing, chunking, embedding("minilm"))} />);
  expect(node("embeddings")).toHaveAttribute("aria-current", "step");
});

const FAKE = "Embeddings simulados (hash, no semánticos): solo coincide el texto idéntico";
test("modelo fake muestra aviso fijo (crit 7)", () => {
  render(<PipelineCanvas state={build(parsing, chunking, embedding("fake"))} />);
  expect(screen.getByText(FAKE)).toBeInTheDocument();
});
test("modelo MiniLM no muestra aviso (crit 7)", () => {
  render(<PipelineCanvas state={build(parsing, chunking, embedding("all-MiniLM-L6-v2"))} />);
  expect(screen.queryByText(FAKE)).toBeNull();
});

test("tras chunking: espera accesible en Embeddings (crit 8)", () => {
  render(<PipelineCanvas state={build(parsing, chunking)} />);
  const n = node("embeddings");
  expect(n).toHaveTextContent("Cargando modelo de embeddings…");
  expect(n).toHaveAttribute("aria-busy", "true");
});
test("espera desaparece con el primer embedding (crit 8)", () => {
  render(<PipelineCanvas state={build(parsing, chunking, embedding("minilm"))} />);
  expect(screen.queryByText(/Cargando modelo de embeddings/)).toBeNull();
  expect(node("embeddings")).not.toHaveAttribute("aria-busy", "true");
});
