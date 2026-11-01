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
import type { QrLoginInfo, StaffAccount } from "@kataria-syntex/shared";
import { StaffTargetField } from "@/ui/components/staff-target-field";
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
  const user = useAuth((s) => s.user);
  const owner = user?.role === "super_admin";
  const [selected, setSelected] = useState<StaffAccount | null>(null);
  const [claimMethod, setClaimMethod] = useState<"qr" | "otp">("qr");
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
    setScannerOpen(false);
    setMethod("code");
    setScannedId(null);
    setSelected(null);
    setClaimMethod("qr");
    setSuffix("");
    setError(null);
  }
  function startScan() {
    setError(null);
    setScannerOpen(true);
  }
  async function submit() {
    const target = info?.purpose === "owner" ? user?.id : selected?.id;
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
          ? await approveScanned(
              scannedId,
              suffix,
              target,
              info.purpose === "staff" ? claimMethod : "qr",
            )
          : await approveCode(
              canonicalCode(code),
              target,
              info.purpose === "staff" ? claimMethod : "qr",
            );
      setApproved(result);
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      busyRef.current = false;
      setBusy(false);
      onBusyChange(false);
    }
  }

  if (!owner) return <p>Only the Super Admin can approve a login.</p>;

  if (approved) {
    return (
      <div className="device-approval-success" role="status">
        <span className="device-approval-success-icon">
          <CheckCircle2 aria-hidden />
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

  const scanned = method === "scanned";
  const requestReady = info?.status === "pending";
  const targetReady =
    info?.purpose === "owner"
      ? !!info.ownerProofReady && !!user?.id
      : info?.purpose === "staff" &&
        !!selected &&
        selected.status === "active" &&
        (selected.role === "admin" || selected.role === "packer") &&
        (!info.identifier || selected.phone === info.identifier);
  const canSubmit =
    owner &&
    requestReady &&
    targetReady &&
    (scanned
      ? suffix.length === 4
      : code.replace(/-/g, "").length === CODE_LENGTH);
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
                      <dd>
                        {info.purpose === "owner"
                          ? user?.name
                          : (selected?.name ?? "Choose an account below")}
                      </dd>
                    </div>
                  </dl>
                  {info.purpose === "owner" && !info.ownerProofReady && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setInfoAttempt((value) => value + 1)}
                    >
                      Check verification again
                    </Button>
                  )}
                  <StaffTargetField
                    info={info}
                    selected={selected}
                    onSelect={setSelected}
                    method={claimMethod}
                    onMethodChange={setClaimMethod}
                    disabled={busy}
                  />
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
                    setSelected(null);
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
                    setSelected(null);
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
              <div role="alert">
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
              <p role="status">Checking the device...</p>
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
                {info.purpose === "owner" && !info.ownerProofReady && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setInfoAttempt((value) => value + 1)}
                  >
                    Check verification again
                  </Button>
                )}
                <StaffTargetField
                  info={info}
                  selected={selected}
                  onSelect={setSelected}
                  method={claimMethod}
                  onMethodChange={setClaimMethod}
                  disabled={busy}
                />
              </>
            ))}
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
          setSelected(null);
          setClaimMethod("qr");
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
