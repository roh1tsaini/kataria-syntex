/**
 * Signed-in browser download page. The published release manifest supplies
 * every installer URL, and direct /releases/* URLs serve the files.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Download } from "lucide-react";
import { apiOrigin } from "@kataria-syntex/app-core/api";
import type { ReleaseManifest } from "@kataria-syntex/shared/releases";
import {
  detectDownloadTarget,
  type DownloadTarget,
} from "@/lib/platform-download";
import { likelyDownloadTarget } from "@/lib/likely-download-target";
import {
  AndroidGlyph,
  AppleGlyph,
  LinuxGlyph,
  WindowsGlyph,
} from "@/ui/components/brand-icons";
import { LoadingButton } from "@/ui/components/loading-button";
import { Skeleton } from "@/ui/components/motion";
import { PageHeader } from "@/ui/components/page-header";
import { PageLayout } from "@/ui/components/page-layout";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { Button } from "@/ui/components/ui/button";
import { Card } from "@/ui/components/ui/card";
import "@/ui/styles/download.css";

type DownloadTargetKey =
  | "win-x64"
  | "win-arm64"
  | "mac-arm64"
  | "linux-x64"
  | "linux-arm64"
  | "android";

type PlatformKey = "windows" | "mac" | "linux" | "android";

type TargetMeta = {
  platformName: string;
  variantLabel: string;
  shortButtonLabel: string;
  ariaLabel: string;
};

const TARGET_META: Record<DownloadTargetKey, TargetMeta> = {
  "win-x64": {
    platformName: "Windows",
    variantLabel: "64-bit",
    shortButtonLabel: "64-bit",
    ariaLabel: "Download for Windows, 64-bit",
  },
  "win-arm64": {
    platformName: "Windows",
    variantLabel: "ARM",
    shortButtonLabel: "ARM",
    ariaLabel: "Download for Windows, ARM",
  },
  "mac-arm64": {
    platformName: "macOS",
    variantLabel: "Apple Silicon",
    shortButtonLabel: "Download",
    ariaLabel: "Download for macOS, Apple Silicon",
  },
  "linux-x64": {
    platformName: "Linux",
    variantLabel: "64-bit",
    shortButtonLabel: "64-bit",
    ariaLabel: "Download for Linux, 64-bit",
  },
  "linux-arm64": {
    platformName: "Linux",
    variantLabel: "ARM",
    shortButtonLabel: "ARM",
    ariaLabel: "Download for Linux, ARM",
  },
  android: {
    platformName: "Android",
    variantLabel: "APK",
    shortButtonLabel: "Download",
    ariaLabel: "Download for Android, APK",
  },
};

type PlatformGroup = {
  key: PlatformKey;
  name: string;
  icon: typeof WindowsGlyph;
  targets: readonly DownloadTargetKey[];
};

const PLATFORM_GROUPS: readonly PlatformGroup[] = [
  {
    key: "windows",
    name: "Windows",
    icon: WindowsGlyph,
    targets: ["win-x64", "win-arm64"],
  },
  {
    key: "mac",
    name: "macOS",
    icon: AppleGlyph,
    targets: ["mac-arm64"],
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

const MEGABYTE_FORMAT = new Intl.NumberFormat("en", {
  maximumFractionDigits: 1,
});

function formatMegabytes(bytes: number): string {
  return `${MEGABYTE_FORMAT.format(bytes / (1024 * 1024))} MB`;
}

function targetKeyFor(detected: DownloadTarget): DownloadTargetKey {
  if (detected.platform === "android") return "android";
  if (detected.platform === "mac") return "mac-arm64";
  if (detected.platform === "win") {
    return detected.arch === "arm64" ? "win-arm64" : "win-x64";
  }
  return detected.arch === "arm64" ? "linux-arm64" : "linux-x64";
}

function groupForTarget(key: DownloadTargetKey): PlatformGroup {
  return (
    PLATFORM_GROUPS.find((group) => group.targets.includes(key)) ??
    PLATFORM_GROUPS[0]
  );
}

type ReleaseInfo = {
  version: string;
  androidSize: number | null;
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

function releaseSize(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : null;
}

function asReleaseManifest(value: unknown): ReleaseManifest | null {
  const body = asRecord(value);
  if (typeof body?.version !== "string" || body.version.trim() === "") {
    return null;
  }
  return value as ReleaseManifest;
}

/** "absent" is a 404 answer meaning no release is published. Any other
 *  failure stays transient so a dropped connection never clears working links. */
