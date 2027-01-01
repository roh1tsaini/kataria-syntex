/**
 * Publishes a release to the threads-releases R2 bucket: installers, the
 * signed Android web bundle, the update feeds and app/android/latest.json.
 *
 * Runs in .github/workflows/pipeline.yml once the gate and every planned
 * package succeeded. latest.json is the release switch, so it is written last,
 * after every file has been read back from its public address. Anything that
 * fails on the way puts the previous feeds, envelope and manifest back.
 *
 * Objects (served at /releases/<key>):
 *   app/desktop/win/<setup>-x64|-arm64.exe[.blockmap] + latest.yml
 *   app/desktop/linux/<*>-x86_64|-arm64.AppImage      + latest-linux.yml
 *                                                     + latest-linux-arm64.yml
 *   app/desktop/mac/<*>.dmg        (no feed: unsigned, no updater)
 *   app/android/Threads-<nativeVersion>.apk
 *   app/android/bundles/Threads-<version>.zip
 *   app/android/bundles/latest.json   signed envelope
 *   app/android/latest.json           release manifest and switch
 *
 * Env:
 *   CF_ACCOUNT_ID, CF_API_TOKEN: R2 edit token (Workers R2 Storage Edit)
 *   R2_BUCKET, VERSION (two parts), RELEASES_ORIGIN (public host)
 *   DIST_DIR: the downloaded installers, APK and android-meta.json
 *   RENDERER_DIR: the built renderer to zip
 *   PUBLISH_ANDROID: "1" when an APK was built for this release
 *   ONLY_IF_VERSION_CHANGED: "1" on pushes, skips a version already live
 *   UPDATE_SIGNING_PRIVATE_KEY, UPDATE_PUBLIC_KEY: ECDSA P-256, as PEM or
 *     base64 DER (PKCS#8 and SPKI); UPDATE_KEY_ID: the key's id
 */
import { readdirSync, readFileSync } from "node:fs";
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  sign,
  verify,
  type KeyObject,
} from "node:crypto";
import { basename, join, relative, sep } from "node:path";
import { crc32, deflateRawSync } from "node:zlib";
import {
  ANDROID_BUNDLE_MANIFEST_PATH,
  releaseContentType,
  type AndroidBundleEnvelope,
  type AndroidBundlePayload,
  type ReleaseManifest,
} from "@kataria-syntex/shared/releases";
import { compareSemver, semverVersion } from "@kataria-syntex/shared/semver";
import { errorMessage } from "../../../scripts/ci/script-utils";

const MANIFEST_KEY = "app/android/latest.json";
const ENVELOPE_KEY = "app/android/bundles/latest.json";

const FOREVER = "public, max-age=31536000, immutable";
const ONE_MINUTE = "public, max-age=60";

const MAX_ANDROID_VERSION_CODE = 2_100_000_000;

export type FetchImpl = (url: string, init?: RequestInit) => Promise<Response>;

type Env = Record<string, string | undefined>;
type Upload = { key: string; bytes: Buffer };
type Feed = { key: string; lines: string[] };

function required(env: Env, name: string): string {
  const value = (env[name] ?? "").trim();
  if (value === "") throw new Error(`${name} is required to publish releases.`);
  return value;
}

const sha256 = (bytes: Buffer) =>
  createHash("sha256").update(bytes).digest("hex");

const json = (value: unknown) => Buffer.from(JSON.stringify(value, null, 2));

function readJson(text: string, label: string): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error(`${label} is not valid JSON.`);
  }
  if (value === null || typeof value !== "object" || Array.isArray(value))
    throw new Error(`${label} is not a JSON object.`);
  return value as Record<string, unknown>;
}

function androidVersionCode(value: unknown, label: string): number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < 1 ||
    value > MAX_ANDROID_VERSION_CODE
  )
    throw new Error(
      `${label} must be a whole number from 1 to ${MAX_ANDROID_VERSION_CODE}.`,
    );
  return value;
}

/** Every file below a directory, in a fixed order. */
function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((entry) => {
      const path = join(dir, entry.name);
      return entry.isDirectory() ? walk(path) : [path];
    });
}

async function mapLimit<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  const queue = items.values();
  await Promise.all(
    Array.from({ length: limit }, async () => {
      for (const item of queue) await worker(item);
    }),
  );
}

// ── Web bundle ──────────────────────────────────────────────────────────────

/** A standard zip of the renderer. The fixed timestamp keeps the same files the
 *  same bytes on a retry, because a bundle address is cached for a year. */
