/**
 * Public browser download page. The published release manifest supplies every
 * installer URL, while the browser owns the file transfer and its progress.
 */
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Download } from "lucide-react";
import { apiOrigin } from "@kataria-syntex/app-core";
import { COMPANY_DETAILS } from "@kataria-syntex/shared";
import type { ReleaseManifest } from "@kataria-syntex/shared";
import { detectDownloadTarget, type DownloadTarget } from "@/lib/platform";
import { BrandLockup } from "@/ui/components/brand";
import { Button } from "@/ui/components/ui/button";
import { Badge } from "@/ui/components/ui/badge";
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
  /** File-type pill; Linux ships AppImage only. */
  ext: string;
};

const TARGET_META: Record<DownloadTargetKey, TargetMeta> = {
  "win-x64": { name: "Windows (64-bit)", ext: ".exe" },
  "win-arm64": { name: "Windows (ARM64)", ext: ".exe" },
  "mac-arm64": { name: "macOS (Apple Silicon)", ext: ".dmg" },
  "linux-x64": { name: "Linux x64", ext: "AppImage" },
  "linux-arm64": { name: "Linux ARM64", ext: "AppImage" },
  android: { name: "Universal APK", ext: ".apk" },
};

type PlatformKey = "mac" | "windows" | "linux" | "android";

type PlatformGroup = {
  key: PlatformKey;
  name: string;
  icon: typeof WindowsGlyph;
  targets: readonly DownloadTargetKey[];
};

const PLATFORM_GROUPS: readonly PlatformGroup[] = [
  {
    key: "mac",
    name: "macOS",
    icon: AppleGlyph,
    targets: ["mac-arm64"],
  },
  {
    key: "windows",
    name: "Windows",
    icon: WindowsGlyph,
    targets: ["win-x64", "win-arm64"],
  },
  {
    key: "linux",
    name: "Linux",
    icon: LinuxGlyph,
    targets: ["linux-x64", "linux-arm64"],
  },
  {
    key: "android",
    name: "Android",
    icon: AndroidGlyph,
    targets: ["android"],
  },
];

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

/** Version at the end of a row. Empty until the manifest resolves; the
 *  skeleton keeps the row's shape while it loads. */
function VersionTag({
  version,
  loading,
}: {
  version: string | null;
  loading: boolean;
}) {
  if (loading) return <Skeleton className="h-3 w-10 shrink-0" />;
  if (!version) return null;
  return (
    <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
      v{version}
    </span>
  );
}

