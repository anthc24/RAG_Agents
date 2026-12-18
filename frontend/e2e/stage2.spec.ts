import { test, expect } from "@playwright/test";
import path from "node:path";

const SHOTS = path.resolve(process.cwd(), "..", "tmp", "e2e-screenshots");
const text = "El sistema de recuperación aumentada divide los documentos en fragmentos y calcula vectores numéricos para cada uno de ellos.";

test("etapa 2: consulta demo con cita y abstención", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(String(e)));

  const collection = `e2e2-${Date.now()}`;
  await page.goto("/");
  await page.getByLabel("Archivo").setInputFiles({ name: "q.txt", mimeType: "text/plain", buffer: Buffer.from(text) });
  await page.getByLabel("Modelo de embeddings").selectOption("fake");
  await page.getByRole("textbox", { name: "Colección" }).fill(collection);
  await page.getByRole("button", { name: "Ingestar" }).click();
  const nodes = page.locator("[data-testid^=node-]");
  await expect(nodes).toHaveCount(4);
  for (let i = 0; i < 4; i++) await expect(nodes.nth(i)).toHaveAttribute("data-status", "done", { timeout: 30_000 });

  const form = page.locator("form.query-form");
  const ask = async (q: string) => {
    await form.getByLabel("Colección").selectOption({ value: collection });
    await form.getByLabel("Modelo").selectOption("demo");
    await form.getByLabel("Pregunta").fill(q);
    await form.getByRole("button", { name: "Consultar" }).click();
  };

  await ask(text);
  const answer = page.getByTestId("answer").first();
  await expect(answer.getByRole("button", { name: "[1]" }).first()).toBeVisible({ timeout: 30_000 });
  await answer.getByRole("button", { name: "[1]" }).first().click();
  const src = page.getByTestId("source-1").first();
  await expect(src).toHaveAttribute("data-highlighted", "true");
  await expect(src).toHaveAttribute("aria-current", "true");
  await page.screenshot({ path: `${SHOTS}/stage2-answer.png`, fullPage: true });

  await expect(form.getByRole("button", { name: "Consultar" })).toBeEnabled();
  await ask("zzqx kwvj plmn xyzzy brontosaurio quantum");
  const abst = page.locator('[data-testid="answer"][data-abstained="true"]');
  await expect(abst).toHaveCount(1, { timeout: 30_000 });
  await page.screenshot({ path: `${SHOTS}/stage2-abstained.png`, fullPage: true });

  expect(errors).toEqual([]);
});
