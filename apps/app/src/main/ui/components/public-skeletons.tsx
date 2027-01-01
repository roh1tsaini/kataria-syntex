import type { ReactNode } from "react";
import { Monitor } from "lucide-react";
import { ApprovalFacts, DeviceRequest } from "@/ui/components/approval-facts";
import { ApprovalScreen } from "@/ui/components/approval-screen";
import { BrandLockup } from "@/ui/components/brand";
import { CodeInput } from "@/ui/components/code-input";
import { useWideLayout } from "@/ui/hooks/use-form-factor";
import { Skeleton, TextBar } from "@/ui/components/motion";
import { PhoneInputSkeleton } from "@/ui/components/phone-field";
import { Button } from "@/ui/components/ui/button";
import { Card } from "@/ui/components/ui/card";
import { Field, FieldLabel } from "@/ui/components/ui/field";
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
        {(["phone", "email"] as const).map((option) => (
          <Button
            key={option}
            type="button"
            variant="ghost"
            size="sm"
            aria-pressed={mode === option}
            data-choice-item=""
            disabled
          >
            {mode === option && (
              <span
                data-slot="sliding-choice-indicator"
                aria-hidden="true"
                className={STATIC_THUMB_CLASS}
              />
            )}
            {option === "phone" ? "Phone number" : "Email"}
          </Button>
        ))}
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

/** The QR side before its code: the same white square, name and line. */
export function QrStarting() {
  return (
    <div className="auth-qr" role="status">
      <div className="qr-code-frame" data-waiting>
        <Spinner aria-label="Starting…" />
      </div>
      <div className="qr-code-details">
        <span>Login code</span>
        <p className="code-text">
          <TextBar className="w-40" />
        </p>
      </div>
      <p className="auth-waiting">Starting…</p>
    </div>
  );
}

/**
 * The sign-in loading frame: the loaded page with its controls switched off,
 * so nothing moves when the settings arrive.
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
                  <QrStarting />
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

export const APPROVE_TITLE = "Sign in another device?";
export const APPROVE_TEXT =
  "Check the other device, then type the last 4 characters of its code.";
export const CONNECT_TITLE = "Connect an AI app?";
export const CONNECT_TEXT =
  "It will be able to read, change and delete masters. Type the code from Settings, AI connections.";

/** The code and button of an approval, waiting for what they approve. */
function ApprovalFormSkeleton({
  label,
  length,
  action,
  children,
}: {
  label: string;
  length: number;
  action: string;
  /** The facts that stand above the code. */
  children: ReactNode;
}) {
  return (
    <form>
      {children}
      <Field data-disabled>
        <FieldLabel>{label}</FieldLabel>
        <CodeInput
          className={length === 4 ? "code-field-short" : undefined}
          length={length}
          value=""
          aria-label={label}
          disabled
          onCode={() => {}}
        />
      </Field>
      <Button size="lg" className="auth-primary-action" disabled>
        {action}
      </Button>
    </form>
  );
}

/** The approval page before the session and the request are known. */
export function ScanApproveSkeleton() {
  return (
    <ApprovalScreen
      home
      theme={<ThemeButtonSkeleton />}
      title={APPROVE_TITLE}
      text={APPROVE_TEXT}
      loading="Loading approval…"
    >
      <ApprovalFormSkeleton
        label="Last 4 characters"
        length={4}
        action="Approve device"
      >
        <DeviceRequest info={null} />
      </ApprovalFormSkeleton>
    </ApprovalScreen>
  );
}

/** The page an AI app opens, before its code arrives. */
export function ConnectAiSkeleton() {
  return (
    <ApprovalScreen
      theme={<ThemeButtonSkeleton />}
      title={CONNECT_TITLE}
      text={CONNECT_TEXT}
      loading="Loading…"
    >
      <ApprovalFormSkeleton label="Code" length={12} action="Connect">
        <ApprovalFacts facts={{ App: undefined, "Goes to": undefined }} />
      </ApprovalFormSkeleton>
    </ApprovalScreen>
  );
}