function DownloadAction({
  href,
  label,
  ariaLabel,
  loading,
  recommended = false,
  className,
}: {
  href: string | null;
  label: string;
  ariaLabel: string;
  loading: boolean;
  recommended?: boolean;
  className?: string;
}) {
  if (loading) {
    return <Skeleton className={cn("h-8 w-24 shrink-0 touch-44", className)} />;
  }

  // The loading branch above owns the pre-fetch state, so a disabled action
  // here always means the release (or this target's build) is absent.
  if (!href) {
    return (
      <Button
        variant="outline"
        size="sm"
        disabled
        className={cn("touch-44", className)}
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
      size="sm"
      className={cn("touch-44", className)}
    >
      <Download aria-hidden />
      {label}
    </Button>
  );
}

/** One installer row: name + file-type pill, version, action. */
function TargetRow({
  target,
  href,
  version,
  loading,
  recommended,
}: {
  target: DownloadTargetKey;
  href: string | null;
  version: string | null;
  loading: boolean;
  recommended: boolean;
}) {
  const meta = TARGET_META[target];

  return (
    <Card size="sm" className="py-0">
      <CardContent className="flex min-h-12 items-center gap-2 p-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="min-w-0 text-sm font-medium">{meta.name}</span>
            <Badge variant="secondary" className="shrink-0">
              {meta.ext}
            </Badge>
          </div>
          {recommended && (
            <p className="mt-0.5 text-xs text-muted-foreground">Recommended</p>
          )}
        </div>
        <VersionTag version={version} loading={loading} />
        <DownloadAction
          href={href}
          label="Download"
          ariaLabel={`Download ${meta.name} (${meta.ext})`}
          loading={loading}
          recommended={recommended}
        />
      </CardContent>
    </Card>
  );
}

/** Linux sub-block: title + version header over the one AppImage button. */
function LinuxTarget({
  target,
  href,
  version,
  loading,
  recommended,
}: {
  target: DownloadTargetKey;
  href: string | null;
  version: string | null;
  loading: boolean;
  recommended: boolean;
}) {
  const meta = TARGET_META[target];

  return (
    <Card size="sm" className="py-0">
      <CardContent className="flex flex-col gap-3 p-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-medium">{meta.name}</p>
            {recommended && (
              <p className="mt-0.5 text-xs text-muted-foreground">
                Recommended
              </p>
            )}
          </div>
          <VersionTag version={version} loading={loading} />
        </div>
        <DownloadAction
          href={href}
          label={meta.ext}
          ariaLabel={`Download ${meta.name} (${meta.ext})`}
          loading={loading}
          recommended={recommended}
          // Stretches to the phone edge for a 44px touch lead, but a full
          // desktop-width bar is unreadable — hug text from sm.
          className="w-full sm:w-auto sm:self-start"
        />
      </CardContent>
    </Card>
  );
}

function PlatformSection({
  group,
  version,
  loading,
  target,
  hrefFor,
}: {
  group: PlatformGroup;
  version: string | null;
  loading: boolean;
  target: DownloadTargetKey | null;
  hrefFor: (key: DownloadTargetKey) => string | null;
}) {
  const Icon = group.icon;
  const titleId = `download-${group.key}-title`;

  return (
    <section className="flex flex-col gap-3" aria-labelledby={titleId}>
      <div className="flex items-center gap-2 px-1">
        <Icon className="size-5 shrink-0" />
        <h2 id={titleId} className="text-base font-medium">
          {group.name}
        </h2>
      </div>
      <ul className="flex flex-col gap-2">
        {group.targets.map((key) => {
          const common = {
            href: hrefFor(key),
            version,
            loading,
            recommended: key === target,
          };
          return (
            <li key={key}>
              {group.key === "linux" ? (
                <LinuxTarget target={key} {...common} />
              ) : (
                <TargetRow target={key} {...common} />
              )}
            </li>
          );
        })}
      </ul>
    </section>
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
  const version = release?.version ?? null;

  // The section the detected device points at leads the stack; the rest keep
  // the declared order. No detection = declared order for everyone.
  const orderedGroups: readonly PlatformGroup[] = target
    ? [
        ...PLATFORM_GROUPS.filter((group) => group.targets.includes(target)),
        ...PLATFORM_GROUPS.filter((group) => !group.targets.includes(target)),
      ]
    : PLATFORM_GROUPS;

  return (
    <main className="min-h-dvh bg-background px-4 py-10 sm:px-5 sm:py-12 xl:px-6">
      <div className="mx-auto flex w-full max-w-xl flex-col gap-8">
        <div className="flex items-center justify-between gap-3">
          <BrandLockup />
          <ThemeSelect variant="icon" />
        </div>

        <header className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <h1 className="text-2xl font-semibold tracking-tight">
              All Downloads
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              All {COMPANY_DETAILS.name} Biz App installers for every platform
            </p>
            <div
              className="mt-2 min-h-5 text-sm tabular-nums text-muted-foreground"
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
          </div>
          <Button
            render={<Link to="/auth" />}
            nativeButton={false}
            variant="outline"
            size="sm"
            className="shrink-0 touch-44 max-sm:w-full"
          >
            Open web app
            <ArrowRight aria-hidden />
          </Button>
        </header>

        <div className="flex flex-col gap-6" aria-busy={loading}>
          {orderedGroups.map((group) => (
            <PlatformSection
              key={group.key}
              group={group}
              version={version}
              loading={loading}
              target={target}
              hrefFor={hrefFor}
            />
          ))}
        </div>
      </div>
    </main>
  );
}
