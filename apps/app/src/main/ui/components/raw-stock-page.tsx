import {
  memo,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  canWork,
  fmtKg,
  rawStockPhysicalCheckInputSchema,
  rawStockWeightCorrectionInputSchema,
  type RawEntry,
  type RawStockEvidencePage,
} from "@kataria-syntex/shared";
import {
  RawStockSaveController,
  fmtDateTime,
  friendlyError,
  formatReceiptWeight,
  toastSuccess,
  useAuth,
  type RawStockSaveState,
} from "@kataria-syntex/app-core";
import { fetchRawStockEvidence } from "@/lib/business-api";
import { readReceiptSaveContext } from "@/lib/receipt-save-context";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { RawStockFacts } from "./raw-stock-facts";
import { ReceiptWeightField } from "./raw-material-form";
import { LoadingButton } from "./loading-button";
import { Skeleton } from "./motion";
import { nearestScrollContainer, WorkPage } from "./work-page";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
import { QueryMore } from "./query-more";
import { useRegisterWindow } from "./register-controls";
import { ScreenNotice } from "./screen-notice";
import { Button } from "./ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "./ui/field";
import { WeightInput } from "./weight-input";
import { Textarea } from "./ui/textarea";
import "@/ui/styles/job-work.css";

type Mode = "view" | "physical-check" | "weight-correction";
const weightText = (value: number | null) =>
  value === null ? "" : String(value);
const enteredWeight = (value: string) =>
  value.trim() === "" ? null : Number(value);

const StockEvidenceRow = memo(function StockEvidenceRow({
  item: { record, byName },
  index,
  start,
  last,
  measure,
}: {
  item: RawStockEvidencePage["records"][number];
  index: number;
  start: number;
  last: boolean;
  measure: (element: HTMLLIElement | null) => void;
}) {
  return (
    <li
      data-index={index}
      ref={measure}
      className={last ? undefined : "pb-4"}
      style={{ transform: `translateY(${start}px)` }}
    >
      <div
        className={
          last ? "space-y-1 pb-3" : "space-y-1 border-b border-border pb-3"
        }
      >
        <p className="text-(length:--text-body) font-medium">
          {record.kind === "physical_check"
            ? "Physical stock check"
            : "Receipt weight corrected"}
        </p>
        <p className="text-(length:--text-meta) break-words text-muted-foreground">
          {byName ?? `Account ${record.userId}`} ·{" "}
          <time dateTime={record.at} title={record.at}>
            {fmtDateTime(record.at)}
          </time>
        </p>
        {record.evidence.kind === "physical_check" ? (
          <p className="text-(length:--text-body) tabular-nums">
            {fmtKg(record.evidence.remainingKg)} kg remaining ·{" "}
            {fmtKg(record.evidence.allocatedKgAtCheck)} kg already moved
          </p>
        ) : (
          <>
            <p className="text-(length:--text-body) tabular-nums">
              Net: {formatReceiptWeight(record.evidence.before.netKg)} →{" "}
              {formatReceiptWeight(record.evidence.after.netKg)}
            </p>
            <p className="text-(length:--text-meta) tabular-nums text-muted-foreground">
              Gross: {formatReceiptWeight(record.evidence.before.grossKg)} →{" "}
              {formatReceiptWeight(record.evidence.after.grossKg)} · Tare:{" "}
              {formatReceiptWeight(record.evidence.before.tareKg)} →{" "}
              {formatReceiptWeight(record.evidence.after.tareKg)}
            </p>
            <p className="text-(length:--text-body) break-words whitespace-pre-wrap">
              {record.evidence.reason}
            </p>
          </>
        )}
      </div>
    </li>
  );
});