export function buildWebBundleZip(rendererDir: string): Buffer {
  const files = walk(rendererDir).map((path) => ({
    path,
    name: relative(rendererDir, path).split(sep).join("/"),
  }));
  if (!files.some(({ name }) => name === "index.html"))
    throw new Error(`Renderer ${rendererDir} is missing index.html.`);
  if (!files.some(({ name }) => name.startsWith("assets/")))
    throw new Error(`Renderer ${rendererDir} is missing built assets/.`);

  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const { path, name } of files) {
    const raw = readFileSync(path);
    const packed = deflateRawSync(raw, { level: 9 });
    const nameBytes = Buffer.from(name, "utf8");
    // The 26 bytes both headers share, from "version needed" on.
    const common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0); // version needed
    common.writeUInt16LE(0x0800, 2); // UTF-8 names
    common.writeUInt16LE(8, 4); // deflate
    common.writeUInt16LE(0x0021, 8); // 1980-01-01
    common.writeUInt32LE(crc32(raw), 10);
    common.writeUInt32LE(packed.length, 14);
    common.writeUInt32LE(raw.length, 18);
    common.writeUInt16LE(nameBytes.length, 22);

    const local = Buffer.concat([
      Buffer.from([0x50, 0x4b, 3, 4]),
      common,
      nameBytes,
      packed,
    ]);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(offset, 10);
    centrals.push(
      Buffer.from([0x50, 0x4b, 1, 2, 20, 0]),
      common,
      tail,
      nameBytes,
    );
    locals.push(local);
    offset += local.length;
  }

  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

function loadKey(raw: string, kind: "private" | "public"): KeyObject {
  const label =
    kind === "private" ? "UPDATE_SIGNING_PRIVATE_KEY" : "UPDATE_PUBLIC_KEY";
  const pem = raw.includes("-----BEGIN");
  const der = () => Buffer.from(raw.replace(/\s+/g, ""), "base64");
  let key: KeyObject;
  try {
    if (kind === "private")
      key = createPrivateKey(
        pem
          ? raw.replace(/\\n/g, "\n")
          : { key: der(), format: "der", type: "pkcs8" },
      );
    else
      key = createPublicKey(
        pem
          ? raw.replace(/\\n/g, "\n")
          : { key: der(), format: "der", type: "spki" },
      );
  } catch (error) {
    throw new Error(`${label} is not a valid key (${errorMessage(error)}).`);
  }
  if (!/^(prime256v1|P-256)$/.test(key.asymmetricKeyDetails?.namedCurve ?? ""))
    throw new Error(`${label} must be an ECDSA P-256 key.`);
  return key;
}

/** Signs the payload and proves phones can verify it with the public key they
 *  carry. */
function signPayload(payload: AndroidBundlePayload, env: Env) {
  const keyId = required(env, "UPDATE_KEY_ID");
  if (/\s/.test(keyId))
    throw new Error("UPDATE_KEY_ID must not contain spaces.");
  const text = JSON.stringify(payload);
  const bytes = Buffer.from(text, "utf8");
  const signature = sign("sha256", bytes, {
    key: loadKey(required(env, "UPDATE_SIGNING_PRIVATE_KEY"), "private"),
    dsaEncoding: "der",
  });
  const publicKey = loadKey(required(env, "UPDATE_PUBLIC_KEY"), "public");
  if (
    !verify("sha256", bytes, { key: publicKey, dsaEncoding: "der" }, signature)
  )
    throw new Error(
      "UPDATE_PUBLIC_KEY does not match UPDATE_SIGNING_PRIVATE_KEY; refusing to publish.",
    );
  return {
    schema: 1,
    keyId,
    payload: text,
    signature: signature.toString("base64"),
  } satisfies AndroidBundleEnvelope;
}

// ── Release files ───────────────────────────────────────────────────────────

/** The files a release is made of, found by how their names end. */
function findFiles(dist: string) {
  const files = walk(dist);
  const optional = (folder: string, suffix: string): Upload | undefined => {
    const [file, second] = files.filter((path) => path.endsWith(suffix));
    if (second) throw new Error(`More than one *${suffix} in ${dist}.`);
    return file
      ? { key: `app/${folder}/${basename(file)}`, bytes: readFileSync(file) }
      : undefined;
  };
  const needed = (folder: string, suffix: string): Upload => {
    const upload = optional(folder, suffix);
    if (!upload) throw new Error(`Missing artifact in ${dist}: *${suffix}`);
    return upload;
  };
  return { optional, needed };
}

type ReleaseFiles = ReturnType<typeof findFiles>;

