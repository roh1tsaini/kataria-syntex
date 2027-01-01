import { Suspense, useEffect, useId, useRef, useState } from "react";
import { CircleCheck, Keyboard, ScanQrCode } from "lucide-react";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import type { QrApproveOutcome } from "@kataria-syntex/shared/auth";
import type { QrLoginInfo } from "@kataria-syntex/shared/devices";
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
import { DeviceRequest } from "@/ui/components/approval-facts";
import { SettingsActionRow } from "@/ui/components/settings-group";
import { SuffixInput } from "@/ui/components/suffix-input";
import { Button } from "@/ui/components/ui/button";
import { LazyLoadBoundary } from "@/ui/components/ui/lazy-boundary";
import { LoadErrorNotice } from "@/ui/components/ui/load-error-notice";
import { LoadingButton } from "@/ui/components/loading-button";
import { CodeInput, dashedCode } from "@/ui/components/code-input";
import { Field, FieldLabel } from "@/ui/components/ui/field";
import { notifyFormErrors } from "@/ui/lib/form-errors";
import "@/ui/styles/device-approval.css";

const CODE_LENGTH = 16;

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
        : method === "code" && code.length === CODE_LENGTH
          ? ({ code } as const)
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
          : await approveQrLogin({ code: dashedCode(code) });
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
  const refused = info !== null && !requestReady;
  const canSubmit =
    requestReady &&
    (scanned ? suffix.length === 4 : code.length === CODE_LENGTH);

  useEffect(() => {
    onCanSubmitChange?.(canSubmit);
  }, [canSubmit, onCanSubmitChange]);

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
          <div className="settings-list">
            <SettingsActionRow
              ref={scanButtonRef}
              icon={<ScanQrCode />}
              label="Scan QR code"
              busy={scannerPending}
              onClick={startScan}
              onPointerEnter={prefetchQrScannerDialog}
              onFocus={prefetchQrScannerDialog}
            />
            <SettingsActionRow
              icon={<Keyboard />}
              label="Enter code"
              onClick={chooseCode}
            />
          </div>
          <p className="device-approval-note">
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
          {!scanned && (
            <Field data-invalid={Boolean(error)}>
              <FieldLabel htmlFor={`${id}-code`}>Login code</FieldLabel>
              <CodeInput
                ref={codeRef}
                id={`${id}-code`}
                length={CODE_LENGTH}
                readOnly={busy}
                value={code}
                onCode={(next) => {
                  if (next !== code) {
                    interactedRef.current = true;
                    setInfo(null);
                  }
                  setCode(next);
                  setError(null);
                }}
                autoComplete="off"
                enterKeyHint="done"
                aria-invalid={!!error}
              />
            </Field>
          )}
          <div className="device-approval-request-slot">
            {!scanned && code.length < CODE_LENGTH ? null : infoError ? (
              <LoadErrorNotice
                message={infoError}
                busy={false}
                onRetry={() => setInfoAttempt((value) => value + 1)}
              />
            ) : info === null || requestReady ? (
              <div role="status">
                <DeviceRequest info={info} />
              </div>
            ) : (
              <div className="device-approval-refused" role="status">
                <h2>
                  {info.status === "approved"
                    ? "Already approved"
                    : "Code no longer valid"}
                </h2>
                <p>Ask the other device to show a fresh QR code.</p>
              </div>
            )}
          </div>
          {scanned && (info === null || requestReady) && !infoError && (
            <Field data-invalid={Boolean(error)}>
              <FieldLabel htmlFor={`${id}-suffix`}>
                Last 4 characters
              </FieldLabel>
              <SuffixInput
                id={`${id}-suffix`}
                readOnly={busy}
                value={suffix}
                onChange={(value) => {
                  setSuffix(value);
                  setError(null);
                }}
                error={error}
              />
            </Field>
          )}
          {!approveInBar && (!scanned || info === null || requestReady) && (
            <LoadingButton
              type="submit"
              size="lg"
              disabled={!canSubmit}
              loading={busy}
            >
              Approve device
            </LoadingButton>
          )}
          {scanSupported && (!scanned || refused) && (
            <LoadingButton
              variant={scanned ? "outline" : "ghost"}
              size="lg"
              disabled={busy}
              loading={scannerPending}
              onClick={startScan}
              onPointerEnter={prefetchQrScannerDialog}
              onFocus={prefetchQrScannerDialog}
            >
              <ScanQrCode aria-hidden />
              {scanned ? "Scan again" : "Scan QR code instead"}
            </LoadingButton>
          )}
          {scanned && (
            <Button
              variant="ghost"
              size="lg"
              disabled={busy}
              onClick={chooseCode}
            >
              <Keyboard aria-hidden />
              Enter code instead
            </Button>
          )}
        </form>
      )}
      {scannerOpen && scanSupported && (
        <LazyLoadBoundary
          resetKey={scannerRetry}
          fallback={
            <LoadErrorNotice
              message="Could not open the scanner. Check your connection and try again."
              busy={false}
              onRetry={() => setScannerRetry((value) => value + 1)}
            />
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
