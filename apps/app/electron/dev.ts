/**
 * Electron dev orchestrator: starts the Vite dev server, waits for it to
 * answer on :1420, then launches Electron with KC_DEV=1. Ctrl+C / exit
 * tears both down. `--demo` serves the sample-data demo API from Vite
 * instead of proxying to the local Worker, so no sign-in is needed.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { bundleElectron } from "./bundle";

const DEV_ORIGIN = "http://localhost:1420";
const demo = process.argv.includes("--demo");

const vite = spawn(
  "bunx",
  [
    "--bun",
    "vite",
    "--port",
    "1420",
    "--strictPort",
    ...(demo ? ["--mode", "demo"] : []),
  ],
  {
    stdio: ["ignore", "pipe", "pipe"],
    shell: process.platform === "win32",
  },
);

let electron: ChildProcess | null = null;
let exited = false;
const shutdown = (code: number) => {
  if (exited) return;
  exited = true;
  vite.kill();
  electron?.kill();
  process.exit(code);
};

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitForVite(): Promise<boolean> {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(DEV_ORIGIN);
      if (res.ok) return true;
    } catch {
      // not up yet
    }
    await wait(500);
  }
  return false;
}

vite.stdout.on("data", (chunk) => process.stdout.write(`[vite] ${chunk}`));
vite.stderr.on("data", (chunk) => process.stderr.write(`[vite] ${chunk}`));
vite.on("exit", (code) => shutdown(code ?? 0));

if (!(await waitForVite())) {
  console.error("vite dev server did not come up on :1420");
  shutdown(1);
}

// Dev bundles for main/preload — deliberately without the KC_API_ORIGIN
// define, so the main process reads it at runtime and DEV routes API calls
// to localhost:3000 (the packaging build in electron/build.ts bakes the
// production origin instead).
const built = await bundleElectron();
if (!built.success) {
  shutdown(1);
}

// Electron-hosted terminals (VS Code, T3 Code) export ELECTRON_RUN_AS_NODE=1,
// which makes electron.exe behave like plain Node and crash the main process on
// require("electron"). Strip it so the window can start.
// Demo mode: main's API bridge targets the Vite demo middleware.
const electronEnv: NodeJS.ProcessEnv = { ...process.env, KC_DEV: "1" };
if (demo) electronEnv.KC_API_ORIGIN = DEV_ORIGIN;
delete electronEnv.ELECTRON_RUN_AS_NODE;

electron = spawn("bunx", ["electron", "."], {
  stdio: "inherit",
  env: electronEnv,
  shell: process.platform === "win32",
});

electron.on("exit", (code) => shutdown(code ?? 0));

process.on("SIGINT", () => shutdown(0));