function desktopFiles({ needed, optional }: ReleaseFiles) {
  const win = {
    x64: needed("desktop/win", "-x64.exe"),
    arm64: needed("desktop/win", "-arm64.exe"),
  };
  const linux = {
    x64: needed("desktop/linux", "-x86_64.AppImage"),
    arm64: needed("desktop/linux", "-arm64.AppImage"),
  };
  const mac = needed("desktop/mac", ".dmg");
  const blockmaps = [
    optional("desktop/win", "-x64.exe.blockmap"),
    optional("desktop/win", "-arm64.exe.blockmap"),
    optional("desktop/mac", ".dmg.blockmap"),
  ].filter((upload) => upload !== undefined);
  return { win, linux, mac, blockmaps };
}

/** The APK and its own native version. Android refuses to install a lower
 *  version code over a higher one, so neither may a release. */
function androidRelease(
  { needed }: ReleaseFiles,
  live: ReleaseManifest["android"],
): { apk: Upload; entry: NonNullable<ReleaseManifest["android"]> } {
  const apk = needed("android", ".apk");
  const meta = readJson(
    needed("android", "android-meta.json").bytes.toString("utf8"),
    "android-meta.json",
  );
  const version = typeof meta.version === "string" ? meta.version.trim() : "";
  const versionCode = androidVersionCode(
    meta.versionCode,
    "android-meta.json versionCode",
  );
  if (version === "" || !basename(apk.key).includes(version))
    throw new Error(
      `APK ${basename(apk.key)} does not carry native version "${version}".`,
    );
  if (live?.versionCode !== undefined) {
    if (versionCode < live.versionCode)
      throw new Error(
        `refusing to publish an Android downgrade: versionCode ${live.versionCode} is already live and this APK is ${versionCode}.`,
      );
    if (versionCode === live.versionCode && version !== live.version)
      throw new Error(
        `Android versionCode ${versionCode} is already used by version ${live.version}.`,
      );
  }
  return {
    apk,
    entry: {
      apk: `/releases/${apk.key}`,
      sha256: sha256(apk.bytes),
      size: apk.bytes.length,
      version,
      versionCode,
    },
  };
}

