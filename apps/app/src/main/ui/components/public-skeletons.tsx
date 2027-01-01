import { Link } from "react-router-dom";
import { Bot, Monitor, ShieldCheck } from "lucide-react";
import { BrandLockup } from "@/ui/components/brand";
import { useWideLayout } from "@/ui/hooks/use-form-factor";
import { BackButton } from "@/ui/components/icon-button";
import { LeadTile } from "@/ui/components/lead-tile";
import { Skeleton } from "@/ui/components/motion";
import { PhoneInputSkeleton } from "@/ui/components/phone-field";
import { Button } from "@/ui/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/ui/components/ui/card";
import { Spinner } from "@/ui/components/ui/spinner";
import { readLoginMode } from "@/ui/lib/login-mode";
import "@/ui/styles/auth.css";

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

const STATIC_THUMB_CLASS =
  "pointer-events-none absolute inset-0 -z-10 rounded-[inherit] border border-(--control-border) bg-clip-padding bg-(--sliding-thumb)";

/**
 * Mirrors LoginForm's switch and field without importing SlidingChoiceGroup
 * (which belongs to ui-forms), so the first paint stays light and paints the
 * remembered choice immediately.
 */
export function AuthIdentifierSkeleton() {
  const mode = readLoginMode();
  return (
    <>
      <div
        role="group"
        aria-label="Sign in with"
        data-slot="sliding-choice-group"
        className="relative segmented-choice auth-identifier-switch"
      >
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-pressed={mode === "phone"}
          data-choice-item=""
          disabled
        >
          {mode === "phone" && (
            <span
              data-slot="sliding-choice-indicator"
              aria-hidden="true"
              className={STATIC_THUMB_CLASS}
            />
          )}
          Phone number
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-pressed={mode === "email"}
          data-choice-item=""
          disabled
        >
          {mode === "email" && (
            <span
              data-slot="sliding-choice-indicator"
              aria-hidden="true"
              className={STATIC_THUMB_CLASS}
            />
          )}
          Email
        </Button>
      </div>
      <div className="flex w-full min-w-0 flex-col gap-(--space-stack)">
        <span className="text-(length:--text-body) leading-snug font-medium select-none">
          {mode === "phone" ? "Phone number" : "Email"}
        </span>
        {mode === "phone" ? (
          <PhoneInputSkeleton />
        ) : (
          <Skeleton shape="control" className="h-(--control-h) w-full" />
        )}
      </div>
    </>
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
  const signIn = (
    <>
      <header className="auth-pane-head">
        <h1 className="auth-title">Sign in</h1>
        <p className="auth-subtitle">
          Enter your email or phone to get a sign-in code.
        </p>
      </header>
      <div className="auth-form">
        <AuthIdentifierSkeleton />
        {/* The page's own waiting block. The frame's `main` already announces
         * the load, so this copy holds no second live region that would
         * re-announce it. */}
        <div className="auth-loading">
          <Spinner aria-hidden />
          <p>Loading sign-in settings…</p>
        </div>
        <div className="auth-actions">
          <Button size="lg" className="auth-primary-action" disabled>
            Continue
          </Button>
          {devMode && (
            <Button variant="outline" size="lg" disabled>
              Open dev mode
            </Button>
          )}
        </div>
      </div>
    </>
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
                <div className="auth-pane-inner">{signIn}</div>
              </section>
              <aside className="auth-split-qr auth-pane">
                <div className="auth-pane-inner">
                  <header className="auth-pane-head">
                    <h2 className="auth-title auth-title-section">
                      Sign in with QR code
                    </h2>
                    <p className="auth-subtitle">
                      Scan with a device that is already signed in.
                    </p>
                  </header>
                  <div className="auth-loading">
                    <Spinner aria-hidden />
                    <p>Starting…</p>
                  </div>
                </div>
              </aside>
            </div>
          </Card>
        ) : (
          <section className="auth-single">{signIn}</section>
        )}
      </div>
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

/** The page an AI app opens, before its code and the app's details arrive. */
export function ConnectAiSkeleton() {
  return (
    <main role="status" aria-label="Loading…" className="approval-page">
      <header className="public-page-header">
        <BrandLockup />
        <ThemeButtonSkeleton />
      </header>
      <div className="auth-body">
        <div className="approval-frame">
          <Card className="auth-card">
            <CardHeader>
              <LeadTile>
                <Bot aria-hidden />
              </LeadTile>
              <CardTitle
                role="heading"
                aria-level={1}
                className="auth-title mt-4"
              >
                Connect an AI app?
              </CardTitle>
              <CardDescription>
                It will be able to read, change and delete masters. Type the
                code from Settings, AI connections.
              </CardDescription>
            </CardHeader>
          </Card>
        </div>
      </div>
    </main>
  );
}
