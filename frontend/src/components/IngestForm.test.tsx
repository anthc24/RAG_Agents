import { render, screen, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { IngestForm } from "./IngestForm";
import { PRESETS } from "../presets";

// Selectores esperados (por label accesible, es):
//  /archivo/i, /preset/i, /tamaño de chunk/i, /solapamiento/i,
//  /modelo de embeddings/i, /colección/i, y en <details> (summary /avanzad/i):
//  /separadores/i (texto con JSON), /limpieza de texto/i (checkbox).
// Botón: name /ingestar/i. Errores: role="alert". Aviso 256 tokens: role="status".
// Plegado: <details> sin atributo `open` (jsdom no calcula visibilidad real de details).

const file = (name = "a.txt", size?: number) => {
  const f = new File(["hola"], name, { type: "text/plain" });
  if (size !== undefined) Object.defineProperty(f, "size", { value: size });
  return f;
};
const setup = (disabled = false) => {
  const onSubmit = vi.fn();
  render(<IngestForm onSubmit={onSubmit} disabled={disabled} />);
  return onSubmit;
};
const upload = (f: File) =>
  fireEvent.change(screen.getByLabelText(/archivo/i), { target: { files: [f] } });
const setNum = (label: RegExp, v: number) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value: String(v) } });
const submit = () => fireEvent.click(screen.getByRole("button", { name: /ingestar/i }));

describe("IngestForm - campos (criterio 1)", () => {
  test("archivo con accept", () => {
    setup();
    expect(screen.getByLabelText(/archivo/i)).toHaveAttribute("accept", ".pdf,.txt,.md");
  });
  test("preset, size, overlap con valores por defecto Equilibrado", () => {
    setup();
    expect(screen.getByLabelText(/preset/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/tamaño de chunk/i)).toHaveValue(500);
    expect(screen.getByLabelText(/solapamiento/i)).toHaveValue(75);
  });
  test("modelo de embeddings con las dos opciones", () => {
    setup();
    const s = screen.getByLabelText(/modelo de embeddings/i);
    const vals = Array.from(s.querySelectorAll("option")).map((o) => o.value);
    expect(vals).toEqual(expect.arrayContaining(["all-MiniLM-L6-v2", "fake"]));
  });
  test("colección por defecto", () => {
    setup();
    expect(screen.getByLabelText(/colección/i)).toHaveValue("default");
  });
});

describe("IngestForm - avanzados plegados (criterio 2)", () => {
  test("separators y text_cleaning dentro de <details> sin open", () => {
    setup();
    const sep = screen.getByLabelText(/separadores/i);
    const clean = screen.getByLabelText(/limpieza de texto/i);
    const d = sep.closest("details");
    expect(d).not.toBeNull();
    expect(d).not.toHaveAttribute("open");
    expect(d).toContainElement(clean);
  });
});

describe("IngestForm - presets (criterio 3)", () => {
  test("PRESETS contiene los tres valores de la spec", () => {
    const vals = Object.values(PRESETS) as { chunk_size: number; chunk_overlap: number }[];
    const pairs = vals.map((p) => [p.chunk_size, p.chunk_overlap]);
    expect(pairs).toEqual(expect.arrayContaining([[500, 75], [400, 60], [800, 120]]));
    expect(vals).toHaveLength(3);
  });
  test("elegir preset rellena size y overlap", async () => {
    setup();
    await userEvent.selectOptions(screen.getByLabelText(/preset/i), screen.getByRole("option", { name: /documentos largos/i }));
    expect(screen.getByLabelText(/tamaño de chunk/i)).toHaveValue(800);
    expect(screen.getByLabelText(/solapamiento/i)).toHaveValue(120);
    await userEvent.selectOptions(screen.getByLabelText(/preset/i), screen.getByRole("option", { name: /alta precisión/i }));
    expect(screen.getByLabelText(/tamaño de chunk/i)).toHaveValue(400);
    expect(screen.getByLabelText(/solapamiento/i)).toHaveValue(60);
  });
  test("editar a mano tras preset sigue enviando", () => {
    const onSubmit = setup();
    const f = file();
    upload(f);
    setNum(/tamaño de chunk/i, 600);
    setNum(/solapamiento/i, 90);
    submit();
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0][1]).toMatchObject({ chunk_size: 600, chunk_overlap: 90 });
  });
});

