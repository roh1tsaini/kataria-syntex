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
import { YAML } from "bun";
import {
  ANDROID_BUNDLE_MANIFEST_PATH,
  type AndroidBundleEnvelope,
  type AndroidBundlePayload,
  type ReleaseManifest,
} from "@kataria-syntex/shared/releases";
import {
  buildWebBundleZip,
  pastBlockmapKeys,
  publishReleases,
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

const APK_11 = { version: "0.11.0", versionCode: 11000000 };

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

/** Publishes the fixture over whatever the bucket holds. */
function publish(
  cloud: FakeCloud,
  options: FixtureOptions = {},
  env: Record<string, string> = {},
) {
  const paths = trackedFixture({ android: false, ...options });
  return publishReleases({
    env: envFor(paths, {
      PUBLISH_ANDROID: options.android ? "1" : "0",
      ...env,
    }),
    cwd: paths.root,
    fetchImpl: cloud.fetch,
    now: () => new Date("2026-02-02T03:04:05.000Z"),
    log: () => {},
  });
}

const wrote = (cloud: FakeCloud) =>
  cloud.requests.some((entry) => entry.startsWith("PUT"));
const text = (cloud: FakeCloud, key: string) =>
  cloud.store.get(key)?.bytes.toString("utf8") ?? "";
const storedEnvelope = (cloud: FakeCloud) =>
  JSON.parse(
    text(cloud, "app/android/bundles/latest.json"),
  ) as AndroidBundleEnvelope;

describe("a published release", () => {
  test("carries a signed web bundle, desktop files and the live APK", async () => {
    const cloud = new FakeCloud();
    seedPrevious(cloud, PREVIOUS_MANIFEST);
    const manifest = await publish(cloud);
    expect(JSON.parse(text(cloud, "app/android/latest.json"))).toEqual(
      manifest,
    );
    expect(manifest?.version).toBe("0.71");
    expect(manifest?.web).toEqual({ manifest: ANDROID_BUNDLE_MANIFEST_PATH });
    expect(manifest?.android).toEqual(PREVIOUS_MANIFEST.android);
    expect(manifest?.desktop?.win?.x64).toBe(
      "/releases/app/desktop/win/Threads-0.71-x64.exe",
    );

    const zipKey = "app/android/bundles/Threads-0.71.zip";
    const zip = cloud.store.get(zipKey);
    expect(zip?.contentType).toBe("application/zip");
    expect(zip?.cacheControl).toContain("immutable");
    const zipBytes = zip?.bytes ?? Buffer.alloc(0);

    const envelope = storedEnvelope(cloud);
    expect(envelope.schema).toBe(1);
    expect(envelope.keyId).toBe("test-key-1");
    expect(
      cryptoVerify(
        "sha256",
        Buffer.from(envelope.payload, "utf8"),
        { key: publicKey, dsaEncoding: "der" },
        Buffer.from(envelope.signature, "base64"),
      ),
    ).toBe(true);
    expect(JSON.parse(envelope.payload)).toEqual({
      schema: 1,
      version: "0.71",
      releasedAt: "2026-02-02T03:04:05.000Z",
      bundle: `/releases/${zipKey}`,
      sha256: createHash("sha256").update(zipBytes).digest("hex"),
      size: zipBytes.length,
      minNativeVersionCode: 11000000,
    } satisfies AndroidBundlePayload);

    // The carried-forward APK stays; replaced files go.
    expect(cloud.store.has("app/android/Threads-0.10.0.apk")).toBe(true);
    expect(cloud.store.has("app/android/bundles/Threads-0.70.zip")).toBe(false);
    expect(cloud.store.has("app/desktop/win/Threads-0.70-x64.exe")).toBe(false);
    expect(cloud.store.has("app/desktop/win/Threads-0.71-x64.exe")).toBe(true);
  });

  test("points each desktop feed at its own installer", async () => {
    const cloud = new FakeCloud();
    await publish(cloud);
    const sha512 = (body: string) =>
      createHash("sha512").update(body).digest("base64");
    const feed = YAML.parse(text(cloud, "app/desktop/win/latest.yml"));
    expect(feed).toEqual({
      version: "0.71.0",
      files: [
        {
          url: "Threads-0.71-x64.exe",
          sha512: sha512("win-x64-0.71"),
          size: "win-x64-0.71".length,
        },
        {
          url: "Threads-0.71-arm64.exe",
          sha512: sha512("win-arm64-0.71"),
          size: "win-arm64-0.71".length,
        },
      ],
      path: "Threads-0.71-x64.exe",
      sha512: sha512("win-x64-0.71"),
      releaseDate: "2026-02-02T03:04:05.000Z",
    });
    for (const [key, path] of [
      ["latest-linux.yml", "Threads-0.71-x86_64.AppImage"],
      ["latest-linux-arm64.yml", "Threads-0.71-arm64.AppImage"],
    ])
      expect(text(cloud, `app/desktop/linux/${key}`)).toContain(
        `path: "${path}"`,
      );
  });

  test("a first release without an APK names no Android build", async () => {
    const manifest = await publish(new FakeCloud());
    expect(Object.hasOwn(manifest ?? {}, "android")).toBe(false);
  });

  test("an APK keeps its own native version and replaces the old one", async () => {
    const cloud = new FakeCloud();
    seedPrevious(cloud, PREVIOUS_MANIFEST);
    const manifest = await publish(cloud, { android: APK_11 });
    const body = "apk-0.11.0-11000000";
    expect(manifest?.version).toBe("0.71");
    expect(manifest?.android).toEqual({
      apk: "/releases/app/android/Threads-0.11.0.apk",
      sha256: createHash("sha256").update(body).digest("hex"),
      size: body.length,
      ...APK_11,
    });
    expect(cloud.store.has("app/android/Threads-0.11.0.apk")).toBe(true);
    expect(cloud.store.has("app/android/Threads-0.10.0.apk")).toBe(false);
  });

  test("a manual run at the live version keeps the bundle phones have", async () => {
    const cloud = new FakeCloud();
    await publish(cloud);
    const before = text(cloud, "app/android/bundles/latest.json");
    cloud.requests.length = 0;
    await publish(cloud, { android: APK_11 });
    expect(text(cloud, "app/android/bundles/latest.json")).toBe(before);
    expect(cloud.store.has("app/android/bundles/Threads-0.71.zip")).toBe(true);
    expect(cloud.requests.join("\n")).not.toMatch(/PUT .*bundles/);
  });

  test("a push at the live version writes nothing", async () => {
    const cloud = new FakeCloud();
    seedPrevious(cloud, { ...PREVIOUS_MANIFEST, version: "0.71" });
    expect(await publish(cloud, {}, { ONLY_IF_VERSION_CHANGED: "1" })).toBe(
      null,
    );
    expect(wrote(cloud)).toBe(false);
  });

  test("signing keys may be base64 DER", async () => {
    const der = (key: Buffer) => key.toString("base64");
    const cloud = new FakeCloud();
    await publish(
      cloud,
      {},
      {
        UPDATE_SIGNING_PRIVATE_KEY: der(
          privateKey.export({ type: "pkcs8", format: "der" }),
        ),
        UPDATE_PUBLIC_KEY: der(
          publicKey.export({ type: "spki", format: "der" }),
        ),
      },
    );
    expect(storedEnvelope(cloud).keyId).toBe("test-key-1");
  });
});

describe("a release that must not go out", () => {
  const live = (changes: Partial<ReleaseManifest>) => ({
    ...PREVIOUS_MANIFEST,
    ...changes,
  });
  const otherKey = generateKeyPairSync("ec", { namedCurve: "prime256v1" })
    .publicKey.export({ type: "spki", format: "pem" })
    .toString();
  const cases: [
    name: string,
    live: ReleaseManifest,
    options: FixtureOptions,
    env: Record<string, string>,
    message: string,
  ][] = [
    [
      "an older app version",
      live({ version: "0.72" }),
      {},
      {},
      "refusing to publish a downgrade",
    ],
    [
      "a live version it cannot read",
      live({ version: "1.0.0" }),
      {},
      {},
      "invalid version",
    ],
    [
      "an older APK",
      live({ android: { version: "0.12.0", versionCode: 12000000 } }),
      { android: APK_11 },
      {},
      "refusing to publish an Android downgrade",
    ],
    [
      "an APK number already used",
      live({ android: { version: "0.10.9", versionCode: 11000000 } }),
      { android: APK_11 },
      {},
      "already used by version 0.10.9",
    ],
    [
      "a public key phones could not verify with",
      live({}),
      {},
      { UPDATE_PUBLIC_KEY: otherKey },
      "does not match UPDATE_SIGNING_PRIVATE_KEY",
    ],
    [
      "a missing APK",
      live({}),
      {},
      { PUBLISH_ANDROID: "1" },
      "Missing artifact",
    ],
  ];
  test.each(cases)(
    "%s stops before the first write",
    async (_name, manifest, options, env, message) => {
      const cloud = new FakeCloud();
      seedPrevious(cloud, manifest);
      await expect(publish(cloud, options, env)).rejects.toThrow(message);
      expect(wrote(cloud)).toBe(false);
    },
  );
});

describe("a release that fails on the way", () => {
  /** Exactly the files the previous release needs, untouched. */
  function expectPreviousRelease(cloud: FakeCloud) {
    const before = new FakeCloud();
    seedPrevious(before, PREVIOUS_MANIFEST);
    for (const key of before.store.keys())
      expect(text(cloud, key)).toBe(text(before, key));
  }

  test.each([
    "app/desktop/win/Threads-0.71-x64.exe",
    "app/desktop/linux/latest-linux-arm64.yml",
    "app/android/bundles/latest.json",
    "app/android/latest.json",
  ])("a refused write of %s leaves the previous release", async (key) => {
    const cloud = new FakeCloud();
    seedPrevious(cloud, PREVIOUS_MANIFEST);
    cloud.failPut.add(key);
    await expect(publish(cloud)).rejects.toThrow(`R2 PUT ${key} failed`);
    expectPreviousRelease(cloud);
  });

  test.each([
    "app/android/bundles/Threads-0.71.zip",
    "app/android/Threads-0.11.0.apk",
    "app/android/bundles/latest.json",
  ])("a %s that reads back wrong never goes live", async (key) => {
    const cloud = new FakeCloud();
    seedPrevious(cloud, PREVIOUS_MANIFEST);
    cloud.tamperPublicGet.add(key);
    await expect(publish(cloud, { android: APK_11 })).rejects.toThrow(
      "Release smoke check failed",
    );
    expect(cloud.requests).not.toContain("PUT r2:app/android/latest.json");
    expectPreviousRelease(cloud);
  });
});

test("the same renderer always zips to the same bytes", () => {
  const { renderer } = trackedFixture();
  const zip = buildWebBundleZip(renderer);
  expect(buildWebBundleZip(renderer).equals(zip)).toBe(true);
  const entries = readZip(zip);
  expect([...entries.keys()]).toEqual([
    "assets/app.css",
    "assets/app.js",
    "index.html",
  ]);
  expect(entries.get("index.html")?.toString("utf8")).toContain(
    "<div id=root>",
  );
  rmSync(join(renderer, "index.html"));
  expect(() => buildWebBundleZip(renderer)).toThrow("missing index.html");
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
