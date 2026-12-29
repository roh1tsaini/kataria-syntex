/**
 * CI release publisher: uploads built artifacts to the threads-releases R2
 * bucket via the Cloudflare REST API, writes the update manifests and signed
 * Android web-bundle envelope, and verifies every published URL before
 * declaring success.
 *
 * Runs in .github/workflows/pipeline.yml after the desktop and Android builds
 * that the plan selected. Ordinary app/web releases publish a web bundle and
 * desktop installers without requiring an APK; native Android changes publish
 * an APK with its own native version and versionCode. Every artifact is
 * versioned and written before app/android/latest.json, the release switch.
 * The signed web-bundle envelope at app/android/bundles/latest.json is
 * verified before latest.json moves. A failed check or a cancelled run leaves
 * the previous manifest, feeds and envelope live.
 *
 * Latest-only retention: after the switch moves, stale objects under app/ are
 * pruned as best effort. The active signed envelope, its referenced bundle,
 * every artifact referenced by the active manifest and their blockmaps are
 * always kept, and so are the block maps of the latest 60 Windows versions,
 * which partial updates need. A prune failure is logged, never fatal.
 *
 * Layout written (URL path = object key, served at /releases/<key>):
 *   app/desktop/win/<setup>-x64|-arm64.exe[.blockmap] + latest.yml
 *   app/desktop/linux/<*>-x86_64|-arm64.AppImage       + latest-linux.yml
 *                                                      + latest-linux-arm64.yml
 *   app/desktop/mac/<*.dmg>                (no yml: unsigned, no updater)
 *   app/android/Threads-<nativeVersion>.apk
 *   app/android/bundles/Threads-<version>.zip
 *   app/android/bundles/latest.json: signed envelope, schema 1
 *   app/android/latest.json: release switch, last mandatory write; shared
 *                            release info used by download and app checks
 *
 * Env:
 *   CF_ACCOUNT_ID, CF_API_TOKEN: R2 edit token (Workers R2 Storage Edit)
 *   R2_BUCKET: bucket name (threads-releases)
 *   VERSION: app/web version being published (two parts)
 *   DIST_DIR: directory with downloaded installers, APK and android-meta.json
 *   RENDERER_DIR: built apps/app/dist renderer directory to zip
 *   RELEASES_ORIGIN: public origin serving /releases/* (smoke check target)
 *   PUBLISH_DESKTOP, PUBLISH_ANDROID: "1" when that target was built
 *   ONLY_IF_VERSION_CHANGED: "1" on pushes, skips an already-live version
 *   MIN_NATIVE_VERSION_CODE: optional override for the package.json value
 *   UPDATE_SIGNING_PRIVATE_KEY: ECDSA P-256 private key (PKCS#8 PEM or
 *                               base64 DER); never logged
 *   UPDATE_KEY_ID: key id written into the signed envelope
 *   UPDATE_PUBLIC_KEY: ECDSA P-256 public key (SPKI PEM or base64 DER)
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  sign as cryptoSign,
  verify as cryptoVerify,
  type KeyObject,
} from "node:crypto";
import { basename, join, relative, resolve, sep } from "node:path";
import { deflateRawSync } from "node:zlib";
import {
  ANDROID_BUNDLE_MANIFEST_PATH,
  compareSemver,
  hasUpdateFloor,
  releaseContentType,
  semverVersion,
  type AndroidBundleEnvelope,
  type AndroidBundlePayload,
  type ReleaseManifest,
} from "@kataria-syntex/shared";
import { errorMessage } from "../../../scripts/ci/script-utils";

const PREFIX = "app";
const MAIN_MANIFEST_KEY = `${PREFIX}/android/latest.json`;
const BUNDLE_ENVELOPE_KEY = `${PREFIX}/android/bundles/latest.json`;
const ANDROID_META_FILENAME = "android-meta.json";

const ARTIFACT_CACHE = "public, max-age=31536000, immutable";
const FEED_CACHE = "public, max-age=60";
const MANIFEST_CACHE = "public, max-age=60";

const MAX_ANDROID_VERSION_CODE = 2_100_000_000;

const ELECTRON_FEED_KEYS = [
  `${PREFIX}/desktop/win/latest.yml`,
  `${PREFIX}/desktop/linux/latest-linux.yml`,
  `${PREFIX}/desktop/linux/latest-linux-arm64.yml`,
] as const;

export class ReleaseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReleaseError";
  }
}

function fail(message: string): never {
  throw new ReleaseError(message);
}

export type FetchImpl = (url: string, init?: RequestInit) => Promise<Response>;

export type PublishOptions = {
  env?: Record<string, string | undefined>;
  cwd?: string;
  fetchImpl?: FetchImpl;
  now?: () => Date;
  log?: (message: string) => void;
};

export type PublishResult = {
  skipped: boolean;
  manifest?: ReleaseManifest;
  envelope?: AndroidBundleEnvelope;
  zip?: { key: string; sha256: string; size: number };
  publishedKeys: string[];
  prunedKeys: string[];
};

type Config = {
  account: string;
  token: string;
  bucket: string;
  version: string;
  dist: string;
  renderer: string;
  releasesOrigin: string;
  publishDesktop: boolean;
  publishAndroid: boolean;
  publishWeb: boolean;
  onlyIfVersionChanged: boolean;
  minNativeVersionCode: number;
  signingPrivateKey: string;
  keyId: string;
  signingPublicKey: string;
};

type Upload = {
  key: string;
  bytes: Buffer;
  kind: "desktop" | "blockmap" | "apk" | "bundle";
  verifyHash?: string;
};

type AndroidMeta = {
  version: string;
  versionCode: number;
};

type ElectronFeed = {
  key: string;
  body: Buffer;
  primary: string;
  installers: string[];
};

function requiredEnv(
  env: Record<string, string | undefined>,
  name: string,
): string {
  const value = (env[name] ?? "").trim();
  if (value === "") fail(`${name} is required to publish releases.`);
  return value;
}

function parsePositiveVersionCode(value: unknown, label: string): number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < 1 ||
    value > MAX_ANDROID_VERSION_CODE
  ) {
    fail(
      `${label} must be a positive Android versionCode at most ${MAX_ANDROID_VERSION_CODE}.`,
    );
  }
  return value;
}

function readMinVersion(cwd: string): string {
  const pkgPath = join(cwd, "package.json");
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(pkgPath, "utf8"));
  } catch (error) {
    fail(`Could not read ${pkgPath}: ${errorMessage(error)}`);
  }
  const pkg =
    parsed !== null && typeof parsed === "object"
      ? (parsed as { minAppVersion?: unknown })
      : null;
  if (!pkg || typeof pkg.minAppVersion !== "string")
    fail(`${pkgPath} is missing a string "minAppVersion".`);
  return pkg.minAppVersion;
}

function readMinNativeVersionCode(
  env: Record<string, string | undefined>,
  cwd: string,
): number {
  const raw = (env.MIN_NATIVE_VERSION_CODE ?? "").trim();
  if (raw !== "") {
    if (!/^\d+$/.test(raw))
      fail("MIN_NATIVE_VERSION_CODE must be a positive integer.");
    return parsePositiveVersionCode(Number(raw), "MIN_NATIVE_VERSION_CODE");
  }
  const pkgPath = join(cwd, "package.json");
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(pkgPath, "utf8"));
  } catch (error) {
    fail(`Could not read ${pkgPath}: ${errorMessage(error)}`);
  }
  const pkg =
    parsed !== null && typeof parsed === "object"
      ? (parsed as { minNativeVersionCode?: unknown })
      : null;
  if (!pkg || typeof pkg.minNativeVersionCode !== "number") {
    fail(
      `${pkgPath} is missing a numeric "minNativeVersionCode" (or set MIN_NATIVE_VERSION_CODE).`,
    );
  }
  return parsePositiveVersionCode(
    pkg.minNativeVersionCode,
    `${pkgPath} minNativeVersionCode`,
  );
}

function readConfig(
  env: Record<string, string | undefined>,
  cwd: string,
): Config {
  const account = requiredEnv(env, "CF_ACCOUNT_ID");
  const token = requiredEnv(env, "CF_API_TOKEN");
  const version = requiredEnv(env, "VERSION");
  if (!/^\d+\.\d+$/.test(version)) {
    fail(
      `VERSION must be the two-part release version (0.43). Got: "${version}"`,
    );
  }
  const bucket =
    (env.R2_BUCKET ?? "threads-releases").trim() || "threads-releases";
  const dist = env.DIST_DIR ?? "dist";
  const renderer = env.RENDERER_DIR ?? "dist";
  const rawOrigin = env.RELEASES_ORIGIN ?? "threads.katariasyntex.workers.dev";
  const releasesOrigin = `https://${rawOrigin
    .trim()
    .replace(/^https?:\/\//, "")}`.replace(/\/$/, "");
  const flag = (name: string, fallback: boolean): boolean => {
    const value = env[name];
    if (value === undefined) return fallback;
    return value === "1" || value.toLowerCase() === "true";
  };
  return {
    account,
    token,
    bucket,
    version,
    dist,
    renderer,
    releasesOrigin,
    publishDesktop: flag("PUBLISH_DESKTOP", true),
    publishAndroid: flag("PUBLISH_ANDROID", true),
    publishWeb: flag("PUBLISH_WEB", true),
    onlyIfVersionChanged: env.ONLY_IF_VERSION_CHANGED === "1",
    minNativeVersionCode: readMinNativeVersionCode(env, cwd),
    signingPrivateKey: (env.UPDATE_SIGNING_PRIVATE_KEY ?? "").trim(),
    keyId: (env.UPDATE_KEY_ID ?? "").trim(),
    signingPublicKey: (env.UPDATE_PUBLIC_KEY ?? "").trim(),
  };
}

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  )) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

function readFileCached(cache: Map<string, Buffer>, file: string): Buffer {
  let bytes = cache.get(file);
  if (bytes === undefined) {
    bytes = readFileSync(file);
    cache.set(file, bytes);
  }
  return bytes;
}

// ---------------------------------------------------------------------------
// Deterministic web-bundle zip
// ---------------------------------------------------------------------------

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc = CRC32_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Builds a deterministic standard zip of the renderer directory. Fixed DOS
 *  timestamps keep identical renderer bytes identical across retries, which
 *  matters because versioned bundle URLs are served immutable for a year. */
