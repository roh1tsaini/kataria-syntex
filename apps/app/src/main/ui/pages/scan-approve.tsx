import { useEffect, useRef, useState } from "react";
import { useParams, Navigate, Link } from "react-router-dom";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import type { QrLoginInfo } from "@kataria-syntex/shared/devices";
import { DeviceRequest } from "@/ui/components/approval-facts";
import { ApprovalScreen } from "@/ui/components/approval-screen";
import { LoadingButton } from "@/ui/components/loading-button";
import {
  APPROVE_TEXT,
  APPROVE_TITLE,
  ScanApproveSkeleton,
} from "@/ui/components/public-skeletons";
import { SuffixInput } from "@/ui/components/suffix-input";
import { Button } from "@/ui/components/ui/button";
import { Field, FieldLabel } from "@/ui/components/ui/field";
import { LoadErrorNotice } from "@/ui/components/ui/load-error-notice";
import { ThemeSelect } from "@/ui/components/ui/theme-select";
import { notifyFormErrors } from "@/ui/lib/form-errors";

/**
 * Approve page opened by scanning the login QR from any camera device.
 * Requires a session on THIS device; signs the waiting device in as the
 * signed-in account. Approval needs the last 4 characters of the code shown
 * on the waiting device, so a forwarded link cannot approve.
 */
export function ScanApprovePage() {
  const { id = "" } = useParams();
  const status = useAuth((s) => s.status);
  const getQrLoginInfo = useAuth((s) => s.getQrLoginInfo);
  const approveQrLogin = useAuth((s) => s.approveQrLogin);
  const [info, setInfo] = useState<QrLoginInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [approvedAs, setApprovedAs] = useState<string | null>(null);
  const [infoError, setInfoError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [suffix, setSuffix] = useState("");
  const [reloadToken, setReloadToken] = useState(0);
  const titleRef = useRef<HTMLHeadingElement>(null);
  // The button that approved is gone, so the answer takes the focus.
  useEffect(() => {
    if (approvedAs) titleRef.current?.focus();
  }, [approvedAs]);

  useEffect(() => {
    if (status !== "authed" || !id) return;
    let cancelled = false;
    setInfo(null);
    setInfoError(null);
    getQrLoginInfo({ id })
      .then((res) => {
        if (!cancelled) setInfo(res);
      })
      .catch((err) => {
        if (!cancelled) setInfoError(friendlyError(err));
      });
    return () => {
      cancelled = true;
    };
  }, [status, id, reloadToken, getQrLoginInfo]);

  if (!id) return <Navigate to="/" replace />;

  if (status === "guest")
    return (
      <Navigate
        to={`/auth?next=${encodeURIComponent(`/login/scan/${id}`)}`}
        replace
      />
    );

  if (status === "loading") return <ScanApproveSkeleton />;

  const ready = info?.status === "pending" && suffix.length === 4;

  const approve = async () => {
    if (!ready || busy) return;
    setSubmitError(null);
    setBusy(true);
    try {
      const res = await approveQrLogin({ id, suffix });
      setApprovedAs(
        res.grantedSelf ? "you" : (res.grantedName ?? "the account"),
      );
    } catch (err) {
      const message = friendlyError(err);
      setSubmitError(message);
      notifyFormErrors(message);
    } finally {
      setBusy(false);
    }
  };

  const refused = info?.status === "expired" || info?.status === "not_found";
  const done = approvedAs !== null || refused || info?.status === "approved";

  return (
    <ApprovalScreen
      home
      theme={<ThemeSelect variant="icon" />}
      titleRef={titleRef}
      title={
        approvedAs
          ? "Approved"
          : refused
            ? "Code no longer valid"
            : done
              ? "Already approved"
              : APPROVE_TITLE
      }
      text={
        approvedAs
          ? `${info?.deviceLabel || "That device"} can now sign in as ${approvedAs}.`
          : refused
            ? "Ask the other device to show a fresh QR code."
            : done
              ? undefined
              : APPROVE_TEXT
      }
    >
      {done ? (
        <Button
          render={<Link to="/" />}
          nativeButton={false}
          size="lg"
          className="w-full"
        >
          Go home
        </Button>
      ) : infoError ? (
        <LoadErrorNotice
          message={infoError}
          busy={false}
          onRetry={() => setReloadToken((token) => token + 1)}
        />
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void approve();
          }}
        >
          <DeviceRequest info={info} />
          <Field data-invalid={Boolean(submitError)}>
            <FieldLabel htmlFor="code-suffix">Last 4 characters</FieldLabel>
            <SuffixInput
              id="code-suffix"
              readOnly={busy}
              value={suffix}
              onChange={(next) => {
                setSuffix(next);
                setSubmitError(null);
              }}
              error={submitError}
            />
          </Field>
          <LoadingButton
            type="submit"
            size="lg"
            className="auth-primary-action"
            disabled={!ready}
            loading={busy}
          >
            Approve device
          </LoadingButton>
        </form>
      )}
    </ApprovalScreen>
  );
}
