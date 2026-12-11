import { useLiveSearchParams } from "@/ui/hooks/use-live-search-params";
import {
  memo,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { canWork } from "@kataria-syntex/shared/work-role-core";
import { fmtKg } from "@kataria-syntex/shared/format";
import {
  rawStockPhysicalCheckInputSchema,
  rawStockWeightCorrectionInputSchema,
} from "@kataria-syntex/shared/raw-stock";
import type { RawEntry } from "@kataria-syntex/shared/business";
import type { RawStockEvidencePage } from "@kataria-syntex/shared/raw-stock-operation";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { fmtDateTime } from "@kataria-syntex/app-core/format-date";
import {
  RawStockSaveController,
  type RawStockSaveState,
} from "@kataria-syntex/app-core/raw-stock-save";
import { formatReceiptWeight } from "@kataria-syntex/app-core/receipt-weights";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { toastSuccess } from "@kataria-syntex/app-core/toast";
import { fetchRawStockEvidence } from "@/lib/business-api";
import { readReceiptSaveContext } from "@/lib/receipt-save-context";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { RawStockFacts, RawStockFigures } from "./raw-stock-facts";
import { ReceiptWeightField } from "./raw-material-form";
import { LoadingButton } from "./loading-button";
import { nearestScrollContainer, WorkPage } from "./work-page";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
import { useDiscardGuard } from "@/ui/hooks/use-discard-guard";
import { QueryMore } from "./query-more";
import { useRegisterWindow } from "./register-controls";
import { ScreenNotice } from "./screen-notice";
import { Button } from "./ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "./ui/field";
import { focusFirstInvalid } from "./ui/row-sheet";
import { WeightInput } from "./weight-input";
import { Textarea } from "./ui/textarea";
import "@/ui/styles/job-work.css";

type Mode = "view" | "physical-check" | "weight-correction";
const STOCK_ACTION_PARAM = "stockAction";
const COUNT_TITLE = "Count what's left";
const CORRECTION_TITLE = "Fix receipt weight";
const weightText = (value: number | null) =>
  value === null ? "" : String(value);
const enteredWeight = (value: string) =>
  value.trim() === "" ? null : Number(value);

function stockFieldMessage(
  field: string,
  issue: { code: string; message: string },
  {
    remainingBlank,
    derivedNegative,
  }: { remainingBlank: boolean; derivedNegative: boolean },
): string {
  if (issue.code === "custom") return issue.message;
  if (field === "remainingKg")
    return remainingBlank
      ? "Enter the actual remaining net weight, including 0 if none remains."
      : issue.code === "too_big"
        ? "Enter a weight within 100,000,000 kg."
        : "Enter a valid non-negative remaining weight.";
  if (field === "netKg")
    return derivedNegative
      ? "Gross must be greater than tare."
      : issue.code === "too_big"
        ? "Enter a net weight within 100,000,000 kg."
        : "Enter a valid net weight greater than 0.";
  if (field === "grossKg")
    return issue.code === "too_big"
      ? "Enter a gross weight within 100,000,000 kg."
      : "Enter a valid gross weight greater than 0.";
  if (field === "tareKg")
    return issue.code === "too_big"
      ? "Enter a tare weight within 100,000,000 kg."
      : "Enter a valid non-negative tare weight.";
  if (field === "reason")
    return issue.code === "too_big"
      ? "Keep the reason within 1000 characters."
      : "Enter a reason for the correction.";
  return issue.message;
}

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
  const [params, setParams] = useLiveSearchParams();
  const [page, setPage] = useState<RawStockEvidencePage | null>(null);
  const [directCheck, setDirectCheck] = useState(initialCheck);
  const action = params.get(STOCK_ACTION_PARAM);
  let mode: Mode = "view";
  if (canManage) {
    if (action === `weight-correction.${entry.id}`) mode = "weight-correction";
    else if (directCheck || action === `physical-check.${entry.id}`)
      mode = "physical-check";
  }
  const [loaded, setLoaded] = useState<{ mode: Mode; entryId: string } | null>(
    null,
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
  const [baseline, setBaseline] = useState({
    remaining: "",
    net: "",
    gross: "",
    tare: "",
    reason: "",
  });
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
  const ready =
    !loading && loaded?.mode === mode && loaded.entryId === entry.id;
  const fieldsDisabled = locked || stale || !ready || !canManage;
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
    if (!ready) return;
    nearestScrollContainer(formRef.current)?.scrollTo({ top: 0 });
    if (mode === "view" || phone)
      titleRef.current?.focus({ preventScroll: true });
    else
      formRef.current?.querySelector<HTMLInputElement>("input")?.focus({
        preventScroll: true,
      });
  }, [ready, mode, phone]);

  const load = useCallback(async () => {
    const request = ++sequence.current;
    setLoading(true);
    setLoaded(null);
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
      if (request !== sequence.current) return;
      setPage(fresh);
      if (mode === "weight-correction") {
        const loadedWeights = {
          net: weightText(fresh.measurements.netKg),
          gross: weightText(fresh.measurements.grossKg),
          tare: weightText(fresh.measurements.tareKg),
        };
        setNet(loadedWeights.net);
        setGross(loadedWeights.gross);
        setTare(loadedWeights.tare);
        setBaseline({ remaining: "", ...loadedWeights, reason: "" });
      } else {
        setBaseline({
          remaining: "",
          net: "",
          gross: "",
          tare: "",
          reason: "",
        });
      }
      setLoaded({ mode, entryId: entry.id });
    } catch (failure) {
      if (request === sequence.current)
        setError(friendlyError(failure, "Could not load this stock."));
    } finally {
      if (pendingLoad.current === pending) pendingLoad.current = null;
      if (request === sequence.current) setLoading(false);
    }
  }, [entry.id, mode]);

  const resetForm = () => {
    setSave({ status: "idle" });
    setFieldErrors({});
    setRemaining("");
    setReason("");
  };

  useEffect(() => {
    resetForm();
    void load();
    return () => {
      sequence.current += 1;
      controller.current?.dispose();
      controller.current = null;
    };
  }, [load]);

  const setStockAction = (next: Mode) => {
    setParams(
      (current) => {
        const updated = new URLSearchParams(current);
        if (next === "view") updated.delete(STOCK_ACTION_PARAM);
        else updated.set(STOCK_ACTION_PARAM, `${next}.${entry.id}`);
        return updated;
      },
      { replace: next === "view" },
    );
  };

  const reloadForm = () => {
    resetForm();
    void load();
  };

  const finish = (result: RawStockSaveState, owner: RawStockSaveController) => {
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
      setDirectCheck(false);
      if (action) setStockAction("view");
      onChanged();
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
      !ready ||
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
      const remainingBlank =
        mode === "physical-check" && remaining.trim() === "";
      const derivedNegative = derivedNet !== null && derivedNet < 0.001;
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? "");
        if (!key || errors[key]) continue;
        errors[key] = stockFieldMessage(key, issue, {
          remainingBlank,
          derivedNegative,
        });
      }
      if (remainingBlank)
        errors.remainingKg =
          "Enter the actual remaining net weight, including 0 if none remains.";
      setFieldErrors(errors);
      requestAnimationFrame(() => focusFirstInvalid(formRef.current));
      return;
    }
    if (
      "netKg" in parsed.data &&
      parsed.data.netKg === page.measurements.netKg &&
      parsed.data.grossKg === page.measurements.grossKg &&
      parsed.data.tareKg === page.measurements.tareKg
    ) {
      setFieldErrors({ netKg: "The measurements are unchanged." });
      requestAnimationFrame(() => focusFirstInvalid(formRef.current));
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
    finish(await request, owner);
  };

  const reconcile = async (retry: boolean) => {
    const owner = controller.current;
    if (!owner || busy) return;
    const request = retry ? owner.retry() : owner.check();
    setSave(owner.getState());
    finish(await request, owner);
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

  const dirty =
    mode !== "view" &&
    ready &&
    canManage &&
    (remaining !== baseline.remaining ||
      net !== baseline.net ||
      gross !== baseline.gross ||
      tare !== baseline.tare ||
      reason !== baseline.reason);
  const { requestBack: confirmBack, dialog } = useDiscardGuard(dirty, () => {
    if (mode === "view" || directCheck) onBack();
    else setStockAction("view");
  });
  const requestBack = () => {
    if (locked) return;
    confirmBack();
  };
  const title =
    mode === "view"
      ? "Receipt stock"
      : mode === "physical-check"
        ? COUNT_TITLE
        : CORRECTION_TITLE;
  const description = [
    entry.lotNo && `Lot ${entry.lotNo}`,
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
      {dialog}
      <div ref={formRef} className="work-page-form">
        {loading && !hasPage && (
          <span role="status" className="sr-only">
            Loading current stock…
          </span>
        )}
        {(hasPage || loading) && <RawStockFigures stock={page?.stock} />}
        {busy && (
          <span role="status" className="sr-only">
            {save.status === "checking" ? "Checking save status…" : "Saving…"}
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
                  else reloadForm();
                }}
              >
                Try again
              </Button>
            }
          >
            {error}
          </ScreenNotice>
        )}
        {mode === "view" && canManage && (
          <div className="receipt-stock-actions">
            <Button
              type="button"
              disabled={!ready}
              onClick={() => setStockAction("physical-check")}
            >
              {COUNT_TITLE}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={!ready}
              onClick={() => setStockAction("weight-correction")}
            >
              {CORRECTION_TITLE}
            </Button>
          </div>
        )}
        {mode === "view" && page && <RawStockFacts stock={page.stock} />}
        {mode !== "view" && page && (
          <form
            id={formId}
            noValidate
            onSubmit={(event) => {
              if (event.target !== event.currentTarget) return;
              event.preventDefault();
              void submit();
            }}
          >
            <fieldset
              disabled={fieldsDisabled}
              data-save-locked={(locked && canManage) || undefined}
              className="work-page-form"
            >
              {mode === "physical-check" ? (
                <Field data-invalid={Boolean(fieldErrors.remainingKg)}>
                  <FieldLabel htmlFor={`${formId}-remaining`} required>
                    Remaining net weight
                  </FieldLabel>
                  <WeightInput
                    id={`${formId}-remaining`}
                    label="Remaining net weight"
                    unit="kg"
                    showUnit
                    required
                    value={remaining}
                    disabled={fieldsDisabled}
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
                      disabled={fieldsDisabled}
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
                        disabled={fieldsDisabled}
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
                        disabled={fieldsDisabled}
                        error={fieldErrors.tareKg}
                      />
                    </div>
                  </section>
                  <Field data-invalid={Boolean(fieldErrors.reason)}>
                    <FieldLabel htmlFor={`${formId}-reason`} required>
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
                      aria-required="true"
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
          </form>
        )}
        {(save.status === "uncertain" || save.status === "rejected") && (
          <div ref={recoveryRef} tabIndex={-1} className="space-y-3">
            <ScreenNotice tone="error">{save.error.message}</ScreenNotice>
            {stale && mode !== "view" && (
              <Button type="button" variant="outline" onClick={reloadForm}>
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
                    Retry original save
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
                No stock activity yet.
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
      </div>
      {mode !== "view" && (
        <div className="work-page-actions">
          <LoadingButton
            type="submit"
            form={formId}
            loading={busy}
            disabled={fieldsDisabled}
          >
            {mode === "physical-check" ? "Save stock check" : "Save correction"}
          </LoadingButton>
        </div>
      )}
    </WorkPage>
  );
}