export function buildWebBundleZip(rendererDir: string): {
  bytes: Buffer;
  entries: string[];
} {
  if (!existsSync(rendererDir) || !statSync(rendererDir).isDirectory()) {
    fail(`Renderer directory ${rendererDir} does not exist.`);
  }
  const files = walk(rendererDir).map((file) => ({
    file,
    name: relative(rendererDir, file).split(sep).join("/"),
  }));
  const names = files.map((entry) => entry.name);
  if (!names.includes("index.html")) {
    fail(`Renderer ${rendererDir} is missing index.html.`);
  }
  if (!names.some((name) => name.startsWith("assets/"))) {
    fail(`Renderer ${rendererDir} is missing built assets/.`);
  }

  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;
  for (const { file, name } of files) {
    const raw = readFileSync(file);
    const nameBytes = Buffer.from(name, "utf8");
    const compressed = deflateRawSync(raw, { level: 9 });
    const checksum = crc32(raw);
    const flags = 0x0800;
    const method = 8;
    const dosTime = 0;
    const dosDate = 0x0021; // 1980-01-01

    if (offset > 0xffffffff || compressed.length > 0xffffffff) {
      fail("Web bundle is too large for a standard zip archive.");
    }
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(dosTime, 10);
    local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, nameBytes, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(flags, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(dosTime, 12);
    central.writeUInt16LE(dosDate, 14);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBytes);
    offset += local.length + nameBytes.length + compressed.length;
  }

  const centralDirectory = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralDirectory.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return {
    bytes: Buffer.concat([...localParts, centralDirectory, eocd]),
    entries: names,
  };
}

