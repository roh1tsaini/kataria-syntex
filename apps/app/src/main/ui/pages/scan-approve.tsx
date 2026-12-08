import { useEffect, useRef, useState } from "react";
import { useParams, Navigate, Link } from "react-router-dom";
import { CircleCheck, RefreshCw, ShieldCheck } from "lucide-react";
import { api } from "@kataria-syntex/app-core/api";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import type { QrLoginInfo } from "@kataria-syntex/shared/devices";
import { BrandLockup } from "@/ui/components/brand";
import { BackButton } from "@/ui/components/icon-button";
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
import { toast } from "@/ui/components/toast";
import { Skeleton } from "@/ui/components/motion";
import { ScanApproveSkeleton } from "@/ui/components/page-skeletons";
import { SuffixInput } from "@/ui/components/suffix-input";
import "@/ui/styles/signed-out.css";

/**
 * Approve page opened by scanning the login QR from any camera device.
 * Requires a session on THIS device; grants the waiting device either the
 * named account or your own. Approval needs the last 4 characters of the
 * code shown on the waiting device, so a forwarded link cannot approve.
 */
export function ScanApprovePage() {
  const { id = "" } = useParams();
  const status = useAuth((s) => s.status);
  const user = useAuth((s) => s.user);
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

  // A signed-in staff member is sent home; say why once before the redirect.
  const ownerToastShown = useRef(false);
  useEffect(() => {
    if (status !== "authed" || isOwner || ownerToastShown.current) return;
    ownerToastShown.current = true;
    toast.info("Only the owner can approve a sign-in.");
  }, [status, isOwner]);

  if (!id) return <Navigate to="/" replace />;

  if (status === "guest")
    return (
      <Navigate
        to={`/auth?next=${encodeURIComponent(`/login/scan/${id}`)}`}
        replace
      />
    );

  if (status === "loading") return <ScanApproveSkeleton />;
  if (status === "authed" && !isOwner) return <Navigate to="/" replace />;

  const infoLoaded = info !== null && !infoError;
  const target = user?.id;
  const targetReady =
    info?.purpose === "owner" && !!info.ownerProofReady && !!user?.id;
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
      const res = await approveQrLoginBySuffix(id, suffix, target, "qr");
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
        <div className="flex min-w-0 items-center gap-2">
          <BackButton
            label="Go home"
            render={<Link to="/" />}
            nativeButton={false}
          />
          <BrandLockup />
        </div>
        <ThemeSelect variant="icon" />
      </header>
      <div className="auth-body">
        <div className="approval-frame approval-enter">
          <Card className="auth-card">
            <CardHeader>
              <LeadTile>
                {approvedAs ? (
                  <CircleCheck aria-hidden />
                ) : (
                  <ShieldCheck aria-hidden />
                )}
              </LeadTile>
              <CardTitle
                role="heading"
                aria-level={1}
                className="auth-title mt-4"
              >
                {approvedAs
                  ? "Approved"
                  : expiredOrUsed
                    ? "Code no longer valid"
                    : alreadyApproved
                      ? "Already approved"
                      : "Sign in another device?"}
              </CardTitle>
              <CardDescription>
                {approvedAs ? (
                  <>
                    {info?.deviceLabel || "That device"} can now sign in as the
                    owner.
                  </>
                ) : expiredOrUsed ? (
                  "Ask the other device to show a fresh QR code."
                ) : alreadyApproved ? null : (
                  "Check the owner device, then type the code from its screen."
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
                      className="w-full"
                    >
                      <RefreshCw aria-hidden />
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
                        <dd className="font-medium text-foreground">
                          {info === null ? (
                            <Skeleton className="h-3 w-28 max-w-full" />
                          ) : (
                            info.deviceLabel || "unknown device"
                          )}
                        </dd>
                      </div>
                      {(info === null || info.purpose === "owner") && (
                        <div className="flex items-baseline justify-between gap-3">
                          <dt className="text-muted-foreground">Signs in as</dt>
                          <dd className="font-medium text-foreground">
                            {info === null ? (
                              <Skeleton className="h-3 w-20 max-w-full" />
                            ) : (
                              user?.name
                            )}
                          </dd>
                        </div>
                      )}
                    </dl>
                    {info !== null && info.purpose !== "owner" && (
                      <p>
                        This sign-in request cannot be approved here. Staff sign
                        in with an 8-digit code.
                      </p>
                    )}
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
                            size="lg"
                            onClick={retryInfo}
                          >
                            Check verification again
                          </Button>
                        )}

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
                          className="w-full"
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
        </div>
      </div>
    </main>
  );
}
