/**
 * Public browser download page. The published release manifest supplies every
 * installer URL, while the browser owns the file transfer and its progress.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowRight,
  Download,
  Globe,
  Monitor,
  TriangleAlert,
} from "lucide-react";
import { apiOrigin } from "@kataria-syntex/app-core/api";
import type { ReleaseManifest } from "@kataria-syntex/shared/releases";
import {
  detectDownloadTarget,
  type DownloadTarget,
} from "@/lib/platform-download";
import { BrandLockup } from "@/ui/components/brand";
import { LoadingButton } from "@/ui/components/loading-button";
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

type DesktopPlatformKey = "mac" | "windows" | "linux";

type PlatformGroup = {
  key: DesktopPlatformKey;
  icon: typeof WindowsGlyph;
  targets: readonly DownloadTargetKey[];
};

const DESKTOP_GROUPS: readonly PlatformGroup[] = [
  {
    key: "mac",
    icon: AppleGlyph,
    targets: ["mac-arm64"],
  },
  {
    key: "windows",
    icon: WindowsGlyph,
    targets: ["win-x64", "win-arm64"],
  },
  {
    key: "linux",
    icon: LinuxGlyph,
    targets: ["linux-x64", "linux-arm64"],
  },
];

const MEGABYTE_FORMAT = new Intl.NumberFormat("en", {
  maximumFractionDigits: 1,
});

function formatMegabytes(bytes: number): string {
  return `${MEGABYTE_FORMAT.format(bytes / (1024 * 1024))} MB`;
}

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

/** Narrows the fetched JSON to the shared manifest contract. Only `version`
 *  is required, because every path still goes through releasePath, so a
 *  malformed platform entry reads as "no build" instead of failing the page. */
function asReleaseManifest(value: unknown): ReleaseManifest | null {
  const body = asRecord(value);
  if (typeof body?.version !== "string" || body.version.trim() === "") {
    return null;
  }
  return value as ReleaseManifest;
}

/** "absent" is the server answering 404, meaning no release is published.
 *  Everything else that fails stays a transient failure, so a network blip
 *  never reads as "the release was removed". */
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

