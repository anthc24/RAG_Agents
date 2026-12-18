import { render, screen, within, fireEvent } from "@testing-library/react";
import { SourcesPanel } from "./SourcesPanel";
import type { Hit } from "../api/contract";

// Contrato para el implementador:
// - Cada fuente es un elemento con data-testid="source-<rank>" (p. ej. <li>).
// - Fuente citada: data-cited="true" (las demás no lo llevan o "false").
// - Fuente resaltada: data-highlighted="true" y aria-current="true"; se controla con la prop
//   opcional `highlighted?: number` (rank). Click en una fuente -> onSelect?.(rank).
// - Página: "p. 3" / "p. 3–5"; si page es null no aparece nada de página.
// - Score: toFixed(3) ("0.812").
const hit = (o: Partial<Hit>): Hit => ({
  rank: 1, id: "a", doc_id: "d", filename: "a.txt", chunk_index: 0,
  page: null, page_end: null, start: 0, end: 10, score: 0.8123, text: "texto uno", ...o,
});
const hits = [
  hit({ rank: 1, page: 3, page_end: 3, score: 0.8123, text: "texto uno" }),
  hit({ rank: 2, id: "b", filename: "b.pdf", page: 3, page_end: 5, score: 0.5, text: "texto dos" }),
  hit({ rank: 3, id: "c", filename: "c.md", page: null, page_end: null, score: 0.25, text: "texto tres" }),
];
const src = (n: number) => screen.getByTestId(`source-${n}`);

describe("SourcesPanel (criterio 3)", () => {
  test("muestra rank, archivo, score con 3 decimales y texto", () => {
    render(<SourcesPanel hits={hits} citations={[]} />);
    const s = within(src(1));
    expect(s.getByText(/a\.txt/)).toBeInTheDocument();
    expect(s.getByText(/0\.812/)).toBeInTheDocument();
    expect(s.getByText(/texto uno/)).toBeInTheDocument();
    expect(src(1).textContent).toMatch(/1/);
    expect(within(src(2)).getByText(/0\.500/)).toBeInTheDocument();
  });
  test("página única 'p' y rango 'p–q'", () => {
    render(<SourcesPanel hits={hits} citations={[]} />);
    expect(src(1).textContent).toMatch(/p\. 3(?![–\d])/);
    expect(src(2).textContent).toMatch(/p\. 3–5/);
  });
  test("página omitida si es null", () => {
    render(<SourcesPanel hits={hits} citations={[]} />);
    expect(src(3).textContent).not.toMatch(/p\. \d/);
  });
  test("las fuentes citadas llevan data-cited=true y las demás no", () => {
    render(<SourcesPanel hits={hits} citations={[2]} />);
    expect(src(2)).toHaveAttribute("data-cited", "true");
    expect(src(1)).not.toHaveAttribute("data-cited", "true");
  });
  test("highlighted marca data-highlighted y aria-current solo en esa fuente", () => {
    render(<SourcesPanel hits={hits} citations={[]} highlighted={3} />);
    expect(src(3)).toHaveAttribute("data-highlighted", "true");
    expect(src(3)).toHaveAttribute("aria-current", "true");
    expect(src(1)).not.toHaveAttribute("data-highlighted", "true");
  });
  test("click en una fuente llama onSelect(rank)", () => {
    const onSelect = vi.fn();
    render(<SourcesPanel hits={hits} citations={[]} onSelect={onSelect} />);
    fireEvent.click(src(2));
    expect(onSelect).toHaveBeenCalledWith(2);
  });
});
