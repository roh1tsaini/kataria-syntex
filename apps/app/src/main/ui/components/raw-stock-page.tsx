import { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  canWork,
  fmtDay,
  fmtKg,
  rawStockPhysicalCheckInputSchema,
  rawStockWeightCorrectionInputSchema,
  type RawEntry,
  type RawStockEvidencePage,
} from "@kataria-syntex/shared";
import {
  RawStockSaveController,
  friendlyError,
  formatReceiptWeight,
  toastSuccess,
  useAuth,
  type RawStockSaveState,
} from "@kataria-syntex/app-core";
import { fetchRawStockEvidence } from "@/lib/business-api";
import { readReceiptSaveContext } from "@/lib/receipt-save-context";
import { RawStockFacts } from "./raw-stock-facts";
import { LoadingButton } from "./loading-button";
import { Skeleton } from "./motion";
import { nearestScrollContainer, WorkPage } from "./work-page";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
import { QueryMore } from "./query-more";
import { ScreenNotice } from "./screen-notice";
import { Button } from "./ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "./ui/field";
import { WeightInput } from "./weight-input";
import { Textarea } from "./ui/textarea";

type Mode = "view" | "physical-check" | "weight-correction";
const weightText = (value: number | null) =>
  value === null ? "" : String(value);
const enteredWeight = (value: string) =>
  value.trim() === "" ? null : Number(value);

/**
 * The receipt stock work page: facts, evidence and the physical check /
 * weight-correction forms. Shown as a nested task layer above the receipt
 * page; Back returns to the receipt draft. Not a dialog — normal page
 * semantics with a heading and Back.
 */
