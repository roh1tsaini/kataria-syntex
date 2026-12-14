import { Link, useSearchParams } from "react-router-dom";
import { ArrowRight, Download, Monitor, ShieldCheck } from "lucide-react";
import { isPlainBrowser } from "@/lib/platform";
import { BrandLockup } from "@/ui/components/brand";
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

/** The public pages' brand row: the app mark, its name, the appearance control. */
function PublicHeaderSkeleton() {
  return (
    <header className="public-page-header">
      <BrandLockup />
      <ThemeButtonSkeleton />
    </header>
  );
}

/**
 * One line of context per sign-in step, so a first visit explains itself.
 *
 * The map lives in this boot module because the loading frame paints these
 * words before the sign-in page's own lazy chunk exists; `pages/auth.tsx`
 * imports it, so the loaded card and its loading frame can never drift apart.
 * It states all three steps, including the owner step a URL never opens, so a
 * new step cannot land with copy the frame cannot show.
 */
export type AuthStep = "staff" | "owner" | "setup";

export const STEP_COPY: Record<
  AuthStep,
  { title: string; description: string }
> = {
  staff: {
    title: "Sign in",
    description: "Use the account your owner set up for you.",
  },
  owner: {
    title: "Owner sign in",
    description: "Only the owner can approve a new device.",
  },
  setup: {
    title: "Owner setup or recovery",
    description:
      "Set up or recover the owner account from the private Telegram chat.",
  },
};

/** The steps a URL can open: `?mode=owner-setup` lands on setup, otherwise
 *  staff. The owner step is reached by its button, never by a link. */
type AuthSkeletonStep = Extract<AuthStep, "staff" | "setup">;

export function AuthSkeleton() {
  const [params] = useSearchParams();
  const step: AuthSkeletonStep =
    params.get("mode") === "owner-setup" ? "setup" : "staff";
  const copy = STEP_COPY[step];
  const demo = import.meta.env.MODE === "demo";
  return (
    <main className="auth-page" role="status" aria-label="Loading sign-in…">
      <PublicHeaderSkeleton />
      <div className="auth-body">
        <div className="auth-frame">
          <Card className="auth-card">
            <CardHeader>
              <CardTitle className="auth-title" role="heading" aria-level={1}>
                {copy.title}
              </CardTitle>
              <CardDescription>{copy.description}</CardDescription>
            </CardHeader>
            <CardContent>
              {/* The card body mirrors the page's own first frame while the
               * sign-in settings load: the waiting line, then the footer
               * with the step switch. The switch stays disabled because
               * only the loaded page can move steps. */}
              <div className="flex flex-col gap-4">
                <div className="auth-step">
                  {/* The page's own waiting block. The frame's `main` already
                   * announces the load, so this copy holds no second live
                   * region that would re-announce it. */}
                  <div className="flex flex-col items-center justify-center gap-(--space-3) py-(--space-6) text-center text-muted-foreground">
                    <Spinner aria-hidden />
                    <p className="text-(length:--text-body)">
                      Loading sign-in settings…
                    </p>
                  </div>
                </div>
                <div className="flex flex-col gap-2 border-t border-border pt-4">
                  {demo && (
                    <Button variant="outline" disabled>
                      Open the sample workspace
                    </Button>
                  )}
                  {step === "staff" ? (
                    <Button variant="ghost" disabled>
                      Owner sign in
                    </Button>
                  ) : (
                    <>
                      <Button variant="outline" disabled>
                        Back to owner sign in
                      </Button>
                      <Button variant="ghost" disabled>
                        Staff sign in
                      </Button>
                    </>
                  )}
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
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
                Check the owner device, then type the code from its screen.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              {/* The waiting approval names the request's own facts, exactly
               * as the loaded page holds them while the QR info loads: the
               * labels are real, and only the two server-derived values
               * wait as skeletons. */}
              <dl aria-busy className="approval-details">
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-muted-foreground">Claims to be</dt>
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

/** The page's declared platforms in their own order, mirrored from
 *  download.tsx's PLATFORM_GROUPS (its owning module). */
const PLATFORM_GROUPS: readonly {
  key: string;
  name: string;
  icon: typeof AppleGlyph;
  targets: readonly DownloadTargetKey[];
}[] = [
  { key: "mac", name: "macOS", icon: AppleGlyph, targets: ["mac-arm64"] },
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
  { key: "android", name: "Android", icon: AndroidGlyph, targets: ["android"] },
];

/** Uses the download page's own header, width and platform grid. */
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
          <div className="min-w-0">
            <h1 className="download-title">Get the app</h1>
            {/* The version string comes from the release manifest, so its
             * line waits exactly as the loaded page's own loading branch
             * holds it. */}
            <div
              className="mt-2 flex min-h-5 flex-wrap items-center gap-2 text-(length:--text-body) tabular-nums text-muted-foreground"
              role="status"
            >
              <Skeleton className="mt-1 h-4 w-36" />
            </div>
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
        {/* One section per platform in the page's declared order (macOS
         * one build, Windows and Linux two each, Android one APK) with
         * every icon, name and file pill real. Each row's installer URL is
         * the only thing still on its way, so the action is the page's own
         * Download button, disabled until the manifest lands. The declared
         * order holds no recommendation: download.tsx detects the device in
         * an effect, so its own first paint is `target = null`, with every
         * section unmarked and every button `variant="outline"`. */}
        <div className="download-grid" aria-busy>
          {PLATFORM_GROUPS.map((group) => {
            const Icon = group.icon;
            const titleId = `download-${group.key}-title`;
            return (
              <section
                key={group.key}
                className="download-platform"
                data-recommended={false}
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
                  {group.targets.map((target) => {
                    const meta = TARGET_META[target];
                    return (
                      <li key={target} className="download-target">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-(length:--text-body) font-medium">
                              {meta.name}
                            </span>
                            <Badge variant="outline" className="shrink-0">
                              {meta.ext}
                            </Badge>
                          </div>
                        </div>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled
                          aria-label={`Download ${meta.name} (${meta.ext})`}
                        >
                          <Download aria-hidden />
                          Download
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
        </div>
      </div>
    </main>
  );
}
