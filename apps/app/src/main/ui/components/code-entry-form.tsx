import { lazy, Suspense, useEffect, useId, useRef, useState } from "react";
import {
  ArrowRight,
  Check,
  CircleCheck,
  Keyboard,
  MonitorSmartphone,
  RefreshCw,
  ScanLine,
  ShieldCheck,
} from "lucide-react";
import { api } from "@kataria-syntex/app-core/api";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import type { QrLoginInfo } from "@kataria-syntex/shared/devices";
import { useCameraScanSupported } from "@/ui/hooks/use-camera-available";
const loadQrScannerDialog = () =>
  import("@/ui/components/qr-scanner-dialog").then((m) => ({
    default: m.QrScannerDialog,
  }));
const QrScannerDialog = lazy(loadQrScannerDialog);
// The scanner opens on the first scan tap, so its chunk warms on the intent
// signals before it.
const prefetchQrScannerDialog = () => {
  void loadQrScannerDialog().catch(() => {});
};
import { SuffixInput } from "@/ui/components/suffix-input";
import { Button } from "@/ui/components/ui/button";
import { LoadingButton } from "@/ui/components/loading-button";
import { Input } from "@/ui/components/ui/input";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/ui/components/ui/field";
import { Spinner } from "@/ui/components/ui/spinner";
import "@/ui/styles/device-approval.css";

type ApprovalOutcome = Awaited<
  ReturnType<ReturnType<typeof useAuth.getState>["approveQrLoginByCode"]>
