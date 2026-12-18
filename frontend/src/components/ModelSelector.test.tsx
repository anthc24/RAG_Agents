import { render, screen, fireEvent } from "@testing-library/react";
import { ModelSelector } from "./ModelSelector";
import type { ModelInfo } from "../api/contract";

// Exige: control con label /modelo/i (select); <option> por modelo con texto
// "<label> — Listo" o "<label> — Requiere API key (.env)" (se comprueba por regex).
const models: ModelInfo[] = [
  { id: "demo", provider: "demo", label: "Demo", status: "ready" },
  { id: "gemini-2.5-flash", provider: "gemini", label: "Gemini Flash", status: "needs_api_key" },
];
const opt = (re: RegExp) => screen.getByRole("option", { name: re }) as HTMLOptionElement;

describe("ModelSelector (criterio 1)", () => {
  test("muestra estado legible por modelo", () => {
    render(<ModelSelector models={models} value="demo" onChange={() => {}} />);
    expect(opt(/Demo.*Listo/i)).toBeInTheDocument();
    expect(opt(/Gemini Flash.*Requiere API key \(\.env\)/i)).toBeInTheDocument();
  });
  test("los no ready están disabled y los ready no", () => {
    render(<ModelSelector models={models} value="demo" onChange={() => {}} />);
    expect(opt(/Gemini Flash/i).disabled).toBe(true);
    expect(opt(/Demo/i).disabled).toBe(false);
  });
  test("refleja value y llama onChange con el id", () => {
    const onChange = vi.fn();
    const two = [...models, { id: "x", provider: "p", label: "Otro", status: "ready" as const }];
    render(<ModelSelector models={two} value="demo" onChange={onChange} />);
    const s = screen.getByLabelText(/modelo/i);
    expect(s).toHaveValue("demo");
    fireEvent.change(s, { target: { value: "x" } });
    expect(onChange).toHaveBeenCalledWith("x");
  });
});
