import { build, type BuildConfig } from "bun";

type ElectronBundleOptions = {
  apiOrigin?: string;
  minify?: boolean;
  sourcemap?: "none" | "inline" | "external";
};

export async function bundleElectron(options: ElectronBundleOptions = {}) {
  const define: Record<string, string> = {};
  if (options.apiOrigin) {
    define["process.env.KC_API_ORIGIN"] = JSON.stringify(options.apiOrigin);
    define["__KC_UPDATE_FEED__"] = JSON.stringify(options.apiOrigin);
  }

  const config: BuildConfig = {
    entrypoints: [
      "./electron/main.ts",
      "./electron/preload.ts",
      // WhatsApp attach card (dist-electron/whatsapp/overlay-preload.cjs).
      "./electron/whatsapp/overlay-preload.ts",
      // WhatsApp menu overlay (dist-electron/whatsapp/menu-preload.cjs).
      "./electron/whatsapp/menu-preload.ts",
    ],
    outdir: "dist-electron",
    target: "node",
    format: "cjs",
    // electron-updater is bundled too, so the installer carries no node_modules.
    external: ["electron"],
    naming: "[dir]/[name].cjs",
    minify: options.minify ?? false,
    sourcemap: options.sourcemap ?? "none",
    define,
  };

  const result = await build(config);
  if (!result.success) {
    console.error("Electron bundle failed:");
    for (const log of result.logs) console.error(log);
  }
  return result;
}
