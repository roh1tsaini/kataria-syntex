import { defineConfig } from "@playwright/test";

const ci = Boolean(process.env.CI);
const port = Number(process.env.KC_UI_TEST_PORT ?? "1422");
if (!Number.isInteger(port) || port < 1 || port > 65_535) {
  throw new Error("KC_UI_TEST_PORT must be a valid TCP port.");
}
const baseURL = `http://127.0.0.1:${port}`;
// Two workers keep a 2-vCPU CI runner out of CPU contention, which shows up as
// unrelated controls timing out. KC_UI_WORKERS raises it on a bigger machine.
const workers = Number(process.env.KC_UI_WORKERS ?? "2");
if (!Number.isInteger(workers) || workers < 1) {
  throw new Error("KC_UI_WORKERS must be a positive integer.");
}

// Headless Chromium otherwise reports no mouse on Linux, which disables the
// wide pointer interactions and tooltips the real desktop app uses.
const wideLaunchOptions = {
  args: [
    "--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4",
  ],
};

export default defineConfig({
  testDir: "./tests/ui",
  fullyParallel: true,
  forbidOnly: ci,
  failOnFlakyTests: ci,
  retries: ci ? 1 : 0,
  // Give Playwright time to write reports before the runner stops the job.
  globalTimeout: ci ? 16 * 60_000 : 0,
  workers,
  // The Dev mode bundle is built once by the static server, so a cold start is
  // the first navigation, not a module graph. A contended two-worker runner can
  // still spend seconds there, and a five-second wait then fails whichever
  // step runs first, which reads as an unrelated control timing out. Retries
  // and failOnFlakyTests stay the flake signal, so a real defect still fails.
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
    // Builds the Dev mode bundle into dist-test/ and serves it; see
    // tests/ui/serve.ts.
    command: "bun --no-env-file tests/ui/serve.ts",
    url: baseURL,
    reuseExistingServer: false,
    // A cold run includes the Dev mode build (about 20-30s) before the port opens.
    timeout: 180_000,
  },
  projects: [
    {
      name: "wide",
      use: {
        viewport: { width: 1440, height: 900 },
        launchOptions: wideLaunchOptions,
      },
    },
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
      }, // Everything else behaves the same at 390px; these suites are the ones
      // whose layout can run out of room at 320px.
      testMatch:
        /(calculator|controls|job-work|masters|orders-rows|overlays|page-heading|party-delivery-address|register-count|registers|text-size|work-pages|yarn-journey)\.spec\.ts/,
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
        launchOptions: wideLaunchOptions,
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
