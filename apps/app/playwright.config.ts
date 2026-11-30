import { defineConfig } from "@playwright/test";

const ci = Boolean(process.env.CI);
const port = Number(process.env.KC_UI_TEST_PORT ?? "1422");
if (!Number.isInteger(port) || port < 1 || port > 65_535) {
  throw new Error("KC_UI_TEST_PORT must be a valid TCP port.");
}
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: "./tests/ui",
  fullyParallel: true,
  forbidOnly: ci,
  failOnFlakyTests: ci,
  retries: ci ? 1 : 0,
  // Give Playwright time to write reports before the runner stops the job.
  globalTimeout: ci ? 16 * 60_000 : 0,
  workers: 2,
  // Every test pays a cold start of the demo dev server's module graph, and a
  // contended two-worker CI runner spends several seconds on it before the
  // first screen paints. A five-second wait then fails whichever step runs
  // first, which reads as an unrelated control timing out. Retries and
  // failOnFlakyTests stay the flake signal, so a real defect still fails.
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: [
    ["list"],
    ...(ci
      ? ([
          ["github"],
          ["json", { outputFile: "test-results/e2e.json" }],
        ] as const)
      : []),
    ["html", { open: "never" }],
    ["junit", { outputFile: "test-results/e2e.xml" }],
  ],
  outputDir: "test-results/browser",
  use: {
    baseURL,
    reducedMotion: "reduce",
    screenshot: "only-on-failure",
    trace: ci ? "on-first-retry" : "retain-on-failure",
    serviceWorkers: "block",
  },
  webServer: {
    env: { KC_UI_TEST: "1" },
    command: `bun --no-env-file ../../node_modules/vite/bin/vite.js --mode demo --host 127.0.0.1 --port ${port} --strictPort`,
    url: baseURL,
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
    // Rohit's Android phone is 360 CSS px wide. The cold-boot and
    // loading-geometry suites also run at that exact width, so a boot or
    // zero-shift fix that holds at 390 cannot regress at 360.
    {
      name: "phone-small",
      use: {
        viewport: { width: 360, height: 800 },
        isMobile: true,
        hasTouch: true,
      },
      testMatch: /(cold-boot|loading-consistency)\.spec\.ts/,
    },
    // The anti-flicker suite also runs with real animations: reduced motion
    // hides exactly the opacity and clone behavior these tests watch, so
    // CI replays them on the wide and phone devices with motion enabled.
    {
      name: "wide-motion",
      use: {
        viewport: { width: 1440, height: 900 },
        reducedMotion: "no-preference",
      },
      testMatch: /no-flicker\.spec\.ts/,
    },
    {
      name: "phone-motion",
      use: {
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
        reducedMotion: "no-preference",
      },
      testMatch: /no-flicker\.spec\.ts/,
    },
  ],
});
