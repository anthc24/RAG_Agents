import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi, type Mock } from "vitest";
import App from "./App";
import { fetchCollections, fetchModels } from "./api/queryClient";
import { streamIngest } from "./api/ingestClient";
import type { IngestEvent } from "./api/contract";

vi.mock("./api/queryClient", () => ({ fetchModels: vi.fn(), fetchCollections: vi.fn(), streamQuery: vi.fn() }));
vi.mock("./api/ingestClient", () => ({ streamIngest: vi.fn() }));

const col = (name: string) => ({ name, embedding_model: "all-MiniLM-L6-v2", dimensions: 384, count: 1 });

beforeEach(() => {
  (fetchModels as Mock).mockResolvedValue([
    { id: "demo", provider: "demo", label: "Demo", status: "ready" },
    { id: "gem", provider: "gemini", label: "Gemini", status: "needs_api_key" },
  ]);
  (fetchCollections as Mock).mockResolvedValue([col("vieja")]);
});

test("T29 F4b: resumen '1 de 2 modelos listos'", async () => {
  render(<App />);
  expect(await screen.findByText(/1 de 2 modelos listos/i)).toBeInTheDocument();
});

test("T29 F4c: tras completed, la consulta preselecciona la colección ingestada", async () => {
  (fetchCollections as Mock).mockResolvedValueOnce([col("vieja")]).mockResolvedValue([col("vieja"), col("nueva")]);
  (streamIngest as Mock).mockImplementation(async (...a: unknown[]) => {
    (a[2] as (e: IngestEvent) => void)({
      stage: "completed", progress: 1, doc_id: "d1",
      payload: { doc_id: "d1", total_chunks: 1, vector_dimensions: 384, collection: "nueva", collection_count: 1, skipped: false, reason: null },
    });
  });
  render(<App />);
  const user = userEvent.setup();
  await user.upload(screen.getByLabelText("Archivo"), new File(["hola"], "a.txt", { type: "text/plain" }));
  await user.click(screen.getByRole("button", { name: /ingestar/i }));
  await waitFor(() => expect(screen.getByRole("combobox", { name: /colección/i })).toHaveValue("nueva"));
});
