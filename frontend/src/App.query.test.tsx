import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi, type Mock } from "vitest";
import App from "./App";
import { fetchCollections, fetchModels, streamQuery } from "./api/queryClient";
import type { QueryEvent } from "./api/contract";

vi.mock("./api/queryClient", () => ({ fetchModels: vi.fn(), fetchCollections: vi.fn(), streamQuery: vi.fn() }));
vi.mock("./api/ingestClient", () => ({ streamIngest: vi.fn() }));
const stream = streamQuery as Mock;

beforeEach(() => {
  stream.mockReset();
  (fetchModels as Mock).mockResolvedValue([{ id: "demo", provider: "demo", label: "Demo", status: "ready" }]);
  (fetchCollections as Mock).mockResolvedValue([{ name: "docs", embedding_model: "all-MiniLM-L6-v2", dimensions: 384, count: 5 }]);
});

async function ask() {
  render(<App />);
  const user = userEvent.setup();
  await user.type(await screen.findByLabelText(/pregunta/i), "¿qué es?");
  await user.click(screen.getByRole("button", { name: /consultar/i }));
}

test("P20a: stream que termina sin done/error -> alert 'La respuesta se interrumpió' y form habilitado", async () => {
  stream.mockImplementation(async (_b: unknown, onEvent: (e: QueryEvent) => void) => {
    onEvent({ stage: "retrieval", payload: { collection: "docs", embedding_model: "all-MiniLM-L6-v2", top_k: 4, score_threshold: 0.25, discarded: 0, hits: [] } });
  });
  await ask();
  expect(await screen.findByRole("alert")).toHaveTextContent(/la respuesta se interrumpió/i);
  await waitFor(() => expect(screen.getByRole("button", { name: /consultar/i })).toBeEnabled());
});

test("P20b: streamQuery rechaza {status, detail} -> alert con el detail y form habilitado", async () => {
  stream.mockRejectedValue({ status: 409, detail: "X" });
  await ask();
  expect(await screen.findByRole("alert")).toHaveTextContent("X");
  await waitFor(() => expect(screen.getByRole("button", { name: /consultar/i })).toBeEnabled());
});

test("P20c: done y luego streamQuery rechaza -> la respuesta se conserva, sin alert y form habilitado", async () => {
  stream.mockImplementation(async (_b: unknown, onEvent: (e: QueryEvent) => void) => {
    onEvent({ stage: "retrieval", payload: { collection: "docs", embedding_model: "all-MiniLM-L6-v2", top_k: 4, score_threshold: 0.25, discarded: 0, hits: [] } });
    onEvent({ stage: "token", payload: { delta: "Respuesta completa" } });
    onEvent({ stage: "done", payload: { answer: "Respuesta completa [1]", citations: [1], abstained: false, model: "demo" } });
    throw { status: 0, detail: "reset" };
  });
  await ask();
  expect(await screen.findByText(/Respuesta completa/)).toBeInTheDocument();
  await waitFor(() => expect(screen.getByRole("button", { name: /consultar/i })).toBeEnabled());
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(screen.getByText(/Respuesta completa/)).toBeInTheDocument();
});
