/**
 * CI release publisher — uploads built artifacts to the ks-releases R2
 * bucket via the Cloudflare REST API, writes the update manifests, and
 * verifies every published URL resolves before declaring success.
 *
 * Runs in .github/workflows/pipeline.yml after the desktop/Android builds.
 * Everything is written and verified BEFORE app/android/latest.json: that
 * file is the release switch and the last mandatory write. A failed smoke
 * check or a cancelled run leaves the old manifest live, so the same version
 * retries on the next push instead of being skipped as already published.
 * Electron feed bodies are snapshotted before they are replaced and restored
 * when the post-upload feed check fails. A failed feed check restores the
 * previous feeds; a mid-upload failure can leave one feed updated until the
 * next run, and latest.json never moves.
 *
 * Latest-only retention: after the switch moves, every previous object under
 * app/ is pruned as best effort. A prune failure is logged, never fatal — the
 * release is already live and the next publish retries the prune. Pruning
 * after the switch also means the live manifest never points at a key that
 * was just deleted.
 *
 * Artifact naming contract: electron-builder.yml's artifactName patterns and
 * the Android module's output name (app/build.gradle) all carry the version,
 * so the same name is the R2 key and the filename referenced inside
 * latest*.yml. No renaming happens anywhere — builder output, stored object
 * and updater manifest all agree by construction. Versioned names are what
 * make the year-long immutable TTL on artifacts correct: a stable name (an
 * old app-release.apk) could be served from a cache long after a newer
 * release replaced it.
 *
 * Three pre-flight guards run before anything is written to R2: the APK's
 * name must carry VERSION, VERSION must be at or above minAppVersion (a
 * release has to satisfy its own floor), and a live version GREATER than
 * VERSION is refused — publishing a downgrade would move every client's feed
 * backwards.
 *
 * VERSION is two-part (0.43). Electron feeds carry semverVersion(VERSION)
 * (0.43.0) because electron-updater rejects two-part versions; latest.json
 * and both app UIs stay two-part.
 *
 * Env:
 *   CF_ACCOUNT_ID, CF_API_TOKEN  — R2 edit token (Workers R2 Storage Edit)
 *   R2_BUCKET                    — bucket name (ks-releases)
 *   VERSION                      — app version being published
 *   DIST_DIR                     — directory with downloaded artifacts
 *   RELEASES_ORIGIN              — public origin serving /releases/* (smoke
 *                                  check target); defaults to the app Worker.
 *
 * Layout written (URL path = object key, served at /releases/<key>):
 *   app/desktop/win/<setup>-x64|-arm64.exe[.blockmap] + latest.yml
 *   app/desktop/linux/<*>-x86_64|-arm64.AppImage       + latest-linux.yml
 *                                                      + latest-linux-arm64.yml
 *   app/desktop/mac/<*.dmg>                (no yml — unsigned, no updater)
 *   app/android/Kataria-Syntex-Biz-App-<version>.apk
 *   app/android/latest.json                — release switch, last mandatory
 *                                            write; shared release info used
 *                                            by download and app checks
 *
 * Windows and Linux each ship two CPU targets (x64 + arm64). Every feed
 * lists both installers — electron-updater downloads the file whose name
 * carries the running machine's process.arch — and `path` names the
 * installer for the feed's own arch. Windows keeps one latest.yml with the
 * x64 setup as `path`. Linux serves latest-linux.yml with the x64 AppImage
 * and latest-linux-arm64.yml with the arm64 AppImage, so an arm64 client is
 * never pointed at an x64 build. The CPU suffixes are load-bearing:
 * electron-builder writes them, and a Linux x64 AppImage renders as -x86_64.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { join, basename } from "node:path";
import {
  compareSemver,
  hasUpdateFloor,
  releaseContentType,
  semverVersion,
  type ReleaseManifest,
} from "@kataria-syntex/shared";

const ACCOUNT = process.env.CF_ACCOUNT_ID ?? "";
const TOKEN = process.env.CF_API_TOKEN ?? "";
const BUCKET = process.env.R2_BUCKET ?? "ks-releases";
const VERSION = process.env.VERSION ?? "";
const DIST = process.env.DIST_DIR ?? "dist";
const RELEASES_ORIGIN = `https://${(
  process.env.RELEASES_ORIGIN ?? "app.katariasyntex.workers.dev"
).replace(/^https?:\/\//, "")}`.replace(/\/$/, "");
const PREFIX = "app";

if (!ACCOUNT || !TOKEN || !VERSION) {
  console.error(
    "CF_ACCOUNT_ID, CF_API_TOKEN and VERSION are required to publish releases.",
  );
  process.exit(1);
}

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

/** Message from an unknown thrown value for best-effort logging. */
function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

