import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

const HUB = process.env.HUB_URL ?? "http://localhost:8080";

// US-H1.6: the hub serves this build from its own origin (API-WEB-STATIC); under `vite dev`, /api goes to a local hub,
// and so do US-H2.4's /llms.txt and the pages' Markdown views (/w/….md; a spec page's address, US-H11.4, is the app's).
export default defineConfig({
  plugins: [react()],
  server: { proxy: { "/api": HUB, "/llms.txt": HUB, "^/w/[^/]+/(?!specs/).*\\.md$": HUB } },
  build: { outDir: "dist", emptyOutDir: true },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.test.{ts,tsx}"],
  },
});
