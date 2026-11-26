import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Printer, Scale } from "lucide-react";
import {
  canWork,
  currentYearMonth,
  dyerWeightDifferenceKg,
  fmtDay,
  fmtKg,
  roundJobKg,
  workerMonthlyHisabCsv,
  type DyerQualityFigure,
  type HisabQualityRow,
  type WorkerMonthlyHisab,
  type WorkerMonthlySettlementRecord,
} from "@kataria-syntex/shared";
import {
  fmtDateTime,
  randomId,
  toastError,
  toastSuccess,
  useAuth,
  WorkerSettlementSaveController,
} from "@kataria-syntex/app-core";
import { listMasterRecords, saveDyerHisabComparison } from "@/lib/business-api";
import { printJobHisab } from "@/lib/job-hisab-html";
import { workerReconciliationQuery } from "@/lib/job-sends-queries";
import { readWorkerActionContext } from "@/lib/worker-save-context";
import { useMasters } from "@/store/masters";
import { DisclosureRow } from "@/ui/components/disclosure-row";
import { JobWorkTabs } from "@/ui/components/job-work-tabs";
import { LoadingButton } from "@/ui/components/loading-button";
import { MetricStrip } from "@/ui/components/metric-strip";
import { PageHeader } from "@/ui/components/page-header";
import { PageLayout } from "@/ui/components/page-layout";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { Button } from "@/ui/components/ui/button";
import { Field, FieldError, FieldLabel } from "@/ui/components/ui/field";
import { Input } from "@/ui/components/ui/input";
import { PickerField, type PickerOption } from "@/ui/components/ui/picker";
import { Textarea } from "@/ui/components/ui/textarea";
import { WorkPage } from "@/ui/components/work-page";
import "@/ui/styles/job-work.css";

function signedKgText(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  if (value === 0) return `${fmtKg(0)} kg`;
  return `${value > 0 ? "+" : ""}${fmtKg(value)} kg`;
}

function parseOptionalSignedKg(
  raw: string,
  allowNegative: boolean,
): { ok: true; value: number | null } | { ok: false; error: string } {
  const cleaned = raw.trim();
  if (!cleaned) return { ok: true, value: null };
  const parsed = Number(cleaned);
  if (!Number.isFinite(parsed)) return { ok: false, error: "Enter a number." };
  if (!allowNegative && parsed < 0)
    return { ok: false, error: "Cannot be negative." };
  const rounded = roundJobKg(parsed);
  if (Math.abs(parsed - rounded) > 1e-9)
    return { ok: false, error: "Use up to 3 decimal places." };
  return { ok: true, value: rounded };
}

function defaultSettlementKgForRow(row: HisabQualityRow | undefined): {
  kind: "shortage" | "surplus";
  kg: string;
} {
  if (!row) return { kind: "shortage", kg: "" };
  if (row.closingKg < 0) {
    return {
      kind: "surplus",
      kg: String(roundJobKg(Math.abs(row.closingKg))),
    };
  }
  return {
    kind: "shortage",
    kg: row.closingKg > 0 ? String(roundJobKg(row.closingKg)) : "",
  };
}

type DyerDraft = {
  dyerReportNo: string;
  dyerInvoiceNos: string;
  dyerOpeningKg: string;
  dyerOutKg: string;
  dyerReturnedKg: string;
  dyerOilKg: string;
  dyerGainKg: string;
  dyerShortageKg: string;
  dyerClosingKg: string;
  notes: string;
  qualityFigures: Record<
    string,
    {
      dyerOutKg: string;
      dyerReturnedKg: string;
      dyerGainKg: string;
      dyerClosingKg: string;
    }
  >;
};

function draftFromComparison(hisab: WorkerMonthlyHisab): DyerDraft {
  const cmp = hisab.dyerComparison;
  const qualityFigures: DyerDraft["qualityFigures"] = {};
  for (const row of hisab.qualities) {
    const saved = cmp.qualityFigures.find(
      (item) => item.quality === row.quality,
    );
    qualityFigures[row.quality] = {
      dyerOutKg: saved?.dyerOutKg != null ? String(saved.dyerOutKg) : "",
      dyerReturnedKg:
        saved?.dyerReturnedKg != null ? String(saved.dyerReturnedKg) : "",
      dyerGainKg: saved?.dyerGainKg != null ? String(saved.dyerGainKg) : "",
      dyerClosingKg:
        saved?.dyerClosingKg != null ? String(saved.dyerClosingKg) : "",
    };
  }
  return {
    dyerReportNo: cmp.dyerReportNo ?? "",
    dyerInvoiceNos: cmp.dyerInvoiceNos ?? "",
    dyerOpeningKg: cmp.dyerOpeningKg != null ? String(cmp.dyerOpeningKg) : "",
    dyerOutKg: cmp.dyerOutKg != null ? String(cmp.dyerOutKg) : "",
    dyerReturnedKg:
      cmp.dyerReturnedKg != null ? String(cmp.dyerReturnedKg) : "",
    dyerOilKg: cmp.dyerOilKg != null ? String(cmp.dyerOilKg) : "",
    dyerGainKg: cmp.dyerGainKg != null ? String(cmp.dyerGainKg) : "",
    dyerShortageKg:
      cmp.dyerShortageKg != null ? String(cmp.dyerShortageKg) : "",
    dyerClosingKg: cmp.dyerClosingKg != null ? String(cmp.dyerClosingKg) : "",
    notes: cmp.notes ?? "",
    qualityFigures,
  };
}

