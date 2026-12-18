import { test, expect } from "@playwright/test";
import path from "node:path";

const SHOTS = path.resolve(process.cwd(), "..", "tmp", "e2e-screenshots");
const temas = ["recuperación de información", "bases de datos vectoriales", "modelos de lenguaje", "segmentación de texto", "similitud coseno", "persistencia en disco"];
const text = Array.from(
  { length: 5800 },
  (_, i) => `Párrafo ${i}: el tema ${temas[i % 6]} número ${i * 7919} describe cómo el sistema procesa el documento ${i % 97} y almacena sus fragmentos.`,
).join("\n\n");

test("etapa 1: documento grande (P2)", async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(String(e)));

  await page.goto("/");
  await page.getByLabel("Archivo").setInputFiles({ name: "large.txt", mimeType: "text/plain", buffer: Buffer.from(text) });
  await page.getByLabel("Modelo de embeddings").selectOption("fake");
  await page.getByRole("textbox", { name: "Colección" }).fill(`large-${Date.now()}`);
  const t0 = Date.now();
  await page.getByRole("button", { name: "Ingestar" }).click();

  const nodes = page.locator("[data-testid^=node-]");
  await expect(nodes).toHaveCount(4);
  for (let i = 0; i < 4; i++) await expect(nodes.nth(i)).toHaveAttribute("data-status", "done", { timeout: 60_000 });
  const total = (Date.now() - t0) / 1000;

  const cards = page.getByRole("button", { name: /^Chunk \d+$/ });
  const n = await cards.count();
  const card = cards.nth(Math.floor(n / 2));
  const t1 = Date.now();
  await card.click();
  await page.getByRole("region", { name: "Inspector de chunk" }).waitFor();
  const click = Date.now() - t1;
  await page.screenshot({ path: `${SHOTS}/05-large.png` });

  console.log(`P2 bytes=${Buffer.byteLength(text)} chunks_cards=${n} total_s=${total.toFixed(1)} click_ms=${click}`);
  expect(total).toBeLessThan(60);
  expect(errors).toEqual([]);
});
