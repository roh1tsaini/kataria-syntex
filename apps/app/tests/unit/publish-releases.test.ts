import { afterEach, describe, expect, test } from "bun:test";
import {
  createHash,
  generateKeyPairSync,
  verify as cryptoVerify,
} from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateRawSync } from "node:zlib";
import {
  ANDROID_BUNDLE_MANIFEST_PATH,
  type AndroidBundleEnvelope,
  type AndroidBundlePayload,
  type ReleaseManifest,
} from "@kataria-syntex/shared/releases";
import {
  buildWebBundleZip,
  parseReleaseManifest,
  publishReleases,
  pastBlockmapKeys,
  retentionKeepKeys,
  verifyAndroidBundleEnvelope,
  type FetchImpl,
} from "../../scripts/publish-releases";

const ACCOUNT = "acc";
const BUCKET = "threads-releases";
const ORIGIN = "https://releases.example.invalid";
const OBJECTS_URL = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/r2/buckets/${BUCKET}/objects`;

const { privateKey, publicKey } = generateKeyPairSync("ec", {
  namedCurve: "prime256v1",
});
const PRIVATE_PEM = privateKey
  .export({ type: "pkcs8", format: "pem" })
  .toString();
const PUBLIC_PEM = publicKey.export({ type: "spki", format: "pem" }).toString();

type Stored = {
  bytes: Buffer;
  contentType: string;
  cacheControl: string;
};

class FakeCloud {
  readonly store = new Map<string, Stored>();
  readonly requests: string[] = [];
  readonly failPut = new Set<string>();
  readonly tamperPublicGet = new Set<string>();

  fetch: FetchImpl = async (url, init = {}) => {
    const parsed = new URL(url);
    const method = (init.method ?? "GET").toUpperCase();
    if (parsed.origin === "https://api.cloudflare.com") {
      if (parsed.pathname === new URL(OBJECTS_URL).pathname) {
        this.requests.push("LIST r2");
        const prefix = parsed.searchParams.get("prefix") ?? "";
        const result = [...this.store.keys()]
          .filter((key) => key.startsWith(prefix))
          .sort()
          .map((key) => ({ key }));
        return Response.json({
          result,
          result_info: { is_truncated: false },
        });
      }
      const prefix = `${new URL(OBJECTS_URL).pathname}/`;
      if (parsed.pathname.startsWith(prefix)) {
        const key = decodeURIComponent(parsed.pathname.slice(prefix.length));
        this.requests.push(`${method} r2:${key}`);
        if (method === "PUT") {
          if (this.failPut.has(key)) {
            return new Response("injected failure", { status: 500 });
          }
          const headers = new Headers(init.headers);
          const body = init.body;
          if (!(body instanceof Uint8Array)) {
            return new Response("unexpected body", { status: 400 });
          }
          this.store.set(key, {
            bytes: Buffer.from(body),
            contentType: headers.get("content-type") ?? "",
            cacheControl: headers.get("cache-control") ?? "",
          });
          return new Response(null, { status: 200 });
        }
        if (method === "GET") {
          const item = this.store.get(key);
          if (!item) return new Response("missing", { status: 404 });
          return new Response(new Uint8Array(item.bytes), {
            status: 200,
            headers: {
              "content-type": item.contentType,
              "content-length": String(item.bytes.length),
            },
          });
        }
        if (method === "DELETE") {
          this.store.delete(key);
          return new Response(null, { status: 204 });
        }
      }
      return new Response("unexpected R2 request", { status: 404 });
    }
    if (parsed.origin === ORIGIN) {
      const key = decodeURIComponent(
        parsed.pathname.slice("/releases/".length),
      );
      this.requests.push(`${method} public:${key}`);
      const item = this.store.get(key);
      if (!item) return new Response("missing", { status: 404 });
      const headers = new Headers({
        "content-type": item.contentType,
        "content-length": String(item.bytes.length),
      });
      if (method === "HEAD") {
        return new Response(null, { status: 200, headers });
      }
      const bytes = this.tamperPublicGet.has(key)
        ? Buffer.concat([item.bytes, Buffer.from("tampered")])
        : item.bytes;
      return new Response(new Uint8Array(bytes), { status: 200, headers });
    }
    return new Response("unexpected host", { status: 404 });
  };
}

type FixtureOptions = {
  version?: string;
  minAppVersion?: string;
  minNativeVersionCode?: number;
  desktop?: boolean;
  android?: { version: string; versionCode: number } | false;
};

function fixture(options: FixtureOptions = {}) {
  const version = options.version ?? "0.71";
  const root = mkdtempSync(join(tmpdir(), "publish-releases-"));
  const dist = join(root, "dist");
  const renderer = join(root, "renderer");
  mkdirSync(join(renderer, "assets"), { recursive: true });
  writeFileSync(
    join(root, "package.json"),
    JSON.stringify({
      name: "fixture",
      version,
      minAppVersion: options.minAppVersion ?? "0.71",
      minNativeVersionCode: options.minNativeVersionCode ?? 11000000,
    }),
  );
  writeFileSync(
    join(renderer, "index.html"),
    "<!doctype html><html><body><div id=root></div></body></html>",
  );
  writeFileSync(
    join(renderer, "assets", "app.js"),
    `console.log(${JSON.stringify(version)});`,
  );
  writeFileSync(join(renderer, "assets", "app.css"), "body{margin:0}");
  mkdirSync(dist, { recursive: true });
  if (options.desktop !== false) {
    for (const [name, body] of [
      [`Threads-${version}-x64.exe`, `win-x64-${version}`],
      [`Threads-${version}-arm64.exe`, `win-arm64-${version}`],
      [`Threads-${version}-x64.exe.blockmap`, `win-x64-blockmap-${version}`],
      [`Threads-${version}-x86_64.AppImage`, `linux-x64-${version}`],
      [`Threads-${version}-arm64.AppImage`, `linux-arm64-${version}`],
      [`Threads-${version}.dmg`, `mac-${version}`],
    ]) {
      writeFileSync(join(dist, name), body);
    }
  }
  if (options.android !== false) {
    const android = options.android ?? {
      version: "0.11.0",
      versionCode: 11000000,
    };
    writeFileSync(
      join(dist, `Threads-${android.version}.apk`),
      `apk-${android.version}-${android.versionCode}`,
    );
    writeFileSync(join(dist, "android-meta.json"), JSON.stringify(android));
  }
  return { root, dist, renderer };
}

function envFor(
  fixturePaths: { root: string; dist: string; renderer: string },
  overrides: Record<string, string> = {},
): Record<string, string> {
  return {
    CF_ACCOUNT_ID: ACCOUNT,
    CF_API_TOKEN: "token",
    R2_BUCKET: BUCKET,
    VERSION: "0.71",
    DIST_DIR: fixturePaths.dist,
    RENDERER_DIR: fixturePaths.renderer,
    RELEASES_ORIGIN: ORIGIN,
    PUBLISH_DESKTOP: "1",
    PUBLISH_ANDROID: "0",
    UPDATE_SIGNING_PRIVATE_KEY: PRIVATE_PEM,
    UPDATE_KEY_ID: "test-key-1",
    UPDATE_PUBLIC_KEY: PUBLIC_PEM,
    ...overrides,
  };
}

function seedPrevious(
  cloud: FakeCloud,
  manifest: ReleaseManifest,
  options: { envelope?: string; feedBody?: string } = {},
): void {
  const put = (
    key: string,
    bytes: string | Buffer,
    contentType = "application/json",
  ) => {
    cloud.store.set(key, {
      bytes: Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes),
      contentType,
      cacheControl: "public, max-age=60",
    });
  };
  put("app/android/latest.json", JSON.stringify(manifest, null, 2));
  put(
    "app/android/bundles/latest.json",
    options.envelope ?? "previous-envelope-bytes",
  );
  put(
    "app/android/bundles/Threads-0.70.zip",
    "previous-bundle",
    "application/zip",
  );
  put(
    "app/android/bundles/Threads-0.10.zip",
    "stale-bundle",
    "application/zip",
  );
  put(
    "app/android/Threads-0.10.0.apk",
    "old-apk",
    "application/vnd.android.package-archive",
  );
  for (const path of [
    "app/desktop/win/Threads-0.70-x64.exe",
    "app/desktop/win/Threads-0.70-arm64.exe",
    "app/desktop/win/Threads-0.70-x64.exe.blockmap",
    "app/desktop/linux/Threads-0.70-x86_64.AppImage",
    "app/desktop/linux/Threads-0.70-arm64.AppImage",
    "app/desktop/mac/Threads-0.70.dmg",
  ]) {
    put(path, "old-desktop");
  }
  const feed = options.feedBody ?? "previous-feed";
  for (const key of [
    "app/desktop/win/latest.yml",
    "app/desktop/linux/latest-linux.yml",
    "app/desktop/linux/latest-linux-arm64.yml",
  ]) {
    put(key, feed, "application/yaml");
  }
}

const PREVIOUS_MANIFEST: ReleaseManifest = {
  version: "0.70",
  releasedAt: "2026-01-01T00:00:00.000Z",
  web: { manifest: ANDROID_BUNDLE_MANIFEST_PATH },
  android: {
    apk: "/releases/app/android/Threads-0.10.0.apk",
    sha256: "a".repeat(64),
    size: 6,
    version: "0.10.0",
    versionCode: 10000000,
  },
  desktop: {
    win: {
      x64: "/releases/app/desktop/win/Threads-0.70-x64.exe",
      arm64: "/releases/app/desktop/win/Threads-0.70-arm64.exe",
    },
    mac: "/releases/app/desktop/mac/Threads-0.70.dmg",
    linux: {
      x64: "/releases/app/desktop/linux/Threads-0.70-x86_64.AppImage",
      arm64: "/releases/app/desktop/linux/Threads-0.70-arm64.AppImage",
    },
  },
};

function readZip(bytes: Buffer): Map<string, Buffer> {
  let eocd = -1;
  for (let i = bytes.length - 22; i >= 0; i -= 1) {
    if (bytes.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("missing EOCD");
  const count = bytes.readUInt16LE(eocd + 10);
  const cdSize = bytes.readUInt32LE(eocd + 12);
  const cdOffset = bytes.readUInt32LE(eocd + 16);
  const entries = new Map<string, Buffer>();
  let offset = cdOffset;
  const cdEnd = cdOffset + cdSize;
  for (let index = 0; index < count; index += 1) {
    if (bytes.readUInt32LE(offset) !== 0x02014b50) {
      throw new Error("bad central directory header");
    }
    const method = bytes.readUInt16LE(offset + 10);
    const compressedSize = bytes.readUInt32LE(offset + 20);
    const nameLength = bytes.readUInt16LE(offset + 28);
    const extraLength = bytes.readUInt16LE(offset + 30);
    const commentLength = bytes.readUInt16LE(offset + 32);
    const localOffset = bytes.readUInt32LE(offset + 42);
    const name = bytes
      .subarray(offset + 46, offset + 46 + nameLength)
      .toString("utf8");
    const localNameLength = bytes.readUInt16LE(localOffset + 26);
    const localExtraLength = bytes.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const data = bytes.subarray(dataStart, dataStart + compressedSize);
    entries.set(name, method === 8 ? inflateRawSync(data) : Buffer.from(data));
    offset += 46 + nameLength + extraLength + commentLength;
    if (offset > cdEnd) throw new Error("central directory overrun");
  }
  return entries;
}

const fixtures: string[] = [];
function trackedFixture(options: FixtureOptions = {}) {
  const paths = fixture(options);
  fixtures.push(paths.root);
  return paths;
}

afterEach(() => {
  for (const root of fixtures.splice(0))
    rmSync(root, { recursive: true, force: true });
});

describe("web-only release publication", () => {
  test("publishes a signed web bundle and desktop without an APK", async () => {
    const paths = trackedFixture({ android: false });
    const cloud = new FakeCloud();
    seedPrevious(cloud, PREVIOUS_MANIFEST);
    const result = await publishReleases({
      env: envFor(paths),
      cwd: paths.root,
      fetchImpl: cloud.fetch,
      now: () => new Date("2026-02-02T03:04:05.000Z"),
      log: () => {},
    });
    expect(result.skipped).toBe(false);
    if (!result.manifest) throw new Error("publisher returned no manifest");
    const manifest = parseReleaseManifest(
      JSON.parse(
        cloud.store.get("app/android/latest.json")?.bytes.toString("utf8") ??
          "",
      ),
    );
    expect(manifest).toEqual(result.manifest);
    expect(manifest.version).toBe("0.71");
    expect(manifest.web).toEqual({ manifest: ANDROID_BUNDLE_MANIFEST_PATH });
    expect(manifest.android).toEqual(PREVIOUS_MANIFEST.android);
    expect(manifest.desktop?.win?.x64).toBe(
      "/releases/app/desktop/win/Threads-0.71-x64.exe",
    );

    const zipKey = "app/android/bundles/Threads-0.71.zip";
    const storedZip = cloud.store.get(zipKey);
    expect(storedZip).toBeDefined();
    expect(storedZip?.contentType).toBe("application/zip");
    expect(storedZip?.cacheControl).toContain("immutable");
    const zipEntries = readZip(storedZip?.bytes ?? Buffer.alloc(0));
    expect(zipEntries.get("index.html")?.toString("utf8")).toContain("id=root");
    expect(zipEntries.get("assets/app.js")?.toString("utf8")).toContain("0.71");
    expect([...zipEntries.keys()].sort()).toEqual([
      "assets/app.css",
      "assets/app.js",
      "index.html",
    ]);

    const envelopeText =
      cloud.store
        .get("app/android/bundles/latest.json")
        ?.bytes.toString("utf8") ?? "";
    const envelope = JSON.parse(envelopeText) as AndroidBundleEnvelope;
    expect(envelope.schema).toBe(1);
    expect(envelope.keyId).toBe("test-key-1");
    expect(envelope.signature).toMatch(/^[A-Za-z0-9+/]+=*$/);
    expect(
      cryptoVerify(
        "sha256",
        Buffer.from(envelope.payload, "utf8"),
        { key: publicKey, dsaEncoding: "der" },
        Buffer.from(envelope.signature, "base64"),
      ),
    ).toBe(true);
    const payload = verifyAndroidBundleEnvelope(envelope, PUBLIC_PEM);
    expect(payload).toEqual({
      schema: 1,
      version: "0.71",
      releasedAt: "2026-02-02T03:04:05.000Z",
      bundle: "/releases/app/android/bundles/Threads-0.71.zip",
      sha256: createHash("sha256")
        .update(storedZip?.bytes ?? Buffer.alloc(0))
        .digest("hex"),
      size: storedZip?.bytes.length ?? 0,
      minNativeVersionCode: 11000000,
    } satisfies AndroidBundlePayload);

    // Carried-forward native APK and active metadata stay; stale objects go.
    expect(cloud.store.has("app/android/Threads-0.10.0.apk")).toBe(true);
    expect(cloud.store.has("app/android/bundles/latest.json")).toBe(true);
    expect(cloud.store.has(zipKey)).toBe(true);
    expect(cloud.store.has("app/android/bundles/Threads-0.70.zip")).toBe(false);
    expect(cloud.store.has("app/android/bundles/Threads-0.10.zip")).toBe(false);
    expect(cloud.store.has("app/desktop/win/Threads-0.70-x64.exe")).toBe(false);
    expect(cloud.store.has("app/desktop/win/Threads-0.71-x64.exe")).toBe(true);
  });

  test("a first web-only release omits empty platform metadata", async () => {
    const paths = trackedFixture({ android: false });
    const cloud = new FakeCloud();
    const result = await publishReleases({
      env: envFor(paths),
      cwd: paths.root,
      fetchImpl: cloud.fetch,
      log: () => {},
    });
    expect(result.skipped).toBe(false);
    expect(Object.hasOwn(result.manifest ?? {}, "android")).toBe(false);
    expect(result.manifest?.web).toEqual({
      manifest: ANDROID_BUNDLE_MANIFEST_PATH,
    });
    expect(result.manifest?.desktop?.win?.x64).toContain(
      "Threads-0.71-x64.exe",
    );
  });
});

describe("native Android release publication", () => {
  test("publishes an APK with its independent native version and versionCode", async () => {
    const paths = trackedFixture({
      android: { version: "0.11.0", versionCode: 11000000 },
    });
    const cloud = new FakeCloud();
    seedPrevious(cloud, PREVIOUS_MANIFEST);
    const result = await publishReleases({
      env: envFor(paths, { PUBLISH_ANDROID: "1" }),
      cwd: paths.root,
      fetchImpl: cloud.fetch,
      now: () => new Date("2026-02-02T03:04:05.000Z"),
      log: () => {},
    });
    const manifest = result.manifest;
    expect(manifest?.version).toBe("0.71");
    expect(manifest?.android?.apk).toBe(
      "/releases/app/android/Threads-0.11.0.apk",
    );
    expect(manifest?.android?.version).toBe("0.11.0");
    expect(manifest?.android?.versionCode).toBe(11000000);
    expect(manifest?.android?.sha256).toBe(
      createHash("sha256").update("apk-0.11.0-11000000").digest("hex"),
    );
    expect(manifest?.android?.size).toBe("apk-0.11.0-11000000".length);
    expect(cloud.store.has("app/android/Threads-0.11.0.apk")).toBe(true);
    expect(cloud.store.has("app/android/Threads-0.10.0.apk")).toBe(false);
    const payload = verifyAndroidBundleEnvelope(result.envelope, PUBLIC_PEM);
    expect(payload.minNativeVersionCode).toBe(11000000);
    expect(payload.version).toBe("0.71");
  });

  test("refuses an app downgrade before writing to R2", async () => {
    const paths = trackedFixture({ android: false });
    const cloud = new FakeCloud();
    seedPrevious(cloud, { ...PREVIOUS_MANIFEST, version: "0.72" });
    await expect(
      publishReleases({
        env: envFor(paths, { VERSION: "0.71" }),
        cwd: paths.root,
        fetchImpl: cloud.fetch,
        log: () => {},
      }),
    ).rejects.toThrow("refusing to publish a downgrade");
    expect(cloud.requests.some((entry) => entry.startsWith("PUT"))).toBe(false);
  });

  test("refuses an Android versionCode downgrade before writing to R2", async () => {
    const paths = trackedFixture({
      android: { version: "0.11.0", versionCode: 11000000 },
    });
    const cloud = new FakeCloud();
    seedPrevious(cloud, {
      ...PREVIOUS_MANIFEST,
      android: {
        ...PREVIOUS_MANIFEST.android,
        version: "0.12.0",
        versionCode: 12000000,
      },
    });
    await expect(
      publishReleases({
        env: envFor(paths, { PUBLISH_ANDROID: "1" }),
        cwd: paths.root,
        fetchImpl: cloud.fetch,
        log: () => {},
      }),
    ).rejects.toThrow("refusing to publish an Android downgrade");
    expect(cloud.requests.some((entry) => entry.startsWith("PUT"))).toBe(false);
  });

  test("skips an unchanged version on a push when asked", async () => {
    const paths = trackedFixture({ android: false });
    const cloud = new FakeCloud();
    seedPrevious(cloud, { ...PREVIOUS_MANIFEST, version: "0.71" });
    const result = await publishReleases({
      env: envFor(paths, { ONLY_IF_VERSION_CHANGED: "1" }),
      cwd: paths.root,
      fetchImpl: cloud.fetch,
      log: () => {},
    });
    expect(result.skipped).toBe(true);
    expect(cloud.requests.some((entry) => entry.startsWith("PUT"))).toBe(false);
  });
});

describe("failure preservation and retention", () => {
  test("a failed manifest activation restores feeds and the signed envelope", async () => {
    const paths = trackedFixture({ android: false });
    const cloud = new FakeCloud();
    seedPrevious(cloud, PREVIOUS_MANIFEST);
    cloud.failPut.add("app/android/latest.json");
    await expect(
      publishReleases({
        env: envFor(paths),
        cwd: paths.root,
        fetchImpl: cloud.fetch,
        log: () => {},
      }),
    ).rejects.toThrow("R2 PUT app/android/latest.json failed");
    expect(
      cloud.store.get("app/android/latest.json")?.bytes.toString("utf8"),
    ).toBe(JSON.stringify(PREVIOUS_MANIFEST, null, 2));
    expect(
      cloud.store
        .get("app/android/bundles/latest.json")
        ?.bytes.toString("utf8"),
    ).toBe("previous-envelope-bytes");
    for (const key of [
      "app/desktop/win/latest.yml",
      "app/desktop/linux/latest-linux.yml",
      "app/desktop/linux/latest-linux-arm64.yml",
    ]) {
      expect(cloud.store.get(key)?.bytes.toString("utf8")).toBe(
        "previous-feed",
      );
    }
    // Pruning only runs after activation, so the previous artifacts remain.
    expect(cloud.store.has("app/android/bundles/Threads-0.70.zip")).toBe(true);
    expect(cloud.store.has("app/android/Threads-0.10.0.apk")).toBe(true);
  });

  test("a tampered published bundle fails before metadata activation", async () => {
    const paths = trackedFixture({ android: false });
    const cloud = new FakeCloud();
    seedPrevious(cloud, PREVIOUS_MANIFEST);
    cloud.tamperPublicGet.add("app/android/bundles/Threads-0.71.zip");
    await expect(
      publishReleases({
        env: envFor(paths),
        cwd: paths.root,
        fetchImpl: cloud.fetch,
        log: () => {},
      }),
    ).rejects.toThrow("Release smoke check failed");
    expect(
      cloud.store.get("app/android/latest.json")?.bytes.toString("utf8"),
    ).toBe(JSON.stringify(PREVIOUS_MANIFEST, null, 2));
    expect(
      cloud.store
        .get("app/android/bundles/latest.json")
        ?.bytes.toString("utf8"),
    ).toBe("previous-envelope-bytes");
    expect(
      cloud.store.get("app/desktop/win/latest.yml")?.bytes.toString("utf8"),
    ).toBe("previous-feed");
    expect(
      cloud.requests.some((entry) =>
        entry.startsWith("PUT r2:app/android/latest.json"),
      ),
    ).toBe(false);
  });

  test("retention keeps the active signed envelope and referenced bundle", () => {
    const manifest: ReleaseManifest = {
      version: "0.71",
      releasedAt: "2026-02-02T03:04:05.000Z",
      web: { manifest: ANDROID_BUNDLE_MANIFEST_PATH },
      android: {
        apk: "/releases/app/android/Threads-0.11.0.apk",
        sha256: "b".repeat(64),
        size: 3,
        version: "0.11.0",
        versionCode: 11000000,
      },
    };
    const keep = retentionKeepKeys({
      manifest,
      envelopePayload: {
        schema: 1,
        version: "0.71",
        releasedAt: "2026-02-02T03:04:05.000Z",
        bundle: "/releases/app/android/bundles/Threads-0.71.zip",
        sha256: "c".repeat(64),
        size: 10,
        minNativeVersionCode: 11000000,
      },
      uploadedKeys: [],
    });
    expect(keep.has("app/android/latest.json")).toBe(true);
    expect(keep.has("app/android/bundles/latest.json")).toBe(true);
    expect(keep.has("app/android/bundles/Threads-0.71.zip")).toBe(true);
    expect(keep.has("app/android/Threads-0.11.0.apk")).toBe(true);
    expect(keep.has("app/android/bundles/Threads-0.70.zip")).toBe(false);
  });
});

describe("manifest and bundle schema validation", () => {
  test("rejects malformed release manifests", () => {
    expect(() =>
      parseReleaseManifest({
        version: "1.0.0",
        releasedAt: "2026-01-01T00:00:00.000Z",
      }),
    ).toThrow("invalid version");
    expect(() =>
      parseReleaseManifest({ version: "0.71", releasedAt: "not-a-date" }),
    ).toThrow("releasedAt");
  });

  test("the zip writer is deterministic for identical renderer bytes", () => {
    const paths = trackedFixture({ desktop: false, android: false });
    const first = buildWebBundleZip(paths.renderer);
    const second = buildWebBundleZip(paths.renderer);
    expect(first.entries).toEqual([
      "assets/app.css",
      "assets/app.js",
      "index.html",
    ]);
    expect(first.bytes.equals(second.bytes)).toBe(true);
    expect(readZip(first.bytes).get("index.html")?.toString("utf8")).toContain(
      "<div id=root>",
    );
  });

  test("rejects a public key that does not match the signing key", async () => {
    const paths = trackedFixture({ desktop: false, android: false });
    const cloud = new FakeCloud();
    const other = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    await expect(
      publishReleases({
        env: envFor(paths, {
          PUBLISH_DESKTOP: "0",
          UPDATE_PUBLIC_KEY: other.publicKey
            .export({ type: "spki", format: "pem" })
            .toString(),
        }),
        cwd: paths.root,
        fetchImpl: cloud.fetch,
        log: () => {},
      }),
    ).rejects.toThrow("does not match UPDATE_SIGNING_PRIVATE_KEY");
    expect(cloud.requests.some((entry) => entry.startsWith("PUT"))).toBe(false);
  });

  test("supports base64 DER signing key material", async () => {
    const paths = trackedFixture({ desktop: false, android: false });
    const cloud = new FakeCloud();
    const privateDer = privateKey
      .export({ type: "pkcs8", format: "der" })
      .toString("base64");
    const publicDer = publicKey
      .export({ type: "spki", format: "der" })
      .toString("base64");
    const result = await publishReleases({
      env: envFor(paths, {
        PUBLISH_DESKTOP: "0",
        UPDATE_SIGNING_PRIVATE_KEY: privateDer,
        UPDATE_PUBLIC_KEY: publicDer,
      }),
      cwd: paths.root,
      fetchImpl: cloud.fetch,
      log: () => {},
    });
    expect(result.envelope?.schema).toBe(1);
    expect(
      verifyAndroidBundleEnvelope(result.envelope, publicDer).version,
    ).toBe("0.71");
  });

  test("refuses a renderer without index.html or assets", async () => {
    const paths = trackedFixture({ desktop: false, android: false });
    rmSync(join(paths.renderer, "index.html"));
    const cloud = new FakeCloud();
    await expect(
      publishReleases({
        env: envFor(paths, { PUBLISH_DESKTOP: "0" }),
        cwd: paths.root,
        fetchImpl: cloud.fetch,
        log: () => {},
      }),
    ).rejects.toThrow("missing index.html");
    expect(cloud.requests.some((entry) => entry.startsWith("PUT"))).toBe(false);
  });
});

test("past Windows block maps stay for partial updates, newest 60 versions", () => {
  const map = (version: string, arch = "x64") =>
    `app/desktop/win/Threads-Setup-${version}-${arch}.exe.blockmap`;
  expect(
    pastBlockmapKeys([
      map("2.4"),
      map("2.4", "arm64"),
      "app/desktop/win/Threads-Setup-2.3-x64.exe",
      "app/desktop/mac/Threads-2.3-arm64.dmg.blockmap",
    ]),
  ).toEqual([map("2.4"), map("2.4", "arm64")]);
  // Version order, not text order: 2.10 is newer than 2.9.
  const many = Array.from({ length: 62 }, (_, index) => map(`2.${index}`));
  const kept = pastBlockmapKeys(many);
  expect(kept).toHaveLength(60);
  expect(kept).toContain(map("2.10"));
  expect(kept).not.toContain(map("2.1"));
});
