import { test, expect } from "@playwright/test";
import path from "node:path";

const SHOTS = path.resolve(process.cwd(), "..", "tmp", "e2e-screenshots");
const para = "El sistema de recuperación aumentada divide los documentos en fragmentos y calcula vectores numéricos para cada uno. ";
const text = Array.from({ length: 2 }, (_, i) => para.repeat(6).trim() + ` Párrafo ${i}.`).join("\n\n");

test("etapa 1: ingesta completa con duplicado", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(String(e)));

  const file = { name: "demo.txt", mimeType: "text/plain", buffer: Buffer.from(text) };
  const collection = `e2e-${Date.now()}`;
  const fill = async () => {
    await page.getByLabel("Archivo").setInputFiles(file);
    await page.getByLabel("Modelo de embeddings").selectOption("fake");
    await page.getByRole("textbox", { name: "Colección" }).fill(collection);
  };

  await page.goto("/");
  await fill();
  await page.screenshot({ path: `${SHOTS}/01-form.png`, fullPage: true });
  await page.getByRole("button", { name: "Ingestar" }).click();

  const nodes = page.locator("[data-testid^=node-]");
  await expect(nodes).toHaveCount(4);
  for (let i = 0; i < 4; i++) await expect(nodes.nth(i)).toHaveAttribute("data-status", "done", { timeout: 30_000 });
  await expect(page.getByText("Embeddings simulados")).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/02-completed.png`, fullPage: true });

  await page.getByRole("button", { name: "Chunk 1", exact: true }).click();
  await expect(page.getByRole("region", { name: "Inspector de chunk" }).locator("mark")).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/03-inspector.png`, fullPage: true });

  await fill();
  await page.getByRole("button", { name: "Ingestar" }).click();
  await expect(page.getByText("Documento ya indexado")).toBeVisible({ timeout: 30_000 });
  await page.screenshot({ path: `${SHOTS}/04-duplicate.png`, fullPage: true });

  expect(errors).toEqual([]);
});
