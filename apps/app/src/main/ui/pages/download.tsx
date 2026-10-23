/**
 * Public browser download page. The published release manifest supplies every
 * installer URL, while the browser owns the file transfer and its progress.
 */
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Download, Globe } from "lucide-react";
import { apiOrigin } from "@kataria-syntex/app-core";
import type { ReleaseManifest } from "@kataria-syntex/shared";
import { detectDownloadTarget, type DownloadTarget } from "@/lib/platform";
import { BrandLockup } from "@/ui/components/brand";
import { Button } from "@/ui/components/ui/button";
import { ThemeSelect } from "@/ui/components/ui/theme-select";
import { Card, CardContent } from "@/ui/components/ui/card";
import { Skeleton } from "@/ui/components/motion";
import {
  AndroidGlyph,
  AppleGlyph,
  LinuxGlyph,
  WindowsGlyph,
} from "@/ui/components/brand-icons";
import { cn } from "@/ui/lib/cn";

/** One published build: platform + CPU target where the platform ships more
 *  than one. Windows/Linux carry x64 and arm64; macOS is Apple Silicon only;
 *  Android has one universal ARM APK. */
type DownloadTargetKey =
  | "win-x64"
  | "win-arm64"
  | "mac-arm64"
  | "linux-x64"
  | "linux-arm64"
  | "android";

type TargetMeta = {
  name: string;
  file: string;
  icon: typeof WindowsGlyph;
};

const TARGET_ORDER: readonly DownloadTargetKey[] = [
  "win-x64",
  "win-arm64",
  "mac-arm64",
  "linux-x64",
  "linux-arm64",
  "android",
];

const TARGET_META: Record<DownloadTargetKey, TargetMeta> = {
  "win-x64": {
    name: "Windows",
    file: "x64 · Setup .exe",
    icon: WindowsGlyph,
  },
  "win-arm64": {
    name: "Windows",
    file: "arm64 · Setup .exe",
    icon: WindowsGlyph,
  },
  "mac-arm64": {
    name: "macOS",
    file: "Apple Silicon · .dmg",
    icon: AppleGlyph,
  },
  "linux-x64": {
    name: "Linux",
    file: "x64 · AppImage",
    icon: LinuxGlyph,
  },
  "linux-arm64": {
    name: "Linux",
    file: "arm64 · AppImage",
    icon: LinuxGlyph,
  },
  android: {
    name: "Android",
    file: "Universal APK",
    icon: AndroidGlyph,
  },
};

/** The row a detected device points at. Detection guarantees an arch for
 *  Windows/Linux, and macOS is always Apple Silicon. */
function targetKeyFor(detected: DownloadTarget): DownloadTargetKey {
  if (detected.platform === "android") return "android";
  if (detected.platform === "mac") return "mac-arm64";
  if (detected.platform === "win") {
    return detected.arch === "arm64" ? "win-arm64" : "win-x64";
  }
  return detected.arch === "arm64" ? "linux-arm64" : "linux-x64";
}