// ---------------------------------------------------------------------------
// Signing and envelope verification
// ---------------------------------------------------------------------------

function decodePemOrBase64(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.includes("-----BEGIN")) {
    return trimmed.replace(/\\n/g, "\n");
  }
  return trimmed.replace(/\s+/g, "");
}

function loadPrivateKey(raw: string): KeyObject {
  if (raw.trim() === "") fail("UPDATE_SIGNING_PRIVATE_KEY is required.");
  try {
    const material = decodePemOrBase64(raw);
    const key = material.includes("-----BEGIN")
      ? createPrivateKey(material)
      : createPrivateKey({
          key: Buffer.from(material, "base64"),
          format: "der",
          type: "pkcs8",
        });
    assertP256(key, "UPDATE_SIGNING_PRIVATE_KEY");
    return key;
  } catch (error) {
    if (error instanceof ReleaseError) throw error;
    fail(
      `UPDATE_SIGNING_PRIVATE_KEY is not a valid ECDSA P-256 private key (${errorMessage(error)}).`,
    );
  }
}

function loadPublicKey(raw: string): KeyObject {
  if (raw.trim() === "") fail("UPDATE_PUBLIC_KEY is required.");
  try {
    const material = decodePemOrBase64(raw);
    const key = material.includes("-----BEGIN")
      ? createPublicKey(material)
      : createPublicKey({
          key: Buffer.from(material, "base64"),
          format: "der",
          type: "spki",
        });
    assertP256(key, "UPDATE_PUBLIC_KEY");
    return key;
  } catch (error) {
    if (error instanceof ReleaseError) throw error;
    fail(
      `UPDATE_PUBLIC_KEY is not a valid ECDSA P-256 public key (${errorMessage(error)}).`,
    );
  }
}