export function RawStockPage({
  entry,
  initialCheck = false,
  onBack,
  onChanged,
}: {
  entry: RawEntry;
  initialCheck?: boolean;
  onBack: () => void;
  onChanged: () => void;
}) {
  const canManage = canWork(
    useAuth((state) => state.user),
    "receipts.manage",
  );
  const formId = useId();
  const titleRef = useRef<HTMLHeadingElement | null>(null);
  const formRef = useRef<HTMLDivElement>(null);
  const recoveryRef = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState<RawStockEvidencePage | null>(null);
  const [mode, setMode] = useState<Mode>(
    initialCheck && canManage ? "physical-check" : "view",
  );
  const [loading, setLoading] = useState(true);
  const [moreLoading, setMoreLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [remaining, setRemaining] = useState("");
  const [net, setNet] = useState("");
  const [gross, setGross] = useState("");
  const [tare, setTare] = useState("");
  const [reason, setReason] = useState("");
  const [save, setSave] = useState<RawStockSaveState>({ status: "idle" });
  const controller = useRef<RawStockSaveController | null>(null);
  const sequence = useRef(0);
  const morePending = useRef(false);
  const busy = save.status === "saving" || save.status === "checking";
  const uncertain = save.status === "uncertain";
  const stale = save.status === "rejected" && save.freshInputRequired === true;
  const locked = busy || uncertain;
  const hasPage = page !== null;

  // A pending or uncertain save holds the browser-history trap and blocks in-app navigation.
  usePendingSaveGuard(locked);

  useEffect(() => {
    if (save.status === "uncertain" || save.status === "rejected")
      recoveryRef.current?.focus();
  }, [save]);

  useEffect(() => {
    if (loading || !hasPage) return;
    nearestScrollContainer(formRef.current)?.scrollTo({ top: 0 });
    if (mode === "view") titleRef.current?.focus({ preventScroll: true });
    else
      formRef.current?.querySelector<HTMLInputElement>("input")?.focus({
        preventScroll: true,
      });
  }, [loading, mode, hasPage]);

  useEffect(() => {
    if (Object.keys(fieldErrors).length > 0)
      formRef.current
        ?.querySelector<HTMLElement>('[aria-invalid="true"]')
        ?.focus();
  }, [fieldErrors]);

  const load = useCallback(async () => {
    const request = ++sequence.current;
    setLoading(true);
    setError(null);
    setPage(null);
    try {
      const fresh = await fetchRawStockEvidence(entry.id);
      if (request !== sequence.current) return null;
      setPage(fresh);
      return fresh;
    } catch (failure) {
      if (request === sequence.current)
        setError(friendlyError(failure, "Could not load this stock."));
      return null;
    } finally {
      if (request === sequence.current) setLoading(false);
    }
  }, [entry.id]);

  useEffect(() => {
    void load();
    return () => {
      sequence.current += 1;
      controller.current?.dispose();
      controller.current = null;
    };
  }, [load]);

  const begin = async (next: Exclude<Mode, "view">) => {
    if (locked || !canManage) return;
    controller.current?.dispose();
    controller.current = null;
    setSave({ status: "idle" });
    setFieldErrors({});
    setRemaining("");
    setReason("");
    setMode(next);
    const fresh = await load();
    if (!fresh) return;
    setNet(weightText(fresh.measurements.netKg));
    setGross(weightText(fresh.measurements.grossKg));
    setTare(weightText(fresh.measurements.tareKg));
  };

  const finish = async (
    result: RawStockSaveState,
    owner: RawStockSaveController,
  ) => {
    if (controller.current !== owner) return;
    const state = owner.getState();
    setSave(state.status === "invalidated" ? state : result);
    if (state.status === "invalidated") {
      onBack();
      return;
    }
    if (state.status === "committed") {
      toastSuccess(
        state.kind === "physical-check"
          ? "Stock check saved."
          : "Receipt weight corrected.",
      );
      controller.current = null;
      owner.dispose();
      setSave({ status: "idle" });
      setMode("view");
      onChanged();
      await load();
    } else if (state.status === "rejected") {
      if (state.freshInputRequired) setRemaining("");
      owner.dispose();
      controller.current = null;
    }
  };

  const grossKg = enteredWeight(gross);
  const tareKg = enteredWeight(tare);
  const derivedNet =
    grossKg !== null &&
    tareKg !== null &&
    Number.isFinite(grossKg) &&
    Number.isFinite(tareKg)
      ? (Math.round(grossKg * 1000) - Math.round(tareKg * 1000)) / 1000
      : null;

  const submit = async () => {
    if (
      !page ||
      mode === "view" ||
      locked ||
      stale ||
      loading ||
      !canManage ||
      controller.current
    )
      return;
    const expectedRevision = page.stock.stockRevision;
    const parsed =
      mode === "physical-check"
        ? rawStockPhysicalCheckInputSchema.safeParse({
            remainingKg: enteredWeight(remaining),
            expectedRevision,
          })
        : rawStockWeightCorrectionInputSchema.safeParse({
            netKg: derivedNet ?? enteredWeight(net),
            grossKg,
            tareKg,
            reason,
            expectedRevision,
          });
    if (!parsed.success) {
      const errors: Record<string, string> = {};
      for (const issue of parsed.error.issues)
        errors[String(issue.path[0])] = issue.message;
      if (mode === "physical-check" && remaining.trim() === "")
        errors.remainingKg =
          "Enter the actual remaining net weight, including 0 if none remains.";
      setFieldErrors(errors);
      return;
    }
    if (
      "netKg" in parsed.data &&
      parsed.data.netKg === page.measurements.netKg &&
      parsed.data.grossKg === page.measurements.grossKg &&
      parsed.data.tareKg === page.measurements.tareKg
    ) {
      setError("The measurements are unchanged.");
      return;
    }
    setFieldErrors({});
    setError(null);
    const owner = new RawStockSaveController({
      entryId: entry.id,
      readCurrentContext: readReceiptSaveContext,
    });
    controller.current = owner;
    const request = owner.submit(mode, parsed.data);
    setSave(owner.getState());
    await finish(await request, owner);
  };

  const reconcile = async (retry: boolean) => {
    const owner = controller.current;
    if (!owner || busy) return;
    const request = retry ? owner.retry() : owner.check();
    setSave(owner.getState());
    await finish(await request, owner);
  };

  const loadMore = useCallback(async () => {
    if (!page?.nextRevision || morePending.current) return;
    morePending.current = true;
    setMoreLoading(true);
    const request = sequence.current;
    try {
      const older = await fetchRawStockEvidence(entry.id, page.nextRevision);
      if (request !== sequence.current) return;
      setPage((current) =>
        current
          ? {
              ...older,
              records: [
                ...current.records,
                ...older.records.filter(
                  (item) =>
                    !current.records.some(
                      (existing) => existing.record.id === item.record.id,
                    ),
                ),
              ],
            }
          : current,
      );
    } catch (failure) {
      if (request === sequence.current)
        setError(
          friendlyError(failure, "Could not load earlier stock evidence."),
        );
    } finally {
      morePending.current = false;
      setMoreLoading(false);
    }
  }, [entry.id, page?.nextRevision]);

  const requestBack = () => {
    if (!locked) onBack();
  };
  const back = () => {
    if (locked) return;
    controller.current?.dispose();
    controller.current = null;
    setSave({ status: "idle" });
    setFieldErrors({});
    setError(null);
    setMode("view");
  };
  const title =
    mode === "view"
      ? "Receipt stock"
      : mode === "physical-check"
        ? "Check remaining stock"
        : "Correct receipt weight";

  return (
    <WorkPage
      id="receipt-stock"
      width="compact"
      title={title}
      description={
        entry.lotNo
          ? `Lot ${entry.lotNo} · ${entry.ownerName}`
          : `Receipt without lot number · ${entry.ownerName}`
      }
      onBack={requestBack}
      backDisabled={locked}
      headingRef={titleRef}
    >
      <div ref={formRef} className="work-page-form">
        <form
          id={formId}
          noValidate
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          {loading && (
            <div
              role="status"
              aria-label="Loading current stock"
              className="flex flex-col gap-4"
            >
              <span className="sr-only">Loading current stock…</span>
              <div
                aria-hidden
                className="grid gap-4 rounded-(--radius-surface) border border-border bg-card p-4 md:grid-cols-2"
              >
                {Array.from({ length: 4 }, (_, index) => (
                  <div key={index} className="space-y-2">
                    <Skeleton className="h-3 w-24 max-w-full" />
                    <Skeleton className="h-5 w-32 max-w-full" />
                  </div>
                ))}
              </div>
              <div
                aria-hidden
                className="space-y-3 rounded-(--radius-surface) border border-border bg-card p-4"
              >
                <Skeleton className="h-4 w-44 max-w-full" />
                <Skeleton className="h-(--control-h) w-full rounded-(--radius-control)" />
              </div>
            </div>
          )}
          {busy && (
            <p
              role="status"
              className="text-(length:--text-body) text-muted-foreground"
            >
              {save.status === "checking" ? "Checking save status…" : "Saving…"}
            </p>
          )}
          {error && (
            <ScreenNotice
              tone="error"
              action={
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    if (mode === "view") void load();
                    else void begin(mode);
                  }}
                >
                  Try again
                </Button>
              }
            >
              {error}
            </ScreenNotice>
          )}
          {page && <RawStockFacts stock={page.stock} />}
          {mode !== "view" && page && (
            <fieldset
              disabled={locked || stale || loading || !canManage}
              className="work-page-form"
            >
              {mode === "physical-check" ? (
                <Field data-invalid={Boolean(fieldErrors.remainingKg)}>
                  <FieldLabel htmlFor={`${formId}-remaining`}>
                    Remaining net weight (kg)
                  </FieldLabel>
                  <WeightInput
                    id={`${formId}-remaining`}
                    label="Remaining net weight (kg)"
                    value={remaining}
                    onChange={setRemaining}
                    aria-invalid={Boolean(fieldErrors.remainingKg)}
                    aria-describedby={`${formId}-remaining-description${fieldErrors.remainingKg ? ` ${formId}-remaining-error` : ""}`}
                  />
                  <FieldDescription id={`${formId}-remaining-description`}>
                    Weigh what remains here now. Enter 0 if none remains.
                    Receipt documents stay unchanged.
                  </FieldDescription>
                  {fieldErrors.remainingKg && (
                    <FieldError id={`${formId}-remaining-error`}>
                      {fieldErrors.remainingKg}
                    </FieldError>
                  )}
                </Field>
              ) : (
                <>
                  <section
                    aria-labelledby={`${formId}-weights-heading`}
                    className="receipt-weights"
                  >
                    <div className="receipt-weights-heading">
                      <div className="receipt-weights-copy">
                        <h2
                          id={`${formId}-weights-heading`}
                          className="form-section-title"
                        >
                          Weights
                        </h2>
                        <p className="form-section-description">
                          Correct the receipt document weight. Existing physical
                          checks, movements and issued challans are retained.
                        </p>
                      </div>
                    </div>
                    <div className="receipt-weight-grid">
                      {[
                        {
                          key: "grossKg",
                          label: "Gross weight (kg)",
                          value: gross,
                          change: setGross,
                        },
                        {
                          key: "tareKg",
                          label: "Tare weight (kg)",
                          value: tare,
                          change: setTare,
                        },
                        {
                          key: "netKg",
                          label: "Net weight (kg)",
                          value: derivedNet === null ? net : String(derivedNet),
                          change: setNet,
                        },
                      ].map((field) => (
                        <Field
                          key={field.key}
                          data-invalid={Boolean(fieldErrors[field.key])}
                        >
                          <FieldLabel htmlFor={`${formId}-${field.key}`}>
                            {field.label}
                          </FieldLabel>
                          <WeightInput
                            id={`${formId}-${field.key}`}
                            label={field.label}
                            value={field.value}
                            readOnly={
                              field.key === "netKg" && derivedNet !== null
                            }
                            onChange={field.change}
                            aria-invalid={Boolean(fieldErrors[field.key])}
                            aria-describedby={
                              fieldErrors[field.key]
                                ? `${formId}-${field.key}-error`
                                : field.key === "netKg"
                                  ? `${formId}-net-description`
                                  : undefined
                            }
                          />
                          {field.key === "netKg" && (
                            <FieldDescription id={`${formId}-net-description`}>
                              {derivedNet === null
                                ? "Leave unknown measurements blank."
                                : "Calculated from gross minus tare."}
                            </FieldDescription>
                          )}
                          {fieldErrors[field.key] && (
                            <FieldError id={`${formId}-${field.key}-error`}>
                              {fieldErrors[field.key]}
                            </FieldError>
                          )}
                        </Field>
                      ))}
                    </div>
                  </section>
                  <Field data-invalid={Boolean(fieldErrors.reason)}>
                    <FieldLabel htmlFor={`${formId}-reason`}>
                      Reason for correction
                    </FieldLabel>
                    <Textarea
                      id={`${formId}-reason`}
                      value={reason}
                      onChange={(event) => setReason(event.target.value)}
                      maxLength={1000}
                      rows={2}
                      aria-invalid={Boolean(fieldErrors.reason)}
                      aria-describedby={
                        fieldErrors.reason
                          ? `${formId}-reason-error`
                          : undefined
                      }
                    />
                    {fieldErrors.reason && (
                      <FieldError id={`${formId}-reason-error`}>
                        {fieldErrors.reason}
                      </FieldError>
                    )}
                  </Field>
                </>
              )}
            </fieldset>
          )}
          {(save.status === "uncertain" || save.status === "rejected") && (
            <div
              ref={recoveryRef}
              role="status"
              aria-live="polite"
              tabIndex={-1}
              className="space-y-3 rounded-(--radius-surface) border border-border bg-card p-4"
            >
              <p className="text-(length:--text-body)">{save.error.message}</p>
              {stale && mode !== "view" && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void begin(mode)}
                >
                  Reload stock and re-enter
                </Button>
              )}
              {save.status === "uncertain" && (
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => void reconcile(false)}
                  >
                    Check save status
                  </Button>
                  {!save.retryBlocked && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => void reconcile(true)}
                    >
                      Retry same save
                    </Button>
                  )}
                </div>
              )}
            </div>
          )}
          {mode === "view" && page && (
            <section
              aria-label="Stock evidence"
              className="space-y-3 border-t border-border pt-4"
            >
              <h2 className="form-section-title">
                Stock checks and corrections
              </h2>
              {page.records.length === 0 && (
                <p className="text-sm text-muted-foreground">
                  No stock checks or weight corrections recorded.
                </p>
              )}
              <ol className="space-y-4">
                {page.records.map(({ record, byName }) => (
                  <li
                    key={record.id}
                    className="space-y-1 border-b border-border pb-3 last:border-0"
                  >
                    <p className="text-sm font-medium">
                      {record.kind === "physical_check"
                        ? "Physical stock check"
                        : "Receipt weight corrected"}
                    </p>
                    <p className="text-xs break-words text-muted-foreground">
                      {byName ?? `Account ${record.userId}`} ·{" "}
                      <time dateTime={record.at} title={record.at}>
                        {fmtDay(record.at)} ·{" "}
                        {new Date(record.at).toLocaleTimeString("en-IN", {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </time>
                    </p>
                    {record.evidence.kind === "physical_check" ? (
                      <p className="text-sm tabular-nums">
                        {fmtKg(record.evidence.remainingKg)} kg remaining ·{" "}
                        {fmtKg(record.evidence.allocatedKgAtCheck)} kg already
                        moved
                      </p>
                    ) : (
                      <>
                        <p className="text-sm tabular-nums">
                          Net:{" "}
                          {formatReceiptWeight(record.evidence.before.netKg)} →{" "}
                          {formatReceiptWeight(record.evidence.after.netKg)}
                        </p>
                        <p className="text-xs tabular-nums text-muted-foreground">
                          Gross:{" "}
                          {formatReceiptWeight(record.evidence.before.grossKg)}{" "}
                          → {formatReceiptWeight(record.evidence.after.grossKg)}{" "}
                          · Tare:{" "}
                          {formatReceiptWeight(record.evidence.before.tareKg)} →{" "}
                          {formatReceiptWeight(record.evidence.after.tareKg)}
                        </p>
                        <p className="text-sm break-words whitespace-pre-wrap">
                          {record.evidence.reason}
                        </p>
                      </>
                    )}
                  </li>
                ))}
              </ol>
              <QueryMore
                active={page.nextRevision !== null && !error}
                loading={moreLoading}
                load={loadMore}
                loadingLabel="stock evidence"
              />
            </section>
          )}
        </form>
      </div>
      <div className="work-page-actions">
        {mode === "view" ? (
          <>
            {canManage && (
              <>
                <Button
                  type="button"
                  variant="outline"
                  disabled={loading || !page}
                  onClick={() => void begin("weight-correction")}
                >
                  Correct weight
                </Button>
                <Button
                  type="button"
                  disabled={loading || !page}
                  onClick={() => void begin("physical-check")}
                >
                  Check remaining stock
                </Button>
              </>
            )}
          </>
        ) : (
          <>
            <Button
              type="button"
              variant="outline"
              disabled={locked}
              onClick={back}
            >
              Back to stock
            </Button>
            <LoadingButton
              type="submit"
              form={formId}
              loading={busy}
              disabled={locked || stale || loading || !page || !canManage}
            >
              {mode === "physical-check"
                ? "Save stock check"
                : "Save correction"}
            </LoadingButton>
          </>
        )}
      </div>
    </WorkPage>
  );
}
