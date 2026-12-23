import { Link } from "react-router-dom";
import {
  ArrowRight,
  Download,
  Globe,
  Monitor,
  ShieldCheck,
} from "lucide-react";
import { isPlainBrowser } from "@/lib/platform";
import { BrandLockup } from "@/ui/components/brand";
import { useWideLayout } from "@/ui/hooks/use-form-factor";
import {
  AndroidGlyph,
  AppleGlyph,
  LinuxGlyph,
  WindowsGlyph,
} from "@/ui/components/brand-icons";
import { BackButton } from "@/ui/components/icon-button";
import { LeadTile } from "@/ui/components/lead-tile";
import { Skeleton } from "@/ui/components/motion";
import { Badge } from "@/ui/components/ui/badge";
import { Button } from "@/ui/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/ui/components/ui/card";
import { Spinner } from "@/ui/components/ui/spinner";
import "@/ui/styles/signed-out.css";

/**
 * The public pages' loading frames. Each one holds the loaded page's own
 * static chrome for real (the brand, the headings, the buttons that never
 * change), so only the genuinely fetched values wait as skeletons and the
 * handoff swaps like for like.
 */

/**
 * The appearance control as the loading frame holds it: the icon trigger's
 * own circle, border and glyph, disabled until the page's working control
 * lands. The real ThemeSelect reaches the theme store, whose module reads
 * window at import time; these skeletons are also imported by the
 * windowless bun contract tests, so the stand-in stays out of that graph
 * and shows the default System glyph. Same box and size, so nothing shifts
 * when the loaded control takes over.
 */
function ThemeButtonSkeleton() {
  return (
    <Button variant="outline" size="icon" shape="circle" disabled aria-hidden>
      <Monitor aria-hidden />
    </Button>
  );
}

/** The public pages' brand row: the app wordmark and the appearance control. */
function PublicHeaderSkeleton() {
  return (
    <header className="public-page-header">
      <BrandLockup />
      <ThemeButtonSkeleton />
    </header>
  );
}

/**
 * The sign-in loading frame. One screen for everyone: the brand row, the
 * card heading and the waiting block the loaded page paints while settings
 * load. Phone holds the single card; wide holds the unified split card, so
 * the handoff keeps the same geometry. No step tabs: the copy is the same
 * for everyone.
 */
export function AuthSkeleton() {
  const devMode = import.meta.env.MODE === "dev-mode";
  const wide = useWideLayout();
  const signInFields = (
    <div className="flex flex-col gap-4">
      <div className="auth-step">
        {/* The page's own waiting block. The frame's `main` already
         * announces the load, so this copy holds no second live region that
         * would re-announce it. */}
        <div className="flex flex-col items-center justify-center gap-(--space-3) py-(--space-6) text-center text-muted-foreground">
          <Spinner aria-hidden />
          <p className="text-(length:--text-body)">Loading sign-in settings…</p>
        </div>
      </div>
      {devMode && (
        <div className="flex flex-col gap-2 border-t border-border pt-4">
          <Button variant="outline" disabled>
            Open dev mode
          </Button>
        </div>
      )}
    </div>
  );
  return (
    <main
      className="auth-page"
      data-layout={wide ? "split" : "single"}
      role="status"
      aria-label="Loading sign-in…"
    >
      <PublicHeaderSkeleton />
      <div className="auth-body">
        {wide ? (
          <Card className="auth-card auth-card-wide">
            <div className="auth-split">
              <section className="auth-split-form auth-pane">
                <div className="auth-pane-inner">
                  <header className="auth-pane-head">
                    <h1 className="auth-title">Sign in</h1>
                    <p className="auth-subtitle">
                      Enter your email or phone to get a sign-in code.
                    </p>
                  </header>
                  {signInFields}
                </div>
              </section>
              <aside className="auth-split-qr auth-pane">
                <div className="auth-pane-inner">
                  <header className="auth-pane-head">
                    <h2 className="auth-title auth-title-section">
                      Log in via QR
                    </h2>
                    <p className="auth-subtitle">
                      Scan with a device that is already signed in.
                    </p>
                  </header>
                  <div className="flex flex-col items-center justify-center gap-(--space-3) py-(--space-6) text-center text-muted-foreground">
                    <Spinner aria-hidden />
                    <p className="text-(length:--text-body)">Starting…</p>
                  </div>
                </div>
              </aside>
            </div>
          </Card>
        ) : (
          <div className="auth-frame">
            <Card className="auth-card">
              <CardHeader>
                <CardTitle className="auth-title" role="heading" aria-level={1}>
                  Sign in
                </CardTitle>
                <CardDescription>
                  Enter your email or phone to get a sign-in code.
                </CardDescription>
              </CardHeader>
              <CardContent>{signInFields}</CardContent>
            </Card>
          </div>
        )}
      </div>
      {isPlainBrowser() && (
        <footer className="public-page-footer">
          <Button
            render={<Link to="/downloads" />}
            nativeButton={false}
            variant="ghost"
            size="sm"
          >
            <Download aria-hidden />
            Get the desktop or Android app
          </Button>
        </footer>
      )}
    </main>
  );
}