>;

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
  const owner = user?.role === "super_admin";
  const approveCode = useAuth((s) => s.approveQrLoginByCode);
  const approveScanned = useAuth((s) => s.approveQrLoginBySuffix);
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
  const [approved, setApproved] = useState<ApprovalOutcome | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);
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
    if (scanSupported) {
      setMethod("choose");
      onSubStepChange(false);
    } else {
      setMethod("code");
      onSubStepChange(true);
    }
  }, [scanSupported, onSubStepChange]);
  useEffect(() => {
    if (approved) successRef.current?.focus();
  }, [approved]);
  useEffect(() => {
    const lookup =
      method === "scanned" && scannedId
        ? `id=${encodeURIComponent(scannedId)}`
        : method === "code" && code.replace(/-/g, "").length === CODE_LENGTH
          ? `code=${encodeURIComponent(code.replace(/-/g, ""))}`
          : null;
    setInfo(null);
    setInfoError(null);
    if (!owner || !lookup) return;
    let cancelled = false;
    api<QrLoginInfo>(`/auth/qr/info?${lookup}`)
      .then((result) => {
        if (!cancelled) setInfo(result);
      })
      .catch((err: unknown) => {
        if (!cancelled) setInfoError(friendlyError(err));
      });
    return () => {
      cancelled = true;
    };
  }, [scannedId, code, method, owner, infoAttempt]);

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
    if (!scanSupported) return;
    interactedRef.current = true;
    setError(null);
    setScannerOpen(true);
  }
  async function submit() {
    const target = user?.id;
    if (
      busyRef.current ||
      !owner ||
      !target ||
      info?.status !== "pending" ||
      (info.purpose === "owner" && !info.ownerProofReady)
    )
      return;
    busyRef.current = true;
    setError(null);
    setBusy(true);
    onBusyChange(true);
    try {
      const result =
        method === "scanned" && scannedId
          ? await approveScanned(scannedId, suffix, target, "qr")
          : await approveCode(canonicalCode(code), target, "qr");
      setApproved(result);
      onSubStepChange(false);
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      busyRef.current = false;
      setBusy(false);
      onBusyChange(false);
    }
  }

  const scanned = method === "scanned";
  const requestReady = info?.status === "pending";
  const targetReady =
    info?.purpose === "owner" && !!info.ownerProofReady && !!user?.id;
  const canSubmit =
    owner &&
    requestReady &&
    targetReady &&
    (scanned
      ? suffix.length === 4
      : code.replace(/-/g, "").length === CODE_LENGTH);

  useEffect(() => {
    onCanSubmitChange?.(canSubmit);
  }, [canSubmit, onCanSubmitChange]);

  if (!owner) return <p>Only the owner can approve a sign-in.</p>;

  if (approved) {
    return (
      <div className="device-approval-success" role="status">
        <span className="device-approval-success-icon">
          <CircleCheck aria-hidden />
        </span>
        <h2 ref={successRef} tabIndex={-1}>
          Device approved
        </h2>
        {approved.otp ? (
          <p>
            Give this code to the staff member: <strong>{approved.otp}</strong>
          </p>
        ) : (
          <p>
            The other device can now sign in{" "}
            {approved.grantedSelf
              ? "as you"
              : `as ${approved.grantedName ?? "the account"}`}
            .
          </p>
        )}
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
            <Button
              ref={scanButtonRef}
              variant="outline"
              className="device-approval-choice"
              onClick={startScan}
              onPointerEnter={prefetchQrScannerDialog}
              onFocus={prefetchQrScannerDialog}
            >
              <span className="device-approval-choice-icon">
                <ScanLine aria-hidden />
              </span>
              <span>
                <strong>Scan QR code</strong>
              </span>
              <ArrowRight aria-hidden />
            </Button>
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
              {infoError ? (
                <div className="device-approval-request-error" role="alert">
                  <p>{infoError}</p>
                  <Button
                    variant="outline"
                    onClick={() => setInfoAttempt((value) => value + 1)}
                  >
                    <RefreshCw aria-hidden />
                    Try again
                  </Button>
                </div>
              ) : info === null ? (
                <p className="device-approval-loading" role="status">
                  <Spinner aria-hidden />
                  Checking the device…
                </p>
              ) : info.status !== "pending" ? (
                <div className="device-approval-request-error" role="status">
                  <h2>
                    {info.status === "approved"
                      ? "Already approved"
                      : "Code no longer valid"}
                  </h2>
                  <p>
                    Show a fresh QR code on the other device and scan it again.
                  </p>
                  {scanSupported && (
                    <Button
                      variant="outline"
                      onClick={startScan}
                      onPointerEnter={prefetchQrScannerDialog}
                      onFocus={prefetchQrScannerDialog}
                    >
                      <ScanLine aria-hidden />
                      Scan again
                    </Button>
                  )}
                </div>
              ) : (
                <>
                  <dl className="device-approval-request">
                    <div>
                      <dt>
                        <MonitorSmartphone aria-hidden />
                        Claims to be
                      </dt>
                      <dd>{info.deviceLabel || "Unknown device"}</dd>
                    </div>
                    {info.purpose === "owner" && (
                      <div>
                        <dt>Signs in as</dt>
                        <dd>{user?.name}</dd>
                      </div>
                    )}
                  </dl>
                  {info.purpose !== "owner" && (
                    <p>
                      This sign-in request cannot be approved here. Staff sign
                      in with an 8-digit code.
                    </p>
                  )}
                  {info.purpose === "owner" && !info.ownerProofReady && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setInfoAttempt((value) => value + 1)}
                    >
                      Check verification again
                    </Button>
                  )}

                  <Field>
                    <FieldLabel htmlFor={`${id}-suffix`}>
                      Last 4 characters
                    </FieldLabel>
                    <SuffixInput
                      id={`${id}-suffix`}
                      disabled={busy}
                      value={suffix}
                      onChange={(value) => {
                        setSuffix(value);
                        setError(null);
                      }}
                      error={error}
                      describedBy={`${id}-error`}
                    />
                    <FieldDescription>
                      Read these from the login code on the other device.
                    </FieldDescription>
                  </Field>
                </>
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
                aria-describedby={error ? `${id}-error` : `${id}-help`}
              />
              <FieldDescription id={`${id}-help`}>
                Use the 16-character code below the QR on the other device’s
                login screen.
              </FieldDescription>
            </Field>
          )}
          {!scanned &&
            code.replace(/-/g, "").length === CODE_LENGTH &&
            (infoError ? (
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
              <p className="device-approval-loading" role="status">
                <Spinner aria-hidden />
                Checking the device…
              </p>
            ) : info.status !== "pending" ? (
              <p role="status">
                This code is no longer valid. Ask for a new code.
              </p>
            ) : (
              <>
                <dl className="device-approval-request">
                  <div>
                    <dt>Claims to be</dt>
                    <dd>{info.deviceLabel || "Unknown device"}</dd>
                  </div>
                </dl>
                {info.purpose !== "owner" && (
                  <p role="status">
                    This sign-in request cannot be approved here. Staff sign in
                    with an 8-digit code.
                  </p>
                )}
                {info.purpose === "owner" && !info.ownerProofReady && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setInfoAttempt((value) => value + 1)}
                  >
                    Check verification again
                  </Button>
                )}
              </>
            ))}
          {error && <FieldError id={`${id}-error`}>{error}</FieldError>}
          {!approveInBar && (!scanned || requestReady) && (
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
              <Button
                variant="ghost"
                size="lg"
                disabled={busy}
                onClick={startScan}
                onPointerEnter={prefetchQrScannerDialog}
                onFocus={prefetchQrScannerDialog}
              >
                <ScanLine aria-hidden />
                Scan QR code instead
              </Button>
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
      )}
    </>
  );
}
