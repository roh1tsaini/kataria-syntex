/**
 * Builds the Electron main + preload bundles with Bun.
 *
 * Cross-platform on purpose: no shell quoting for --define flags. CI sets
 * APP_URL; a packaged build without it fails here rather than shipping the
 * placeholder origin.
 */
import { bundleElectron } from "./bundle";

if (!process.env.APP_URL) {
  console.error(
    "APP_URL is required to build the Electron shell (e.g. APP_URL=app.example.pages.dev)",
  );
  process.exit(1);
}
const raw = process.env.APP_URL.trim();
const apiOrigin = `https://${raw.replace(/^https?:\/\//i, "").replace(/\/+$/, "")}`;

// The baked value must be a bare origin: a path, userinfo, query, fragment or
// non-default port would bake an origin whose API calls fail the desktop
// shell's own /api/ pathname check, shipping a dead app. Fail the build here
// instead, the same shapes the Android bundle build rejects.
let parsedOrigin: URL | null = null;
try {
  parsedOrigin = new URL(apiOrigin);
} catch {
  parsedOrigin = null;
}
if (
  parsedOrigin === null ||
  parsedOrigin.username !== "" ||
  parsedOrigin.password !== "" ||
  parsedOrigin.search !== "" ||
  parsedOrigin.hash !== "" ||
  (parsedOrigin.pathname !== "" && parsedOrigin.pathname !== "/") ||
  (parsedOrigin.port !== "" && parsedOrigin.port !== "443")
) {
  console.error(
    "\nAPP_URL must be a bare origin (no path, userinfo, query, " +
      "fragment or non-default port).\n" +
      `Got: '${raw}', but the normalized form '${apiOrigin}' is not a bare origin.\n\n` +
      "Set APP_URL to the app origin (for example https://app.example.com), " +
      "then run: bun run build:electron\n",
  );
  process.exit(1);
}

const built = await bundleElectron({
  apiOrigin,
  minify: true,
  sourcemap: "external",
});
if (!built.success) process.exit(1);

console.log("dist-electron/ built");
