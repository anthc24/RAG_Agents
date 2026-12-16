import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi, type Mock } from "vitest";
import App from "./App";
import { streamIngest } from "./api/ingestClient";
import type { IngestEvent } from "./api/contract";

vi.mock("./api/ingestClient", () => ({ streamIngest: vi.fn() }));
const mocked = streamIngest as Mock;

const parsing = (filename: string) =>
  ({ stage: "parsing", progress: 0.1, doc_id: "d1", payload: { filename, file_type: "txt", size_bytes: 10, pages: null, chars: 10, collection: "default" } }) as IngestEvent;

async function submit(name = "a.txt") {
  const user = userEvent.setup();
  await user.upload(screen.getByLabelText("Archivo"), new File(["hola"], name, { type: "text/plain" }));
  await user.click(screen.getByRole("button", { name: /ingestar/i }));
}

beforeEach(() => { mocked.mockReset(); });

test("(a) deshabilita durante la ingesta y rehabilita al terminar; (b) eventos llegan al lienzo", async () => {
  let release!: () => void;
  mocked.mockImplementation(async (...a: unknown[]) => {
    const onEvent = a[2] as (e: IngestEvent) => void;
    onEvent(parsing("apuntes.txt"));
    await new Promise<void>((r) => (release = r));
  });
  render(<App />);
  await submit("apuntes.txt");
  const btn = screen.getByRole("button", { name: /ingestar/i });
  await waitFor(() => expect(btn).toBeDisabled());
  expect(screen.getByTestId("node-document")).toHaveTextContent("apuntes.txt");
  release();
  await waitFor(() => expect(btn).toBeEnabled());
});

test.each([
  [{ status: 422, detail: [{ msg: "campo invalido", loc: ["body", "x"] }] }, /422.*campo invalido/],
  [{ status: 409, detail: "Colección con otro modelo" }, /409.*Colección con otro modelo/],
])("(c) error HTTP legible en role=alert", async (err, re) => {
  mocked.mockImplementation(async () => { throw err; });
  render(<App />);
  await submit();
  expect(await screen.findByRole("alert")).toHaveTextContent(re);
  expect(screen.getByRole("button", { name: /ingestar/i })).toBeEnabled();
});

test("(d) reenviar limpia estado y error anteriores", async () => {
  mocked.mockImplementationOnce(async (_f, _p, onEvent) => {
    onEvent(parsing("primero.txt"));
    throw { status: 409, detail: "dup" };
  });
  render(<App />);
  await submit("primero.txt");
  expect(await screen.findByRole("alert")).toHaveTextContent("409");
  expect(screen.getByTestId("node-document")).toHaveTextContent("primero.txt");
  mocked.mockImplementationOnce(async () => {});
  await userEvent.setup().click(screen.getByRole("button", { name: /ingestar/i }));
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  expect(screen.getByTestId("node-document")).not.toHaveTextContent("primero.txt");
});