describe("IngestForm - validación (criterio 4)", () => {
  const blocked = (onSubmit: ReturnType<typeof vi.fn>) => {
    expect(screen.getByRole("alert")).toBeVisible();
    expect(onSubmit).not.toHaveBeenCalled();
  };
  test("sin archivo", () => {
    const o = setup();
    submit();
    blocked(o);
  });
  test("overlap >= size", () => {
    const o = setup();
    upload(file());
    setNum(/tamaño de chunk/i, 300);
    setNum(/solapamiento/i, 300);
    submit();
    blocked(o);
  });
  test.each([99, 2001])("size fuera de rango (%i)", (n) => {
    const o = setup();
    upload(file());
    setNum(/solapamiento/i, 10);
    setNum(/tamaño de chunk/i, n);
    submit();
    blocked(o);
  });
  test("archivo > 20 MB", () => {
    const o = setup();
    upload(file("a.txt", 20 * 1024 * 1024 + 1));
    submit();
    blocked(o);
  });
  test("extensión no admitida", () => {
    const o = setup();
    upload(file("a.exe"));
    submit();
    blocked(o);
  });
});

describe("IngestForm - envío válido (criterio 5)", () => {
  test("params por defecto con tipos del contrato", () => {
    const o = setup();
    const f = file();
    upload(f);
    submit();
    expect(o).toHaveBeenCalledTimes(1);
    expect(o.mock.calls[0][0]).toBe(f);
    expect(o.mock.calls[0][1]).toEqual({
      chunk_size: 500,
      chunk_overlap: 75,
      embedding_model: "all-MiniLM-L6-v2",
      collection_name: "default",
      separators: ["\n\n", "\n", ". ", " ", ""],
      text_cleaning: true,
    });
  });
  test("cambios en modelo y colección se reflejan", async () => {
    const o = setup();
    upload(file("b.md"));
    await userEvent.selectOptions(screen.getByLabelText(/modelo de embeddings/i), "fake");
    fireEvent.change(screen.getByLabelText(/colección/i), { target: { value: "apuntes" } });
    submit();
    expect(o.mock.calls[0][1]).toMatchObject({ embedding_model: "fake", collection_name: "apuntes" });
  });
});

describe("IngestForm - aviso 256 tokens (criterio 6)", () => {
  const warn = () => screen.queryByText(/256 tokens/i);
  test("MiniLM y size > 900: aviso y envío posible", () => {
    const o = setup();
    upload(file());
    setNum(/tamaño de chunk/i, 1000);
    expect(warn()).toBeInTheDocument();
    submit();
    expect(o).toHaveBeenCalledTimes(1);
  });
  test("size = 900 no avisa", () => {
    setup();
    setNum(/tamaño de chunk/i, 900);
    expect(warn()).not.toBeInTheDocument();
  });
  test("fake con size grande no avisa", async () => {
    setup();
    setNum(/tamaño de chunk/i, 1000);
    await userEvent.selectOptions(screen.getByLabelText(/modelo de embeddings/i), "fake");
    expect(warn()).not.toBeInTheDocument();
  });
});

describe("IngestForm - disabled (criterio 7)", () => {
  test("botón deshabilitado", () => {
    setup(true);
    expect(screen.getByRole("button", { name: /ingestar/i })).toBeDisabled();
  });
});

describe("IngestForm - separadores inválidos", () => {
  test("JSON inválido muestra alerta y no envía", () => {
    const o = setup();
    upload(file());
    fireEvent.change(screen.getByLabelText(/separadores/i), { target: { value: "[no json" } });
    submit();
    expect(screen.getByRole("alert")).toHaveTextContent(/separadores/i);
    expect(o).not.toHaveBeenCalled();
  });
});

describe("IngestForm - validación de collection_name (T11b)", () => {
  const setName = (v: string) =>
    fireEvent.change(screen.getByLabelText(/colección/i), { target: { value: v } });
  test.each(["mi coleccion", "ab", "apuntes-ñ", "-docs"])("nombre inválido %j bloquea", (name) => {
    const o = setup();
    upload(file());
    setName(name);
    submit();
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(/3/);
    expect(alert).toHaveTextContent(/63/);
    expect(o).not.toHaveBeenCalled();
  });
  test("' docs ' se recorta y se envía", () => {
    const o = setup();
    upload(file());
    setName(" docs ");
    submit();
    expect(o).toHaveBeenCalledTimes(1);
    expect(o.mock.calls[0][1]).toMatchObject({ collection_name: "docs" });
  });
});
