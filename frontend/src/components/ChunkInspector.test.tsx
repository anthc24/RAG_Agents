import { render, screen } from "@testing-library/react";
import { ChunkInspector } from "./ChunkInspector";
import type { ChunkInfo } from "../api/contract";

// Selectores: region name /inspector de chunk/i con el texto completo; <mark> para el overlap;
// vector: texto "[0.023, -0.114, 0.489, …]" (toFixed(3)) y "norma: 1.000" (toFixed(3)).
const mk = (index: number, text: string, start: number, end: number): ChunkInfo => ({
  index, text, start, end, page: null, page_end: null,
});
const prev = mk(0, "aaaaaaaaaa", 0, 10);
const cur = mk(1, "bbbbbbbbbbXXXXXXXXXX", 6, 26); // overlap = 10 - 6 = 4

test("texto completo del chunk en la region del inspector (crit 3)", () => {
  render(<ChunkInspector chunk={cur} prevChunk={prev} />);
  expect(screen.getByRole("region", { name: /inspector de chunk/i })).toHaveTextContent("bbbbbbbbbbXXXXXXXXXX");
});

test("overlap con previo en <mark> de longitud prev.end - start (crit 3)", () => {
  const { container } = render(<ChunkInspector chunk={cur} prevChunk={prev} />);
  const marks = container.querySelectorAll("mark");
  expect(marks).toHaveLength(1);
  expect(marks[0].textContent).toBe("bbbb");
  expect(marks[0].textContent).toHaveLength(prev.end - cur.start);
});

test.each([
  ["sin previo", null, cur],
  ["previo ausente (undefined)", undefined, cur],
  ["overlap 0", prev, mk(1, "cccc", 10, 14)],
  ["overlap negativo", prev, mk(1, "cccc", 12, 16)],
])("sin <mark>: %s (crit 3)", (_n, p, c) => {
  const { container } = render(<ChunkInspector chunk={c} prevChunk={p} />);
  expect(container.querySelector("mark")).toBeNull();
});

test("vector: preview formateado y norma (crit 4)", () => {
  render(<ChunkInspector chunk={cur} prevChunk={prev} vector={{ chunk_index: 1, preview: [0.023, -0.114, 0.489], norm: 1 }} />);
  expect(screen.getByText(/\[0\.023, -0\.114, 0\.489, …\]/)).toBeInTheDocument();
  expect(screen.getByText(/norma:?\s*1\.000/i)).toBeInTheDocument();
});