/**
 * The receipt stock work page: facts, evidence and the physical check /
 * weight-correction forms.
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
  const phone = useFormFactor();
  const canManage = canWork(
    useAuth((state) => state.user),
    "receipts.manage",
  );
  const formId = useId();
  const titleRef = useRef<HTMLHeadingElement | null>(null);
  const formRef = useRef<HTMLDivElement>(null);
  const recoveryRef = useRef<HTMLDivElement>(null);
  const loadedEntryId = useRef(entry.id);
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
  const pendingLoad = useRef<{
    entryId: string;
    result: Promise<RawStockEvidencePage>;
  } | null>(null);
  const morePending = useRef(false);
  const busy = save.status === "saving" || save.status === "checking";
  const uncertain = save.status === "uncertain";
  const stale = save.status === "rejected" && save.freshInputRequired === true;
  const locked = busy || uncertain;
  const hasPage = page !== null;
  const evidenceRef = useRef<HTMLOListElement>(null);
  const evidence = useMemo(
    () => (page?.records ?? []).map((row) => ({ id: row.record.id, row })),
    [page?.records],
  );
  const evidenceWindow = useRegisterWindow(evidence, evidenceRef, 112, {
    anchorIsList: true,
    enabled: mode === "view" && evidence.length > 0,
  });

  usePendingSaveGuard(locked);

  useEffect(() => {
    if (save.status === "uncertain" || save.status === "rejected")
      recoveryRef.current?.focus();
  }, [save]);

  useEffect(() => {
    if (loading || !hasPage) return;
    nearestScrollContainer(formRef.current)?.scrollTo({ top: 0 });
    if (mode === "view" || phone)
      titleRef.current?.focus({ preventScroll: true });
    else
      formRef.current?.querySelector<HTMLInputElement>("input")?.focus({
        preventScroll: true,
      });
  }, [loading, mode, hasPage, phone]);

  const load = useCallback(async () => {
    const request = ++sequence.current;
    setLoading(true);
    setError(null);
    if (loadedEntryId.current !== entry.id) {
      loadedEntryId.current = entry.id;
      setPage(null);
    }
    let pending = pendingLoad.current;
    if (pending?.entryId !== entry.id) {
      pending = { entryId: entry.id, result: fetchRawStockEvidence(entry.id) };
      pendingLoad.current = pending;
    }
    try {
      const fresh = await pending.result;
      if (request !== sequence.current) return null;
      setPage(fresh);
      return fresh;
    } catch (failure) {
      if (request === sequence.current)
        setError(friendlyError(failure, "Could not load this stock."));
      return null;
    } finally {
      if (pendingLoad.current === pending) pendingLoad.current = null;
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
    if (page && next === "weight-correction") {
      setNet(weightText(page.measurements.netKg));
      setGross(weightText(page.measurements.grossKg));
      setTare(weightText(page.measurements.tareKg));
    }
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
      setPage((current) => {
        if (!current) return current;
        const loadedIds = new Set(
          current.records.map(({ record }) => record.id),
        );
        return {
          ...older,
          records: [
            ...current.records,
            ...older.records.filter(({ record }) => !loadedIds.has(record.id)),
          ],
        };
      });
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
  const description = [
    entry.lotNo ? `Lot ${entry.lotNo}` : "Receipt without lot number",
    entry.supplierName,
    entry.ownerName,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <WorkPage
      id="receipt-stock"
      width="compact"
      title={title}
      description={description}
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
          {loading && !page && (
            <div
              role="status"
              aria-label="Loading current stock"
              className="flex flex-col gap-4"
            >
              <span className="sr-only">Loading current stock</span>
              <div aria-hidden className="ui-surface grid gap-4 md:grid-cols-2">
                {Array.from({ length: 4 }, (_, index) => (
                  <div key={index} className="space-y-2">
                    <Skeleton className="h-3 w-24 max-w-full" />
                    <Skeleton className="h-5 w-32 max-w-full" />
                  </div>
                ))}
              </div>
              <div aria-hidden className="ui-surface space-y-3">
                <Skeleton className="h-4 w-44 max-w-full" />
                <Skeleton className="h-(--control-h) w-full rounded-(--radius-control)" />
              </div>
            </div>
          )}
          {busy && (
            <span role="status" className="sr-only">
              {save.status === "checking" ? "Checking save status" : "Saving"}
            </span>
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
          {page &&
            (mode === "view" ? (
              <RawStockFacts stock={page.stock} />
            ) : (
              <p className="ui-surface stock-compact-line">
                <span>
                  Paper balance{" "}
                  <strong>
                    {formatReceiptWeight(page.stock.receiptRemainingKg)}
                  </strong>
                </span>
                <span aria-hidden>·</span>
                <span>
                  Available{" "}
                  <strong>
                    {page.stock.allMaterialMoved
                      ? "No material remaining"
                      : formatReceiptWeight(page.stock.availableKg)}
                  </strong>
                </span>
              </p>
            ))}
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
                    onChange={(value) => {
                      setRemaining(value);
                      setFieldErrors((current) => ({
                        ...current,
                        remainingKg: "",
                      }));
                    }}
                    aria-invalid={Boolean(fieldErrors.remainingKg)}
                    aria-describedby={
                      fieldErrors.remainingKg
                        ? `${formId}-remaining-error`
                        : `${formId}-remaining-description`
                    }
                  />
                  {!fieldErrors.remainingKg && (
                    <FieldDescription id={`${formId}-remaining-description`}>
                      Enter 0 if none remains.
                    </FieldDescription>
                  )}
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
                    className="receipt-weights-plain"
                  >
                    <h2
                      id={`${formId}-weights-heading`}
                      className="job-detail-title"
                    >
                      Weights
                    </h2>
                    <ReceiptWeightField
                      label="Net weight"
                      value={derivedNet === null ? net : String(derivedNet)}
                      onChange={(value) => {
                        setNet(value);
                        setFieldErrors((current) => ({
                          ...current,
                          netKg: "",
                        }));
                      }}
                      unit="kg"
                      readOnly={derivedNet !== null}
                      emphasis
                      hint={
                        derivedNet === null
                          ? "Leave blank if not weighed."
                          : "Calculated from gross minus tare."
                      }
                      error={fieldErrors.netKg}
                    />
                    <div className="receipt-gt-grid">
                      <ReceiptWeightField
                        label="Gross weight"
                        value={gross}
                        onChange={(value) => {
                          setGross(value);
                          setFieldErrors((current) => ({
                            ...current,
                            grossKg: "",
                            netKg: "",
                          }));
                        }}
                        unit="kg"
                        error={fieldErrors.grossKg}
                      />
                      <ReceiptWeightField
                        label="Tare weight"
                        value={tare}
                        onChange={(value) => {
                          setTare(value);
                          setFieldErrors((current) => ({
                            ...current,
                            tareKg: "",
                            netKg: "",
                          }));
                        }}
                        unit="kg"
                        error={fieldErrors.tareKg}
                      />
                    </div>
                  </section>
                  <Field data-invalid={Boolean(fieldErrors.reason)}>
                    <FieldLabel htmlFor={`${formId}-reason`}>
                      Reason for correction
                    </FieldLabel>
                    <Textarea
                      id={`${formId}-reason`}
                      value={reason}
                      onChange={(event) => {
                        setReason(event.target.value);
                        setFieldErrors((current) => ({
                          ...current,
                          reason: "",
                        }));
                      }}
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
              className="ui-surface space-y-3"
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
              <h2 className="job-detail-title">Stock checks and corrections</h2>
              {page.records.length === 0 && (
                <p className="text-(length:--text-body) text-muted-foreground">
                  No stock checks or weight corrections recorded.
                </p>
              )}
              <ol
                ref={evidenceRef}
                className="register-virtual-list"
                style={{ height: evidenceWindow.getTotalSize() }}
              >
                {evidenceWindow.getVirtualItems().map(({ index, start }) => (
                  <StockEvidenceRow
                    key={evidence[index].id}
                    item={evidence[index].row}
                    index={index}
                    start={start}
                    last={index === evidence.length - 1}
                    measure={evidenceWindow.measureElement}
                  />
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
      <div className="work-page-actions stock-page-actions">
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
