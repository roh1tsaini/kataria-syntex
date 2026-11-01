import { defineConfig } from "@playwright/test";
import { fileURLToPath } from "node:url";

export default defineConfig({
  testDir: "./tests",
  timeout: 20_000,
  workers: 2,
  retries: 0,
  outputDir: "test-results",
  use: { baseURL: "http://127.0.0.1:1430", serviceWorkers: "block" },
  webServer: {
    command:
      "bun --no-env-file ../../node_modules/vite/bin/vite.js --host 127.0.0.1 --port 1430 --strictPort",
    cwd: fileURLToPath(new URL(".", import.meta.url)),
    url: "http://127.0.0.1:1430",
    reuseExistingServer: false,
  },
  projects: [
    { name: "wide", use: { viewport: { width: 1440, height: 900 } } },
    {
      name: "phone",
      use: {
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
      },
    },
    {
      name: "narrow-phone",
      use: {
        viewport: { width: 320, height: 740 },
        isMobile: true,
        hasTouch: true,
      },
    },
  ],
});
