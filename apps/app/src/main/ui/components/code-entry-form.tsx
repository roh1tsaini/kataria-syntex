import { type ReactNode, useRef, useState } from "react";
import { Camera, CameraOff, CheckCircle2 } from "lucide-react";
import { friendlyError } from "@kataria-syntex/app-core";
import { useCameraScanner } from "@/ui/hooks/use-camera-scanner";
import { SuffixInput } from "@/ui/components/suffix-input";
import { IconButton } from "@/ui/components/icon-button";
import { Button } from "@/ui/components/ui/button";
import { LoadingButton } from "@/ui/components/loading-button";
import { Input } from "@/ui/components/ui/input";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/ui/components/ui/field";
import "@/ui/styles/signed-out.css";

type CodeEntryFormProps = {
  submitCode: (code: string) => Promise<unknown>;
  submitScanned: (id: string, suffix: string) => Promise<unknown>;
  label: string;
  description: string;
  scanHint: string;
  buttonLabel: string;
  success?: ReactNode;
  onBusyChange?: (busy: boolean) => void;
};

/** Stored login-code shape — 16 chars grouped into fours (server/lib/token.ts). */
const CODE_PLACEHOLDER = "XXXX-XXXX-XXXX-XXXX";
/** Dashes are display separators; the server stores the 16 characters. */
const CODE_LENGTH = CODE_PLACEHOLDER.replace(/-/g, "").length;

/** Uppercase alphanumerics regrouped into 4s with dashes — the exact stored shape. */
function canonicalCode(value: string): string {
  const alnum = value.replace(/[^A-Z0-9]/gi, "").toUpperCase();
  return (alnum.match(/.{1,4}/g) ?? []).join("-");
}

export function CodeEntryForm({
  submitCode,
  submitScanned,
  label,
  description,
  scanHint,
  buttonLabel,
  success,
  onBusyChange,
}: CodeEntryFormProps) {
  const [code, setCode] = useState("");
  const [scannedId, setScannedId] = useState<string | null>(null);
  const [suffix, setSuffix] = useState("");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [approved, setApproved] = useState(false);
  const [scanning, setScanning] = useState(false);
  const { videoRef, scanError } = useCameraScanner((id) => {
    // A scan carries the request id only — the approver must still type the
    // code's last 4 characters from the waiting screen before approving.
    setScanning(false);
    setScannedId(id);
    setSuffix("");
    setError(null);
  }, scanning);

  // Login codes are the 16-char unambiguous alphabet grouped
  // "XXXX-XXXX-XXXX-XXXX" (server/lib/token.ts). Accept typed input with or
  // without dashes and always submit the canonical dashed form — the server
  // matches codes exactly as stored.
  const run = async (c: string) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setError(null);
    setBusy(true);
    onBusyChange?.(true);
    try {
      await submitCode(canonicalCode(c));
      if (success) setApproved(true);
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
      busyRef.current = false;
      onBusyChange?.(false);
    }
  };

  const runScanned = async () => {
    if (!scannedId || busyRef.current) return;
    busyRef.current = true;
    setError(null);
    setBusy(true);
    onBusyChange?.(true);
    try {
      await submitScanned(scannedId, suffix);
      if (success) setApproved(true);
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
      busyRef.current = false;
      onBusyChange?.(false);
    }
  };

  const scanned = scannedId !== null;
  const canSubmit = scanned
    ? suffix.length === 4
    : code.replace(/[^A-Z0-9]/g, "").length === CODE_LENGTH;

  if (approved) {
    return (
      <div className="approval-success" role="status">
        <CheckCircle2 className="size-10 text-primary" aria-hidden />
        {success}
      </div>
    );
  }

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!canSubmit || busy) return;
        if (scanned) void runScanned();
        else void run(code);
      }}
    >
      <FieldGroup>
        {scanned ? (
          <Field>
            <FieldLabel htmlFor="code-suffix">Code ends in</FieldLabel>
            <SuffixInput
              id="code-suffix"
              disabled={busy}
              value={suffix}
              onChange={(next) => {
                setSuffix(next);
                setError(null);
              }}
              error={error}
              describedBy="code-entry-error"
            />
            <FieldDescription>
              QR scanned. Type the last 4 characters of the code shown on the
              other device.
            </FieldDescription>
            {error && <FieldError id="code-entry-error">{error}</FieldError>}
          </Field>
        ) : (
          <Field>
            <FieldLabel htmlFor="code-entry">{label}</FieldLabel>
            <Input
              id="code-entry"
              disabled={busy}
              value={code}
              onChange={(e) => {
                setCode(
                  e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, ""),
                );
                setError(null);
              }}
              placeholder={CODE_PLACEHOLDER}
              maxLength={CODE_PLACEHOLDER.length}
              autoCapitalize="characters"
              autoCorrect="off"
              spellCheck={false}
              aria-invalid={!!error}
              aria-describedby={error ? "code-entry-error" : undefined}
            />
            <FieldDescription>{description}</FieldDescription>
            {error && <FieldError id="code-entry-error">{error}</FieldError>}
          </Field>
        )}
      </FieldGroup>

      {scanning && (
        <div className="qr-camera-frame">
          <video
            ref={videoRef}
            playsInline
            muted
            className="aspect-video w-full object-cover"
          />
          <span className="qr-camera-hint">{scanHint}</span>
        </div>
      )}
      {scanError && (
        <p className="text-xs text-muted-foreground">{scanError}</p>
      )}

      <div className="flex gap-2">
        <LoadingButton
          type="submit"
          size="lg"
          className="flex-1 touch-44"
          disabled={!canSubmit}
          loading={busy}
        >
          {buttonLabel}
        </LoadingButton>
        {!scanned && (
          <IconButton
            type="button"
            size="icon-lg"
            shape="circle"
            onClick={() => setScanning((s) => !s)}
            disabled={busy}
            aria-label={scanning ? "Stop camera" : "Scan QR with camera"}
            title={scanning ? "Stop camera" : "Scan QR with camera"}
          >
            {scanning ? <CameraOff /> : <Camera />}
          </IconButton>
        )}
      </div>
      {scanned && (
        <Button
          type="button"
          variant="link"
          disabled={busy}
          className="self-start px-0"
          onClick={() => {
            setScannedId(null);
            setSuffix("");
            setError(null);
          }}
        >
          Use the full code
        </Button>
      )}
    </form>
  );
}