type ReleaseInfo = {
  version: string;
  paths: Partial<Record<DownloadTargetKey, string>>;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

function releasePath(value: unknown): string | undefined {
  return typeof value === "string" && value.startsWith("/releases/")
    ? value
    : undefined;
}

/** Narrows the fetched JSON to the shared manifest contract. Only `version`
 *  is required — every path still goes through releasePath, so a malformed
 *  platform entry reads as "no build" instead of failing the page. */
function asReleaseManifest(value: unknown): ReleaseManifest | null {
  const body = asRecord(value);
  if (typeof body?.version !== "string" || body.version.trim() === "") {
    return null;
  }
  return value as ReleaseManifest;
}

/** "absent" is the server answering 404 — no release is published. Everything
 *  else that fails stays a transient failure, so a network blip never reads as
 *  "the release was removed". */
type ReleaseFetchResult =
  | { status: "ok"; release: ReleaseInfo }
  | { status: "absent" }
  | { status: "failed" };

async function fetchRelease(): Promise<ReleaseFetchResult> {
  try {
    const response = await fetch(
      `${apiOrigin()}/releases/app/android/latest.json`,
      {
        // A cached manifest can point at artifacts a newer release pruned.
        cache: "no-store",
        signal: AbortSignal.timeout(20_000),
      },
    );
    if (response.status === 404) return { status: "absent" };
    if (!response.ok) return { status: "failed" };

    const manifest = asReleaseManifest(await response.json());
    if (!manifest) return { status: "failed" };

    return {
      status: "ok",
      release: {
        version: manifest.version,
        paths: {
          "win-x64": releasePath(manifest.desktop?.win?.x64),
          "win-arm64": releasePath(manifest.desktop?.win?.arm64),
          "mac-arm64": releasePath(manifest.desktop?.mac),
          "linux-x64": releasePath(manifest.desktop?.linux?.x64),
          "linux-arm64": releasePath(manifest.desktop?.linux?.arm64),
          android: releasePath(manifest.android?.apk),
        },
      },
    };
  } catch {
    return { status: "failed" };
  }
}

function DownloadAction({
  href,
  label,
  ariaLabel,
  loading,
  recommended = false,
}: {
  href: string | null;
  label: string;
  ariaLabel: string;
  loading: boolean;
  recommended?: boolean;
}) {
  if (loading) {
    return (
      <Skeleton
        className={cn(
          "h-11 w-24 shrink-0 rounded-4xl sm:h-9 touch-44",
          recommended && "w-36",
        )}
      />
    );
  }

  // The loading branch above owns the pre-fetch state, so a disabled action
  // here always means the release (or this target's build) is absent.
  if (!href) {
    return (
      <Button
        variant="outline"
        size="lg"
        disabled
        className="shrink-0 touch-44"
      >
        Unavailable
      </Button>
    );
  }

  return (
    <Button
      render={<a href={href} download aria-label={ariaLabel} />}
      nativeButton={false}
      variant={recommended ? "default" : "outline"}
      size="lg"
      className="shrink-0 touch-44"
    >
      <Download aria-hidden />
      {label}
    </Button>
  );
}

function TargetRow({
  target,
  href,
  loading,
}: {
  target: DownloadTargetKey;
  href: string | null;
  loading: boolean;
}) {
  const meta = TARGET_META[target];
  const Icon = meta.icon;

  return (
    <li className="flex min-h-12 items-center gap-3 px-4 py-2">
      <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent text-accent-foreground">
        <Icon className="size-5" aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-base font-semibold leading-tight">
          {meta.name}
        </span>
        <span className="mt-0.5 block truncate text-sm text-muted-foreground">
          {meta.file}
        </span>
      </span>
      <DownloadAction
        href={href}
        label="Download"
        ariaLabel={`Download ${meta.name} ${meta.file}`}
        loading={loading}
      />
    </li>
  );
}

export function DownloadPage() {
  const [release, setRelease] = useState<ReleaseInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [target, setTarget] = useState<DownloadTargetKey | null>(null);

  useEffect(() => {
    let alive = true;
    let inFlight = false;

    void detectDownloadTarget().then((detected) => {
      if (alive) setTarget(detected ? targetKeyFor(detected) : null);
    });

    const loadRelease = async (initial: boolean) => {
      if (inFlight) return;
      inFlight = true;
      const result = await fetchRelease();
      inFlight = false;
      if (!alive) return;
      // A failed refresh keeps the last good release on screen — download links
      // that already worked must survive a dropped connection. Only a 404
      // (the manifest is really gone) clears them; a failed first load leaves
      // `release` null, which renders the unavailable state.
      if (result.status === "ok") setRelease(result.release);
      else if (result.status === "absent") setRelease(null);
      if (initial) setLoading(false);
    };

    void loadRelease(true);
    const revalidate = () => void loadRelease(false);
    const onVisibility = () => {
      if (document.visibilityState === "visible") revalidate();
    };
    window.addEventListener("focus", revalidate);
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      alive = false;
      window.removeEventListener("focus", revalidate);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  const hrefFor = (key: DownloadTargetKey): string | null => {
    const path = release?.paths[key];
    return path ? `${apiOrigin()}${path}` : null;
  };
  const recommended = target ? TARGET_META[target] : null;
  const otherTargets = TARGET_ORDER.filter((key) => key !== target);

  return (
    <main className="min-h-dvh bg-background px-4 py-10 sm:px-5 xl:px-6">
      <div className="mx-auto flex w-full max-w-[40rem] flex-col gap-6">
        <div className="flex items-center justify-between gap-3">
          <BrandLockup />
          <ThemeSelect variant="icon" />
        </div>

        <header className="space-y-2">
          <h1 className="text-2xl font-semibold tracking-tight">Get the app</h1>
          <div
            className="min-h-5 text-sm tabular-nums text-muted-foreground"
            role="status"
            aria-live="polite"
          >
            {loading ? (
              <Skeleton className="mt-1 h-3 w-36" />
            ) : release ? (
              `Version ${release.version}`
            ) : (
              "Release info is unavailable right now."
            )}
          </div>
        </header>

        <div className="flex flex-col gap-4" aria-busy={loading}>
          {recommended ? (
            <section className="space-y-3" aria-labelledby="recommended-title">
              <h2
                id="recommended-title"
                className="text-base font-semibold tracking-tight"
              >
                Recommended for this device
              </h2>
              <Card className="py-0 ring-primary">
                <CardContent className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center">
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent text-accent-foreground">
                    <recommended.icon className="size-5" aria-hidden />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-base font-semibold leading-tight">
                      {recommended.name}
                    </span>
                    <span className="mt-0.5 block text-sm text-muted-foreground">
                      {recommended.file}
                    </span>
                  </span>
                  <DownloadAction
                    href={target ? hrefFor(target) : null}
                    label={`Download for ${recommended.name}`}
                    ariaLabel={`Download for ${recommended.name} (${recommended.file})`}
                    loading={loading}
                    recommended
                  />
                </CardContent>
              </Card>
              <div className="flex justify-center pt-1">
                <Button
                  render={<Link to="/auth" className="gap-1.5 text-sm" />}
                  nativeButton={false}
                  variant="link"
                  size="lg"
                  className="text-muted-foreground"
                >
                  Use web version
                  <ArrowRight aria-hidden className="size-4" />
                </Button>
              </div>
            </section>
          ) : (
            <Card className="py-0">
              <CardContent className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent text-accent-foreground">
                  <Globe className="size-5" aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-base font-semibold leading-tight">
                    Use the web version
                  </span>
                  <span className="mt-0.5 block text-sm text-muted-foreground">
                    Choose an installer or open the web app.
                  </span>
                </span>
                <Button
                  render={<Link to="/auth" />}
                  nativeButton={false}
                  size="lg"
                  className="shrink-0 touch-44"
                >
                  Open web app
                  <ArrowRight aria-hidden />
                </Button>
              </CardContent>
            </Card>
          )}

          <section
            className="space-y-3"
            aria-labelledby="other-downloads-title"
          >
            <div className="flex items-center justify-between gap-4">
              <h2
                id="other-downloads-title"
                className="text-base font-semibold tracking-tight"
              >
                {recommended ? "Other devices" : "Available downloads"}
              </h2>
            </div>
            <Card className="py-0">
              <CardContent className="p-0">
                <ul className="divide-y divide-border">
                  {otherTargets.map((key) => (
                    <TargetRow
                      key={key}
                      target={key}
                      href={hrefFor(key)}
                      loading={loading}
                    />
                  ))}
                </ul>
              </CardContent>
            </Card>
          </section>
        </div>
      </div>
    </main>
  );
}
