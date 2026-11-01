import { useEffect, useState } from "react";
import { useParams, Navigate, Link } from "react-router-dom";
import { motion, useReducedMotion } from "motion/react";
import { ArrowLeft, CheckCircle2, RefreshCw, ShieldCheck } from "lucide-react";
import { api, useAuth, friendlyError } from "@kataria-syntex/app-core";
import type {
  QrLoginInfo,
  StaffAccount,
  QrApproveOutcome,
} from "@kataria-syntex/shared";
import { StaffTargetField } from "@/ui/components/staff-target-field";
import { BrandLockup } from "@/ui/components/brand";
import { IconButton } from "@/ui/components/icon-button";
import { LeadTile } from "@/ui/components/lead-tile";
import { LoadingButton } from "@/ui/components/loading-button";
import { Button } from "@/ui/components/ui/button";
import { ThemeSelect } from "@/ui/components/ui/theme-select";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/ui/components/ui/card";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/ui/components/ui/field";
import { Skeleton } from "@/ui/components/motion";
import { ScanApproveSkeleton } from "@/ui/components/page-skeletons";
import { SuffixInput } from "@/ui/components/suffix-input";
import { EASE_OUT } from "@/ui/lib/motion";
import "@/ui/styles/signed-out.css";

/**
 * Approve page opened by scanning the login QR from any camera device.
 * Requires a session on THIS device; grants the waiting device either the
 * named account or your own. Approval needs the last 4 characters of the
 * code shown on the waiting device, so a forwarded link cannot approve.
 */
