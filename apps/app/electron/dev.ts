/**
 * Electron dev orchestrator: starts the Vite dev server, waits for it to
 * answer on its port (:1420 normally, :1421 in Dev mode), then launches
 * Electron with KC_DEV=1. Ctrl+C / exit tears both down. `--dev-mode` serves
 * the blank local Dev mode API from Vite instead of proxying to the local
 * Worker.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { bundleElectron } from "./bundle";

const devMode = process.argv.includes("--dev-mode");
const PORT = devMode ? 1421 : 1420;
const DEV_ORIGIN = `http://localhost:${PORT}`;

const vite = spawn(
  "bunx",
  [
    "--bun",
    "vite",
    "--port",
    String(PORT),
    "--strictPort",
    ...(devMode ? ["--mode", "dev-mode"] : []),
  ],
  {
    stdio: ["ignore", "pipe", "pipe"],
    shell: process.platform === "win32",
  },
);

let electron: ChildProcess | null = null;
let exited = false;
/** How long shutdown waits for Vite to release its port before exiting. */
const VITE_REAP_MS = 2_000;

/**
 * Stops the whole Vite tree. With `shell: true` on Windows the spawned pid is
 * cmd.exe, not the bun process that binds the port, so killing it alone
 * orphans the server and the next run dies on --strictPort: `taskkill /T`
 * walks the tree. A non-zero result (no such process) or a failed spawn falls
 * back to the plain signal.
 */
function killViteTree(): void {
  if (process.platform !== "win32" || vite.pid === undefined) {
    vite.kill();
    return;
  }
  const killer = spawn("taskkill", ["/pid", String(vite.pid), "/T", "/F"], {
    stdio: "ignore",
  });
  killer.on("error", () => vite.kill());
  killer.on("exit", (code) => {
    if (code !== 0) vite.kill();
  });
}

const shutdown = async (code: number): Promise<void> => {
  if (exited) return;
  exited = true;
  electron?.kill();
  // Vite holds the dev port. Killing it and exiting at once can leave the
  // child running as an orphan that keeps the port, so the next run dies on
  // --strictPort. Reap it and wait for its exit instead.
  if (vite.exitCode === null && vite.signalCode === null) {
    const reaped = new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, VITE_REAP_MS);
      vite.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
    });
    killViteTree();
    await reaped;
  }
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
vite.on("exit", (code) => void shutdown(code ?? 0));

if (!(await waitForVite())) {
  console.error(`vite dev server did not come up on :${PORT}`);
  await shutdown(1);
}

// Dev bundles for main/preload, deliberately without the KC_API_ORIGIN
// define, so the main process reads it at runtime and DEV routes API calls
// to localhost:3000 (the packaging build in electron/build.ts bakes the
// production origin instead).
const built = await bundleElectron();
if (!built.success) {
  await shutdown(1);
}

// Electron-hosted terminals (VS Code, T3 Code) export ELECTRON_RUN_AS_NODE=1,
// which makes electron.exe behave like plain Node and crash the main process on
// require("electron"). Strip it so the window can start.
// Dev mode: the window and main's API bridge target the Vite Dev mode server.
const electronEnv: NodeJS.ProcessEnv = { ...process.env, KC_DEV: "1" };
if (devMode) {
  electronEnv.KC_API_ORIGIN = DEV_ORIGIN;
  electronEnv.KC_DEV_ORIGIN = DEV_ORIGIN;
}
delete electronEnv.ELECTRON_RUN_AS_NODE;

electron = spawn("bunx", ["electron", "."], {
  stdio: "inherit",
  env: electronEnv,
  shell: process.platform === "win32",
});

electron.on("exit", (code) => void shutdown(code ?? 0));

process.on("SIGINT", () => void shutdown(0));
