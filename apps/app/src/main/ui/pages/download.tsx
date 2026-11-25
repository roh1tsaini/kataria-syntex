/**
 * Public browser download page. The published release manifest supplies every
 * installer URL, while the browser owns the file transfer and its progress.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Download } from "lucide-react";
import { apiOrigin } from "@kataria-syntex/app-core";
import type { ReleaseManifest } from "@kataria-syntex/shared";
import { detectDownloadTarget, type DownloadTarget } from "@/lib/platform";
import { BrandLockup } from "@/ui/components/brand";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { Button } from "@/ui/components/ui/button";
import { Badge } from "@/ui/components/ui/badge";
import { ThemeSelect } from "@/ui/components/ui/theme-select";
import { Skeleton } from "@/ui/components/motion";
import {
  AndroidGlyph,
  AppleGlyph,
  LinuxGlyph,
  WindowsGlyph,
} from "@/ui/components/brand-icons";
import { cn } from "@/ui/lib/cn";
import "@/ui/styles/signed-out.css";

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
    return (
      <Skeleton
        className={cn(
          "h-(--control-h-sm) min-h-(--touch-min) w-24 shrink-0 rounded-(--radius-full)",
          className,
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
        size="sm"
        disabled
        aria-label={`Unavailable: ${ariaLabel}`}
        className={className}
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
      aria-label={ariaLabel}
      className={className}
    >
      <Download aria-hidden />
      {label}
    </Button>
  );
}

/** One installer row; platform sections own the only surrounding surface. */
function TargetRow({
  target,
  href,
  loading,
  recommended,
  hideAction,
}: {
  target: DownloadTargetKey;
  href: string | null;
  loading: boolean;
  recommended: boolean;
  hideAction: boolean;
}) {
  const meta = TARGET_META[target];

  return (
    <>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-(length:--text-body) font-medium">
            {meta.name}
          </span>
          <Badge variant="outline" className="shrink-0">
            {meta.ext}
          </Badge>
        </div>
        {recommended && (
          <p className="mt-1 text-(length:--text-meta) font-medium text-primary">
            Recommended for your device
          </p>
        )}
      </div>
      {!hideAction && (
        <DownloadAction
          href={href}
          label="Download"
          ariaLabel={`Download ${meta.name} (${meta.ext})`}
          loading={loading}
          recommended={recommended}
        />
      )}
    </>
  );
}

function PlatformSection({
  group,
  loading,
  target,
  hrefFor,
  hideActions,
}: {
  group: PlatformGroup;
  loading: boolean;
  target: DownloadTargetKey | null;
  hrefFor: (key: DownloadTargetKey) => string | null;
  hideActions: boolean;
}) {
  const Icon = group.icon;
  const titleId = `download-${group.key}-title`;

  return (
    <section
      className="download-platform"
      data-recommended={target !== null && group.targets.includes(target)}
      aria-labelledby={titleId}
    >
      <div className="flex items-center gap-3 min-w-0">
        <Icon className="size-6 shrink-0 text-foreground" />
        <h2
          id={titleId}
          className="font-heading text-(length:--text-section) font-semibold tracking-(--tracking-heading) min-w-0"
        >
          {group.name}
        </h2>
      </div>
      <ul>
        {group.targets.map((key) => {
          const common = {
            href: hrefFor(key),
            loading,
            recommended: key === target,
            hideAction: hideActions,
          };
          return (
            <li key={key} className="download-target">
              <TargetRow target={key} {...common} />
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
  const inFlight = useRef(false);
  const isMounted = useRef(false);

  const loadRelease = useCallback(async (initial: boolean) => {
    if (inFlight.current) return;
    inFlight.current = true;
    if (initial) setLoading(true);
    const result = await fetchRelease();
    inFlight.current = false;
    if (!isMounted.current) return;
    // A failed refresh keeps the last good release on screen — download links
    // that already worked must survive a dropped connection. Only a 404
    // (the manifest is really gone) clears them; a failed first load leaves
    // `release` null, which renders the unavailable state.
    if (result.status === "ok") setRelease(result.release);
    else if (result.status === "absent") setRelease(null);
    if (initial) setLoading(false);
  }, []);

  useEffect(() => {
    isMounted.current = true;

    void detectDownloadTarget().then((detected) => {
      if (isMounted.current)
        setTarget(detected ? targetKeyFor(detected) : null);
    });

    void loadRelease(true);
    const revalidate = () => void loadRelease(false);
    const onVisibility = () => {
      if (document.visibilityState === "visible") revalidate();
    };
    window.addEventListener("focus", revalidate);
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      isMounted.current = false;
      window.removeEventListener("focus", revalidate);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [loadRelease]);

  const hrefFor = (key: DownloadTargetKey): string | null => {
    const path = release?.paths[key];
    return path ? `${apiOrigin()}${path}` : null;
  };
  // The section the detected device points at leads the stack; the rest keep
  // the declared order. No detection = declared order for everyone.
  const orderedGroups: readonly PlatformGroup[] = target
    ? [
        ...PLATFORM_GROUPS.filter((group) => group.targets.includes(target)),
        ...PLATFORM_GROUPS.filter((group) => !group.targets.includes(target)),
      ]
    : PLATFORM_GROUPS;

  const releaseMissing = !loading && !release;

  return (
    <main className="download-page">
      <header className="public-page-header">
        <BrandLockup />
        <ThemeSelect variant="icon" />
      </header>

      <div className="download-content">
        <div className="download-heading">
          <div className="min-w-0">
            <h1 className="download-title">Get the app</h1>
            {(loading || release) && (
              <div
                className="mt-2 flex min-h-5 flex-wrap items-center gap-2 text-(length:--text-body) tabular-nums text-muted-foreground"
                role="status"
                aria-live="polite"
              >
                {loading ? (
                  <Skeleton className="mt-1 h-4 w-36 rounded-(--radius-control)" />
                ) : (
                  `Version ${release?.version}`
                )}
              </div>
            )}
          </div>
          <Button
            render={<Link to="/auth" />}
            nativeButton={false}
            variant="outline"
            size="lg"
            shape="capsule"
            className="shrink-0 max-md:w-full"
          >
            Open web app
            <ArrowRight aria-hidden />
          </Button>
        </div>

        {releaseMissing && (
          <div className="mb-(--space-group)">
            <ScreenNotice
              tone="info"
              action={
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void loadRelease(true)}
                >
                  Check again
                </Button>
              }
            >
              Release info is unavailable right now.
            </ScreenNotice>
          </div>
        )}

        <div className="download-grid" aria-busy={loading}>
          {orderedGroups.map((group) => (
            <PlatformSection
              key={group.key}
              group={group}
              loading={loading}
              target={target}
              hrefFor={hrefFor}
              hideActions={releaseMissing}
            />
          ))}
        </div>
      </div>
    </main>
  );
}