export function ScanApproveSkeleton() {
  return (
    <main
      role="status"
      aria-label="Loading approval…"
      className="approval-page"
    >
      <header className="public-page-header">
        <div className="flex min-w-0 items-center gap-2">
          {/* The real header leads with the Go home circle before the brand. */}
          <BackButton
            label="Go home"
            render={<Link to="/" />}
            nativeButton={false}
          />
          <BrandLockup />
        </div>
        <ThemeButtonSkeleton />
      </header>
      <div className="auth-body">
        <div className="approval-frame">
          <Card className="auth-card">
            <CardHeader>
              <LeadTile>
                <ShieldCheck aria-hidden />
              </LeadTile>
              <CardTitle
                role="heading"
                aria-level={1}
                className="auth-title mt-4"
              >
                Sign in another device?
              </CardTitle>
              <CardDescription>
                Check the other device, then type the code from its screen.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              {/* The waiting approval names the request's own facts, exactly
               * as the loaded page holds them while the QR info loads: the
               * labels are real, and only the two server-derived values
               * wait as skeletons. */}
              <dl aria-busy className="approval-details">
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-muted-foreground">Device</dt>
                  <dd className="font-medium text-foreground">
                    <Skeleton className="h-3 w-28 max-w-full" />
                  </dd>
                </div>
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-muted-foreground">Signs in as</dt>
                  <dd className="font-medium text-foreground">
                    <Skeleton className="h-3 w-20 max-w-full" />
                  </dd>
                </div>
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-muted-foreground">Expires</dt>
                  <dd className="font-medium text-foreground">
                    <Skeleton className="h-3 w-24 max-w-full" />
                  </dd>
                </div>
              </dl>
            </CardContent>
          </Card>
        </div>
      </div>
    </main>
  );
}

/** One published build: platform + CPU target where the platform ships more
 *  than one. Mirrored from download.tsx's TARGET_META (its owning module)
 *  so the loading frame holds the real target names and file pills. */
type DownloadTargetKey =
  | "mac-arm64"
  | "win-x64"
  | "win-arm64"
  | "linux-x64"
  | "linux-arm64"
  | "android";

const TARGET_META: Record<DownloadTargetKey, { name: string; ext: string }> = {
  "mac-arm64": { name: "macOS (Apple Silicon)", ext: ".dmg" },
  "win-x64": { name: "Windows (64-bit)", ext: ".exe" },
  "win-arm64": { name: "Windows (ARM64)", ext: ".exe" },
  "linux-x64": { name: "Linux x64", ext: "AppImage" },
  "linux-arm64": { name: "Linux ARM64", ext: "AppImage" },
  android: { name: "Universal APK", ext: ".apk" },
};

/** The desktop installers in their declared order, mirrored from
 *  download.tsx's DESKTOP_GROUPS (its owning module). */
const DESKTOP_GROUPS: readonly {
  key: string;
  icon: typeof AppleGlyph;
  targets: readonly DownloadTargetKey[];
}[] = [
  { key: "mac", icon: AppleGlyph, targets: ["mac-arm64"] },
  { key: "windows", icon: WindowsGlyph, targets: ["win-x64", "win-arm64"] },
  { key: "linux", icon: LinuxGlyph, targets: ["linux-x64", "linux-arm64"] },
];

/** Uses the download page's own header, width and unified surface. */
export function DownloadSkeleton() {
  return (
    <main
      className="download-page"
      role="status"
      aria-label="Loading downloads…"
    >
      <PublicHeaderSkeleton />
      <div className="download-content">
        <div className="download-heading">
          <h1 className="download-title">Get the app</h1>
          {/* The version string comes from the release manifest, so its
           * line waits exactly as the loaded page's own loading branch
           * holds it. */}
          <div className="download-version" role="status">
            <Skeleton className="h-4 w-28" />
          </div>
        </div>
        {/* The surface holds the page's real sections, icons, names and file
         * pills. Each installer URL is the only thing still on its way, so
         * every action is the page's own button, disabled until the manifest
         * lands. The first paint holds no recommendation: download.tsx
         * detects the device in an effect, so its first paint has no target
         * and the web app action carries the primary variant. */}
        <div className="download-surface" data-split="true" aria-busy>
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
                variant="default"
                size="lg"
                shape="capsule"
                className="download-web-action"
                disabled
              >
                Open web app
                <ArrowRight aria-hidden />
              </Button>
            </section>
            <section
              className="download-android"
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
                  </div>
                  <div className="download-meta-line">
                    <span className="download-section-note">
                      {TARGET_META.android.name}
                    </span>
                    <Badge variant="outline" className="shrink-0">
                      {TARGET_META.android.ext}
                    </Badge>
                  </div>
                </div>
              </div>
              <Button
                variant="outline"
                size="default"
                disabled
                aria-label={`Download ${TARGET_META.android.name} (${TARGET_META.android.ext})`}
                className="download-android-action"
              >
                <Download aria-hidden />
                Download APK
              </Button>
            </section>
          </div>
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
              {DESKTOP_GROUPS.map((group) =>
                group.targets.map((target) => {
                  const meta = TARGET_META[target];
                  const Icon = group.icon;
                  return (
                    <li key={target} className="download-row">
                      <div className="download-row-main">
                        <span className="download-row-icon" aria-hidden="true">
                          <Icon />
                        </span>
                        <div className="download-row-copy">
                          <div className="download-row-title">
                            <span className="download-row-name">
                              {meta.name}
                            </span>
                            <Badge variant="outline" className="shrink-0">
                              {meta.ext}
                            </Badge>
                          </div>
                        </div>
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled
                        aria-label={`Download ${meta.name} (${meta.ext})`}
                        className="download-row-action"
                      >
                        <Download aria-hidden />
                        Download
                      </Button>
                    </li>
                  );
                }),
              )}
            </ul>
          </section>
        </div>
      </div>
    </main>
  );
}
