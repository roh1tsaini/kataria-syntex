import { Suspense, useEffect, useId, useRef, useState } from "react";
import {
  ArrowRight,
  Check,
  CircleCheck,
  Keyboard,
  MonitorSmartphone,
  RotateCw,
  ScanQrCode,
  ShieldCheck,
} from "lucide-react";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import type { QrApproveOutcome } from "@kataria-syntex/shared/auth";
import { fmtDateTime } from "@kataria-syntex/app-core/format-date";
import {
  devicePlatformLabel,
  type QrLoginInfo,
} from "@kataria-syntex/shared/devices";
import { useCameraScanSupported } from "@/ui/hooks/use-camera-available";
import { lazyRoute } from "@/lib/lazy-route";
import { warmLater } from "@/lib/warm-code";
let qrScannerLoaded = false;
const loadQrScannerDialog = () =>
  import("@/ui/components/qr-scanner-dialog").then((m) => {
    qrScannerLoaded = true;
    return { default: m.QrScannerDialog };
  });
const QrScannerDialog = lazyRoute(loadQrScannerDialog);
warmLater(QrScannerDialog.preload);
// The scanner opens on the first scan tap, so its chunk warms on the intent
// signals before it.
const prefetchQrScannerDialog = () => {
  void QrScannerDialog.preload().catch(() => {});
};
import { TextBar } from "@/ui/components/motion";
import { SuffixInput } from "@/ui/components/suffix-input";
import { Button } from "@/ui/components/ui/button";
import { LazyLoadBoundary } from "@/ui/components/ui/lazy-boundary";
import { LoadingButton } from "@/ui/components/loading-button";
import { Input } from "@/ui/components/ui/input";
import { Field, FieldLabel } from "@/ui/components/ui/field";
import { notifyFormErrors } from "@/ui/lib/form-errors";
import "@/ui/styles/device-approval.css";

const CODE_PLACEHOLDER = "XXXX-XXXX-XXXX-XXXX";
const CODE_LENGTH = 16;

function canonicalCode(value: string): string {
  const alnum = value
    .replace(/[^A-Z0-9]/gi, "")
    .toUpperCase()
    .slice(0, CODE_LENGTH);
  return (alnum.match(/.{1,4}/g) ?? []).join("-");
}