function assertP256(key: KeyObject, label: string): void {
  if (key.asymmetricKeyType !== "ec") {
    fail(`${label} must be an ECDSA P-256 key.`);
  }
  const curve = key.asymmetricKeyDetails?.namedCurve;
  if (curve !== "prime256v1" && curve !== "P-256") {
    fail(`${label} must use the P-256 curve.`);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function signAndroidBundlePayload(
  payloadObject: AndroidBundlePayload,
  keyId: string,
  privateKeyMaterial: string,
  publicKeyMaterial: string,
): AndroidBundleEnvelope {
  if (keyId.trim() === "" || /\s/.test(keyId)) {
    fail("UPDATE_KEY_ID must be a non-empty key id without whitespace.");
  }
  const privateKey = loadPrivateKey(privateKeyMaterial);
  const publicKey = loadPublicKey(publicKeyMaterial);
  const payload = JSON.stringify(payloadObject);
  const payloadBytes = Buffer.from(payload, "utf8");
  const signature = cryptoSign("sha256", payloadBytes, {
    key: privateKey,
    dsaEncoding: "der",
  }).toString("base64");
  const verified = cryptoVerify(
    "sha256",
    payloadBytes,
    { key: publicKey, dsaEncoding: "der" },
    Buffer.from(signature, "base64"),
  );
  if (!verified) {
    fail(
      "UPDATE_PUBLIC_KEY does not match UPDATE_SIGNING_PRIVATE_KEY; refusing to publish.",
    );
  }
  return {
    schema: 1,
    keyId: keyId.trim(),
    payload,
    signature,
  };
}

export function parseAndroidBundlePayload(
  value: unknown,
): AndroidBundlePayload {
  if (!isRecord(value)) fail("Android bundle payload is not a JSON object.");
  if (value.schema !== 1) fail("Android bundle payload schema must be 1.");
  if (typeof value.version !== "string" || value.version.trim() === "") {
    fail("Android bundle payload version must be a non-empty string.");
  }
  if (
    typeof value.releasedAt !== "string" ||
    Number.isNaN(Date.parse(value.releasedAt))
  ) {
    fail("Android bundle payload releasedAt must be an ISO timestamp.");
  }
  if (
    typeof value.bundle !== "string" ||
    !value.bundle.startsWith("/releases/app/android/bundles/") ||
    !value.bundle.endsWith(".zip") ||
    value.bundle.includes("..")
  ) {
    fail("Android bundle payload bundle must be a /releases bundle zip path.");
  }
  if (
    typeof value.sha256 !== "string" ||
    !/^[0-9a-f]{64}$/.test(value.sha256)
  ) {
    fail("Android bundle payload sha256 must be 64 lowercase hex characters.");
  }
  if (
    typeof value.size !== "number" ||
    !Number.isSafeInteger(value.size) ||
    value.size < 1
  ) {
    fail("Android bundle payload size must be a positive integer.");
  }
  parsePositiveVersionCode(
    value.minNativeVersionCode,
    "Android bundle payload minNativeVersionCode",
  );
  return {
    schema: 1,
    version: value.version,
    releasedAt: value.releasedAt,
    bundle: value.bundle,
    sha256: value.sha256,
    size: value.size,
    minNativeVersionCode: value.minNativeVersionCode as number,
  };
}

export function verifyAndroidBundleEnvelope(
  value: unknown,
  publicKeyMaterial: string,
): AndroidBundlePayload {
  if (!isRecord(value)) fail("Signed envelope is not a JSON object.");
  if (value.schema !== 1) fail("Signed envelope schema must be 1.");
  if (typeof value.keyId !== "string" || value.keyId.trim() === "") {
    fail("Signed envelope keyId must be a non-empty string.");
  }
  if (typeof value.payload !== "string") {
    fail("Signed envelope payload must be a string.");
  }
  if (typeof value.signature !== "string" || value.signature.trim() === "") {
    fail("Signed envelope signature must be base64 DER.");
  }
  const publicKey = loadPublicKey(publicKeyMaterial);
  const signature = Buffer.from(value.signature, "base64");
  if (signature.length === 0) fail("Signed envelope signature is not base64.");
  const verified = cryptoVerify(
    "sha256",
    Buffer.from(value.payload, "utf8"),
    { key: publicKey, dsaEncoding: "der" },
    signature,
  );
  if (!verified) fail("Signed envelope signature does not verify.");
  let payload: unknown;
  try {
    payload = JSON.parse(value.payload);
  } catch {
    fail("Signed envelope payload is not valid JSON.");
  }
  return parseAndroidBundlePayload(payload);
}

// ---------------------------------------------------------------------------
// Manifest and metadata helpers
// ---------------------------------------------------------------------------

export function parseReleaseManifest(value: unknown): ReleaseManifest {
  if (!isRecord(value)) fail("Release manifest is not a JSON object.");
  if (typeof value.version !== "string" || !/^\d+\.\d+$/.test(value.version)) {
    fail(`Release manifest has an invalid version (${String(value.version)}).`);
  }
  if (
    typeof value.releasedAt !== "string" ||
    Number.isNaN(Date.parse(value.releasedAt))
  ) {
    fail("Release manifest releasedAt must be an ISO timestamp.");
  }
  return value as unknown as ReleaseManifest;
}

function parseAndroidMeta(value: unknown, source: string): AndroidMeta {
  if (!isRecord(value)) fail(`${source} is not a JSON object.`);
  if (typeof value.version !== "string" || value.version.trim() === "") {
    fail(`${source} is missing a string version.`);
  }
  const versionCode = parsePositiveVersionCode(
    value.versionCode,
    `${source} versionCode`,
  );
  return { version: value.version.trim(), versionCode };
}

function releaseKeyFromPath(path: string | undefined): string | null {
  if (typeof path !== "string" || !path.startsWith("/releases/")) return null;
  const key = path.slice("/releases/".length);
  if (key === "" || key.includes("..") || key.startsWith("/")) return null;
  return key;
}

function manifestArtifactKeys(manifest: ReleaseManifest): string[] {
  const keys: string[] = [];
  const add = (path: string | undefined): void => {
    const key = releaseKeyFromPath(path);
    if (key !== null) keys.push(key);
  };
  add(manifest.web?.manifest);
  add(manifest.android?.apk);
  add(manifest.desktop?.win?.x64);
  add(manifest.desktop?.win?.arm64);
  add(manifest.desktop?.mac);
  add(manifest.desktop?.linux?.x64);
  add(manifest.desktop?.linux?.arm64);
  return keys;
}

/**
 * Block maps of past Windows installers. An installed app compares its own map
 * with the new one and downloads only what changed, so a map outlives its
 * installer. Each is about 0.1 MB.
 */
const KEPT_BLOCKMAP_VERSIONS = 60;
const PAST_BLOCKMAP =
  /^app\/desktop\/win\/Threads-Setup-(\d+\.\d+)-(?:x64|arm64)\.exe\.blockmap$/;

export function pastBlockmapKeys(keys: readonly string[]): string[] {
  const versionOf = (key: string) => PAST_BLOCKMAP.exec(key)?.[1];
  const versions = [
    ...new Set(keys.flatMap((key) => versionOf(key) ?? [])),
  ].sort((a, b) => compareSemver(b, a));
  const kept = new Set(versions.slice(0, KEPT_BLOCKMAP_VERSIONS));
  return keys.filter((key) => {
    const version = versionOf(key);
    return version !== undefined && kept.has(version);
  });
}

export function retentionKeepKeys(input: {
  manifest: ReleaseManifest;
  envelopePayload?: AndroidBundlePayload | null;
  uploadedKeys: string[];
}): Set<string> {
  const keep = new Set<string>(input.uploadedKeys);
  keep.add(MAIN_MANIFEST_KEY);
  keep.add(BUNDLE_ENVELOPE_KEY);
  for (const key of ELECTRON_FEED_KEYS) keep.add(key);
  for (const key of manifestArtifactKeys(input.manifest)) {
    keep.add(key);
    if (key.includes("/desktop/") && key.endsWith(".blockmap") === false) {
      keep.add(`${key}.blockmap`);
    }
  }
  const bundleKey = releaseKeyFromPath(input.envelopePayload?.bundle);
  if (bundleKey !== null) keep.add(bundleKey);
  return keep;
}

// ---------------------------------------------------------------------------
// Publisher
// ---------------------------------------------------------------------------

export async function publishReleases(
  options: PublishOptions = {},
): Promise<PublishResult> {
  const env = options.env ?? process.env;
  const cwd = options.cwd ?? process.cwd();
  const fetchImpl: FetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => new Date());
  const log = options.log ?? ((message: string) => console.log(message));
  const config = readConfig(env, cwd);
  const dist = resolve(cwd, config.dist);
  const renderer = resolve(cwd, config.renderer);

  const objectsUrl = `https://api.cloudflare.com/client/v4/accounts/${config.account}/r2/buckets/${config.bucket}/objects`;
  const authHeaders = (
    extra?: Record<string, string>,
  ): Record<string, string> => ({
    Authorization: `Bearer ${config.token}`,
    ...extra,
  });

  async function putObject(
    key: string,
    data: Buffer,
    contentType: string,
    cacheControl: string,
  ): Promise<void> {
    const res = await fetchImpl(`${objectsUrl}/${encodeURIComponent(key)}`, {
      method: "PUT",
      headers: authHeaders({
        "Content-Type": contentType,
        "Cache-Control": cacheControl,
      }),
      body: new Uint8Array(data),
    });
    if (!res.ok) {
      fail(`R2 PUT ${key} failed: ${res.status} ${await res.text()}`);
    }
    log(`uploaded ${key}`);
  }

  async function getObject(key: string): Promise<Buffer | null> {
    const res = await fetchImpl(`${objectsUrl}/${encodeURIComponent(key)}`, {
      headers: authHeaders(),
      cache: "no-store",
    });
    if (res.status === 404) return null;
    if (!res.ok) {
      fail(`R2 GET ${key} failed: ${res.status} ${await res.text()}`);
    }
    return Buffer.from(await res.arrayBuffer());
  }

  async function listKeys(): Promise<string[]> {
    const keys: string[] = [];
    let cursor: string | undefined;
    do {
      const url = new URL(objectsUrl);
      url.searchParams.set("prefix", `${PREFIX}/`);
      if (cursor) url.searchParams.set("cursor", cursor);
      const res = await fetchImpl(url.toString(), { headers: authHeaders() });
      if (!res.ok) {
        throw new Error(`R2 list failed: ${res.status} ${await res.text()}`);
      }
      const body: unknown = await res.json();
      if (!isRecord(body)) {
        throw new Error("R2 list returned an unexpected body.");
      }
      if (Array.isArray(body.result)) {
        for (const item of body.result) {
          if (isRecord(item) && typeof item.key === "string") {
            keys.push(item.key);
          }
        }
      }
      const info = body.result_info;
      cursor =
        isRecord(info) &&
        typeof info.cursor === "string" &&
        info.is_truncated === true
          ? info.cursor
          : undefined;
    } while (cursor);
    return keys;
  }

  async function deleteObject(key: string): Promise<void> {
    const res = await fetchImpl(`${objectsUrl}/${encodeURIComponent(key)}`, {
      method: "DELETE",
      headers: authHeaders(),
    });
    if (!res.ok && res.status !== 404) {
      throw new Error(`R2 delete ${key} failed: ${res.status}`);
    }
    log(`deleted ${key}`);
  }

  const releaseUrl = (key: string): string =>
    `${config.releasesOrigin}/releases/${key}`;

  async function restoreObject(
    key: string,
    previous: Buffer | null,
    contentType: string,
    cacheControl: string,
  ): Promise<void> {
    try {
      if (previous === null) {
        await deleteObject(key);
        log(`rollback: removed ${key} (no previous object)`);
      } else {
        await putObject(key, previous, contentType, cacheControl);
        log(`rollback: restored the previous ${key}`);
      }
    } catch (error) {
      log(`rollback failed for ${key}: ${errorMessage(error)}`);
    }
  }

  // Read the previous manifest first. A failed read must stop the publish
  // rather than guess: an unchecked publish could move a feed backwards.
  const previousMainBytes = await getObject(MAIN_MANIFEST_KEY);
  let previousManifest: ReleaseManifest | null = null;
  if (previousMainBytes !== null) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(previousMainBytes.toString("utf8"));
    } catch {
      fail("The live release manifest is not valid JSON.");
    }
    previousManifest = parseReleaseManifest(parsed);
  }

  if (previousManifest !== null) {
    const order = compareSemver(config.version, previousManifest.version);
    if (order < 0) {
      fail(
        `refusing to publish a downgrade: v${previousManifest.version} is already live ` +
          `and this build is v${config.version}: bump version above the live release.`,
      );
    }
    if (order === 0 && config.onlyIfVersionChanged) {
      log(
        `v${config.version} is already published, skipping (version unchanged on push).`,
      );
      return { skipped: true, publishedKeys: [], prunedKeys: [] };
    }
  }

  const publishedMinVersion = readMinVersion(cwd);
  if (
    hasUpdateFloor(publishedMinVersion) &&
    compareSemver(config.version, publishedMinVersion) < 0
  ) {
    fail(
      `version ${config.version} is below minAppVersion ${publishedMinVersion}; ` +
        "bump version in apps/app/package.json to the floor or above it.",
    );
  }

  const files =
    existsSync(dist) && statSync(dist).isDirectory() ? walk(dist) : [];
  const fileCache = new Map<string, Buffer>();

  function findArtifact(suffix: string, label: string): string | undefined {
    const matches = files.filter((file) => basename(file).endsWith(suffix));
    if (matches.length > 1) {
      fail(`Multiple ${label} artifacts found in ${dist}.`);
    }
    return matches[0];
  }

  function requireArtifact(suffix: string, label: string): string {
    const found = findArtifact(suffix, label);
    if (!found) fail(`Missing artifact in ${dist}: ${label}`);
    return found;
  }

  const winX64 = findArtifact("-x64.exe", "win x64 setup");
  const winArm64 = findArtifact("-arm64.exe", "win arm64 setup");
  const winX64Blockmap = findArtifact("-x64.exe.blockmap", "win x64 blockmap");
  const winArm64Blockmap = findArtifact(
    "-arm64.exe.blockmap",
    "win arm64 blockmap",
  );
  const linuxX64 = findArtifact("-x86_64.AppImage", "linux x64 AppImage");
  const linuxArm64 = findArtifact("-arm64.AppImage", "linux arm64 AppImage");
  const macDmg = findArtifact(".dmg", "mac dmg");
  const macBlockmap = findArtifact(".dmg.blockmap", "mac blockmap");
  const apk = findArtifact(".apk", "android apk");

  if (config.publishDesktop) {
    const missing = [
      ["win x64 setup", winX64],
      ["win arm64 setup", winArm64],
      ["linux x64 AppImage", linuxX64],
      ["linux arm64 AppImage", linuxArm64],
      ["mac dmg", macDmg],
    ].filter(([, value]) => !value);
    if (missing.length > 0) {
      fail(
        `Missing artifacts in ${dist}: ${missing.map(([name]) => name).join(", ")}`,
      );
    }
  }

  let androidMeta: AndroidMeta | null = null;
  let apkBytes: Buffer | null = null;
  if (config.publishAndroid) {
    if (!apk) fail(`Missing artifact in ${dist}: android apk`);
    const metaFiles = files.filter(
      (file) => basename(file) === ANDROID_META_FILENAME,
    );
    if (metaFiles.length !== 1) {
      fail(
        `Expected one ${ANDROID_META_FILENAME} in ${dist} for the Android APK, found ${metaFiles.length}.`,
      );
    }
    let parsedMeta: unknown;
    try {
      parsedMeta = JSON.parse(readFileSync(metaFiles[0], "utf8"));
    } catch {
      fail(`${ANDROID_META_FILENAME} is not valid JSON.`);
    }
    androidMeta = parseAndroidMeta(parsedMeta, ANDROID_META_FILENAME);
    if (!basename(apk).includes(androidMeta.version)) {
      fail(
        `APK ${basename(apk)} does not carry native version ${androidMeta.version}; ` +
          "the release build must name it with its native version.",
      );
    }
    const previousAndroid = previousManifest?.android;
    if (typeof previousAndroid?.versionCode === "number") {
      if (androidMeta.versionCode < previousAndroid.versionCode) {
        fail(
          `refusing to publish an Android downgrade: versionCode ${previousAndroid.versionCode} ` +
            `is already live and this APK is ${androidMeta.versionCode}.`,
        );
      }
      if (
        androidMeta.versionCode === previousAndroid.versionCode &&
        typeof previousAndroid.version === "string" &&
        previousAndroid.version !== androidMeta.version
      ) {
        fail(
          `Android versionCode ${androidMeta.versionCode} is already used by version ${previousAndroid.version}.`,
        );
      }
    }
    apkBytes = readFileCached(fileCache, apk);
  }

  // A version already live with a web bundle keeps that immutable bundle and
  // its signed envelope. Native-only dispatches at the same app version still
  // publish their APK and desktop artifacts.
  const shouldPublishWeb =
    config.publishWeb &&
    (previousManifest === null ||
      previousManifest.version !== config.version ||
      typeof previousManifest.web?.manifest !== "string");

  let zipBytes: Buffer | null = null;
  let zipKey: string | null = null;
  let zipSha: string | null = null;
  let envelope: AndroidBundleEnvelope | null = null;
  let envelopePayload: AndroidBundlePayload | null = null;
  if (shouldPublishWeb) {
    const built = buildWebBundleZip(renderer);
    zipBytes = built.bytes;
    zipKey = `${PREFIX}/android/bundles/Threads-${config.version}.zip`;
    zipSha = createHash("sha256").update(zipBytes).digest("hex");
    const releasedAt = now().toISOString();
    envelopePayload = {
      schema: 1,
      version: config.version,
      releasedAt,
      bundle: `/releases/${zipKey}`,
      sha256: zipSha,
      size: zipBytes.length,
      minNativeVersionCode: config.minNativeVersionCode,
    };
    envelope = signAndroidBundlePayload(
      envelopePayload,
      config.keyId,
      config.signingPrivateKey,
      config.signingPublicKey,
    );
  }

  const releasedAt = envelopePayload?.releasedAt ?? now().toISOString();
  const manifest: ReleaseManifest = {
    version: config.version,
    releasedAt,
    ...(shouldPublishWeb
      ? { web: { manifest: ANDROID_BUNDLE_MANIFEST_PATH } }
      : previousManifest?.web
        ? { web: previousManifest.web }
        : {}),
    ...(config.publishAndroid && androidMeta && apk && apkBytes
      ? {
          android: {
            apk: `/releases/${PREFIX}/android/${basename(apk)}`,
            sha256: createHash("sha256").update(apkBytes).digest("hex"),
            size: apkBytes.length,
            version: androidMeta.version,
            versionCode: androidMeta.versionCode,
          },
        }
      : previousManifest?.android
        ? { android: previousManifest.android }
        : {}),
    ...(config.publishDesktop
      ? {
          desktop: {
            win: {
              x64: winX64
                ? `/releases/${PREFIX}/desktop/win/${basename(winX64)}`
                : undefined,
              arm64: winArm64
                ? `/releases/${PREFIX}/desktop/win/${basename(winArm64)}`
                : undefined,
            },
            mac: macDmg
              ? `/releases/${PREFIX}/desktop/mac/${basename(macDmg)}`
              : undefined,
            linux: {
              x64: linuxX64
                ? `/releases/${PREFIX}/desktop/linux/${basename(linuxX64)}`
                : undefined,
              arm64: linuxArm64
                ? `/releases/${PREFIX}/desktop/linux/${basename(linuxArm64)}`
                : undefined,
            },
          },
        }
      : previousManifest?.desktop
        ? { desktop: previousManifest.desktop }
        : {}),
  };

  // 1) Upload versioned immutable artifacts.
  const uploads: Upload[] = [];
  const addFileUpload = (
    file: string | undefined,
    folder: string,
    kind: Upload["kind"],
    verifyHash?: string,
  ): void => {
    if (!file) return;
    const bytes = readFileCached(fileCache, file);
    uploads.push({
      key: `${PREFIX}/${folder}/${basename(file)}`,
      bytes,
      kind,
      ...(verifyHash ? { verifyHash } : {}),
    });
  };
  if (config.publishDesktop) {
    addFileUpload(winX64, "desktop/win", "desktop");
    addFileUpload(winArm64, "desktop/win", "desktop");
    addFileUpload(winX64Blockmap, "desktop/win", "blockmap");
    addFileUpload(winArm64Blockmap, "desktop/win", "blockmap");
    addFileUpload(linuxX64, "desktop/linux", "desktop");
    addFileUpload(linuxArm64, "desktop/linux", "desktop");
    addFileUpload(macDmg, "desktop/mac", "desktop");
    addFileUpload(macBlockmap, "desktop/mac", "blockmap");
  }
  if (config.publishAndroid && apk && apkBytes) {
    const apkSha = createHash("sha256").update(apkBytes).digest("hex");
    addFileUpload(apk, "android", "apk", apkSha);
  }
  if (shouldPublishWeb && zipBytes && zipKey && zipSha) {
    uploads.push({
      key: zipKey,
      bytes: zipBytes,
      kind: "bundle",
      verifyHash: zipSha,
    });
  }

  const uploadedKeys: string[] = [];
  await mapLimit(uploads, 4, async (upload) => {
    await putObject(
      upload.key,
      upload.bytes,
      releaseContentType(basename(upload.key)),
      ARTIFACT_CACHE,
    );
    uploadedKeys.push(upload.key);
  });

  // 2) Smoke every artifact URL before any latest metadata moves.
  const artifacts = uploads.filter((upload) => upload.kind !== "blockmap");
  let smokeFailed = false;
  await mapLimit(artifacts, 8, async (upload) => {
    const url = releaseUrl(upload.key);
    try {
      const head = await fetchImpl(url, { method: "HEAD" });
      if (!head.ok) {
        smokeFailed = true;
        log(`SMOKE FAIL ${head.status} ${url}`);
        return;
      }
      const published = Number(head.headers.get("content-length"));
      if (
        !head.headers.get("content-encoding") &&
        published !== upload.bytes.length
      ) {
        smokeFailed = true;
        log(
          `SMOKE FAIL ${published} bytes stored, ${upload.bytes.length} uploaded: ${url}`,
        );
        return;
      }
      if (upload.verifyHash) {
        const res = await fetchImpl(url, { cache: "no-store" });
        if (!res.ok) {
          smokeFailed = true;
          log(`SMOKE FAIL ${res.status} ${url}`);
          return;
        }
        const body = Buffer.from(await res.arrayBuffer());
        if (body.length !== upload.bytes.length) {
          smokeFailed = true;
          log(
            `SMOKE FAIL ${body.length} bytes downloaded, ${upload.bytes.length} uploaded: ${url}`,
          );
          return;
        }
        const publishedHash = createHash("sha256").update(body).digest("hex");
        if (publishedHash !== upload.verifyHash) {
          smokeFailed = true;
          log(`SMOKE FAIL sha256 differs from uploaded file: ${url}`);
          return;
        }
        log(`ok ${url} sha256 ${publishedHash}`);
        return;
      }
      log(`ok ${url}`);
    } catch (error) {
      smokeFailed = true;
      log(`SMOKE FAIL ${upload.key}: ${errorMessage(error)}`);
    }
  });
  if (smokeFailed) fail("Release smoke check failed, see errors above.");

  // 3) Prepare Electron feeds when desktop artifacts were published.
  const electronFeeds: ElectronFeed[] = [];
  if (config.publishDesktop) {
    const winInstallers = presentFiles([winX64, winArm64], "desktop", fail);
    const linuxInstallers = presentFiles(
      [linuxX64, linuxArm64],
      "desktop",
      fail,
    );
    const makeFeedBody = (installers: string[], primary: string): Buffer => {
      const entries = installers.map((file) => {
        const bytes = readFileCached(fileCache, file);
        return {
          filename: basename(file),
          size: bytes.length,
          sha512: createHash("sha512").update(bytes).digest("base64"),
        };
      });
      const primaryEntry = entries.find(
        (entry) => entry.filename === basename(primary),
      );
      if (!primaryEntry)
        fail(`Feed primary ${basename(primary)} is not listed.`);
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
    };
    electronFeeds.push(
      {
        key: ELECTRON_FEED_KEYS[0],
        primary: winInstallers[0],
        installers: winInstallers,
        body: makeFeedBody(winInstallers, winInstallers[0]),
      },
      {
        key: ELECTRON_FEED_KEYS[1],
        primary: linuxInstallers[0],
        installers: linuxInstallers,
        body: makeFeedBody(linuxInstallers, linuxInstallers[0]),
      },
      {
        key: ELECTRON_FEED_KEYS[2],
        primary: linuxInstallers[1],
        installers: linuxInstallers,
        body: makeFeedBody(linuxInstallers, linuxInstallers[1]),
      },
    );
    for (const feed of electronFeeds) {
      const wantsArm64 = feed.key.endsWith("-arm64.yml");
      if (feed.primary.includes("arm64") !== wantsArm64) {
        fail(
          `${basename(feed.key)} must point path at the ${wantsArm64 ? "arm64" : "x64"} installer.`,
        );
      }
    }
  }

  // 4) Publish feeds, envelope, then the main manifest. Every step snapshots
  // what it replaces so a later failure restores the previous release.
  let feedsAttempted = false;
  let envelopeAttempted = false;
  let mainAttempted = false;
  const previousFeeds = new Map<string, Buffer | null>();
  let previousEnvelope: Buffer | null = null;

  try {
    if (config.publishDesktop) {
      await mapLimit(electronFeeds, 4, async (feed) => {
        previousFeeds.set(feed.key, await getObject(feed.key));
      });
      feedsAttempted = true;
      for (const feed of electronFeeds) {
        await putObject(
          feed.key,
          feed.body,
          releaseContentType(basename(feed.key)),
          FEED_CACHE,
        );
      }
      let feedSmokeFailed = false;
      await mapLimit(electronFeeds, 4, async (feed) => {
        try {
          const res = await fetchImpl(releaseUrl(feed.key), {
            cache: "no-store",
          });
          if (!res.ok) {
            feedSmokeFailed = true;
            log(`SMOKE FAIL ${res.status} ${releaseUrl(feed.key)}`);
            return;
          }
          const text = await res.text();
          for (const installer of feed.installers) {
            const name = basename(installer);
            if (!text.includes(`url: ${JSON.stringify(name)}`)) {
              feedSmokeFailed = true;
              log(
                `SMOKE FAIL ${basename(feed.key)} does not list ${name}; the updater would 404.`,
              );
            }
          }
          const primary = basename(feed.primary);
          if (!text.includes(`path: ${JSON.stringify(primary)}`)) {
            feedSmokeFailed = true;
            log(
              `SMOKE FAIL ${basename(feed.key)} points path away from ${primary}.`,
            );
          }
        } catch (error) {
          feedSmokeFailed = true;
          log(
            `SMOKE FAIL ${basename(feed.key)} could not be read: ${errorMessage(error)}`,
          );
        }
      });
      if (feedSmokeFailed) {
        fail(
          "Release smoke check failed: Electron feeds rolled back. See errors above.",
        );
      }
    }

    if (
      shouldPublishWeb &&
      envelope &&
      envelopePayload &&
      zipKey &&
      zipSha &&
      zipBytes
    ) {
      previousEnvelope = await getObject(BUNDLE_ENVELOPE_KEY);
      envelopeAttempted = true;
      await putObject(
        BUNDLE_ENVELOPE_KEY,
        Buffer.from(JSON.stringify(envelope, null, 2), "utf8"),
        releaseContentType(basename(BUNDLE_ENVELOPE_KEY)),
        MANIFEST_CACHE,
      );
      let published: unknown;
      try {
        const res = await fetchImpl(releaseUrl(BUNDLE_ENVELOPE_KEY), {
          cache: "no-store",
        });
        if (!res.ok) {
          fail(`SMOKE FAIL ${res.status} ${releaseUrl(BUNDLE_ENVELOPE_KEY)}`);
        }
        published = await res.json();
      } catch (error) {
        if (error instanceof ReleaseError) throw error;
        fail(
          `SMOKE FAIL signed envelope could not be read: ${errorMessage(error)}`,
        );
      }
      if (!isRecord(published) || published.keyId !== envelope.keyId) {
        fail("SMOKE FAIL signed envelope keyId does not match this key.");
      }
      const verifiedPayload = verifyAndroidBundleEnvelope(
        published,
        config.signingPublicKey,
      );
      if (
        verifiedPayload.version !== config.version ||
        verifiedPayload.bundle !== `/releases/${zipKey}` ||
        verifiedPayload.sha256 !== zipSha ||
        verifiedPayload.size !== zipBytes.length ||
        verifiedPayload.minNativeVersionCode !== config.minNativeVersionCode
      ) {
        fail("SMOKE FAIL signed envelope payload does not match this release.");
      }
      log(`ok ${releaseUrl(BUNDLE_ENVELOPE_KEY)} signed by ${envelope.keyId}`);
    }

    mainAttempted = true;
    await putObject(
      MAIN_MANIFEST_KEY,
      Buffer.from(JSON.stringify(manifest, null, 2), "utf8"),
      "application/json",
      MANIFEST_CACHE,
    );
  } catch (error) {
    if (mainAttempted) {
      await restoreObject(
        MAIN_MANIFEST_KEY,
        previousMainBytes,
        "application/json",
        MANIFEST_CACHE,
      );
    }
    if (envelopeAttempted) {
      await restoreObject(
        BUNDLE_ENVELOPE_KEY,
        previousEnvelope,
        "application/json",
        MANIFEST_CACHE,
      );
    }
    if (feedsAttempted) {
      await mapLimit(electronFeeds, 4, async (feed) => {
        await restoreObject(
          feed.key,
          previousFeeds.get(feed.key) ?? null,
          releaseContentType(basename(feed.key)),
          FEED_CACHE,
        );
      });
    }
    throw error;
  }

  // 5) Latest-only retention, best effort. Always keep the active signed
  // envelope and the bundle it references, plus artifacts still referenced by
  // the active manifest (carried-forward APK and desktop builds).
  const prunedKeys: string[] = [];
  try {
    let activePayload: AndroidBundlePayload | null = envelopePayload;
    if (activePayload === null) {
      const activeEnvelopeBytes = await getObject(BUNDLE_ENVELOPE_KEY);
      if (activeEnvelopeBytes !== null) {
        let activeEnvelope: unknown;
        try {
          activeEnvelope = JSON.parse(activeEnvelopeBytes.toString("utf8"));
        } catch {
          throw new Error("active signed envelope is not valid JSON");
        }
        if (
          !isRecord(activeEnvelope) ||
          typeof activeEnvelope.payload !== "string"
        ) {
          throw new Error("active signed envelope has no string payload");
        }
        let payloadJson: unknown;
        try {
          payloadJson = JSON.parse(activeEnvelope.payload);
        } catch {
          throw new Error("active signed envelope payload is not valid JSON");
        }
        activePayload = parseAndroidBundlePayload(payloadJson);
      }
    }
    const keep = retentionKeepKeys({
      manifest,
      envelopePayload: activePayload,
      uploadedKeys,
    });
    const stored = await listKeys();
    for (const key of pastBlockmapKeys(stored)) keep.add(key);
    const stale = stored.filter((key) => !keep.has(key));
    await mapLimit(stale, 4, async (key) => {
      try {
        await deleteObject(key);
        prunedKeys.push(key);
      } catch (error) {
        log(`prune failed for ${key}: ${errorMessage(error)}`);
      }
    });
  } catch (error) {
    log(`prune skipped: ${errorMessage(error)}`);
  }

  log(
    `v${config.version} published and verified; old objects pruned best effort.`,
  );
  return {
    skipped: false,
    manifest,
    ...(envelope ? { envelope } : {}),
    ...(zipKey && zipSha && zipBytes
      ? { zip: { key: zipKey, sha256: zipSha, size: zipBytes.length } }
      : {}),
    publishedKeys: uploadedKeys,
    prunedKeys,
  };
}

function presentFiles(
  files: ReadonlyArray<string | undefined>,
  label: string,
  failFn: (message: string) => never,
): string[] {
  return files.map((file) => {
    if (!file) failFn(`Cannot build ${label} without every listed artifact.`);
    return file;
  });
}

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

if (import.meta.main) {
  try {
    await publishReleases();
  } catch (error) {
    console.error(errorMessage(error));
    process.exit(1);
  }
}
