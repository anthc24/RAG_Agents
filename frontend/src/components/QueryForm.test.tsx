import { render, screen, fireEvent } from "@testing-library/react";
import { QueryForm } from "./QueryForm";
import type { CollectionInfo, ModelInfo } from "../api/contract";

// Labels exigidos: /colección/i (select; option muestra count), /pregunta/i (textarea),
// /top_k/i, /umbral|score_threshold/i, /temperatura|temperature/i (inputs number),
// /modelo/i (select, vía ModelSelector). Botón: name /consultar/i. Errores: role="alert".
// Aviso `fake`: role="status" con texto /texto idéntico/i (spec §6).
const models: ModelInfo[] = [
  { id: "demo", provider: "demo", label: "Demo", status: "ready" },
  { id: "gem", provider: "gemini", label: "Gemini", status: "needs_api_key" },
];
const cols: CollectionInfo[] = [
  { name: "docs", embedding_model: "all-MiniLM-L6-v2", dimensions: 384, count: 12 },
  { name: "demo-fake", embedding_model: "fake", dimensions: 384, count: 3 },
];
const setup = (o: { collections?: CollectionInfo[]; models?: ModelInfo[]; disabled?: boolean } = {}) => {
  const onSubmit = vi.fn();
  render(
    <QueryForm collections={o.collections ?? cols} models={o.models ?? models} onSubmit={onSubmit} disabled={o.disabled} />,
  );
  return onSubmit;
};
const ask = (q: string) => fireEvent.change(screen.getByLabelText(/pregunta/i), { target: { value: q } });
const setNum = (l: RegExp, v: number) => fireEvent.change(screen.getByLabelText(l), { target: { value: String(v) } });
const submit = () => fireEvent.click(screen.getByRole("button", { name: /consultar/i }));

describe("QueryForm - campos y defaults (criterios 1-2)", () => {
  test("defaults de spec §6 y modelo demo inicial", () => {
    setup();
    expect(screen.getByLabelText(/top_k/i)).toHaveValue(4);
    expect(screen.getByLabelText(/umbral|score_threshold/i)).toHaveValue(0.25);
    expect(screen.getByLabelText(/temperatura|temperature/i)).toHaveValue(0.2);
    expect(screen.getByLabelText(/modelo/i)).toHaveValue("demo");
  });
  test("atributos min/max/step", () => {
    setup();
    const k = screen.getByLabelText(/top_k/i);
    expect(k).toHaveAttribute("min", "1");
    expect(k).toHaveAttribute("max", "20");
    const t = screen.getByLabelText(/umbral|score_threshold/i);
    expect(t).toHaveAttribute("min", "0");
    expect(t).toHaveAttribute("max", "1");
    expect(t).toHaveAttribute("step", "0.05");
    const T = screen.getByLabelText(/temperatura|temperature/i);
    expect(T).toHaveAttribute("min", "0");
    expect(T).toHaveAttribute("max", "2");
  });
  test("pregunta es textarea", () => {
    setup();
    expect(screen.getByLabelText(/pregunta/i).tagName).toBe("TEXTAREA");
  });
  test("colección es select y muestra count", () => {
    setup();
    const s = screen.getByLabelText(/colección/i);
    expect(s.tagName).toBe("SELECT");
    expect(screen.getByRole("option", { name: /docs.*12/ })).toBeInTheDocument();
  });
});

describe("QueryForm - validación (criterio 3)", () => {
  test("pregunta vacía/espacios bloquea", () => {
    const onSubmit = setup();
    ask("   ");
    submit();
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });
  test("pregunta > 2000 bloquea; 2000 pasa", () => {
    const onSubmit = setup();
    ask("a".repeat(2001));
    submit();
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
    ask("a".repeat(2000));
    submit();
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });
  test("sin colecciones bloquea", () => {
    const onSubmit = setup({ collections: [] });
    ask("hola");
    submit();
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });
  test.each([
    [/top_k/i, 0],
    [/top_k/i, 21],
    [/umbral|score_threshold/i, 1.5],
    [/umbral|score_threshold/i, -0.1],
    [/temperatura|temperature/i, 2.5],
    [/temperatura|temperature/i, -1],
  ])("valor fuera de rango %s=%s bloquea", (label, v) => {
    const onSubmit = setup();
    ask("hola");
    setNum(label, v);
    submit();
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

describe("QueryForm - modelo no disponible", () => {
  test.each([
    ["models vacío", [] as ModelInfo[]],
    ["catálogo sin demo (solo needs_api_key)", [models[1]]],
  ])("%s bloquea el envío con alert", (_n, ms) => {
    const onSubmit = setup({ models: ms });
    ask("hola");
    submit();
    expect(screen.getByRole("alert")).toHaveTextContent(/modelo no disponible/i);
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

describe("QueryForm - aviso fake (criterio 4)", () => {
  test("colección fake muestra aviso; MiniLM no", () => {
    setup();
    expect(screen.queryByText(/texto idéntico/i)).toBeNull();
    fireEvent.change(screen.getByLabelText(/colección/i), { target: { value: "demo-fake" } });
    expect(screen.getByText(/texto idéntico/i)).toBeInTheDocument();
  });
});

describe("QueryForm - envío (criterio 5 y disabled)", () => {
  test("onSubmit recibe QueryRequest con question trim", () => {
    const onSubmit = setup();
    ask("  ¿qué es RAG?  ");
    submit();
    expect(onSubmit).toHaveBeenCalledWith({
      question: "¿qué es RAG?",
      collection: "docs",
      model: "demo",
      top_k: 4,
      score_threshold: 0.25,
      temperature: 0.2,
    });
  });
  test("disabled deshabilita el botón", () => {
    const onSubmit = setup({ disabled: true });
    ask("hola");
    expect(screen.getByRole("button", { name: /consultar/i })).toBeDisabled();
    submit();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

describe("QueryForm T29 F4a - selectedCollection", () => {
  const two: CollectionInfo[] = [
    { name: "a", embedding_model: "all-MiniLM-L6-v2", dimensions: 384, count: 1 },
    { name: "b", embedding_model: "all-MiniLM-L6-v2", dimensions: 384, count: 2 },
  ];
  const el = (sel?: string) => (
    <QueryForm collections={two} models={models} onSubmit={vi.fn()} selectedCollection={sel} />
  );
  test("selectedCollection fija el select y sus cambios se siguen", () => {
    const { rerender } = render(el("b"));
    expect(screen.getByLabelText(/colección/i)).toHaveValue("b");
    rerender(el("a"));
    expect(screen.getByLabelText(/colección/i)).toHaveValue("a");
  });
  test("selectedCollection inexistente mantiene la actual", () => {
    const { rerender } = render(el("b"));
    rerender(el("zzz"));
    expect(screen.getByLabelText(/colección/i)).toHaveValue("b");
  });
});
