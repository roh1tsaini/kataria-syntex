/**
 * Signed-in browser download page. The published release manifest supplies
 * every installer URL, and direct /releases/* URLs serve the files.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { apiOrigin } from "@kataria-syntex/app-core/api";
import type { ReleaseManifest } from "@kataria-syntex/shared/releases";
import {
  detectDownloadTarget,
  type DownloadTarget,
} from "@/lib/platform-download";
import {
  likelyDownloadTarget,
  type LikelyDownloadTarget,
} from "@/lib/likely-download-target";
import { DownloadCards } from "@/ui/components/download-cards";
import { LoadingButton } from "@/ui/components/loading-button";
import { Skeleton } from "@/ui/components/motion";
import { PageHeader } from "@/ui/components/page-header";
import { PageLayout } from "@/ui/components/page-layout";
import { ScreenNotice } from "@/ui/components/screen-notice";

const MEGABYTE_FORMAT = new Intl.NumberFormat("en", {
  maximumFractionDigits: 1,
});

function formatMegabytes(bytes: number): string {
  return `${MEGABYTE_FORMAT.format(bytes / (1024 * 1024))} MB`;
}

function targetKeyFor(detected: DownloadTarget): LikelyDownloadTarget {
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
  paths: Partial<Record<LikelyDownloadTarget, string>>;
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

export function DownloadPage() {
  const [release, setRelease] = useState<ReleaseInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [retrying, setRetrying] = useState(false);
  const [checked, setChecked] = useState(false);
  const [syncTarget] = useState(likelyDownloadTarget);
  const [targetState, setTargetState] = useState<{
    sure: boolean;
    target: LikelyDownloadTarget | null;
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

  // Hold the whole card group in its frame until both release and target are
  // known, so nothing is inserted above a visible list after first paint.
  const holdingFrame = loading || !targetState.sure;
  const links = Object.fromEntries(
    Object.entries(release?.paths ?? {}).flatMap(([key, path]) =>
      path ? [[key, `${apiOrigin()}${path}`]] : [],
    ),
  ) as Partial<Record<LikelyDownloadTarget, string>>;
  const releaseMissing = checked && Object.keys(links).length === 0;
  const target = holdingFrame ? syncTarget.target : targetState.target;
  const primaryKey =
    target !== null && (holdingFrame || links[target]) ? target : null;

  return (
    <PageLayout width="download">
      <div
        className="download-head"
        data-has-version={releaseMissing ? undefined : "true"}
      >
        <PageHeader title="Download app" />
        {!releaseMissing && (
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
        <DownloadCards
          primaryKey={primaryKey}
          links={holdingFrame ? undefined : links}
          androidSize={
            release?.androidSize
              ? formatMegabytes(release.androidSize)
              : undefined
          }
        />
      )}
    </PageLayout>
  );
}
