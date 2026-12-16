/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import { configDefaults } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: { proxy: { "/api": "http://localhost:8000" } },
  test: { exclude: [...configDefaults.exclude, "e2e/**"], environment: "jsdom", globals: true, setupFiles: "./src/setupTests.ts" },
});
