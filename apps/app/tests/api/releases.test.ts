import { describe, expect, test } from "bun:test";
import { releaseContentType } from "@kataria-syntex/shared/releases";
import { serveReleases } from "../../src/server/lib/releases";
import type { Env } from "../../src/server/env";

function bucket() {
  const content = "0123456789";
  const calls: string[] = [];
  // Only these R2 methods are exercised; no cloud account or external fetch.
  const env = {
    RELEASES: {
      head: async (key: string) => {
        calls.push(`head:${key}`);
        return key.endsWith("missing.apk")
          ? null
          : { size: content.length, httpEtag: '"test-etag"' };
      },
      get: async (
        key: string,
        options?: { range?: { offset: number; length: number } },
      ) => {
        calls.push(`get:${key}`);
        // Real R2 answers null for a key that is not there.
        if (key.endsWith("missing.apk")) return null;
        const range = options?.range;
        const body = range
          ? content.slice(range.offset, range.offset + range.length)
          : content;
        return { body, size: content.length, httpEtag: '"test-etag"' };
      },
    },
  } as unknown as Env;
  return { env, calls };
}

describe("installer and update downloads", () => {
  test("release content types match file extensions case-insensitively", () => {
    expect(releaseContentType("app.AppImage")).toBe("application/x-executable");
    expect(releaseContentType("app.appimage")).toBe("application/x-executable");
    expect(releaseContentType("APP.APK")).toBe(
      "application/vnd.android.package-archive",
    );
    expect(releaseContentType("setup.EXE")).toBe(
      "application/vnd.microsoft.portable-executable",
    );
    expect(releaseContentType("Threads-1.0.zip")).toBe("application/zip");
    expect(releaseContentType("BUNDLE.ZIP")).toBe("application/zip");
  });
  test.each([
    "app/android/latest.json",
    "app/android/bundles/latest.json",
    "app/desktop/latest.yml",
    "app/desktop/latest-linux.yml",
    "app/desktop/latest-linux-arm64.yml",
  ])("update manifest %s can refresh within a minute", async (key) => {
    const response = await serveReleases(
      new Request(`https://app.example.invalid/releases/${key}`),
      bucket().env,
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("public, max-age=60");
  });
  test("versioned APKs are immutable and advertise byte ranges", async () => {
    const { env, calls } = bucket();
    const response = await serveReleases(
      new Request(
        "https://app.example.invalid/releases/app/android/0.69/app.apk",
      ),
      env,
    );
    // A plain download reads the object once: no head() first.
    expect(calls).toEqual(["get:app/android/0.69/app.apk"]);
    expect(response.headers.get("cache-control")).toContain("immutable");
    expect(response.headers.get("content-type")).toBe(
      "application/vnd.android.package-archive",
    );
    expect(response.headers.get("accept-ranges")).toBe("bytes");
    expect(response.headers.get("content-length")).toBe("10");
    expect(await response.text()).toBe("0123456789");
  });
  test("versioned Android web bundles are immutable zip downloads", async () => {
    const { env, calls } = bucket();
    const response = await serveReleases(
      new Request(
        "https://app.example.invalid/releases/app/android/bundles/Threads-1.0.zip",
      ),
      env,
    );
    expect(calls).toEqual(["get:app/android/bundles/Threads-1.0.zip"]);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe(
      "public, max-age=31536000, immutable",
    );
    expect(response.headers.get("content-type")).toBe("application/zip");
    expect(response.headers.get("accept-ranges")).toBe("bytes");
  });
  test.each([
    ["bytes=0-3", "0123", "bytes 0-3/10"],
    ["bytes=7-", "789", "bytes 7-9/10"],
    ["bytes=-3", "789", "bytes 7-9/10"],
    ["bytes=8-100", "89", "bytes 8-9/10"],
    ["bytes=-100", "0123456789", "bytes 0-9/10"],
  ])(
    "range %s returns the exact bytes and size",
    async (range, body, contentRange) => {
      const response = await serveReleases(
        new Request("https://app.example.invalid/releases/app.apk", {
          headers: { Range: range },
        }),
        bucket().env,
      );
      expect(response.status).toBe(206);
      expect(response.headers.get("content-range")).toBe(contentRange);
      expect(response.headers.get("content-length")).toBe(String(body.length));
      expect(await response.text()).toBe(body);
    },
  );
  test.each([
    "bytes=10-",
    "bytes=5-2",
    "bytes=-0",
    "bytes=0-1,4-5",
    "bytes=1-2-3",
    "bytes=1e0-2",
    "bytes=0x1-2",
    "items=0-1",
  ])("invalid range %s never downloads the full installer", async (range) => {
    const { env, calls } = bucket();
    const response = await serveReleases(
      new Request("https://app.example.invalid/releases/app.apk", {
        headers: { Range: range },
      }),
      env,
    );
    expect(response.status).toBe(416);
    expect(response.headers.get("content-range")).toBe("bytes */10");
    expect(calls).toEqual(["head:app.apk"]);
  });
  test("HEAD probes do not read the object body", async () => {
    const { env, calls } = bucket();
    const response = await serveReleases(
      new Request("https://app.example.invalid/releases/app.apk", {
        method: "HEAD",
        headers: { Range: "bytes=2-4" },
      }),
      env,
    );
    expect(response.status).toBe(206);
    expect(await response.text()).toBe("");
    expect(calls).toEqual(["head:app.apk"]);
  });
  test.each(["%ZZ", "%2Fapp.apk", "%2E%2E%2Fapp.apk", ""])(
    "invalid object path %s is rejected before bucket access",
    async (key) => {
      const { env, calls } = bucket();
      const response = await serveReleases(
        new Request(`https://app.example.invalid/releases/${key}`),
        env,
      );
      expect(response.status).toBe(404);
      expect(calls).toEqual([]);
    },
  );
  test("missing objects and unsupported methods do not become successful downloads", async () => {
    for (const [path, method] of [
      ["missing.apk", "GET"],
      ["app.apk", "POST"],
    ]) {
      const { env, calls } = bucket();
      const response = await serveReleases(
        new Request(`https://app.example.invalid/releases/${path}`, { method }),
        env,
      );
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ error: "not_found" });
      // The plain GET learns the object is gone from the read itself.
      expect(calls).toEqual(method === "GET" ? ["get:missing.apk"] : []);
    }
  });
});
