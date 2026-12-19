import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ChatPanel } from "./ChatPanel";
import type { Hit } from "../api/contract";
import type { Turn } from "../state/queryReducer";

// Contrato para el implementador:
// - Cada turno: role="article" con aria-busy="true" si status retrieving|streaming, "false"/ausente si no.
// - Dentro: la pregunta (texto), la etiqueta del modelo (turn.model) y
//   data-testid="answer" con aria-live="polite" que contiene la respuesta.
// - [n] válido (1..hits.length) -> <button> con nombre accesible exacto "[n]"; al click la fuente n
//   (data-testid="source-n", renderizada por ChatPanel vía SourcesPanel) recibe data-highlighted="true" +
//   aria-current="true" y se llama a su scrollIntoView(). [n] fuera de rango = texto plano.
// - abstained=true: el contenedor data-testid="answer" lleva data-abstained="true" (estilo distinto).
// - Aviso exacto: "Respuesta sin citas verificables" (done, !abstained, citations vacío).
// - error: role="alert" con error.message; el texto parcial sigue visible.
const hit = (rank: number): Hit => ({
  rank, id: `h${rank}`, doc_id: "d", filename: `f${rank}.txt`, chunk_index: rank, page: null, page_end: null,
  start: 0, end: 5, score: 0.9, text: `chunk ${rank}`,
});
const turn = (o: Partial<Turn> = {}): Turn => ({
  question: "¿Qué es X?", model: "Demo", hits: [hit(1), hit(2)], answer: "", citations: [],
  abstained: false, status: "done", ...o,
});

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

describe("ChatPanel criterio 1", () => {
  test("muestra pregunta, modelo y respuesta en zona aria-live polite", () => {
    render(<ChatPanel turns={[turn({ answer: "Hola mundo [1]", citations: [1] })]} />);
    expect(screen.getByText("¿Qué es X?")).toBeInTheDocument();
    expect(screen.getByText(/Demo/)).toBeInTheDocument();
    const a = screen.getByTestId("answer");
    expect(a).toHaveAttribute("aria-live", "polite");
    expect(a).toHaveTextContent("Hola mundo");
  });
  test("la respuesta crece con los tokens (rerender)", () => {
    const { rerender } = render(<ChatPanel turns={[turn({ status: "streaming", answer: "Ho" })]} />);
    expect(screen.getByTestId("answer")).toHaveTextContent("Ho");
    rerender(<ChatPanel turns={[turn({ status: "streaming", answer: "Hola mundo" })]} />);
    expect(screen.getByTestId("answer")).toHaveTextContent("Hola mundo");
  });
  test.each(["retrieving", "streaming"] as const)("%s -> aria-busy true", (status) => {
    render(<ChatPanel turns={[turn({ status })]} />);
    expect(screen.getByRole("article")).toHaveAttribute("aria-busy", "true");
  });
  test("done -> no aria-busy true", () => {
    render(<ChatPanel turns={[turn({ answer: "ok", citations: [1] })]} />);
    expect(screen.getByRole("article")).not.toHaveAttribute("aria-busy", "true");
  });
});

describe("ChatPanel criterio 2", () => {
  test("[n] válido es botón que resalta y hace visible la fuente n", async () => {
    render(<ChatPanel turns={[turn({ answer: "Dato [2] fin", citations: [2] })]} />);
    const src2 = screen.getByTestId("source-2");
    expect(src2).not.toHaveAttribute("data-highlighted", "true");
    await userEvent.click(screen.getByRole("button", { name: "[2]" }));
    expect(src2).toHaveAttribute("data-highlighted", "true");
    expect(src2).toHaveAttribute("aria-current", "true");
    expect(screen.getByTestId("source-1")).not.toHaveAttribute("data-highlighted", "true");
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
  });
  test("[n] fuera de rango queda como texto plano", () => {
    render(<ChatPanel turns={[turn({ answer: "Dato [1] y [9]", citations: [1] })]} />);
    expect(screen.getByRole("button", { name: "[1]" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "[9]" })).toBeNull();
    expect(screen.getByTestId("answer")).toHaveTextContent("[9]");
  });
});

describe("ChatPanel criterio 4", () => {
  test("abstained marca data-abstained y muestra la frase", () => {
    const msg = "No encuentro información suficiente en los documentos para responder.";
    render(<ChatPanel turns={[turn({ hits: [], answer: msg, abstained: true })]} />);
    const a = screen.getByTestId("answer");
    expect(a).toHaveAttribute("data-abstained", "true");
    expect(a).toHaveTextContent(msg);
    expect(screen.queryByText("Respuesta sin citas verificables")).toBeNull();
  });
  test("no abstained y sin citas -> aviso", () => {
    render(<ChatPanel turns={[turn({ answer: "Algo sin cita" })]} />);
    expect(screen.getByText("Respuesta sin citas verificables")).toBeInTheDocument();
    expect(screen.getByTestId("answer")).not.toHaveAttribute("data-abstained", "true");
  });
  test("con citas no hay aviso", () => {
    render(<ChatPanel turns={[turn({ answer: "Algo [1]", citations: [1] })]} />);
    expect(screen.queryByText("Respuesta sin citas verificables")).toBeNull();
  });
});

describe("ChatPanel criterio 5", () => {
  test("error -> role=alert con el mensaje y conserva el texto parcial", () => {
    render(<ChatPanel turns={[turn({
      status: "error", answer: "Texto parcial",
      error: { code: "provider_unavailable", message: "Proveedor caído" },
    })]} />);
    expect(within(screen.getByRole("alert")).getByText(/Proveedor caído/)).toBeInTheDocument();
    expect(screen.getByTestId("answer")).toHaveTextContent("Texto parcial");
  });
  test("sin error no hay alert", () => {
    render(<ChatPanel turns={[turn({ answer: "ok [1]", citations: [1] })]} />);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("ChatPanel T29 F2 - Generando respuesta", () => {
  test.each(["retrieving", "streaming"] as const)("%s con answer vacío -> status 'Generando respuesta'", (status) => {
    render(<ChatPanel turns={[turn({ status })]} />);
    expect(within(screen.getByRole("article")).getByRole("status")).toHaveTextContent(/generando respuesta/i);
  });
  test.each([
    ["streaming con answer", turn({ status: "streaming", answer: "Ho" })],
    ["done", turn({ answer: "ok [1]", citations: [1] })],
    ["error", turn({ status: "error", error: { code: "provider_unavailable", message: "caído" } })],
  ])("%s -> sin status", (_n, t) => {
    render(<ChatPanel turns={[t]} />);
    expect(screen.queryByRole("status")).toBeNull();
  });
  test("error model_unavailable muestra su message en alert", () => {
    render(<ChatPanel turns={[turn({ status: "error", error: { code: "model_unavailable", message: "Modelo no disponible X" } })]} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Modelo no disponible X");
  });
});

describe("ChatPanel T29 F3 - scroll al turno nuevo", () => {
  test("solo al crecer turns.length, sobre el article nuevo", () => {
    const spy = Element.prototype.scrollIntoView as ReturnType<typeof vi.fn>;
    const t1 = turn({ status: "streaming", answer: "a" });
    const { rerender } = render(<ChatPanel turns={[t1]} />);
    spy.mockClear();
    const t2 = turn({ question: "otra", status: "streaming", answer: "" });
    rerender(<ChatPanel turns={[t1, t2]} />);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.contexts[0]).toBe(screen.getAllByRole("article")[1]);
    rerender(<ChatPanel turns={[t1, { ...t2, answer: "token" }]} />);
    expect(spy).toHaveBeenCalledTimes(1);
  });
});