export default function JobHisabPage() {
  const queryClient = useQueryClient();
  const user = useAuth((s) => s.user);
  const activeCompanyId = useMasters((s) => s.activeCompanyId);
  const companies = useMasters((s) => s.companies);
  const activeCompanyName = useMemo(
    () => companies.find((c) => c.id === activeCompanyId)?.name ?? "Company",
    [companies, activeCompanyId],
  );
  const accountKey = user
    ? `${user.id}:${user.permissionVersion}:${user.workRole?.version ?? 0}`
    : null;

  const masterDetails = useQuery({
    queryKey: ["job-work", accountKey, "hisab-masters"],
    enabled: Boolean(accountKey),
    queryFn: async ({ signal }) => {
      const [colorRes, companyRes] = await Promise.all([
        listMasterRecords("color", signal),
        listMasterRecords("company", signal),
      ]);
      return {
        colors: colorRes.records.filter((r) => r.kind === "color"),
        companies: companyRes.records.filter((r) => r.kind === "company"),
      };
    },
  });
  const activeCompanyMaster = useMemo(
    () =>
      masterDetails.data?.companies.find((c) => c.id === activeCompanyId) ??
      null,
    [masterDetails.data, activeCompanyId],
  );

  const [month, setMonth] = useState(() => currentYearMonth());
  const [selectedWorkerId, setSelectedWorkerId] = useState<string | undefined>(
    undefined,
  );
  const [ledgerFilter, setLedgerFilter] = useState<"all" | "sends" | "returns">(
    "all",
  );

  const canCompareEdit =
    canWork(user, "job_work.manage") || canWork(user, "job_work.settle");
  const canSettle = canWork(user, "job_work.settle");

  const reconciliation = useQuery({
    ...workerReconciliationQuery(
      accountKey,
      activeCompanyId,
      month,
      selectedWorkerId,
    ),
    placeholderData: (prev) => prev,
  });

  const hisab = reconciliation.data?.hisab ?? null;
  const workers = useMemo(
    () => reconciliation.data?.workers ?? [],
    [reconciliation.data],
  );

  const [dyerDraft, setDyerDraft] = useState<DyerDraft | null>(null);
  const [savingDyer, setSavingDyer] = useState(false);
  const [dyerError, setDyerError] = useState<string | null>(null);

  useEffect(() => {
    if (!hisab) {
      setDyerDraft(null);
      return;
    }
    setDyerDraft(draftFromComparison(hisab));
    setDyerError(null);
  }, [hisab]);

  const [settleOpen, setSettleOpen] = useState(false);
  const [settleQuality, setSettleQuality] = useState("");
  const [settleColorId, setSettleColorId] = useState<string | null>(null);
  const [settleKind, setSettleKind] = useState<"shortage" | "surplus">(
    "shortage",
  );
  const [settleKg, setSettleKg] = useState("");
  const [settleNotes, setSettleNotes] = useState("");
  const [settleBusy, setSettleBusy] = useState(false);
  const [settleError, setSettleError] = useState<string | null>(null);
  const [reversingTarget, setReversingTarget] =
    useState<WorkerMonthlySettlementRecord | null>(null);
  const [reverseNotes, setReverseNotes] = useState("");

  const controllerRef = useRef<WorkerSettlementSaveController | null>(null);
  const getSettlementController = useCallback(() => {
    if (!controllerRef.current) {
      controllerRef.current = new WorkerSettlementSaveController({
        readCurrentContext: () => readWorkerActionContext("job_work.settle"),
      });
    }
    return controllerRef.current;
  }, []);

  useEffect(
    () => () => {
      controllerRef.current?.dispose();
      controllerRef.current = null;
    },
    [],
  );

  const colorOptions = useMemo<PickerOption[]>(
    () =>
      (masterDetails.data?.colors ?? []).map((c) => ({
        id: c.id,
        name: c.code ? `${c.code} ${c.name}` : c.name,
      })),
    [masterDetails.data],
  );

  const workerPickerOptions = useMemo<PickerOption[]>(
    () =>
      workers.map((w) => ({
        id: w.workerId,
        name: w.shortCode ? `${w.workerName} (${w.shortCode})` : w.workerName,
      })),
    [workers],
  );

  const qualityPickerOptions = useMemo<PickerOption[]>(
    () =>
      hisab && hisab.qualities.length > 0
        ? hisab.qualities.map((q) => ({
            id: q.quality,
            name: `${q.quality} (Closing ${signedKgText(q.closingKg)})`,
          }))
        : [{ id: "Unspecified", name: "Unspecified" }],
    [hisab],
  );

  const openSettleForQuality = (row?: HisabQualityRow) => {
    if (!hisab) return;
    const targetRow =
      row ??
      hisab.qualities.find((q) => q.closingKg !== 0) ??
      hisab.qualities[0];
    const preset = defaultSettlementKgForRow(targetRow);
    setReversingTarget(null);
    setSettleQuality(targetRow?.quality ?? "Unspecified");
    setSettleColorId(null);
    setSettleKind(preset.kind);
    setSettleKg(preset.kg);
    setSettleNotes("");
    setSettleError(null);
    getSettlementController().reset();
    setSettleOpen(true);
  };

  const openReverse = (item: WorkerMonthlySettlementRecord) => {
    setReversingTarget(item);
    setReverseNotes("");
    setSettleError(null);
    getSettlementController().reset();
    setSettleOpen(true);
  };

  const liveDiffs = useMemo(() => {
    if (!hisab || !dyerDraft) return null;
    const num = (raw: string, neg = false) => {
      const parsed = parseOptionalSignedKg(raw, neg);
      return parsed.ok ? parsed.value : null;
    };
    return {
      opening: dyerWeightDifferenceKg(
        num(dyerDraft.dyerOpeningKg, true),
        hisab.totals.openingKg,
      ),
      out: dyerWeightDifferenceKg(num(dyerDraft.dyerOutKg), hisab.totals.outKg),
      returned: dyerWeightDifferenceKg(
        num(dyerDraft.dyerReturnedKg),
        hisab.totals.returnedKg,
      ),
      gain: dyerWeightDifferenceKg(
        num(dyerDraft.dyerGainKg),
        hisab.totals.gainKg,
      ),
      shortage: dyerWeightDifferenceKg(
        num(dyerDraft.dyerShortageKg),
        hisab.totals.shortageSettledKg,
      ),
      closing: dyerWeightDifferenceKg(
        num(dyerDraft.dyerClosingKg, true),
        hisab.totals.closingKg,
      ),
    };
  }, [dyerDraft, hisab]);

  const handleSaveDyerComparison = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!hisab || !dyerDraft || !activeCompanyId || savingDyer) return;
    setDyerError(null);

    const parsedFields = {
      dyerOpeningKg: parseOptionalSignedKg(dyerDraft.dyerOpeningKg, true),
      dyerOutKg: parseOptionalSignedKg(dyerDraft.dyerOutKg, false),
      dyerReturnedKg: parseOptionalSignedKg(dyerDraft.dyerReturnedKg, false),
      dyerOilKg: parseOptionalSignedKg(dyerDraft.dyerOilKg, false),
      dyerGainKg: parseOptionalSignedKg(dyerDraft.dyerGainKg, false),
      dyerShortageKg: parseOptionalSignedKg(dyerDraft.dyerShortageKg, false),
      dyerClosingKg: parseOptionalSignedKg(dyerDraft.dyerClosingKg, true),
    };
    const badField = Object.values(parsedFields).find((entry) => !entry.ok);
    if (badField && !badField.ok) {
      setDyerError(badField.error);
      return;
    }

    const qualityFigures: DyerQualityFigure[] = [];
    for (const [quality, vals] of Object.entries(dyerDraft.qualityFigures)) {
      const qOut = parseOptionalSignedKg(vals.dyerOutKg, false);
      const qRet = parseOptionalSignedKg(vals.dyerReturnedKg, false);
      const qGain = parseOptionalSignedKg(vals.dyerGainKg, false);
      const qClose = parseOptionalSignedKg(vals.dyerClosingKg, true);
      if (!qOut.ok || !qRet.ok || !qGain.ok || !qClose.ok) {
        setDyerError(`Check ${quality} dyer weight values.`);
        return;
      }
      if (
        qOut.value !== null ||
        qRet.value !== null ||
        qGain.value !== null ||
        qClose.value !== null
      ) {
        qualityFigures.push({
          quality,
          dyerOutKg: qOut.value,
          dyerReturnedKg: qRet.value,
          dyerGainKg: qGain.value,
          dyerClosingKg: qClose.value,
        });
      }
    }

    setSavingDyer(true);
    try {
      await saveDyerHisabComparison({
        companyId: activeCompanyId,
        workerId: hisab.workerId,
        month: hisab.month,
        dyerReportNo: dyerDraft.dyerReportNo.trim() || null,
        dyerInvoiceNos: dyerDraft.dyerInvoiceNos.trim() || null,
        dyerOpeningKg: parsedFields.dyerOpeningKg.ok
          ? parsedFields.dyerOpeningKg.value
          : null,
        dyerOutKg: parsedFields.dyerOutKg.ok
          ? parsedFields.dyerOutKg.value
          : null,
        dyerReturnedKg: parsedFields.dyerReturnedKg.ok
          ? parsedFields.dyerReturnedKg.value
          : null,
        dyerOilKg: parsedFields.dyerOilKg.ok
          ? parsedFields.dyerOilKg.value
          : null,
        dyerGainKg: parsedFields.dyerGainKg.ok
          ? parsedFields.dyerGainKg.value
          : null,
        dyerShortageKg: parsedFields.dyerShortageKg.ok
          ? parsedFields.dyerShortageKg.value
          : null,
        dyerClosingKg: parsedFields.dyerClosingKg.ok
          ? parsedFields.dyerClosingKg.value
          : null,
        notes: dyerDraft.notes.trim() || null,
        qualityFigures,
      });
      await queryClient.invalidateQueries({ queryKey: ["job-work"] });
      toastSuccess("Saved dyer comparison figures.");
    } catch {
      toastError("Could not save dyer comparison figures.");
    } finally {
      setSavingDyer(false);
    }
  };

  const handleSubmitSettlement = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!hisab || !activeCompanyId || settleBusy) return;
    setSettleError(null);

    const controller = getSettlementController();
    let payload: Parameters<WorkerSettlementSaveController["submit"]>[0];

    if (reversingTarget) {
      const reason = reverseNotes.trim();
      if (reason.length < 2) {
        setSettleError("Enter a short reason for reversing this settlement.");
        return;
      }
      payload = {
        kind: "reverse",
        companyId: activeCompanyId,
        workerId: hisab.workerId,
        settlementId: reversingTarget.id,
        expectedRevision: reversingTarget.revision,
        notes: reason,
      };
    } else {
      const parsedKg = Number(settleKg.trim());
      if (!Number.isFinite(parsedKg) || parsedKg < 0.001) {
        setSettleError("Enter a settlement weight above 0.000 kg.");
        return;
      }
      const rounded = roundJobKg(parsedKg);
      if (Math.abs(parsedKg - rounded) > 1e-9) {
        setSettleError("Use up to 3 decimal places.");
        return;
      }
      if (!settleQuality.trim()) {
        setSettleError("Select a yarn quality.");
        return;
      }
      payload = {
        kind: "settle",
        id: randomId(),
        companyId: activeCompanyId,
        workerId: hisab.workerId,
        month: hisab.month,
        quality: settleQuality.trim(),
        colorId: settleColorId,
        settlementKind: settleKind,
        kg: rounded,
        notes: settleNotes.trim() || null,
      };
    }

    setSettleBusy(true);
    try {
      const state = await controller.submit(payload);
      if (state.status === "committed") {
        await queryClient.invalidateQueries({ queryKey: ["job-work"] });
        toastSuccess(
          reversingTarget
            ? "Settlement reversed."
            : "Monthly shortage settlement saved.",
        );
        setSettleOpen(false);
        setReversingTarget(null);
      } else if (state.status === "rejected" || state.status === "uncertain") {
        setSettleError(state.error.message);
      }
    } finally {
      setSettleBusy(false);
    }
  };

  const handlePrintHisab = async () => {
    if (!hisab) return;
    try {
      await printJobHisab(hisab, activeCompanyMaster, activeCompanyName);
    } catch {
      toastError("Could not prepare the A4 Job hisab report.");
    }
  };

  const handleExportCsv = () => {
    if (!hisab) return;
    const csv = workerMonthlyHisabCsv(hisab);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    const slug = hisab.workerName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/(^-|-$)/g, "");
    link.download = `job-hisab-${slug || "dyer"}-${hisab.month}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const movementMetrics = hisab
    ? [
        {
          label: "Opening",
          value:
            hisab.totals.openingKg === 0
              ? fmtKg(0)
              : `${hisab.totals.openingKg > 0 ? "+" : ""}${fmtKg(hisab.totals.openingKg)}`,
          unit: "kg",
        },
        {
          label: "Out",
          value: fmtKg(hisab.totals.outKg),
          unit: "kg",
          detail: `${hisab.totals.sendCount} challans`,
        },
        {
          label: "Returned",
          value: fmtKg(hisab.totals.returnedKg),
          unit: "kg",
          detail:
            hisab.totals.unweighedReturnCount > 0
              ? `${hisab.totals.returnCount} portions · ${hisab.totals.unweighedReturnCount} unweighed`
              : `${hisab.totals.returnCount} portions`,
        },
      ]
    : [];

  const balanceMetrics = hisab
    ? [
        {
          label: "Gain yarn",
          value: fmtKg(hisab.totals.gainKg),
          unit: "kg",
        },
        {
          label: "Shortage settled",
          value: fmtKg(hisab.totals.shortageSettledKg),
          unit: "kg",
          detail:
            hisab.totals.surplusSettledKg > 0
              ? `Surplus settled: ${fmtKg(hisab.totals.surplusSettledKg)} kg`
              : undefined,
        },
        {
          label: "Closing",
          value:
            hisab.totals.closingKg === 0
              ? fmtKg(0)
              : `${hisab.totals.closingKg > 0 ? "+" : ""}${fmtKg(hisab.totals.closingKg)}`,
          unit: "kg",
          detail:
            hisab.totals.closingKg > 0
              ? "Still at worker"
              : hisab.totals.closingKg < 0
                ? "Over-returned / gain"
                : "Squared",
        },
      ]
    : [];

  if (settleOpen && hisab) {
    return (
      <WorkPage
        id={
          reversingTarget
            ? "job-hisab-reverse-settlement"
            : "job-hisab-settle-shortage"
        }
        width="form"
        title={
          reversingTarget
            ? "Reverse monthly settlement"
            : "Monthly shortage settlement"
        }
        description={`${hisab.workerName} · ${hisab.monthLabel}`}
        backDisabled={settleBusy}
        onBack={() => {
          if (settleBusy) return;
          setSettleOpen(false);
          setReversingTarget(null);
        }}
      >
        <form className="space-y-4" onSubmit={handleSubmitSettlement}>
          {reversingTarget ? (
            <>
              <ScreenNotice tone="info">
                Reversing {fmtKg(reversingTarget.kg)} kg{" "}
                {reversingTarget.kind === "shortage"
                  ? "goods shortage"
                  : "surplus gain"}{" "}
                on {reversingTarget.quality}. The original settlement remains in
                audit history.
              </ScreenNotice>
              <Field>
                <FieldLabel htmlFor="reverse-reason">
                  Reason for reversal
                </FieldLabel>
                <Textarea
                  id="reverse-reason"
                  rows={3}
                  value={reverseNotes}
                  onChange={(e) => setReverseNotes(e.target.value)}
                  placeholder="e.g. Later return received against this month's shortage"
                />
              </Field>
            </>
          ) : (
            <>
              <PickerField
                label="Quality"
                value={settleQuality || null}
                onChange={(value) => {
                  if (!value) return;
                  setSettleQuality(value);
                  const row = hisab.qualities.find((q) => q.quality === value);
                  const preset = defaultSettlementKgForRow(row);
                  setSettleKind(preset.kind);
                  setSettleKg(preset.kg);
                }}
                options={qualityPickerOptions}
              />

              <div className="space-y-1.5">
                <span className="text-sm font-medium">Settlement type</span>
                <div className="section-chips">
                  <button
                    type="button"
                    className="section-chip"
                    aria-pressed={settleKind === "shortage"}
                    onClick={() => setSettleKind("shortage")}
                  >
                    Goods shortage (write off loss)
                  </button>
                  <button
                    type="button"
                    className="section-chip"
                    aria-pressed={settleKind === "surplus"}
                    onClick={() => setSettleKind("surplus")}
                  >
                    Surplus / excess gain adjustment
                  </button>
                </div>
              </div>

              <Field>
                <FieldLabel htmlFor="settle-kg">Weight (kg)</FieldLabel>
                <Input
                  id="settle-kg"
                  type="number"
                  step="0.001"
                  min="0.001"
                  value={settleKg}
                  onChange={(e) => setSettleKg(e.target.value)}
                  placeholder="0.000"
                />
              </Field>

              <PickerField
                label="Shade (optional)"
                value={settleColorId}
                onChange={setSettleColorId}
                options={colorOptions}
                placeholder="All shades in quality"
              />

              <Field>
                <FieldLabel htmlFor="settle-notes">Notes</FieldLabel>
                <Textarea
                  id="settle-notes"
                  rows={2}
                  value={settleNotes}
                  onChange={(e) => setSettleNotes(e.target.value)}
                  placeholder="e.g. Monthly dyeing shortage voucher for November"
                />
              </Field>
            </>
          )}

          {settleError && <FieldError>{settleError}</FieldError>}

          <div className="flex flex-wrap justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              disabled={settleBusy}
              onClick={() => {
                setSettleOpen(false);
                setReversingTarget(null);
              }}
            >
              Cancel
            </Button>
            <LoadingButton type="submit" loading={settleBusy}>
              {settleBusy
                ? "Saving..."
                : reversingTarget
                  ? "Confirm reversal"
                  : "Save settlement"}
            </LoadingButton>
          </div>
        </form>
      </WorkPage>
    );
  }

  return (
    <PageLayout className="space-y-4">
      <PageHeader
        title="Job work"
        description="Monthly party-wise dyer reconciliation (Job hisab), gain yarn, and shortage settlements."
        action={
          <div className="flex flex-wrap items-center gap-2">
            {hisab && (
              <>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleExportCsv}
                >
                  <Download className="size-4" aria-hidden="true" />
                  Export CSV
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handlePrintHisab}
                >
                  <Printer className="size-4" aria-hidden="true" />
                  Print A4
                </Button>
              </>
            )}
            {canSettle && hisab && (
              <Button
                type="button"
                size="sm"
                onClick={() => openSettleForQuality()}
              >
                <Scale className="size-4" aria-hidden="true" />
                Settle shortage
              </Button>
            )}
          </div>
        }
      />

      <JobWorkTabs active="Job hisab" />

      {!activeCompanyId && (
        <ScreenNotice tone="error">
          Select a company before viewing monthly dyer reconciliation.
        </ScreenNotice>
      )}

      {activeCompanyId && (
        <div className="space-y-4">
          <div className="ui-surface p-3 grid gap-3 md:grid-cols-[12rem_minmax(0,1fr)] md:items-end">
            <Field>
              <FieldLabel htmlFor="hisab-month">Month</FieldLabel>
              <Input
                id="hisab-month"
                type="month"
                value={month}
                onChange={(e) => {
                  if (e.target.value) setMonth(e.target.value);
                }}
              />
            </Field>
            <div className="min-w-0">
              {workerPickerOptions.length > 0 ? (
                <PickerField
                  label="Dyer / Job worker"
                  value={hisab?.workerId ?? selectedWorkerId ?? null}
                  onChange={(id) => {
                    if (id) setSelectedWorkerId(id);
                  }}
                  options={workerPickerOptions}
                  placeholder="Select dyer"
                />
              ) : (
                <p className="text-sm text-muted-foreground">
                  No job workers found yet. Send yarn or tag a party as Job
                  worker.
                </p>
              )}
            </div>
          </div>

          {workers.length > 1 && (
            <div className="section-chips" aria-label="Dyers summary">
              {workers.slice(0, 12).map((worker) => {
                const active = worker.workerId === hisab?.workerId;
                return (
                  <button
                    key={worker.workerId}
                    type="button"
                    aria-pressed={active}
                    className="section-chip"
                    onClick={() => setSelectedWorkerId(worker.workerId)}
                  >
                    <span>{worker.workerName}</span>
                    <span className="tabular-nums opacity-80">
                      {signedKgText(worker.closingKg)}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {reconciliation.isError && (
            <ScreenNotice tone="error">
              Could not load monthly Job hisab details. Try again.
            </ScreenNotice>
          )}

          {hisab && (
            <>
              <div className="space-y-3">
                <MetricStrip
                  className="register-summary"
                  label={`Movement summary for ${hisab.workerName} (${hisab.monthLabel})`}
                  metrics={movementMetrics}
                />
                <MetricStrip
                  className="register-summary"
                  label={`Adjustments and closing for ${hisab.workerName} (${hisab.monthLabel})`}
                  metrics={balanceMetrics}
                />
              </div>

              <section className="ui-surface p-4 space-y-3">
                <div>
                  <h2 className="text-base font-semibold">Quality balance</h2>
                  <p className="text-sm text-muted-foreground">
                    Quantity-only monthly hisab for {hisab.monthLabel}. Closing
                    = Opening + Out + Gain yarn + Surplus settled - Returned -
                    Shortage settled.
                  </p>
                </div>

                {hisab.qualities.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    No sends, returns, openings, or settlements recorded for{" "}
                    {hisab.workerName} in {hisab.monthLabel}.
                  </p>
                ) : (
                  <>
                    <div className="hidden overflow-x-auto md:block">
                      <table className="w-full border-collapse text-sm">
                        <thead>
                          <tr className="border-b border-border text-left text-xs text-muted-foreground">
                            <th className="py-2 pr-3 font-medium">Quality</th>
                            <th className="py-2 px-2 text-right font-medium">
                              Opening
                            </th>
                            <th className="py-2 px-2 text-right font-medium">
                              Out
                            </th>
                            <th className="py-2 px-2 text-right font-medium">
                              Returned
                            </th>
                            <th className="py-2 px-2 text-right font-medium">
                              Gain yarn
                            </th>
                            <th className="py-2 px-2 text-right font-medium">
                              Shortage
                            </th>
                            <th className="py-2 px-2 text-right font-medium">
                              Closing
                            </th>
                            <th className="py-2 px-2 text-right font-medium">
                              Dyer / Diff
                            </th>
                            {canSettle && (
                              <th className="py-2 pl-2 text-right font-medium">
                                Action
                              </th>
                            )}
                          </tr>
                        </thead>
                        <tbody>
                          {hisab.qualities.map((row) => (
                            <tr
                              key={row.quality}
                              className="border-b border-border/60"
                            >
                              <td className="py-2.5 pr-3 font-medium">
                                {row.quality}
                              </td>
                              <td className="py-2.5 px-2 text-right tabular-nums">
                                {signedKgText(row.openingKg)}
                              </td>
                              <td className="py-2.5 px-2 text-right tabular-nums">
                                {fmtKg(row.outKg)} kg
                              </td>
                              <td className="py-2.5 px-2 text-right tabular-nums">
                                {fmtKg(row.returnedKg)} kg
                              </td>
                              <td className="py-2.5 px-2 text-right tabular-nums">
                                {row.gainKg > 0
                                  ? `${fmtKg(row.gainKg)} kg`
                                  : "—"}
                              </td>
                              <td className="py-2.5 px-2 text-right tabular-nums">
                                {row.shortageSettledKg > 0
                                  ? `${fmtKg(row.shortageSettledKg)} kg`
                                  : row.surplusSettledKg > 0
                                    ? `+${fmtKg(row.surplusSettledKg)} kg surplus`
                                    : "—"}
                              </td>
                              <td className="py-2.5 px-2 text-right font-medium tabular-nums">
                                {signedKgText(row.closingKg)}
                              </td>
                              <td className="py-2.5 px-2 text-right text-xs text-muted-foreground tabular-nums">
                                {row.dyerClosingKg !== null
                                  ? `${signedKgText(row.dyerClosingKg)} (${signedKgText(row.diffClosingKg)})`
                                  : "—"}
                              </td>
                              {canSettle && (
                                <td className="py-2.5 pl-2 text-right">
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => openSettleForQuality(row)}
                                  >
                                    Settle
                                  </Button>
                                </td>
                              )}
                            </tr>
                          ))}
                        </tbody>
                        <tfoot>
                          <tr className="border-t border-border font-semibold">
                            <td className="py-2.5 pr-3">Total</td>
                            <td className="py-2.5 px-2 text-right tabular-nums">
                              {signedKgText(hisab.totals.openingKg)}
                            </td>
                            <td className="py-2.5 px-2 text-right tabular-nums">
                              {fmtKg(hisab.totals.outKg)} kg
                            </td>
                            <td className="py-2.5 px-2 text-right tabular-nums">
                              {fmtKg(hisab.totals.returnedKg)} kg
                            </td>
                            <td className="py-2.5 px-2 text-right tabular-nums">
                              {fmtKg(hisab.totals.gainKg)} kg
                            </td>
                            <td className="py-2.5 px-2 text-right tabular-nums">
                              {fmtKg(hisab.totals.shortageSettledKg)} kg
                            </td>
                            <td className="py-2.5 px-2 text-right tabular-nums">
                              {signedKgText(hisab.totals.closingKg)}
                            </td>
                            <td className="py-2.5 px-2 text-right text-xs tabular-nums">
                              {hisab.dyerComparison.dyerClosingKg !== null
                                ? signedKgText(
                                    hisab.dyerComparison.differences.closingKg,
                                  )
                                : "—"}
                            </td>
                            {canSettle && <td />}
                          </tr>
                        </tfoot>
                      </table>
                    </div>

                    <div className="space-y-2 md:hidden">
                      {hisab.qualities.map((row) => (
                        <div
                          key={row.quality}
                          className="rounded-[var(--radius-md)] border border-border bg-card p-3 space-y-2"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="font-medium break-words">
                                {row.quality}
                              </div>
                              <div className="text-xs text-muted-foreground tabular-nums">
                                Closing: {signedKgText(row.closingKg)}
                              </div>
                            </div>
                            {canSettle && (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => openSettleForQuality(row)}
                              >
                                Settle
                              </Button>
                            )}
                          </div>
                          <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                            <div>
                              <dt className="text-muted-foreground">Opening</dt>
                              <dd className="tabular-nums">
                                {signedKgText(row.openingKg)}
                              </dd>
                            </div>
                            <div>
                              <dt className="text-muted-foreground">Out</dt>
                              <dd className="tabular-nums">
                                {fmtKg(row.outKg)} kg
                              </dd>
                            </div>
                            <div>
                              <dt className="text-muted-foreground">
                                Returned
                              </dt>
                              <dd className="tabular-nums">
                                {fmtKg(row.returnedKg)} kg
                              </dd>
                            </div>
                            <div>
                              <dt className="text-muted-foreground">
                                Gain yarn
                              </dt>
                              <dd className="tabular-nums">
                                {fmtKg(row.gainKg)} kg
                              </dd>
                            </div>
                            <div>
                              <dt className="text-muted-foreground">
                                Shortage settled
                              </dt>
                              <dd className="tabular-nums">
                                {fmtKg(row.shortageSettledKg)} kg
                              </dd>
                            </div>
                            <div>
                              <dt className="text-muted-foreground">
                                Dyer closing diff
                              </dt>
                              <dd className="tabular-nums">
                                {row.diffClosingKg !== null
                                  ? signedKgText(row.diffClosingKg)
                                  : "—"}
                              </dd>
                            </div>
                          </dl>
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </section>

              <section className="ui-surface p-4 space-y-3">
                <div>
                  <h2 className="text-base font-semibold">
                    Sends and returns ledger
                  </h2>
                  <p className="text-sm text-muted-foreground">
                    Challans dispatched to this dyer and returned portions with
                    dyer invoice, challan, shade, and gain yarn.
                  </p>
                </div>

                <div className="section-chips">
                  {(
                    [
                      [
                        "all",
                        `All (${hisab.sends.length + hisab.returns.length})`,
                      ],
                      ["sends", `Our sends (${hisab.sends.length})`],
                      ["returns", `Dyer returns (${hisab.returns.length})`],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      className="section-chip"
                      aria-pressed={ledgerFilter === key}
                      onClick={() => setLedgerFilter(key)}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {(ledgerFilter === "all" || ledgerFilter === "sends") && (
                  <div className="space-y-2">
                    <h3 className="text-sm font-medium">
                      Our sends ({hisab.sends.length})
                    </h3>
                    {hisab.sends.length === 0 ? (
                      <p className="text-xs text-muted-foreground">
                        No challans dispatched in {hisab.monthLabel}.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {hisab.sends.map((send) => (
                          <div
                            key={send.id}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-sm)] border border-border px-3 py-2 text-sm"
                          >
                            <div className="min-w-0">
                              <div className="font-medium break-words">
                                {send.number} · {send.quality}
                              </div>
                              <div className="text-xs text-muted-foreground">
                                {fmtDay(send.date)}
                                {send.lotNo ? ` · Lot ${send.lotNo}` : ""}
                                {send.allowanceKg
                                  ? ` · Allowance +${fmtKg(send.allowanceKg)} kg`
                                  : ""}
                              </div>
                            </div>
                            <div className="text-right tabular-nums">
                              <div className="font-medium">
                                {fmtKg(send.netKg)} kg out
                              </div>
                              <div className="text-xs text-muted-foreground">
                                {send.closed
                                  ? "Closed"
                                  : `Pending ${fmtKg(send.pendingKg)} kg`}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {(ledgerFilter === "all" || ledgerFilter === "returns") && (
                  <div className="space-y-2">
                    <h3 className="text-sm font-medium">
                      Dyer returns ({hisab.returns.length})
                    </h3>
                    {hisab.returns.length === 0 ? (
                      <p className="text-xs text-muted-foreground">
                        No returns recorded in {hisab.monthLabel}.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {hisab.returns.map((ret) => (
                          <div
                            key={ret.outputId}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-sm)] border border-border px-3 py-2 text-sm"
                          >
                            <div className="min-w-0">
                              <div className="font-medium break-words">
                                {ret.challanNo || "No dyer challan"}
                                {ret.workerInvoiceNo
                                  ? ` · Inv ${ret.workerInvoiceNo}`
                                  : ""}
                                {` · ${ret.quality}`}
                              </div>
                              <div className="text-xs text-muted-foreground break-words">
                                {fmtDay(ret.date)}
                                {ret.shadeLabel ? ` · ${ret.shadeLabel}` : ""}
                                {ret.lotNo ? ` · Lot ${ret.lotNo}` : ""}
                                {ret.sendNumbers.length > 0
                                  ? ` · Against ${ret.sendNumbers.join(", ")}`
                                  : " · Needs matching"}
                              </div>
                            </div>
                            <div className="text-right tabular-nums">
                              <div className="font-medium">
                                {ret.netKg === null
                                  ? "Unweighed"
                                  : `${fmtKg(ret.netKg)} kg`}
                              </div>
                              <div className="text-xs text-muted-foreground">
                                {ret.gainKg !== null
                                  ? `Gain yarn: ${fmtKg(ret.gainKg)} kg`
                                  : `QC: ${ret.qcStatus}`}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </section>

              {dyerDraft && (
                <section className="ui-surface p-4 space-y-3">
                  <div>
                    <h2 className="text-base font-semibold">
                      Dyer report and invoice comparison
                    </h2>
                    <p className="text-sm text-muted-foreground">
                      Enter the dyer&apos;s own report and invoice weight
                      figures (quantity only, no prices) to spot differences
                      immediately.
                    </p>
                  </div>

                  <form
                    className="space-y-3"
                    onSubmit={handleSaveDyerComparison}
                  >
                    <div className="grid gap-3 md:grid-cols-3">
                      <Field>
                        <FieldLabel htmlFor="dyer-report-no">
                          Dyer report / bill ref
                        </FieldLabel>
                        <Input
                          id="dyer-report-no"
                          value={dyerDraft.dyerReportNo}
                          disabled={!canCompareEdit}
                          onChange={(e) =>
                            setDyerDraft((prev) =>
                              prev
                                ? { ...prev, dyerReportNo: e.target.value }
                                : prev,
                            )
                          }
                          placeholder="e.g. RPT-NOV-26"
                        />
                      </Field>
                      <Field>
                        <div className="flex items-center justify-between gap-2">
                          <FieldLabel htmlFor="dyer-invoice-nos">
                            Dyer invoice numbers
                          </FieldLabel>
                          {hisab.detectedInvoices.length > 0 &&
                            canCompareEdit && (
                              <button
                                type="button"
                                className="text-xs underline text-muted-foreground hover:text-foreground"
                                onClick={() =>
                                  setDyerDraft((prev) =>
                                    prev
                                      ? {
                                          ...prev,
                                          dyerInvoiceNos:
                                            hisab.detectedInvoices.join(", "),
                                        }
                                      : prev,
                                  )
                                }
                              >
                                Fill from arrivals (
                                {hisab.detectedInvoices.length})
                              </button>
                            )}
                        </div>
                        <Input
                          id="dyer-invoice-nos"
                          value={dyerDraft.dyerInvoiceNos}
                          disabled={!canCompareEdit}
                          onChange={(e) =>
                            setDyerDraft((prev) =>
                              prev
                                ? { ...prev, dyerInvoiceNos: e.target.value }
                                : prev,
                            )
                          }
                          placeholder={
                            hisab.detectedInvoices.join(", ") ||
                            "e.g. 25020722, 25020740"
                          }
                        />
                      </Field>
                      <Field>
                        <FieldLabel htmlFor="dyer-oil-kg">
                          Oil / chemical (kg)
                        </FieldLabel>
                        <Input
                          id="dyer-oil-kg"
                          type="number"
                          step="0.001"
                          min="0"
                          value={dyerDraft.dyerOilKg}
                          disabled={!canCompareEdit}
                          onChange={(e) =>
                            setDyerDraft((prev) =>
                              prev
                                ? { ...prev, dyerOilKg: e.target.value }
                                : prev,
                            )
                          }
                          placeholder="0.000"
                        />
                      </Field>
                    </div>

                    <div className="grid gap-3 md:grid-cols-3">
                      {(
                        [
                          {
                            id: "dyer-opening-kg",
                            key: "dyerOpeningKg",
                            label: "Dyer opening (kg)",
                            ours: signedKgText(hisab.totals.openingKg),
                            diff: liveDiffs?.opening ?? null,
                          },
                          {
                            id: "dyer-out-kg",
                            key: "dyerOutKg",
                            label: "Dyer out / received by dyer (kg)",
                            ours: `${fmtKg(hisab.totals.outKg)} kg`,
                            diff: liveDiffs?.out ?? null,
                          },
                          {
                            id: "dyer-returned-kg",
                            key: "dyerReturnedKg",
                            label: "Dyer billed / dispatched (kg)",
                            ours: `${fmtKg(hisab.totals.returnedKg)} kg`,
                            diff: liveDiffs?.returned ?? null,
                          },
                          {
                            id: "dyer-gain-kg",
                            key: "dyerGainKg",
                            label: "Dyer gain yarn (kg)",
                            ours: `${fmtKg(hisab.totals.gainKg)} kg`,
                            diff: liveDiffs?.gain ?? null,
                          },
                          {
                            id: "dyer-shortage-kg",
                            key: "dyerShortageKg",
                            label: "Dyer shortage claimed (kg)",
                            ours: `${fmtKg(hisab.totals.shortageSettledKg)} kg`,
                            diff: liveDiffs?.shortage ?? null,
                          },
                          {
                            id: "dyer-closing-kg",
                            key: "dyerClosingKg",
                            label: "Dyer closing balance (kg)",
                            ours: signedKgText(hisab.totals.closingKg),
                            diff: liveDiffs?.closing ?? null,
                          },
                        ] as const
                      ).map((item) => (
                        <Field key={item.id}>
                          <FieldLabel htmlFor={item.id}>
                            {item.label}
                          </FieldLabel>
                          <Input
                            id={item.id}
                            type="number"
                            step="0.001"
                            value={dyerDraft[item.key]}
                            disabled={!canCompareEdit}
                            onChange={(e) =>
                              setDyerDraft((prev) =>
                                prev
                                  ? { ...prev, [item.key]: e.target.value }
                                  : prev,
                              )
                            }
                            placeholder="0.000"
                          />
                          <p className="text-xs text-muted-foreground tabular-nums">
                            Ours: {item.ours}
                            {item.diff !== null
                              ? ` · Diff: ${signedKgText(item.diff)}`
                              : ""}
                          </p>
                        </Field>
                      ))}
                    </div>

                    {hisab.qualities.length > 0 && (
                      <DisclosureRow summary="Per-quality dyer weights">
                        <div className="space-y-3 pt-2">
                          {hisab.qualities.map((row) => {
                            const fig = dyerDraft.qualityFigures[
                              row.quality
                            ] ?? {
                              dyerOutKg: "",
                              dyerReturnedKg: "",
                              dyerGainKg: "",
                              dyerClosingKg: "",
                            };
                            const patchQ = (
                              field: keyof typeof fig,
                              value: string,
                            ) =>
                              setDyerDraft((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      qualityFigures: {
                                        ...prev.qualityFigures,
                                        [row.quality]: {
                                          ...fig,
                                          [field]: value,
                                        },
                                      },
                                    }
                                  : prev,
                              );
                            const qCloseParsed = parseOptionalSignedKg(
                              fig.dyerClosingKg,
                              true,
                            );
                            const qDiff =
                              qCloseParsed.ok && qCloseParsed.value !== null
                                ? dyerWeightDifferenceKg(
                                    qCloseParsed.value,
                                    row.closingKg,
                                  )
                                : null;
                            return (
                              <div
                                key={row.quality}
                                className="rounded-[var(--radius-sm)] border border-border p-2.5 space-y-2"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                                  <span className="font-medium text-sm">
                                    {row.quality}
                                  </span>
                                  <span className="text-muted-foreground tabular-nums">
                                    Our closing: {signedKgText(row.closingKg)}
                                    {qDiff !== null
                                      ? ` · Diff: ${signedKgText(qDiff)}`
                                      : ""}
                                  </span>
                                </div>
                                <div className="grid gap-2 sm:grid-cols-4">
                                  <Field>
                                    <FieldLabel
                                      htmlFor={`q-out-${row.quality}`}
                                    >
                                      Dyer out kg
                                    </FieldLabel>
                                    <Input
                                      id={`q-out-${row.quality}`}
                                      type="number"
                                      step="0.001"
                                      value={fig.dyerOutKg}
                                      disabled={!canCompareEdit}
                                      onChange={(e) =>
                                        patchQ("dyerOutKg", e.target.value)
                                      }
                                    />
                                  </Field>
                                  <Field>
                                    <FieldLabel
                                      htmlFor={`q-ret-${row.quality}`}
                                    >
                                      Dyer returned kg
                                    </FieldLabel>
                                    <Input
                                      id={`q-ret-${row.quality}`}
                                      type="number"
                                      step="0.001"
                                      value={fig.dyerReturnedKg}
                                      disabled={!canCompareEdit}
                                      onChange={(e) =>
                                        patchQ("dyerReturnedKg", e.target.value)
                                      }
                                    />
                                  </Field>
                                  <Field>
                                    <FieldLabel
                                      htmlFor={`q-gain-${row.quality}`}
                                    >
                                      Dyer gain kg
                                    </FieldLabel>
                                    <Input
                                      id={`q-gain-${row.quality}`}
                                      type="number"
                                      step="0.001"
                                      value={fig.dyerGainKg}
                                      disabled={!canCompareEdit}
                                      onChange={(e) =>
                                        patchQ("dyerGainKg", e.target.value)
                                      }
                                    />
                                  </Field>
                                  <Field>
                                    <FieldLabel
                                      htmlFor={`q-close-${row.quality}`}
                                    >
                                      Dyer closing kg
                                    </FieldLabel>
                                    <Input
                                      id={`q-close-${row.quality}`}
                                      type="number"
                                      step="0.001"
                                      value={fig.dyerClosingKg}
                                      disabled={!canCompareEdit}
                                      onChange={(e) =>
                                        patchQ("dyerClosingKg", e.target.value)
                                      }
                                    />
                                  </Field>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </DisclosureRow>
                    )}

                    <Field>
                      <FieldLabel htmlFor="dyer-notes">
                        Reconciliation notes
                      </FieldLabel>
                      <Textarea
                        id="dyer-notes"
                        rows={2}
                        value={dyerDraft.notes}
                        disabled={!canCompareEdit}
                        onChange={(e) =>
                          setDyerDraft((prev) =>
                            prev ? { ...prev, notes: e.target.value } : prev,
                          )
                        }
                        placeholder="Note weight difference reasons, moisture/oil, or pending bills"
                      />
                    </Field>

                    {dyerError && <FieldError>{dyerError}</FieldError>}

                    {canCompareEdit && (
                      <div className="flex justify-end">
                        <LoadingButton type="submit" loading={savingDyer}>
                          {savingDyer ? "Saving..." : "Save dyer figures"}
                        </LoadingButton>
                      </div>
                    )}
                  </form>
                </section>
              )}

              <section className="ui-surface p-4 space-y-3">
                <div>
                  <h2 className="text-base font-semibold">
                    Monthly shortage and surplus settlements
                  </h2>
                  <p className="text-sm text-muted-foreground">
                    Audited monthly adjustments per quality under
                    job_work.settle. Past sends and returned stock weights are
                    never altered.
                  </p>
                </div>

                {hisab.settlements.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    No monthly shortage or surplus settlements recorded for{" "}
                    {hisab.monthLabel}.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {hisab.settlements.map((item) => (
                      <div
                        key={item.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-sm)] border border-border px-3 py-2 text-sm"
                      >
                        <div className="min-w-0">
                          <div className="font-medium break-words">
                            {item.quality}
                            {item.shadeLabel
                              ? ` · ${item.shadeLabel}`
                              : ""} ·{" "}
                            {item.kind === "shortage"
                              ? "Goods shortage"
                              : "Surplus / gain"}
                            {item.status === "reversed" ? " (Reversed)" : ""}
                          </div>
                          <div className="text-xs text-muted-foreground break-words">
                            {fmtDateTime(item.updatedAt)}
                            {item.notes ? ` · ${item.notes}` : ""}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 tabular-nums">
                          <span className="font-medium">
                            {fmtKg(item.kg)} kg
                          </span>
                          {canSettle && item.status === "active" && (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => openReverse(item)}
                            >
                              Reverse
                            </Button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {hisab.settlementEvents.length > 0 && (
                  <DisclosureRow
                    summary={`Settlement audit history (${hisab.settlementEvents.length})`}
                  >
                    <div className="space-y-2 pt-2">
                      {hisab.settlementEvents.map((ev) => (
                        <div
                          key={ev.id}
                          className="rounded-[var(--radius-sm)] border border-border px-2.5 py-2 text-xs"
                        >
                          <div className="font-medium">
                            {ev.kind === "reverse" ? "Reversed" : "Settled"}{" "}
                            {ev.settlementKind === "shortage"
                              ? "shortage"
                              : "surplus"}{" "}
                            · {ev.quality} · {fmtKg(ev.kg)} kg
                          </div>
                          <div className="text-muted-foreground">
                            {ev.userName} · {fmtDateTime(ev.at)}
                            {ev.notes ? ` · ${ev.notes}` : ""}
                          </div>
                        </div>
                      ))}
                    </div>
                  </DisclosureRow>
                )}
              </section>
            </>
          )}
        </div>
      )}
    </PageLayout>
  );
}