type ReleaseFetchResult =
  | { status: "ok"; release: ReleaseInfo }
  | { status: "absent" }
  | { status: "failed" };

async function fetchRelease(): Promise<ReleaseFetchResult> {
  try {
    const response = await fetch(
      `${apiOrigin()}/releases/app/android/latest.json`,
      {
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
        androidSize: releaseSize(manifest.android?.size),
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

function metaTextFor(
  key: DownloadTargetKey,
  release: ReleaseInfo | null,
): string {
  const base = TARGET_META[key].variantLabel;
  if (key === "android" && release?.androidSize) {
    return `${base} · ${formatMegabytes(release.androidSize)}`;
  }
  return base;
}

function DownloadAction({
  href,
  label,
  ariaLabel,
  primary = false,
  size = "sm",
  className,
}: {
  href: string | null;
  label: string;
  ariaLabel: string;
  primary?: boolean;
  size?: "sm" | "default";
  className?: string;
}) {
  if (href === null) {
    return (
      <Button
        variant={primary ? "default" : "outline"}
        size={size}
        disabled
        aria-label={ariaLabel}
        className={className}
      >
        <Download aria-hidden />
        {label}
      </Button>
    );
  }
  return (
    <Button
      render={<a href={href} download aria-label={ariaLabel} />}
      nativeButton={false}
      variant={primary ? "default" : "outline"}
      size={size}
      aria-label={ariaLabel}
      className={className}
    >
      <Download aria-hidden />
      {label}
    </Button>
  );
}

type BuildEntry = {
  key: DownloadTargetKey;
  href: string | null;
};

type PlatformRowData = {
  group: PlatformGroup;
  builds: BuildEntry[];
};

export function DownloadPage() {
  const [release, setRelease] = useState<ReleaseInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [retrying, setRetrying] = useState(false);
  const [checked, setChecked] = useState(false);
  const [syncTarget] = useState(likelyDownloadTarget);
  const [targetState, setTargetState] = useState<{
    sure: boolean;
    target: DownloadTargetKey | null;
  }>(syncTarget);
  const inFlight = useRef(false);
  const isMounted = useRef(false);

  const loadRelease = useCallback(
    async (mode: "initial" | "retry" | "focus") => {
      if (inFlight.current) return;
      inFlight.current = true;
      if (mode === "initial") setLoading(true);
      if (mode === "retry") setRetrying(true);
      const result = await fetchRelease();
      inFlight.current = false;
      if (!isMounted.current) return;
      if (result.status === "ok") setRelease(result.release);
      else if (result.status === "absent") setRelease(null);
      if (mode === "initial") setLoading(false);
      if (mode === "retry") setRetrying(false);
      setChecked(true);
    },
    [],
  );

  useEffect(() => {
    isMounted.current = true;

    if (!targetState.sure) {
      void detectDownloadTarget().then((detected) => {
        if (isMounted.current) {
          setTargetState({
            sure: true,
            target: detected ? targetKeyFor(detected) : null,
          });
        }
      });
    }

    void loadRelease("initial");
    const revalidate = () => void loadRelease("focus");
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
    // Target resolution runs once on mount when the browser could not answer synchronously.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadRelease]);

  const hrefFor = (key: DownloadTargetKey): string | null => {
    const path = release?.paths[key];
    return path ? `${apiOrigin()}${path}` : null;
  };

  // Hold the whole card group in its frame until both release and target are
  // known, so nothing is inserted above a visible list after first paint.
  const holdingFrame = loading || !targetState.sure;
  const target = holdingFrame ? syncTarget.target : targetState.target;
  const publishedTargets = PLATFORM_GROUPS.flatMap((group) =>
    group.targets.filter((key) => holdingFrame || hrefFor(key) !== null),
  );
  const releaseMissing = checked && (!release || publishedTargets.length === 0);
  const primaryKey =
    !releaseMissing &&
    target !== null &&
    (holdingFrame || hrefFor(target) !== null)
      ? target
      : null;

  const listRows: PlatformRowData[] = releaseMissing
    ? []
    : PLATFORM_GROUPS.flatMap((group) => {
        const builds = group.targets
          .filter((key) => key !== primaryKey)
          .flatMap((key) => {
            const href = holdingFrame ? null : hrefFor(key);
            return holdingFrame || href !== null ? [{ key, href }] : [];
          });
        return builds.length > 0 ? [{ group, builds }] : [];
      });

  const primaryGroup = primaryKey ? groupForTarget(primaryKey) : null;
  const PrimaryIcon = primaryGroup?.icon;
  const showVersion = !releaseMissing;

  return (
    <PageLayout width="download">
      <div
        className="download-head"
        data-has-version={showVersion ? "true" : undefined}
      >
        <PageHeader title="Download app" />
        {showVersion && (
          <div className="download-version" role="status">
            {holdingFrame ? (
              <Skeleton className="h-4 w-24" />
            ) : (
              `Version ${release?.version}`
            )}
          </div>
        )}
      </div>

      {releaseMissing ? (
        <ScreenNotice
          tone="info"
          action={
            <LoadingButton
              variant="outline"
              size="sm"
              loading={retrying}
              onClick={() => void loadRelease("retry")}
            >
              Check again
            </LoadingButton>
          }
        >
          Downloads are not available right now.
        </ScreenNotice>
      ) : (
        <div className="download-cards" aria-busy={holdingFrame || undefined}>
          {primaryKey && primaryGroup && PrimaryIcon && (
            <Card className="download-primary">
              <div className="download-primary-main">
                <span className="download-icon-tile" aria-hidden="true">
                  <PrimaryIcon />
                </span>
                <div className="download-primary-copy">
                  <h2 className="section-title">{primaryGroup.name}</h2>
                  <p className="download-meta">
                    {metaTextFor(primaryKey, release)}
                  </p>
                </div>
              </div>
              <DownloadAction
                href={holdingFrame ? null : hrefFor(primaryKey)}
                label="Download"
                ariaLabel={TARGET_META[primaryKey].ariaLabel}
                primary
                size="default"
                className="download-primary-action"
              />
            </Card>
          )}

          {listRows.length > 0 && (
            <Card className="download-list-card">
              <div className="download-list-head">
                <h2 className="section-title">
                  {primaryKey ? "Other devices" : "All devices"}
                </h2>
              </div>
              <ul className="download-rows">
                {listRows.map(({ group, builds }) => {
                  const Icon = group.icon;
                  const single = builds.length === 1 ? builds[0] : null;
                  return (
                    <li key={group.key} className="download-row">
                      <div className="download-row-main">
                        <span className="download-row-icon" aria-hidden="true">
                          <Icon />
                        </span>
                        <div className="download-row-copy">
                          <span className="download-row-name">
                            {group.name}
                          </span>
                          {single && (
                            <span className="download-meta">
                              {metaTextFor(single.key, release)}
                            </span>
                          )}
                          {!single &&
                            group.key === "android" &&
                            release?.androidSize && (
                              <span className="download-meta">
                                {formatMegabytes(release.androidSize)}
                              </span>
                            )}
                        </div>
                      </div>
                      <div className="download-row-actions">
                        {builds.map((build) => {
                          const meta = TARGET_META[build.key];
                          return (
                            <DownloadAction
                              key={build.key}
                              href={build.href}
                              label={
                                single ? "Download" : meta.shortButtonLabel
                              }
                              ariaLabel={meta.ariaLabel}
                            />
                          );
                        })}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </Card>
          )}
        </div>
      )}
    </PageLayout>
  );
}