export function ScanApprovePage() {
  const reduceMotion = useReducedMotion();
  const { id = "" } = useParams();
  const status = useAuth((s) => s.status);
  const user = useAuth((s) => s.user);
  const [selected, setSelected] = useState<StaffAccount | null>(null);
  const [claimMethod, setClaimMethod] = useState<"qr" | "otp">("qr");
  const [outcome, setOutcome] = useState<QrApproveOutcome | null>(null);
  const isOwner = useAuth((s) => s.user?.role === "super_admin");
  const approveQrLoginBySuffix = useAuth((s) => s.approveQrLoginBySuffix);
  const [info, setInfo] = useState<QrLoginInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [approvedAs, setApprovedAs] = useState<string | null>(null);
  const [infoError, setInfoError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [suffix, setSuffix] = useState("");
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    if (status !== "authed" || !isOwner || !id) return;
    let cancelled = false;
    setInfo(null);
    setSelected(null);
    setInfoError(null);
    api<QrLoginInfo>(`/auth/qr/info?id=${encodeURIComponent(id)}`)
      .then((res) => {
        if (!cancelled) setInfo(res);
      })
      .catch((err) => {
        if (!cancelled) setInfoError(friendlyError(err));
      });
    return () => {
      cancelled = true;
    };
  }, [status, isOwner, id, reloadToken]);

  if (!id || status === "guest")
    return (
      <Navigate
        to={`/auth?next=${encodeURIComponent(`/login/scan/${id}`)}`}
        replace
      />
    );

  if (status === "loading") return <ScanApproveSkeleton />;
  if (!isOwner) return <Navigate to="/" replace />;

  const infoLoaded = info !== null && !infoError;
  const target = info?.purpose === "owner" ? user?.id : selected?.id;
  const targetReady =
    info?.purpose === "owner"
      ? !!info.ownerProofReady && !!user?.id
      : info?.purpose === "staff" &&
        !!selected &&
        selected.status === "active" &&
        (selected.role === "admin" || selected.role === "packer") &&
        (!info.identifier || selected.phone === info.identifier);
  const ready =
    infoLoaded &&
    info.status === "pending" &&
    targetReady &&
    !!target &&
    suffix.length === 4;

  const retryInfo = () => {
    setInfo(null);
    setInfoError(null);
    setSubmitError(null);
    setReloadToken((token) => token + 1);
  };

  const approve = async () => {
    if (!ready || !target || busy) return;
    setSubmitError(null);
    setBusy(true);
    try {
      const res = await approveQrLoginBySuffix(
        id,
        suffix,
        target,
        info?.purpose === "staff" ? claimMethod : "qr",
      );
      setOutcome(res);
      setApprovedAs(
        res.grantedSelf ? "you" : (res.grantedName ?? "the account"),
      );
    } catch (err) {
      setSubmitError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };

  const expiredOrUsed =
    info && (info.status === "expired" || info.status === "not_found");
  const alreadyApproved = info?.status === "approved";

  return (
    <main className="approval-page">
      <header className="public-page-header">
        <BrandLockup />
        <div className="flex items-center gap-2">
          <ThemeSelect variant="icon" />
          <IconButton
            render={<Link to="/" aria-label="Go home" title="Go home" />}
            nativeButton={false}
            shape="circle"
          >
            <ArrowLeft aria-hidden />
          </IconButton>
        </div>
      </header>
      <div className="auth-body">
        <motion.div
          initial={reduceMotion ? false : { opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: reduceMotion ? 0 : 0.2, ease: EASE_OUT }}
          className="approval-frame"
        >
          <Card className="auth-card">
            <CardHeader>
              <LeadTile>
                {approvedAs ? (
                  <CheckCircle2 aria-hidden />
                ) : (
                  <ShieldCheck aria-hidden />
                )}
              </LeadTile>
              <CardTitle
                role="heading"
                aria-level={1}
                className="mt-4 text-2xl font-semibold tracking-tight"
              >
                {approvedAs
                  ? "Approved"
                  : expiredOrUsed
                    ? "Code no longer valid"
                    : alreadyApproved
                      ? "Already approved"
                      : "Approve this login?"}
              </CardTitle>
              <CardDescription>
                {approvedAs ? (
                  <>
                    {outcome?.otp ? (
                      <>
                        Give this code to the staff member:{" "}
                        <strong>{outcome.otp}</strong>
                      </>
                    ) : (
                      <>
                        {info?.deviceLabel || "That device"} can now sign in as{" "}
                        <span className="font-medium text-foreground">
                          {approvedAs}
                        </span>
                        .
                      </>
                    )}
                  </>
                ) : expiredOrUsed ? (
                  "Ask the other device to show a fresh QR code."
                ) : alreadyApproved ? (
                  "This code was already approved."
                ) : (
                  "Check the device, then type the code from its screen."
                )}
              </CardDescription>
            </CardHeader>
            {!approvedAs && !expiredOrUsed && !alreadyApproved && (
              <CardContent className="flex flex-col gap-4">
                {infoError ? (
                  <>
                    <FieldError>{infoError}</FieldError>
                    <Button
                      type="button"
                      variant="outline"
                      size="lg"
                      onClick={retryInfo}
                      className="w-full touch-44"
                    >
                      <RefreshCw className="size-4" aria-hidden />
                      Try again
                    </Button>
                  </>
                ) : (
                  <>
                    {/* Name the requesting device, not just the account. A prompt
                      that only reads "log in as <you>" looks identical whether
                      the QR came from your own second device or from a
                      stranger's link. The label is the requester's own claim,
                      taken off an unauthenticated header — so the row says
                      "Claims to be". "Signs in as" is server-derived; the typed
                      suffix beneath the block is the proof that this person can
                      see the waiting device's screen. */}
                    <dl aria-busy={info === null} className="approval-details">
                      <div className="flex items-baseline justify-between gap-3">
                        <dt className="text-muted-foreground">Claims to be</dt>
                        <dd className="truncate font-medium text-foreground">
                          {info === null ? (
                            <Skeleton className="h-3 w-28" />
                          ) : (
                            info.deviceLabel || "unknown device"
                          )}
                        </dd>
                      </div>
                      <div className="flex items-baseline justify-between gap-3">
                        <dt className="text-muted-foreground">Signs in as</dt>
                        <dd className="truncate font-medium text-foreground">
                          {info === null ? (
                            <Skeleton className="h-3 w-20" />
                          ) : info.purpose === "owner" ? (
                            user?.name
                          ) : (
                            (selected?.name ?? "Choose an account below")
                          )}
                        </dd>
                      </div>
                    </dl>
                    {info !== null && (
                      <form
                        className="flex flex-col gap-4"
                        onSubmit={(e) => {
                          e.preventDefault();
                          if (ready && !busy) void approve();
                        }}
                      >
                        {info.purpose === "owner" && !info.ownerProofReady && (
                          <Button
                            type="button"
                            variant="outline"
                            onClick={retryInfo}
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
                          <FieldLabel htmlFor="code-suffix">
                            Code ends in
                          </FieldLabel>
                          <SuffixInput
                            id="code-suffix"
                            value={suffix}
                            onChange={(next) => {
                              setSuffix(next);
                              setSubmitError(null);
                            }}
                            error={submitError}
                            describedBy="code-suffix-error"
                          />
                          <FieldDescription>
                            The last 4 characters of the code shown on the other
                            device.
                          </FieldDescription>
                        </Field>
                        {submitError && (
                          <FieldError id="code-suffix-error">
                            {submitError}
                          </FieldError>
                        )}
                        <LoadingButton
                          type="submit"
                          size="lg"
                          disabled={!ready}
                          loading={busy}
                          className="w-full touch-44"
                        >
                          Approve login
                        </LoadingButton>
                      </form>
                    )}
                  </>
                )}
              </CardContent>
            )}
            {(approvedAs || expiredOrUsed || alreadyApproved) && (
              <CardContent>
                <Button
                  render={<Link to="/" />}
                  nativeButton={false}
                  size="lg"
                  className="w-full"
                >
                  Go home
                </Button>
              </CardContent>
            )}
          </Card>
        </motion.div>
      </div>
    </main>
  );
}
