/**
 * Public browser download page. The published release manifest supplies every
 * installer URL, while the browser owns the file transfer and its progress.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Download } from "lucide-react";
import { apiOrigin } from "@kataria-syntex/app-core/api";
import type { ReleaseManifest } from "@kataria-syntex/shared/releases";
import {
  detectDownloadTarget,
  type DownloadTarget,
} from "@/lib/platform-download";
import { BrandLockup } from "@/ui/components/brand";
import { ScreenNotice } from "@/ui/components/screen-notice";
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

/** One published build; a null href is the row still waiting for the release. */
type PlatformRow = {
  key: DownloadTargetKey;
  href: string | null;
};

function DownloadAction({
  href,
  label,
  ariaLabel,
  recommended = false,
  className,
}: {
  href: string | null;
  label: string;
  ariaLabel: string;
  recommended?: boolean;
  className?: string;
}) {
  if (href === null) {
    // The manifest is still loading, so the row shows the real action in
    // its waiting state instead of a placeholder shape over it.
    return (
      <Button
        variant={recommended ? "default" : "outline"}
        size="sm"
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
  row,
  recommended,
}: {
  row: PlatformRow;
  recommended: boolean;
}) {
  const meta = TARGET_META[row.key];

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
      <DownloadAction
        href={row.href}
        label="Download"
        ariaLabel={`Download ${meta.name} (${meta.ext})`}
        recommended={recommended}
      />
    </>
  );
}

function PlatformSection({
  group,
  rows,
  target,
}: {
  group: PlatformGroup;
  /** Only the builds this release published, in declared order. */
  rows: readonly PlatformRow[];
  target: DownloadTargetKey | null;
}) {
  const Icon = group.icon;
  const titleId = `download-${group.key}-title`;

  return (
    <section
      className="download-platform"
      data-recommended={rows.some((row) => row.key === target)}
      aria-labelledby={titleId}
    >
      <div className="flex items-center gap-3 min-w-0">
        <Icon className="size-6 shrink-0 text-foreground" />
        <h2
          id={titleId}
          className="font-heading text-(length:--text-section) font-semibold tracking-(--tracking-section) min-w-0"
        >
          {group.name}
        </h2>
      </div>
      <ul>
        {rows.map((row) => (
          <li key={row.key} className="download-target">
            <TargetRow row={row} recommended={row.key === target} />
          </li>
        ))}
      </ul>
    </section>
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
  // The section the detected device points at leads the stack; the rest keep
  // the declared order. No detection = declared order for everyone.
  const orderedGroups: readonly PlatformGroup[] = target
    ? [
        ...PLATFORM_GROUPS.filter((group) => group.targets.includes(target)),
        ...PLATFORM_GROUPS.filter((group) => !group.targets.includes(target)),
      ]
    : PLATFORM_GROUPS;

  // No release info after asking for it: the page tells the truth instead of
  // listing empty platforms. A retry keeps that notice while it runs.
  const releaseMissing = checked && !release;

  // An unpublished platform is left out rather than shown as an empty card, so
  // every row on screen is one the visitor can really download. While the
  // manifest loads, each declared row keeps its skeleton.
  const groups = releaseMissing
    ? []
    : orderedGroups.flatMap((group) => {
        const rows = group.targets.flatMap<PlatformRow>((key) => {
          const href = hrefFor(key);
          return loading || href ? [{ key, href }] : [];
        });
        return rows.length > 0 ? [{ group, rows }] : [];
      });

  // Nothing to download once the manifest has answered: either no release is
  // published or the published one lists no build. Both say the same thing, so
  // a valid empty manifest never leaves a blank page under the heading.
  const noDownloads = checked && groups.length === 0;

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
            {!releaseMissing && (
              <div
                className="mt-2 flex min-h-5 flex-wrap items-center gap-2 text-(length:--text-body) tabular-nums text-muted-foreground"
                role="status"
              >
                {loading ? (
                  <Skeleton className="mt-1 h-4 w-36" />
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

        {noDownloads && (
          <div className="mb-(--space-group)">
            <ScreenNotice
              tone="warning"
              action={
                <LoadingButton
                  variant="outline"
                  size="sm"
                  loading={loading}
                  onClick={() => void loadRelease(true)}
                >
                  Check again
                </LoadingButton>
              }
            >
              Download links are unavailable right now.
            </ScreenNotice>
          </div>
        )}

        {groups.length > 0 && (
          <div className="download-grid" aria-busy={loading}>
            {groups.map(({ group, rows }) => (
              <PlatformSection
                key={group.key}
                group={group}
                rows={rows}
                target={target}
              />
            ))}
          </div>
        )}
      </div>
    </main>
  );
}