function DownloadAction({
  href,
  label,
  ariaLabel,
  recommended = false,
  size = "sm",
  className,
}: {
  href: string | null;
  label: string;
  ariaLabel: string;
  recommended?: boolean;
  size?: "sm" | "default" | "lg";
  className?: string;
}) {
  if (href === null) {
    // The manifest is still loading, so the row shows the real action in
    // its waiting state instead of a placeholder shape over it.
    return (
      <Button
        variant={recommended ? "default" : "outline"}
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
      variant={recommended ? "default" : "outline"}
      size={size}
      aria-label={ariaLabel}
      className={className}
    >
      <Download aria-hidden />
      {label}
    </Button>
  );
}

type DesktopRowData = {
  key: DownloadTargetKey;
  href: string | null;
  icon: typeof WindowsGlyph;
};

function DesktopRow({
  row,
  recommended,
}: {
  row: DesktopRowData;
  recommended: boolean;
}) {
  const meta = TARGET_META[row.key];
  const Icon = row.icon;

  return (
    <li className="download-row" data-recommended={recommended}>
      <div className="download-row-main">
        <span className="download-row-icon" aria-hidden="true">
          <Icon />
        </span>
        <div className="download-row-copy">
          <div className="download-row-title">
            <span className="download-row-name">{meta.name}</span>
            <Badge variant="outline" className="shrink-0">
              {meta.ext}
            </Badge>
            {recommended && (
              <Badge variant="default" className="shrink-0">
                For your device
              </Badge>
            )}
          </div>
        </div>
      </div>
      <DownloadAction
        href={row.href}
        label="Download"
        ariaLabel={`Download ${meta.name} (${meta.ext})`}
        recommended={recommended}
        className="download-row-action"
      />
    </li>
  );
}

export function DownloadPage() {
  const [release, setRelease] = useState<ReleaseInfo | null>(null);
  const [loading, setLoading] = useState(true);
  /** True once release info was asked for, so a retry keeps the honest
   *  unavailable notice instead of swapping in a second skeleton grid. */
  const [checked, setChecked] = useState(false);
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
    // A failed refresh keeps the last good release on screen: download links
    // that already worked must survive a dropped connection. Only a 404
    // (the manifest is really gone) clears them; a failed first load leaves
    // `release` null, which renders the unavailable state.
    if (result.status === "ok") setRelease(result.release);
    else if (result.status === "absent") setRelease(null);
    if (initial) setLoading(false);
    setChecked(true);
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

  // No release info after asking for it: the page tells the truth instead of
  // listing empty platforms. A retry keeps that notice while it runs.
  const releaseMissing = checked && !release;
  const showInstallers = !releaseMissing;

  // An unpublished platform is left out rather than shown as an empty section,
  // so every action on screen is one the visitor can really download. While
  // the manifest loads, each declared row keeps its disabled action.
  const androidHref = showInstallers ? hrefFor("android") : null;
  const showAndroid = showInstallers && (loading || androidHref !== null);
  const desktopRows: DesktopRowData[] = !showInstallers
    ? []
    : DESKTOP_GROUPS.flatMap((group) =>
        group.targets.flatMap((key) => {
          const href = hrefFor(key);
          return loading || href
            ? [{ key, href: href ?? null, icon: group.icon }]
            : [];
        }),
      );
  const hasDesktop = desktopRows.length > 0;
  const hasAndroid = showAndroid;

  // Nothing to download once the manifest has answered: either no release is
  // published or the published one lists no build. Both say the same thing, so
  // a valid empty manifest never leaves a blank page under the heading.
  const noDownloads = releaseMissing || (checked && !hasDesktop && !hasAndroid);
  const hasRecommendedDownload =
    target !== null &&
    ((hasAndroid && target === "android") ||
      desktopRows.some((row) => row.key === target));
  const androidRecommended = hasAndroid && target === "android";
  const split = hasDesktop || noDownloads;

  return (
    <main className="download-page">
      <header className="public-page-header">
        <BrandLockup />
        <ThemeSelect variant="icon" />
      </header>

      <div className="download-content">
        <div className="download-heading">
          <h1 className="download-title">Get the app</h1>
          {!releaseMissing && (
            <div className="download-version" role="status">
              {loading ? (
                <Skeleton className="h-4 w-28" />
              ) : (
                `Version ${release?.version}`
              )}
            </div>
          )}
        </div>

        <div className="download-surface" data-split={split ? "true" : "false"}>
          <div className="download-side">
            <section
              className="download-web"
              aria-labelledby="download-web-title"
            >
              <div className="download-section-head">
                <span className="download-icon-tile" aria-hidden="true">
                  <Globe />
                </span>
                <div className="download-section-copy">
                  <h2
                    id="download-web-title"
                    className="download-section-title tracking-(--tracking-section)"
                  >
                    Web app
                  </h2>
                  <p className="download-section-note">
                    Use in your browser. No install.
                  </p>
                </div>
              </div>
              <Button
                render={<Link to="/auth" />}
                nativeButton={false}
                variant={hasRecommendedDownload ? "outline" : "default"}
                size="lg"
                shape="capsule"
                className="download-web-action"
              >
                Open web app
                <ArrowRight aria-hidden />
              </Button>
            </section>

            {hasAndroid && (
              <section
                className="download-android"
                data-recommended={androidRecommended}
                aria-labelledby="download-android-title"
              >
                <div className="download-section-head">
                  <span className="download-icon-tile" aria-hidden="true">
                    <AndroidGlyph />
                  </span>
                  <div className="download-section-copy">
                    <div className="download-title-line">
                      <h2
                        id="download-android-title"
                        className="download-section-title tracking-(--tracking-section)"
                      >
                        Android
                      </h2>
                      {androidRecommended && (
                        <Badge variant="default" className="shrink-0">
                          For your device
                        </Badge>
                      )}
                    </div>
                    <div className="download-meta-line">
                      <span className="download-section-note">
                        {TARGET_META.android.name}
                        {release?.androidSize
                          ? ` · ${formatMegabytes(release.androidSize)}`
                          : ""}
                      </span>
                      <Badge variant="outline" className="shrink-0">
                        {TARGET_META.android.ext}
                      </Badge>
                    </div>
                  </div>
                </div>
                <DownloadAction
                  href={androidHref}
                  label="Download APK"
                  ariaLabel={`Download ${TARGET_META.android.name} (${TARGET_META.android.ext})`}
                  recommended={androidRecommended}
                  size="default"
                  className="download-android-action"
                />
              </section>
            )}
          </div>

          {hasDesktop ? (
            <section
              className="download-desktop"
              aria-labelledby="download-desktop-title"
            >
              <header className="download-section-head">
                <span className="download-icon-tile" aria-hidden="true">
                  <Monitor />
                </span>
                <div className="download-section-copy">
                  <h2
                    id="download-desktop-title"
                    className="download-section-title tracking-(--tracking-section)"
                  >
                    Desktop
                  </h2>
                </div>
              </header>
              <ul className="download-rows">
                {desktopRows.map((row) => (
                  <DesktopRow
                    key={row.key}
                    row={row}
                    recommended={row.key === target}
                  />
                ))}
              </ul>
            </section>
          ) : noDownloads ? (
            <div className="download-unavailable">
              <div className="download-unavailable-copy" role="status">
                <TriangleAlert
                  className="size-(--icon-size) shrink-0"
                  aria-hidden
                />
                <span>Download links are unavailable right now.</span>
              </div>
              <LoadingButton
                variant="outline"
                size="sm"
                loading={loading}
                onClick={() => void loadRelease(true)}
              >
                Check again
              </LoadingButton>
            </div>
          ) : null}
        </div>
      </div>
    </main>
  );
}
