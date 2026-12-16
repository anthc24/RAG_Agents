import { render, screen } from "@testing-library/react";
import App from "./App";

test("muestra el título RAG Visual dentro de main", () => {
  render(<App />);
  const h = screen.getByRole("heading", { name: "RAG Visual" });
  expect(h).toBeInTheDocument();
  expect(screen.getByRole("main")).toContainElement(h);
});
