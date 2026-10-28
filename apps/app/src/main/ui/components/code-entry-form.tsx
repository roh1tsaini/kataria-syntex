import { useEffect, useId, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Keyboard,
  MonitorSmartphone,
  RefreshCw,
  ScanLine,
  ShieldCheck,
} from "lucide-react";
import { api, friendlyError, useAuth } from "@kataria-syntex/app-core";
import type { QrLoginInfo } from "@kataria-syntex/shared";
import { QrScannerDialog } from "@/ui/components/qr-scanner-dialog";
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
  onBusyChange,
  onDone,
}: {
  onBusyChange: (busy: boolean) => void;
  onDone: () => void;
}) {
  const approveCode = useAuth((s) => s.approveQrLoginByCode);
  const approveScanned = useAuth((s) => s.approveQrLoginBySuffix);
  const [method, setMethod] = useState<"choose" | "code" | "scanned">("choose");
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
  useEffect(() => {
    if (approved) successRef.current?.focus();
  }, [approved]);
  useEffect(() => {
    if (!scannedId) return;
    let cancelled = false;
    setInfo(null);
    setInfoError(null);
    api<QrLoginInfo>(`/auth/qr/info?id=${encodeURIComponent(scannedId)}`)
      .then((result) => {
        if (!cancelled) setInfo(result);
      })
      .catch((err: unknown) => {
        if (!cancelled) setInfoError(friendlyError(err));
      });
    return () => {
      cancelled = true;
    };
  }, [scannedId, infoAttempt]);

  function chooseCode() {
    setScannerOpen(false);
    setMethod("code");
    setScannedId(null);
    setSuffix("");
    setError(null);
  }
  function startScan() {
    setError(null);
    setScannerOpen(true);
  }
  async function submit() {
    if (busyRef.current) return;
    busyRef.current = true;
    setError(null);
    setBusy(true);
    onBusyChange(true);
    try {
      const result =
        method === "scanned" && scannedId
          ? await approveScanned(scannedId, suffix)
          : await approveCode(canonicalCode(code));
      setApproved(result);
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      busyRef.current = false;
      setBusy(false);
      onBusyChange(false);
    }
  }

  if (approved) {
    return (
      <div className="device-approval-success" role="status">
        <span className="device-approval-success-icon">
          <CheckCircle2 aria-hidden />
        </span>
        <h2 ref={successRef} tabIndex={-1}>
          Device approved
        </h2>
        <p>
          The other device is now signed in{" "}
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

  const scanned = method === "scanned";
  const requestReady = info?.status === "pending";
  const canSubmit = scanned
    ? requestReady && suffix.length === 4
    : code.replace(/-/g, "").length === CODE_LENGTH;

  return (
    <>
      {method === "choose" ? (
        <div className="device-approval-choices">
          <p className="device-approval-label">Choose how to connect</p>
          <Button
            ref={scanButtonRef}
            variant="outline"
            className="device-approval-choice"
            onClick={startScan}
          >
            <span className="device-approval-choice-icon">
              <ScanLine aria-hidden />
            </span>
            <span>
              <strong>Scan QR code</strong>
              <span>Use your camera to scan the other device.</span>
            </span>
            <ArrowRight aria-hidden />
          </Button>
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
              <span>Type or paste the code from its screen.</span>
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
          className="device-approval-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (canSubmit && !busyRef.current) void submit();
          }}
        >
          <Button
            type="button"
            variant="ghost"
            className="device-approval-back"
            disabled={busy}
            onClick={() => {
              setMethod("choose");
              setError(null);
            }}
          >
            <ArrowLeft aria-hidden />
            Choose another method
          </Button>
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
                  <Spinner />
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
                  <Button variant="outline" onClick={startScan}>
                    <ScanLine aria-hidden />
                    Scan again
                  </Button>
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
                    <div>
                      <dt>Signs in as</dt>
                      <dd>{info.targetName || "You"}</dd>
                    </div>
                  </dl>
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
                  setCode(canonicalCode(event.target.value));
                  setError(null);
                }}
                onPaste={(event) => {
                  event.preventDefault();
                  setCode(canonicalCode(event.clipboardData.getData("text")));
                  setError(null);
                }}
                placeholder={CODE_PLACEHOLDER}
                maxLength={CODE_PLACEHOLDER.length}
                autoCapitalize="characters"
                autoCorrect="off"
                autoComplete="off"
                spellCheck={false}
                aria-invalid={!!error}
                aria-describedby={error ? `${id}-error` : `${id}-help`}
              />
              <FieldDescription id={`${id}-help`}>
                Use the 16-character code below the QR on the other device’s
                login screen.
              </FieldDescription>
            </Field>
          )}
          {error && <FieldError id={`${id}-error`}>{error}</FieldError>}
          {(!scanned || requestReady) && (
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
            <Button variant="ghost" disabled={busy} onClick={startScan}>
              <ScanLine aria-hidden />
              Scan QR code instead
            </Button>
          ) : (
            <Button variant="ghost" disabled={busy} onClick={chooseCode}>
              <Keyboard aria-hidden />
              Enter full code instead
            </Button>
          )}
        </form>
      )}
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
          setScannedId(requestId);
          setSuffix("");
          setInfo(null);
          setInfoError(null);
          setInfoAttempt((value) => value + 1);
          setError(null);
          setMethod("scanned");
          setScannerOpen(false);
        }}
      />
    </>
  );
}