export function CodeEntryForm({
  formId,
  approveInBar = false,
  onCanSubmitChange,
  onBusyChange,
  onSubStepChange,
  onDone,
}: {
  /** Lets the popup's top bar submit this form through `form=`. */
  formId?: string;
  /** The bar's Tick approves the device, so the body drops its own button. */
  approveInBar?: boolean;
  /** Reports whether the Tick can submit, so the bar can disable it. */
  onCanSubmitChange?: (ready: boolean) => void;
  onBusyChange: (busy: boolean) => void;
  onSubStepChange: (subStep: boolean) => void;
  onDone: () => void;
}) {
  const user = useAuth((s) => s.user);
  const getQrLoginInfo = useAuth((s) => s.getQrLoginInfo);
  const approveQrLogin = useAuth((s) => s.approveQrLogin);
  const scanSupported = useCameraScanSupported();
  // Camera scanning is phone-only. On PC and Electron the form starts on code
  // entry instead of offering a dead Scan QR code choice.
  const [method, setMethod] = useState<"choose" | "code" | "scanned">(
    scanSupported ? "choose" : "code",
  );
  // Set once the user picks a method, types a code or scans, so a viewport
  // resize before any interaction can still switch the opening step while a
  // resize afterwards leaves their choice alone.
  const interactedRef = useRef(false);
  const [code, setCode] = useState("");
  const [scannedId, setScannedId] = useState<string | null>(null);
  const [suffix, setSuffix] = useState("");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [approved, setApproved] = useState<QrApproveOutcome | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scannerPending, setScannerPending] = useState(false);
  const [scannerRetry, setScannerRetry] = useState(0);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const [info, setInfo] = useState<QrLoginInfo | null>(null);
  const [infoError, setInfoError] = useState<string | null>(null);
  const [infoAttempt, setInfoAttempt] = useState(0);
  const codeRef = useRef<HTMLInputElement>(null);
  const scanButtonRef = useRef<HTMLButtonElement>(null);
  const successRef = useRef<HTMLHeadingElement>(null);
  const id = useId();

  useEffect(() => {
    if (method === "code" && !scannerOpen) codeRef.current?.focus();
  }, [method, scannerOpen]);
  // Before any interaction the opening step follows scan support in both
  // directions: unsupported sits on code entry and tells the parent about the
  // sub-step right away; supported shows the method chooser and clears it.
  // Once the user has interacted, a resize leaves their choice alone.
  useEffect(() => {
    if (interactedRef.current) return;
    const nextMethod = scanSupported ? "choose" : "code";
    setMethod((current) => (current === nextMethod ? current : nextMethod));
    onSubStepChange(!scanSupported);
  }, [scanSupported, onSubStepChange]);
  useEffect(() => {
    if (approved) successRef.current?.focus();
  }, [approved]);
  useEffect(() => {
    const lookup =
      method === "scanned" && scannedId
        ? ({ id: scannedId } as const)
        : method === "code" && code.replace(/-/g, "").length === CODE_LENGTH
          ? ({ code: code.replace(/-/g, "") } as const)
          : null;
    setInfo(null);
    setInfoError(null);
    if (!lookup) return;
    let cancelled = false;
    getQrLoginInfo(lookup)
      .then((result) => {
        if (!cancelled) setInfo(result);
      })
      .catch((err: unknown) => {
        if (!cancelled) setInfoError(friendlyError(err));
      });
    return () => {
      cancelled = true;
    };
  }, [scannedId, code, method, infoAttempt, getQrLoginInfo]);

  function chooseCode() {
    interactedRef.current = true;
    setScannerOpen(false);
    setMethod("code");
    onSubStepChange(true);
    setScannedId(null);
    setSuffix("");
    setError(null);
  }
  function startScan() {
    if (!scanSupported || scannerPending) return;
    interactedRef.current = true;
    setError(null);
    if (qrScannerLoaded) {
      setScannerOpen(true);
      return;
    }
    setScannerPending(true);
    void QrScannerDialog.preload()
      .then(() => {
        if (mountedRef.current) setScannerOpen(true);
      })
      .catch(() => {
        // Opening mounts LazyLoadBoundary so its retry notice shows.
        if (mountedRef.current) setScannerOpen(true);
      })
      .finally(() => {
        if (mountedRef.current) setScannerPending(false);
      });
  }
  async function submit() {
    if (busyRef.current || info?.status !== "pending") return;
    busyRef.current = true;
    setError(null);
    setBusy(true);
    onBusyChange(true);
    try {
      const result =
        method === "scanned" && scannedId
          ? await approveQrLogin({ id: scannedId, suffix })
          : await approveQrLogin({ code: canonicalCode(code) });
      setApproved(result);
      onSubStepChange(false);
    } catch (err) {
      const message = friendlyError(err);
      setError(message);
      notifyFormErrors(message);
    } finally {
      busyRef.current = false;
      setBusy(false);
      onBusyChange(false);
    }
  }

  const scanned = method === "scanned";
  const requestReady = info?.status === "pending";
  const canSubmit =
    requestReady &&
    (scanned
      ? suffix.length === 4
      : code.replace(/-/g, "").length === CODE_LENGTH);

  useEffect(() => {
    onCanSubmitChange?.(canSubmit);
  }, [canSubmit, onCanSubmitChange]);

  const deviceName = info
    ? [
        info.deviceLabel || "Unknown device",
        info.platform ? devicePlatformLabel(info.platform) : null,
      ]
        .filter(Boolean)
        .join(" · ")
    : "";
  const accountName = info?.accountName ?? user?.name ?? "your account";

  if (approved) {
    return (
      <div className="device-approval-success" role="status">
        <span className="device-approval-success-icon">
          <CircleCheck aria-hidden />
        </span>
        <h2 ref={successRef} tabIndex={-1}>
          Device approved
        </h2>
        <p>
          The other device can now sign in{" "}
          {approved.grantedSelf
            ? "as you"
            : `as ${approved.grantedName ?? "the account"}`}
          .
        </p>
        <Button size="lg" onClick={onDone}>
          Done
        </Button>
      </div>
    );
  }

  return (
    <>
      {method === "choose" ? (
        <div className="device-approval-choices">
          {scanSupported && (
            <LoadingButton
              ref={scanButtonRef}
              variant="outline"
              className="device-approval-choice"
              loading={scannerPending}
              onClick={startScan}
              onPointerEnter={prefetchQrScannerDialog}
              onFocus={prefetchQrScannerDialog}
            >
              <span className="device-approval-choice-icon">
                <ScanQrCode aria-hidden />
              </span>
              <span>
                <strong>Scan QR code</strong>
              </span>
              <ArrowRight aria-hidden />
            </LoadingButton>
          )}
          <Button
            variant="outline"
            className="device-approval-choice"
            onClick={chooseCode}
          >
            <span className="device-approval-choice-icon">
              <Keyboard aria-hidden />
            </span>
            <span>
              <strong>Enter login code</strong>
            </span>
            <ArrowRight aria-hidden />
          </Button>
          <p className="device-approval-note">
            <ShieldCheck aria-hidden />
            Only approve a device you’re signing in to.
          </p>
        </div>
      ) : (
        <form
          id={formId ?? `${id}-approve`}
          className="device-approval-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (canSubmit && !busyRef.current) void submit();
          }}
        >
          {scanned ? (
            <>
              <div className="device-approval-scanned">
                <Check aria-hidden />
                QR code scanned
              </div>
              <div className="device-approval-request-slot">
                {infoError ? (
                  <div className="device-approval-request-error" role="alert">
                    <p>{infoError}</p>
                    <Button
                      variant="outline"
                      onClick={() => setInfoAttempt((value) => value + 1)}
                    >
                      <RotateCw aria-hidden />
                      Try again
                    </Button>
                  </div>
                ) : info === null ? (
                  <dl
                    className="device-approval-request"
                    role="status"
                    aria-label="Checking the device…"
                  >
                    <div>
                      <dt>
                        <MonitorSmartphone aria-hidden />
                        Device
                      </dt>
                      <dd>
                        <TextBar className="w-32" />
                      </dd>
                    </div>
                    <div>
                      <dt>Signs in as</dt>
                      <dd>
                        <TextBar className="w-24" />
                      </dd>
                    </div>
                    <div>
                      <dt>Expires</dt>
                      <dd>
                        <TextBar className="w-28" />
                      </dd>
                    </div>
                  </dl>
                ) : info.status !== "pending" ? (
                  <div className="device-approval-request-error" role="status">
                    <h2>
                      {info.status === "approved"
                        ? "Already approved"
                        : "Code no longer valid"}
                    </h2>
                    <p>
                      Show a fresh QR code on the other device and scan it
                      again.
                    </p>
                    {scanSupported && (
                      <LoadingButton
                        variant="outline"
                        loading={scannerPending}
                        onClick={startScan}
                        onPointerEnter={prefetchQrScannerDialog}
                        onFocus={prefetchQrScannerDialog}
                      >
                        <ScanQrCode aria-hidden />
                        Scan again
                      </LoadingButton>
                    )}
                  </div>
                ) : (
                  <dl className="device-approval-request">
                    <div>
                      <dt>
                        <MonitorSmartphone aria-hidden />
                        Device
                      </dt>
                      <dd>{deviceName}</dd>
                    </div>
                    <div>
                      <dt>Signs in as</dt>
                      <dd>{accountName}</dd>
                    </div>
                    {info.expiresAt && (
                      <div>
                        <dt>Expires</dt>
                        <dd>{fmtDateTime(info.expiresAt)}</dd>
                      </div>
                    )}
                  </dl>
                )}
              </div>
              {(info === null || requestReady) && (
                <Field>
                  <FieldLabel htmlFor={`${id}-suffix`}>
                    Last 4 characters
                  </FieldLabel>
                  <SuffixInput
                    id={`${id}-suffix`}
                    disabled={busy || !requestReady}
                    value={suffix}
                    onChange={(value) => {
                      setSuffix(value);
                      setError(null);
                    }}
                    error={error}
                  />
                </Field>
              )}
            </>
          ) : (
            <Field>
              <FieldLabel htmlFor={`${id}-code`}>Login code</FieldLabel>
              <Input
                ref={codeRef}
                id={`${id}-code`}
                disabled={busy}
                className="device-approval-code"
                value={code}
                onChange={(event) => {
                  const next = canonicalCode(event.target.value);
                  if (next !== code) {
                    interactedRef.current = true;
                    setInfo(null);
                  }
                  setCode(next);
                  setError(null);
                }}
                onPaste={(event) => {
                  event.preventDefault();
                  const next = canonicalCode(
                    event.clipboardData.getData("text"),
                  );
                  if (next !== code) {
                    interactedRef.current = true;
                    setInfo(null);
                  }
                  setCode(next);
                  setError(null);
                }}
                placeholder={CODE_PLACEHOLDER}
                maxLength={CODE_PLACEHOLDER.length}
                autoCapitalize="characters"
                autoCorrect="off"
                autoComplete="off"
                spellCheck={false}
                enterKeyHint="done"
                aria-invalid={!!error}
              />
            </Field>
          )}
          {!scanned && (
            <div className="device-approval-request-slot">
              {code.replace(/-/g, "").length === CODE_LENGTH ? (
                infoError ? (
                  <div className="device-approval-request-error" role="alert">
                    <p>{infoError}</p>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setInfoAttempt((value) => value + 1)}
                    >
                      Try again
                    </Button>
                  </div>
                ) : !info ? (
                  <dl
                    className="device-approval-request"
                    role="status"
                    aria-label="Checking the device…"
                  >
                    <div>
                      <dt>Device</dt>
                      <dd>
                        <TextBar className="w-32" />
                      </dd>
                    </div>
                    <div>
                      <dt>Signs in as</dt>
                      <dd>
                        <TextBar className="w-24" />
                      </dd>
                    </div>
                    <div>
                      <dt>Expires</dt>
                      <dd>
                        <TextBar className="w-28" />
                      </dd>
                    </div>
                  </dl>
                ) : info.status !== "pending" ? (
                  <p role="status">
                    This code is no longer valid. Ask for a new code.
                  </p>
                ) : (
                  <dl className="device-approval-request">
                    <div>
                      <dt>Device</dt>
                      <dd>{deviceName}</dd>
                    </div>
                    <div>
                      <dt>Signs in as</dt>
                      <dd>{accountName}</dd>
                    </div>
                    {info.expiresAt && (
                      <div>
                        <dt>Expires</dt>
                        <dd>{fmtDateTime(info.expiresAt)}</dd>
                      </div>
                    )}
                  </dl>
                )
              ) : null}
            </div>
          )}
          {!approveInBar && (!scanned || info === null || requestReady) && (
            <LoadingButton
              type="submit"
              size="lg"
              disabled={!canSubmit}
              loading={busy}
            >
              <ShieldCheck aria-hidden />
              Approve device
            </LoadingButton>
          )}
          {!scanned ? (
            scanSupported && (
              <LoadingButton
                variant="ghost"
                size="lg"
                disabled={busy}
                loading={scannerPending}
                onClick={startScan}
                onPointerEnter={prefetchQrScannerDialog}
                onFocus={prefetchQrScannerDialog}
              >
                <ScanQrCode aria-hidden />
                Scan QR code instead
              </LoadingButton>
            )
          ) : (
            <Button
              variant="ghost"
              size="lg"
              disabled={busy}
              onClick={chooseCode}
            >
              <Keyboard aria-hidden />
              Enter full code instead
            </Button>
          )}
        </form>
      )}
      {scannerOpen && scanSupported && (
        <LazyLoadBoundary
          resetKey={scannerRetry}
          fallback={
            <div className="screen-notice screen-notice-error" role="alert">
              <div className="min-w-0 flex-1">
                Could not open the scanner. Check your connection and try again.
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setScannerRetry((value) => value + 1)}
              >
                Try again
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setScannerOpen(false)}
              >
                Close
              </Button>
            </div>
          }
        >
          <Suspense fallback={null}>
            <QrScannerDialog
              open={scannerOpen}
              finalFocus={() =>
                method === "code"
                  ? codeRef.current
                  : method === "choose"
                    ? scanButtonRef.current
                    : (document.getElementById(`${id}-suffix`) ?? false)
              }
              onOpenChange={setScannerOpen}
              onUseCode={chooseCode}
              onScan={(requestId) => {
                interactedRef.current = true;
                setScannedId(requestId);
                setSuffix("");
                setInfo(null);
                setInfoError(null);
                setInfoAttempt((value) => value + 1);
                setError(null);
                setMethod("scanned");
                onSubStepChange(true);
                setScannerOpen(false);
              }}
            />
          </Suspense>
        </LazyLoadBoundary>
      )}
    </>
  );
}