if (!/^\d+\.\d+$/.test(VERSION)) {
  fail(
    `VERSION must be the two-part release version (0.43). Got: "${VERSION}"`,
  );
}

const OBJECTS_URL = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/r2/buckets/${BUCKET}/objects`;

function authHeaders(extra?: Record<string, string>): Record<string, string> {
  return { Authorization: `Bearer ${TOKEN}`, ...extra };
}

async function putObject(
  key: string,
  data: Buffer,
  contentType: string,
  cacheControl: string,
): Promise<void> {
  const res = await fetch(`${OBJECTS_URL}/${encodeURIComponent(key)}`, {
    method: "PUT",
    headers: authHeaders({
      "Content-Type": contentType,
      "Cache-Control": cacheControl,
    }),
    body: new Uint8Array(data),
  });
  if (!res.ok) fail(`R2 PUT ${key} failed: ${res.status} ${await res.text()}`);
  console.log(`uploaded ${key}`);
}

/** Reads one object's raw body. Returns null when the key does not exist, so
 *  a rollback can tell "restore these bytes" apart from "delete the key". */
async function getObject(key: string): Promise<Buffer | null> {
  const res = await fetch(`${OBJECTS_URL}/${encodeURIComponent(key)}`, {
    headers: authHeaders(),
    cache: "no-store",
  });
  if (res.status === 404) return null;
  if (!res.ok) fail(`R2 GET ${key} failed: ${res.status} ${await res.text()}`);
  return Buffer.from(await res.arrayBuffer());
}

/** Lists keys currently under the app/ prefix (all pages). */
async function listKeys(): Promise<string[]> {
  const keys: string[] = [];
  let cursor: string | undefined;
  do {
    const url = new URL(OBJECTS_URL);
    url.searchParams.set("prefix", `${PREFIX}/`);
    if (cursor) url.searchParams.set("cursor", cursor);
    const res = await fetch(url, { headers: authHeaders() });
    if (!res.ok)
      throw new Error(`R2 list failed: ${res.status} ${await res.text()}`);
    const body: unknown = await res.json();
    if (body === null || typeof body !== "object")
      throw new Error("R2 list returned an unexpected body.");
    const root = body as {
      result?: unknown;
      result_info?: { cursor?: unknown };
    };
    if (Array.isArray(root.result)) {
      for (const item of root.result) {
        const k = (item as { key?: unknown }).key;
        if (typeof k === "string") keys.push(k);
      }
    }
    const info = root.result_info;
    cursor =
      info &&
      typeof info === "object" &&
      typeof info.cursor === "string" &&
      (info as { is_truncated?: unknown }).is_truncated === true
        ? info.cursor
        : undefined;
  } while (cursor);
  return keys;
}

async function deleteObject(key: string): Promise<void> {
  const res = await fetch(`${OBJECTS_URL}/${encodeURIComponent(key)}`, {
    method: "DELETE",
    headers: authHeaders(),
  });
  if (!res.ok && res.status !== 404)
    throw new Error(`R2 delete ${key} failed: ${res.status}`);
  console.log(`deleted ${key}`);
}

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

/** R2 key for a built artifact: app/<folder>/<builder filename>. The builder
 * already emits dash-named files (electron-builder.yml artifactName), so the
 * key needs no transformation — the same name appears in latest*.yml. */
function keyFor(file: string, folder: string): string {
  return `${PREFIX}/${folder}/${basename(file)}`;
}

/** Public URL an artifact will download from. */
function releaseUrl(key: string): string {
  return `${RELEASES_ORIGIN}/releases/${key}`;
}

/** Runs `worker` for each item with at most `limit` operations in flight. */
async function mapLimit<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  const run = async (): Promise<void> => {
    for (;;) {
      const index = next++;
      if (index >= items.length) return;
      await worker(items[index]);
    }
  };
  const runners = Math.min(Math.max(limit, 1), items.length);
  await Promise.all(Array.from({ length: runners }, run));
}

/** Reads each artifact once — uploads, hashes and feeds reuse the same bytes,
 * so a several-hundred-MB release is not re-read per consumer. */
const fileCache = new Map<string, Buffer>();
function readFileCached(file: string): Buffer {
  let bytes = fileCache.get(file);
  if (bytes === undefined) {
    bytes = readFileSync(file);
    fileCache.set(file, bytes);
  }
  return bytes;
}

function readMinVersion(): string {
  const pkgPath = join(process.cwd(), "package.json");
  const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as {
    minAppVersion?: unknown;
  };
  if (typeof pkg.minAppVersion !== "string")
    fail(`${pkgPath} is missing a string "minAppVersion".`);
  return pkg.minAppVersion;
}

const files = walk(DIST);
/** Single artifact by its versioned, CPU-suffixed filename suffix. */
function findArtifact(suffix: string): string | undefined {
  return files.find((f) => basename(f).endsWith(suffix));
}
const winX64 = findArtifact("-x64.exe");
const winArm64 = findArtifact("-arm64.exe");
const winX64Blockmap = findArtifact("-x64.exe.blockmap");
const winArm64Blockmap = findArtifact("-arm64.exe.blockmap");
const linuxX64 = findArtifact("-x86_64.AppImage");
const linuxArm64 = findArtifact("-arm64.AppImage");
const macDmg = findArtifact(".dmg");
const macBlockmap = findArtifact(".dmg.blockmap");
const apk = findArtifact(".apk");

/** Version currently live at app/android/latest.json, or null when nothing
 *  readable is published yet. */
async function fetchPublishedVersion(): Promise<string | null> {
  const res = await fetch(
    `${OBJECTS_URL}/${encodeURIComponent(`${PREFIX}/android/latest.json`)}`,
    { headers: authHeaders() },
  );
  if (!res.ok) return null;
  try {
    const body: unknown = await res.json();
    const version =
      body !== null && typeof body === "object"
        ? (body as { version?: unknown }).version
        : undefined;
    return typeof version === "string" && version !== "" ? version : null;
  } catch {
    return null;
  }
}

// Push builds publish only when the version actually changed (bumping
// package.json is the release action). Manual dispatch always publishes.
// A live version ABOVE this one is a downgrade for every caller and is
// refused: it would move latest.json and every feed backwards, so installed
// clients would never see a newer release again.
const publishedVersion = await fetchPublishedVersion();
if (publishedVersion !== null) {
  const order = compareSemver(VERSION, publishedVersion);
  if (order < 0) {
    fail(
      `refusing to publish a downgrade: v${publishedVersion} is already live ` +
        `and this build is v${VERSION} — bump version above the live release.`,
    );
  }
  if (order === 0 && process.env.ONLY_IF_VERSION_CHANGED === "1") {
    console.log(
      `v${VERSION} is already published — skipping (version unchanged on push).`,
    );
    process.exit(0);
  }
}

const missing = [
  ["win x64 setup", winX64],
  ["win arm64 setup", winArm64],
  ["linux x64 AppImage", linuxX64],
  ["linux arm64 AppImage", linuxArm64],
  ["mac dmg", macDmg],
  ["android apk", apk],
].filter(([, v]) => !v);
if (missing.length) {
  fail(`Missing artifacts in ${DIST}: ${missing.map(([n]) => n).join(", ")}`);
}

// The APK's own name carries the version (apps/android/android/app/
// build.gradle). Artifacts are served with a year-long immutable TTL, so an
// unversioned name — the old app-release.apk — let any HTTP cache hand back a
// previous release's bytes while the manifest advertised a new sha256, and
// the on-device verifier then rejected the wrong bytes. Fail here rather than
// publish something a cache can poison.
if (apk && !basename(apk).includes(VERSION)) {
  fail(
    `APK ${basename(apk)} does not carry v${VERSION} — the release build must ` +
      `name it Kataria-Syntex-Biz-App-${VERSION}.apk.`,
  );
}

// A release has to satisfy its own floor. Publishing vX.Y.Z while
// minAppVersion asks for more would advertise a floor no installable release
// meets: clients below it would be locked out by the server with nothing to
// install (AGENTS.md Section 4.0.1).
const publishedMinVersion = readMinVersion();
if (
  hasUpdateFloor(publishedMinVersion) &&
  compareSemver(VERSION, publishedMinVersion) < 0
) {
  fail(
    `version ${VERSION} is below minAppVersion ${publishedMinVersion} — ` +
      "bump version in apps/app/package.json to the floor or above it.",
  );
}

// 1) Upload versioned installers and blockmaps.
const ARTIFACT_CACHE = "public, max-age=31536000, immutable";
// Feeds change every release under a fixed name; a short TTL keeps the
// electron-updater channel close to live without a purge step.
const FEED_CACHE = "public, max-age=60";
const uploads: Array<{ key: string; file: string }> = [];
for (const [file, folder] of [
  [winX64, "desktop/win"],
  [winArm64, "desktop/win"],
  [winX64Blockmap, "desktop/win"],
  [winArm64Blockmap, "desktop/win"],
  [linuxX64, "desktop/linux"],
  [linuxArm64, "desktop/linux"],
  [macDmg, "desktop/mac"],
  [macBlockmap, "desktop/mac"],
  [apk, "android"],
] as const) {
  if (file) uploads.push({ key: keyFor(file, folder), file });
}

// The installers total hundreds of MB; a bounded pool overlaps their uploads
// instead of paying every round trip end to end.
await mapLimit(uploads, 4, ({ key, file }) =>
  putObject(
    key,
    readFileCached(file),
    releaseContentType(basename(key)),
    ARTIFACT_CACHE,
  ),
);

// Build the unified release info — Android, macOS Electron and /downloads
// read it. It is the last mandatory write; old-object pruning runs after it as
// best effort. Paths are the public /releases/* URLs every client
// resolves directly. Required updates come only from the live app server. The
// package floor is still checked against this release above, but is not
// published in this file. Android carries APK SHA-256 + size so the stager can
// verify the download.
const apkBytes = apk === undefined ? null : readFileCached(apk);
/** Public /releases/* path for a built artifact, or undefined when absent —
 *  JSON.stringify drops undefined keys, so the manifest lists only real builds. */
function manifestPath(
  file: string | undefined,
  folder: string,
): string | undefined {
  return file ? `/releases/${keyFor(file, folder)}` : undefined;
}
const manifest: ReleaseManifest = {
  version: VERSION,
  releasedAt: new Date().toISOString(),
  android:
    apk && apkBytes
      ? {
          apk: `/releases/${keyFor(apk, "android")}`,
          sha256: createHash("sha256").update(apkBytes).digest("hex"),
          size: apkBytes.length,
        }
      : {},
  desktop: {
    // Windows/Linux carry one path per CPU target; mac stays a plain string
    // (single Apple Silicon build) so already-installed clients keep reading it.
    win: {
      x64: manifestPath(winX64, "desktop/win"),
      arm64: manifestPath(winArm64, "desktop/win"),
    },
    mac: manifestPath(macDmg, "desktop/mac"),
    linux: {
      x64: manifestPath(linuxX64, "desktop/linux"),
      arm64: manifestPath(linuxArm64, "desktop/linux"),
    },
  },
};

/** The release switch: written after every mandatory check has passed. */
const releaseInfoKey = `${PREFIX}/android/latest.json`;

interface ElectronFeed {
  key: string;
  body: Buffer;
  /** Filename `path` points at — the installer for the feed's own arch. */
  primary: string;
  /** Every installer filename listed under `files`. */
  installers: string[];
}

/** The validated installer list. The missing-artifact check above already
 *  rejected absent builds; this narrows the types for feed generation. */
function presentFiles(files: ReadonlyArray<string | undefined>): string[] {
  return files.map((file) => {
    if (!file) fail("Cannot build a feed without every listed installer.");
    return file;
  });
}

const winInstallers = presentFiles([winX64, winArm64]);
const linuxInstallers = presentFiles([linuxX64, linuxArm64]);

/** One electron-updater feed body. `installers` is the complete `files` list —
 *  clients match the running machine's arch against those names — while
 *  `path` names the installer for the arch that requested this feed: an arm64
 *  client handed an x64 `path` would install the wrong build. */
function makeFeedBody(installers: string[], primary: string): Buffer {
  const entries = installers.map((file) => {
    const bytes = readFileCached(file);
    return {
      filename: basename(file),
      size: bytes.length,
      sha512: createHash("sha512").update(bytes).digest("base64"),
    };
  });
  const primaryEntry = entries.find(
    (entry) => entry.filename === basename(primary),
  );
  if (!primaryEntry) fail(`Feed primary ${basename(primary)} is not listed.`);
  // electron-updater rejects two-part versions, so the feed carries the
  // pushed three-part form; latest.json and both app UIs stay two-part.
  return Buffer.from(
    [
      `version: ${JSON.stringify(semverVersion(manifest.version))}`,
      "files:",
      ...entries.flatMap((entry) => [
        `  - url: ${JSON.stringify(entry.filename)}`,
        `    sha512: ${entry.sha512}`,
        `    size: ${entry.size}`,
      ]),
      `path: ${JSON.stringify(primaryEntry.filename)}`,
      `sha512: ${primaryEntry.sha512}`,
      `releaseDate: ${JSON.stringify(manifest.releasedAt)}`,
      "",
    ].join("\n"),
    "utf8",
  );
}

// 2) Electron requires fixed per-platform feed filenames. Windows keeps one
// latest.yml (electron-updater matches the setup by arch in the filename).
// Linux asks for latest-linux.yml on x64 and latest-linux-arm64.yml on arm64
// (Provider getChannelFilePrefix), so each channel names its own installer as
// `path` while still listing both in `files`.
const electronFeeds: ElectronFeed[] = [
  {
    key: `${PREFIX}/desktop/win/latest.yml`,
    primary: winInstallers[0],
    installers: winInstallers,
    body: makeFeedBody(winInstallers, winInstallers[0]),
  },
  {
    key: `${PREFIX}/desktop/linux/latest-linux.yml`,
    primary: linuxInstallers[0],
    installers: linuxInstallers,
    body: makeFeedBody(linuxInstallers, linuxInstallers[0]),
  },
  {
    key: `${PREFIX}/desktop/linux/latest-linux-arm64.yml`,
    primary: linuxInstallers[1],
    installers: linuxInstallers,
    body: makeFeedBody(linuxInstallers, linuxInstallers[1]),
  },
];

// A feed must point `path` at the installer for the arch in its filename.
// Electron's x64 names carry no suffix (the AppImage renders as -x86_64), so
// "does not contain arm64" identifies x64. This fails before upload when a
// feed is wired to the wrong installer.
for (const feed of electronFeeds) {
  const wantsArm64 = feed.key.endsWith("-arm64.yml");
  if (feed.primary.includes("arm64") !== wantsArm64) {
    fail(
      `${basename(feed.key)} must point path at the ${wantsArm64 ? "arm64" : "x64"} installer.`,
    );
  }
}

// 2) Smoke every artifact URL before any feed moves. A feed advertises these
// files, so a broken upload fails while the previous release is fully intact —
// no feed and no manifest write has happened yet. The stored object's length
// must equal the uploaded file: a plain 200 passes a truncated object that a
// client then downloads and cannot install.
const artifacts = uploads.filter(({ key }) => !key.endsWith(".blockmap"));
let smokeFailed = false;
await mapLimit(artifacts, 8, async ({ key, file }) => {
  const url = releaseUrl(key);
  const expected = statSync(file).size;
  const res = await fetch(url, { method: "HEAD" });
  if (!res.ok) {
    smokeFailed = true;
    console.error(`SMOKE FAIL ${res.status} ${url}`);
    return;
  }
  const published = Number(res.headers.get("content-length"));
  if (!res.headers.get("content-encoding") && published !== expected) {
    smokeFailed = true;
    console.error(
      `SMOKE FAIL ${published} bytes stored, ${expected} uploaded: ${url}`,
    );
    return;
  }
  console.log(`ok ${url}`);
});
if (smokeFailed) fail("Release smoke check failed — see errors above.");

// The APK is the artifact a phone installs, and the updater trusts only its
// SHA-256: download it back and prove the published bytes are the uploaded
// file, instead of trusting that the upload carried all of them.
for (const { key, file } of artifacts.filter((entry) =>
  entry.key.endsWith(".apk"),
)) {
  const url = releaseUrl(key);
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) fail(`APK download failed ${res.status} ${url}`);
  const published = createHash("sha256")
    .update(Buffer.from(await res.arrayBuffer()))
    .digest("hex");
  const uploaded = createHash("sha256")
    .update(readFileSync(file))
    .digest("hex");
  if (published !== uploaded) {
    fail(`APK bytes differ from the uploaded file: ${url}`);
  }
  console.log(`ok ${url} sha256 ${published}`);
}

// 3) Snapshot the live feed bodies before they are replaced. Rolling back on a
// failed post-upload check keeps desktop clients on the last good feed while
// latest.json still advertises the previous release.
const previousFeeds = new Map<string, Buffer | null>();
await mapLimit(electronFeeds, 4, async (feed) => {
  previousFeeds.set(feed.key, await getObject(feed.key));
});

// 4) Publish the new feed bodies.
for (const feed of electronFeeds) {
  await putObject(
    feed.key,
    feed.body,
    releaseContentType(basename(feed.key)),
    FEED_CACHE,
  );
}

// 5) GET-smoke each live feed: the stored body lists every installer by
// basename and `path` names the primary basename. Full paths are used only to
// read bytes locally; the feed itself stores filenames the updater resolves.
let feedSmokeFailed = false;
await mapLimit(electronFeeds, 4, async (feed) => {
  try {
    const res = await fetch(releaseUrl(feed.key), { cache: "no-store" });
    if (!res.ok) {
      feedSmokeFailed = true;
      console.error(`SMOKE FAIL ${res.status} ${releaseUrl(feed.key)}`);
      return;
    }
    const text = await res.text();
    for (const installer of feed.installers) {
      const name = basename(installer);
      if (!text.includes(`url: ${JSON.stringify(name)}`)) {
        feedSmokeFailed = true;
        console.error(
          `SMOKE FAIL ${basename(feed.key)} does not list ${name} — updater would 404.`,
        );
      }
    }
    const primary = basename(feed.primary);
    if (!text.includes(`path: ${JSON.stringify(primary)}`)) {
      feedSmokeFailed = true;
      console.error(
        `SMOKE FAIL ${basename(feed.key)} points path away from ${primary}.`,
      );
    }
  } catch (error) {
    // A thrown fetch or body read must reach the rollback below instead of
    // rejecting mapLimit and exiting with the new feeds still live.
    feedSmokeFailed = true;
    console.error(
      `SMOKE FAIL ${basename(feed.key)} could not be read: ${errorMessage(error)}`,
    );
  }
});

// 6) Roll the feeds back before failing: a smoke failure leaves the new bodies
// live while latest.json is still old, and the next client poll would offer a
// release this run refused to vouch for. Restore the exact previous bytes, or
// delete the key when the feed did not exist before.
if (feedSmokeFailed) {
  await mapLimit(electronFeeds, 4, async (feed) => {
    const previous = previousFeeds.get(feed.key) ?? null;
    try {
      if (previous === null) {
        await deleteObject(feed.key);
        console.log(`rollback: removed ${feed.key} (no previous feed)`);
      } else {
        await putObject(
          feed.key,
          previous,
          releaseContentType(basename(feed.key)),
          FEED_CACHE,
        );
        console.log(`rollback: restored the previous ${feed.key}`);
      }
    } catch (error) {
      console.error(`rollback failed for ${feed.key}: ${errorMessage(error)}`);
    }
  });
  fail(
    "Release smoke check failed — Electron feeds rolled back. See errors above.",
  );
}

// 7) Release switch — the last mandatory write. Every fallible step above has
// already passed, so a failure never leaves this version marked live; the next
// push sees the unreleased version and retries the whole publish. Pruning runs
// only after this succeeds, so the live manifest never points at a deleted key.
await putObject(
  releaseInfoKey,
  Buffer.from(JSON.stringify(manifest, null, 2), "utf8"),
  "application/json",
  "public, max-age=60",
);

// 8) Latest-only retention, best effort. A prune failure must never fail the
// run after the switch is live: the release is already advertised, and a red
// build would only hide that fact. Log it and let the next publish retry.
const keep = new Set<string>(uploads.map(({ key }) => key));
keep.add(releaseInfoKey);
for (const feed of electronFeeds) keep.add(feed.key);
try {
  const stale = (await listKeys()).filter((key) => !keep.has(key));
  await mapLimit(stale, 4, async (key) => {
    try {
      await deleteObject(key);
    } catch (error) {
      console.error(`prune failed for ${key}: ${errorMessage(error)}`);
    }
  });
} catch (error) {
  console.error(`prune skipped: ${errorMessage(error)}`);
}

console.log(
  `v${VERSION} published and verified; old objects pruned best effort.`,
);
