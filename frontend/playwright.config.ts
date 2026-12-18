import { defineConfig } from "@playwright/test";
import path from "node:path";

const chroma = path.resolve(process.cwd(), "..", "tmp", `e2e-chroma-${Date.now()}`);

export default defineConfig({
  testDir: "e2e",
  projects: [{ name: "chromium", use: { browserName: "chromium", headless: true } }],
  use: { baseURL: "http://localhost:5173" },
  webServer: [
    {
      command: ".venv\\Scripts\\python.exe -m uvicorn app.main:app --app-dir backend --port 8000",
      cwd: "..",
      url: "http://localhost:8000/api/health",
      reuseExistingServer: false,
      timeout: 120_000,
      env: { EMBEDDING_MODEL: "fake", CHROMA_PATH: chroma, GEMINI_API_KEY: "" },
    },
    {
      command: "npm run dev -- --port 5173 --strictPort",
      url: "http://localhost:5173",
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});