/** One electron-updater feed: both installers, `path` at the one it is for. */
function desktopFeed(
  key: string,
  primary: Upload,
  installers: { x64: Upload; arm64: Upload },
  manifest: ReleaseManifest,
): Feed {
  const sha512 = (bytes: Buffer) =>
    createHash("sha512").update(bytes).digest("base64");
  return {
    key,
    lines: [
      `version: ${JSON.stringify(semverVersion(manifest.version))}`,
      "files:",
      ...[installers.x64, installers.arm64].flatMap((file) => [
        `  - url: ${JSON.stringify(basename(file.key))}`,
        `    sha512: ${sha512(file.bytes)}`,
        `    size: ${file.bytes.length}`,
      ]),
      `path: ${JSON.stringify(basename(primary.key))}`,
      `sha512: ${sha512(primary.bytes)}`,
      `releaseDate: ${JSON.stringify(manifest.releasedAt)}`,
      "",
    ],
  };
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

// ── R2 ──────────────────────────────────────────────────────────────────────

function r2(env: Env, request: FetchImpl, log: (message: string) => void) {
  const objects = `https://api.cloudflare.com/client/v4/accounts/${required(env, "CF_ACCOUNT_ID")}/r2/buckets/${required(env, "R2_BUCKET")}/objects`;
  const headers = { Authorization: `Bearer ${required(env, "CF_API_TOKEN")}` };
  const address = (key: string) => `${objects}/${encodeURIComponent(key)}`;
  const failure = async (what: string, res: Response) =>
    new Error(`R2 ${what} failed: ${res.status} ${await res.text()}`);

  return {
    async put(key: string, bytes: Buffer, cacheControl: string) {
      const res = await request(address(key), {
        method: "PUT",
        headers: {
          ...headers,
          "Content-Type": releaseContentType(key),
          "Cache-Control": cacheControl,
        },
        body: new Uint8Array(bytes),
      });
      if (!res.ok) throw await failure(`PUT ${key}`, res);
      log(`uploaded ${key}`);
    },
    async get(key: string): Promise<Buffer | null> {
      const res = await request(address(key), { headers, cache: "no-store" });
      if (res.status === 404) return null;
      if (!res.ok) throw await failure(`GET ${key}`, res);
      return Buffer.from(await res.arrayBuffer());
    },
    async delete(key: string) {
      const res = await request(address(key), { method: "DELETE", headers });
      if (!res.ok && res.status !== 404)
        throw await failure(`DELETE ${key}`, res);
      log(`deleted ${key}`);
    },
    async list(): Promise<string[]> {
      const keys: string[] = [];
      let cursor = "";
      do {
        const query = new URLSearchParams({ prefix: "app/" });
        if (cursor) query.set("cursor", cursor);
        const res = await request(`${objects}?${query}`, { headers });
        if (!res.ok) throw await failure("list", res);
        const body = (await res.json()) as {
          result?: { key: string }[];
          result_info?: { cursor?: string; is_truncated?: boolean };
        };
        keys.push(...(body.result ?? []).map(({ key }) => key));
        const info = body.result_info;
        cursor = info?.is_truncated ? (info.cursor ?? "") : "";
      } while (cursor);
      return keys;
    },
  };
}

// ── Publishing ──────────────────────────────────────────────────────────────

/** Publishes the release and returns its manifest, or null when this version
 *  is already live. */
export async function publishReleases(options: {
  env: Env;
  cwd: string;
  fetchImpl: FetchImpl;
  now: () => Date;
  log: (message: string) => void;
}): Promise<ReleaseManifest | null> {
  const { env, cwd, fetchImpl, log } = options;
  const version = required(env, "VERSION");
  if (!/^\d+\.\d+$/.test(version))
    throw new Error(`VERSION must have two parts (0.43), got "${version}"`);
  const origin = required(env, "RELEASES_ORIGIN")
    .replace(/^(https?:\/\/)?/, "https://")
    .replace(/\/$/, "");
  const publicUrl = (key: string) => `${origin}/releases/${key}`;
  const bucket = r2(env, fetchImpl, log);

  // A failed read must stop the publish: an unchecked one could move the
  // feeds backwards.
  const liveBytes = await bucket.get(MANIFEST_KEY);
  const live = liveBytes
    ? (readJson(
        liveBytes.toString("utf8"),
        "The live release manifest",
      ) as unknown as ReleaseManifest)
    : null;
  if (live) {
    if (!/^\d+\.\d+$/.test(live.version))
      throw new Error(
        `The live release manifest has an invalid version (${live.version}).`,
      );
    const order = compareSemver(version, live.version);
    if (order < 0)
      throw new Error(
        `refusing to publish a downgrade: v${live.version} is already live and this build is v${version}.`,
      );
    if (order === 0 && env.ONLY_IF_VERSION_CHANGED === "1") {
      log(`v${version} is already published, skipping.`);
      return null;
    }
  }

  // 1) Everything is read, checked and signed before the first write.
  const files = findFiles(required(env, "DIST_DIR"));
  const desktop = desktopFiles(files);
  const android =
    env.PUBLISH_ANDROID === "1" ? androidRelease(files, live?.android) : null;
  const releasedAt = options.now().toISOString();
  const bundleKey = `app/android/bundles/Threads-${version}.zip`;
  // A bundle is immutable, so a manual run at the live version keeps the one
  // phones may already have.
  let bundle: (Upload & { envelope: AndroidBundleEnvelope }) | null = null;
  if (live?.version !== version) {
    const bytes = buildWebBundleZip(required(env, "RENDERER_DIR"));
    const { minNativeVersionCode } = readJson(
      readFileSync(join(cwd, "package.json"), "utf8"),
      "package.json",
    );
    const payload: AndroidBundlePayload = {
      schema: 1,
      version,
      releasedAt,
      bundle: `/releases/${bundleKey}`,
      sha256: sha256(bytes),
      size: bytes.length,
      minNativeVersionCode: androidVersionCode(
        minNativeVersionCode,
        "package.json minNativeVersionCode",
      ),
    };
    bundle = { key: bundleKey, bytes, envelope: signPayload(payload, env) };
  }

  const androidEntry = android?.entry ?? live?.android;
  const path = (upload: Upload) => `/releases/${upload.key}`;
  const { win, linux, mac } = desktop;
  const manifest: ReleaseManifest = {
    version,
    releasedAt,
    web: { manifest: ANDROID_BUNDLE_MANIFEST_PATH },
    ...(androidEntry ? { android: androidEntry } : {}),
    desktop: {
      win: { x64: path(win.x64), arm64: path(win.arm64) },
      mac: path(mac),
      linux: { x64: path(linux.x64), arm64: path(linux.arm64) },
    },
  };

  // 2) Upload the versioned files, then read each back from its public
  // address. Phones check a hash, so the APK and the bundle are hashed here.
  const installers = [win.x64, win.arm64, linux.x64, linux.arm64, mac];
  const hashed = [android?.apk, bundle].filter((upload) => !!upload);
  const uploads = [...installers, ...desktop.blockmaps, ...hashed];
  await mapLimit(uploads, 4, ({ key, bytes }) =>
    bucket.put(key, bytes, FOREVER),
  );

  const problems: string[] = [];
  const check = async (key: string, probe: () => Promise<string | null>) => {
    const problem = await probe().catch(errorMessage);
    if (problem) problems.push(`${publicUrl(key)}: ${problem}`);
    else log(`ok ${publicUrl(key)}`);
  };
  const stopOnProblems = () => {
    if (problems.length > 0)
      throw new Error(`Release smoke check failed:\n${problems.join("\n")}`);
  };
  const readPublic = async (key: string, init: RequestInit) => {
    const res = await fetchImpl(publicUrl(key), init);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res;
  };
  await mapLimit(installers, 8, ({ key, bytes }) =>
    check(key, async () => {
      const { headers } = await readPublic(key, { method: "HEAD" });
      const stored = Number(headers.get("content-length"));
      return headers.get("content-encoding") || stored === bytes.length
        ? null
        : `${stored} bytes stored, ${bytes.length} uploaded`;
    }),
  );
  await mapLimit(hashed, 2, ({ key, bytes }) =>
    check(key, async () => {
      const res = await readPublic(key, { cache: "no-store" });
      const stored = Buffer.from(await res.arrayBuffer());
      return stored.equals(bytes) ? null : "differs from the uploaded file";
    }),
  );
  stopOnProblems();

  // 3) Switch the feeds, the envelope and last the manifest. Each replacement
  // first records how to put the previous object back.
  const undo: (() => Promise<void>)[] = [];
  const replace = async (key: string, bytes: Buffer) => {
    const previous = await bucket.get(key);
    undo.unshift(() =>
      previous ? bucket.put(key, previous, ONE_MINUTE) : bucket.delete(key),
    );
    await bucket.put(key, bytes, ONE_MINUTE);
  };
  const feeds = [
    desktopFeed("app/desktop/win/latest.yml", win.x64, win, manifest),
    desktopFeed(
      "app/desktop/linux/latest-linux.yml",
      linux.x64,
      linux,
      manifest,
    ),
    desktopFeed(
      "app/desktop/linux/latest-linux-arm64.yml",
      linux.arm64,
      linux,
      manifest,
    ),
  ];
  try {
    for (const { key, lines } of feeds)
      await replace(key, Buffer.from(lines.join("\n")));
    await mapLimit(feeds, 3, ({ key, lines }) =>
      check(key, async () => {
        const res = await readPublic(key, { cache: "no-store" });
        const stored = (await res.text()).split("\n");
        // The names decide what an updater downloads.
        const missing = lines.filter(
          (line) => /^(  - url|path):/.test(line) && !stored.includes(line),
        );
        return missing.length > 0
          ? `does not list ${missing.join(", ")}`
          : null;
      }),
    );
    stopOnProblems();
    if (bundle) {
      const { envelope } = bundle;
      await replace(ENVELOPE_KEY, json(envelope));
      await check(ENVELOPE_KEY, async () => {
        const res = await readPublic(ENVELOPE_KEY, { cache: "no-store" });
        const stored = (await res.json()) as Partial<AndroidBundleEnvelope>;
        return stored.keyId === envelope.keyId &&
          stored.payload === envelope.payload &&
          stored.signature === envelope.signature
          ? null
          : "is not the envelope of this release";
      });
    }
    stopOnProblems();
    await replace(MANIFEST_KEY, json(manifest));
  } catch (error) {
    for (const restore of undo)
      await restore().catch((failure: unknown) =>
        log(`rollback failed: ${errorMessage(failure)}`),
      );
    throw error;
  }

  // 4) The release is live. Older files go, and a failure here is only logged.
  try {
    const stored = await bucket.list();
    const keep = new Set([
      ...uploads.map(({ key }) => key),
      ...feeds.map(({ key }) => key),
      ...pastBlockmapKeys(stored),
      bundleKey,
      ENVELOPE_KEY,
      MANIFEST_KEY,
      androidEntry?.apk?.replace("/releases/", "") ?? "",
    ]);
    await mapLimit(
      stored.filter((key) => !keep.has(key)),
      4,
      (key) =>
        bucket.delete(key).catch((error: unknown) => log(errorMessage(error))),
    );
  } catch (error) {
    log(`prune skipped: ${errorMessage(error)}`);
  }
  log(`v${version} published and verified.`);
  return manifest;
}

if (import.meta.main) {
  try {
    await publishReleases({
      env: process.env,
      cwd: process.cwd(),
      fetchImpl: fetch,
      now: () => new Date(),
      log: console.log,
    });
  } catch (error) {
    console.error(errorMessage(error));
    process.exit(1);
  }
}
