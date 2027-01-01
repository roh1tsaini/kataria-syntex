/**
 * Read-first detail view for a saved `job_work` record: same family as the
 * order and challan views, with per-lot return figures, boxes and returns table.
 */
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { Fragment, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import {
  Check,
  PencilLine,
  Printer,
  ReceiptText,
  RotateCcw,
  Tag,
  Trash,
  Undo2,
} from "lucide-react";
import {
  deleteJobWorkRecord,
  deleteJobWorkReturn,
  listJobWorkLots,
  reopenJobWorkLot,
} from "@kataria-syntex/app-core/job-work-flow";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { fmtDay, fmtInt, fmtKg } from "@kataria-syntex/shared/format";
import {
  NO_CHALLAN_LABEL,
  UNCOUNTED_RETURN_LABEL,
} from "@kataria-syntex/shared/flow-core";
import {
  financialYearDisplay,
  financialYearLabel,
} from "@kataria-syntex/shared/print-format";
import type {
  JobWorkLotStateRecord,
  JobWorkRecord,
  JobWorkReturnRecord,
} from "@kataria-syntex/shared/job-work-flow";
import { useChallanTypes } from "@/lib/challan-types";
import {
  invalidateFlowQueries,
  jobWorkRecordDetailQuery,
} from "@/lib/job-work-flow-queries";
import {
  challanPaper,
  printPaper,
  type PaperRecord,
} from "@/lib/challan-paper";
import { registerAccountKey } from "@/lib/query";
import { ChallanPaperPage } from "@/ui/components/challan-paper-page";
import { useConfirm } from "@/ui/components/confirm-dialog";
import { slashTitle } from "@/ui/components/heading-text";
import { MoreMenu, type MoreMenuItem } from "@/ui/components/more-menu";
import {
  RecordFacts,
  RecordFigures,
  RecordSection,
  RecordTable,
  type RecordColumn,
  type RecordFact,
  type RecordFigure,
} from "@/ui/components/record-view";
import {
  SavedBoxTable,
  savedBoxColumnFlags,
  type SavedBoxGroup,
} from "@/ui/components/saved-box-table";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { TareWorking, tareItemText } from "@/ui/components/tare-controls";
import { toast } from "@/ui/components/toast";
import { Badge } from "@/ui/components/ui/badge";
import { Button } from "@/ui/components/ui/button";
import { ChallanPaperSkeleton } from "@/ui/components/challan-paper-skeleton";
import {
  JobWorkDetailsBodySkeleton,
  JobWorkDetailsSkeleton,
} from "@/ui/components/work-layer-skeleton";
import { WorkPage } from "@/ui/components/work-page";
import { useAccess } from "@/ui/hooks/use-access";
import {
  computeBoxMetrics,
  sumBoxMetrics,
  type BoxMetrics,
} from "@/ui/lib/weight-field";
import { AssignLotDialog } from "./assign-lot-dialog";
import { lotLabel, lotStateBadge, lotTitleText } from "./job-work-format";
import { ReturnSheet, useMarkReturned } from "./return-sheet";
import "./job-lots.css";

/** A box with nothing weighed and nothing to deduct has no tare to show. */
const boxTare = (metrics: BoxMetrics, boxNo: string) =>
  metrics.netKg === null && metrics.tare.lessKg === 0 ? (
    ""
  ) : (
    <TareWorking
      breakdown={metrics.tare}
      weighed={metrics.netKg !== null}
      label={`Total tare, box ${boxNo || "without a number"}`}
    />
  );

function buildChainMaps(lots: readonly JobWorkLotStateRecord[]) {
  const recordByLotId = new Map<string, string>();
  const forwardBySourceLotId = new Map<
    string,
    { lotId: string; lotNo: string; recordId: string }[]
  >();
  for (const lot of lots) {
    recordByLotId.set(lot.id, lot.recordId);
    for (const ref of lot.redyeOf) {
      const list = forwardBySourceLotId.get(ref.lotId) ?? [];
      list.push({
        lotId: lot.id,
        lotNo: lot.lotNo,
        recordId: lot.recordId,
      });
      forwardBySourceLotId.set(ref.lotId, list);
    }
  }
  return { recordByLotId, forwardBySourceLotId };
}

function qtyFigure(
  label: string,
  cones: number | null | undefined,
  kg: number | null | undefined,
  options?: { danger?: boolean; forceZero?: boolean },
): RecordFigure {
  if (cones !== null && cones !== undefined && cones > 0) {
    return {
      label,
      value: fmtInt(cones),
      sub:
        kg !== null && kg !== undefined && kg > 0
          ? `${fmtKg(kg)} kg`
          : undefined,
      tone: options?.danger ? "danger" : undefined,
    };
  }
  if (kg !== null && kg !== undefined && kg > 0) {
    return {
      label,
      value: fmtKg(kg),
      unit: "kg",
      tone: options?.danger ? "danger" : undefined,
    };
  }
  if (options?.forceZero || cones === 0 || kg === 0) {
    return { label, value: "0", tone: "muted" };
  }
  return { label, value: "-", tone: "muted" };
}

function goodLotFigure(state: JobWorkLotStateRecord): RecordFigure {
  if (!state.hasReturn) {
    return { label: "Good", value: "0", tone: "muted" };
  }
  if (
    !state.counted &&
    state.returnedCones === null &&
    state.returnedKg === null
  ) {
    return { label: "Good", value: "Not counted", tone: "muted" };
  }
  const cones = state.goodCones ?? state.returnedCones;
  const kg = state.goodKg ?? state.returnedKg;
  if (!state.counted) {
    if (cones !== null && cones > 0) {
      return {
        label: "Good",
        value: fmtInt(cones),
        sub:
          kg !== null && kg > 0
            ? `${fmtKg(kg)} kg · Not counted`
            : "Not counted",
      };
    }
    if (kg !== null && kg > 0) {
      return {
        label: "Good",
        value: fmtKg(kg),
        unit: "kg",
        sub: "Not counted",
      };
    }
    return { label: "Good", value: UNCOUNTED_RETURN_LABEL, tone: "muted" };
  }
  return qtyFigure("Good", cones, kg, { forceZero: true });
}

export function JobWorkDetails({
  companyId,
  recordId,
  known,
  paper = false,
  onBack,
  onEdit,
  onOpenRecord,
  onViewChallan,
  onDeleted,
}: {
  companyId: string;
  recordId: string;
  /** The record as the list holds it, for the frame shown while it is read. */
  known?: JobWorkRecord;
  /** Opened as a challan: its paper first, this view behind "Details". */
  paper?: boolean;
  onBack: () => void;
  onEdit: (record: JobWorkRecord, lotStates: JobWorkLotStateRecord[]) => void;
  onOpenRecord?: (targetRecordId: string) => void;
  /** Opens the paper over this view. */
  onViewChallan?: () => void;
  onDeleted: () => void;
}) {
  const phone = useFormFactor();
  const account = useAuth((state) => registerAccountKey(state.user));
  const access = useAccess("job_work");
  const canViewOrders = useAccess("orders").view;
  const detailQuery = useQuery({
    ...jobWorkRecordDetailQuery(account, companyId, recordId),
    enabled: Boolean(account && companyId && recordId),
  });

  const recordForTypes = detailQuery.data?.record ?? known;
  const typesQuery = useChallanTypes(
    companyId,
    recordForTypes?.date ?? "2026-01-01",
  );

  const sourceIds = useMemo(() => {
    const ids = new Set<string>();
    for (const lot of detailQuery.data?.record.lots ?? []) {
      for (const ref of lot.redyeOf) {
        if (ref.lotId) ids.add(ref.lotId);
      }
    }
    return [...ids].sort();
  }, [detailQuery.data]);

  const currentLotIds = useMemo(() => {
    const ids = new Set<string>();
    for (const lot of detailQuery.data?.record.lots ?? []) {
      if (lot.id) ids.add(lot.id);
    }
    return [...ids].sort();
  }, [detailQuery.data]);

  const chainEnabled = Boolean(
    account &&
    companyId &&
    detailQuery.data &&
    (sourceIds.length > 0 || currentLotIds.length > 0),
  );

  const chainLotsQuery = useQuery({
    queryKey: [
      "job-work-flow",
      account,
      companyId,
      "lot-chain",
      recordId,
      sourceIds.join(","),
      currentLotIds.join(","),
    ],
    enabled: chainEnabled,
    staleTime: 15_000,
    queryFn: async ({ signal }) => {
      const collected: JobWorkLotStateRecord[] = [];
      const requests: Promise<void>[] = [];
      for (let start = 0; start < sourceIds.length; start += 200) {
        const chunk = sourceIds.slice(start, start + 200);
        requests.push(
          listJobWorkLots(
            { company: companyId, ids: chunk, state: "all", unassigned: false },
            undefined,
            signal,
          ).then((res) => {
            collected.push(...res.lots);
          }),
        );
      }
      for (let start = 0; start < currentLotIds.length; start += 200) {
        const chunk = currentLotIds.slice(start, start + 200);
        requests.push(
          listJobWorkLots(
            {
              company: companyId,
              redyeOf: chunk,
              state: "all",
              unassigned: false,
            },
            undefined,
            signal,
          ).then((res) => {
            collected.push(...res.lots);
          }),
        );
      }
      await Promise.all(requests);
      return collected;
    },
  });

  const { confirm, dialog: confirmDialog } = useConfirm();
  const oneTapReturn = useMarkReturned(companyId);
  const [returnLotIds, setReturnLotIds] = useState<string[] | null>(null);
  const [assignLot, setAssignLot] = useState<JobWorkLotStateRecord | null>(
    null,
  );
  const [editingReturn, setEditingReturn] = useState<{
    lotId: string;
    returnId: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);

  const chainMaps = useMemo(
    () => buildChainMaps(chainLotsQuery.data ?? []),
    [chainLotsQuery.data],
  );

  // The same object for one record, so its paper is not made twice.
  const paperSource = paper ? recordForTypes : undefined;
  const paperRecord = useMemo<PaperRecord | null>(
    () =>
      paperSource?.makeChallan && paperSource.challanNo
        ? { kind: "job_work", ...paperSource }
        : null,
    [paperSource],
  );

  const waitingForChain = chainEnabled && chainLotsQuery.isPending;

  if (detailQuery.isPending || waitingForChain) {
    const knownRecord = detailQuery.data?.record ?? known;
    const knownRef = knownRecord
      ? knownRecord.makeChallan && knownRecord.challanNo
        ? knownRecord.challanNo
        : NO_CHALLAN_LABEL
      : null;
    const knownTitle =
      knownRecord && knownRef
        ? slashTitle(knownRef, knownRecord.jobWorkerName)
        : "Job work";
    if (paperRecord && knownRecord)
      return (
        <ChallanPaperPage
          id="job-work-detail"
          record={paperRecord}
          title={knownTitle}
          onBack={onBack}
          moreLabel="More job work actions"
          edit={access.edit ? { label: "Edit" } : undefined}
          remove={access.remove ? { label: "Delete job work" } : undefined}
          details={<JobWorkDetailsBodySkeleton record={knownRecord} />}
        />
      );
    if (paper && !knownRecord)
      return <ChallanPaperSkeleton jobWork onBack={onBack} />;
    return (
      <JobWorkDetailsSkeleton
        title={knownTitle}
        makeChallan={knownRecord?.makeChallan}
        record={knownRecord}
        onBack={onBack}
      />
    );
  }

  if (detailQuery.isError || !detailQuery.data) {
    return (
      <WorkPage
        id="job-work-detail"
        width="compact"
        title="Job work"
        onBack={onBack}
      >
        <ScreenNotice
          tone="error"
          action={
            <Button variant="outline" size="sm" onClick={onBack}>
              Back to job work
            </Button>
          }
        >
          {friendlyError(
            detailQuery.error,
            "This job work record could not be loaded.",
          )}
        </ScreenNotice>
      </WorkPage>
    );
  }

  const { record, lotStates } = detailQuery.data;
  const stateById = new Map(lotStates.map((state) => [state.id, state]));
  const canPrint = Boolean(record.makeChallan && record.challanNo);
  const headingRef = canPrint ? record.challanNo : NO_CHALLAN_LABEL;
  const heading = slashTitle(
    headingRef ?? NO_CHALLAN_LABEL,
    record.jobWorkerName,
  );
  const matchingType = record.typeId
    ? typesQuery.data?.types.find((item) => item.id === record.typeId)
    : undefined;
  const financialYear = record.financialYear || financialYearLabel(record.date);
  const showFinancialYear = Boolean(
    record.makeChallan && matchingType?.resetOnFinancialYear && financialYear,
  );

  const singleLot = record.lots.length === 1 ? record.lots[0] : null;
  const singleOrder =
    singleLot && singleLot.allocations.length === 1
      ? singleLot.allocations[0]
      : null;

  const handlePrint = (triplicate = false) => {
    void printPaper(() =>
      challanPaper({ kind: "job_work", ...record }, { triplicate }),
    );
  };

  const handleReopen = async (lot: JobWorkLotStateRecord) => {
    if (busy) return;
    setBusy(true);
    try {
      await reopenJobWorkLot(companyId, lot.id);
      await invalidateFlowQueries(companyId);
      toast.success(`${lotLabel(lot.lotNo)} reopened`);
    } catch (error) {
      toast.error("Could not reopen the lot", {
        description: friendlyError(error),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleUndoReturn = (lotNo: string, entry: JobWorkReturnRecord) => {
    void confirm({
      title: `Undo return on ${lotLabel(lotNo)}?`,
      description: `This removes the return recorded on ${fmtDay(entry.date)} and recalculates the lot.`,
      confirmLabel: "Undo return",
      destructive: true,
      onConfirm: async () => {
        try {
          await deleteJobWorkReturn(companyId, entry.id);
          await invalidateFlowQueries(companyId);
          toast.success("Return undone");
        } catch (error) {
          toast.error("Could not undo the return", {
            description: friendlyError(error),
          });
          throw error;
        }
      },
    });
  };

  const handleDelete = () => {
    void confirm({
      title: `Delete ${headingRef}?`,
      description:
        "If any lot has returns, re-dyeing or a delivery linked to it, deletion will be refused.",
      confirmLabel: "Delete",
      destructive: true,
      onConfirm: async () => {
        try {
          await deleteJobWorkRecord(companyId, record.id, record.revision);
          await invalidateFlowQueries(companyId);
          toast.success("Moved to Recycle bin");
          onDeleted();
        } catch (error) {
          toast.error("Could not delete the job work", {
            description: friendlyError(error),
          });
          throw error;
        }
      },
    });
  };

  const moreItems: MoreMenuItem[] = canPrint
    ? [
        ...(onViewChallan
          ? [
              {
                id: "view-challan",
                label: "View challan",
                icon: ReceiptText,
                onSelect: onViewChallan,
              },
            ]
          : []),
        {
          id: "print",
          label: "Print",
          icon: Printer,
          onSelect: () => handlePrint(false),
        },
        {
          id: "print-3",
          label: "Print 3 copies",
          icon: Printer,
          onSelect: () => handlePrint(true),
        },
      ]
    : [];

  const actions =
    access.edit || moreItems.length > 0 ? (
      <>
        {moreItems.length > 0 && (
          <MoreMenu items={moreItems} label="More job work actions" />
        )}
        {access.edit && (
          <Button onClick={() => onEdit(record, lotStates)}>
            <PencilLine aria-hidden />
            Edit
          </Button>
        )}
      </>
    ) : undefined;

  const weights = sumBoxMetrics(
    record.lots.flatMap((lot) =>
      lot.boxes.map((box) => computeBoxMetrics(box, record.tareItems)),
    ),
  );
  const weighed = weights.grossKg > 0 || record.totalGrossKg !== null;
  const tareTotalKg = weights.packingTareKg + weights.itemsKg;
  const tareSub =
    weights.packingTareKg > 0 && weights.itemsKg > 0
      ? `Packing ${fmtKg(weights.packingTareKg)} + items ${fmtKg(weights.itemsKg)}`
      : undefined;

  const figures: RecordFigure[] = weighed
    ? [
        {
          label: "Net weight",
          value: fmtKg(record.totalNetKg ?? 0),
          unit: "kg",
          tone: (record.totalNetKg ?? 0) === 0 ? "muted" : undefined,
        },
        {
          label: "Gross",
          value: fmtKg(weights.grossKg),
          unit: "kg",
          tone: weights.grossKg === 0 ? "muted" : undefined,
        },
        {
          label: "Tare",
          value: fmtKg(tareTotalKg),
          unit: "kg",
          sub: tareSub,
          tone: tareTotalKg === 0 ? "muted" : undefined,
        },
        {
          label: "Boxes",
          value: fmtInt(record.totalBoxes),
          tone: record.totalBoxes === 0 ? "muted" : undefined,
        },
        {
          label: "Cones",
          value: record.totalCones !== null ? fmtInt(record.totalCones) : "-",
          tone:
            record.totalCones === null || record.totalCones === 0
              ? "muted"
              : undefined,
        },
      ]
    : [
        ...(record.totalLots > 1
          ? [{ label: "Lots", value: fmtInt(record.totalLots) }]
          : []),
        {
          label: "Boxes",
          value: fmtInt(record.totalBoxes),
          tone: record.totalBoxes === 0 ? "muted" : undefined,
        },
        {
          label: "Cones",
          value: record.totalCones !== null ? fmtInt(record.totalCones) : "-",
          tone:
            record.totalCones === null || record.totalCones === 0
              ? "muted"
              : undefined,
        },
      ];

  const singleOrderText = singleOrder
    ? `${singleOrder.orderNo}${singleOrder.partyName ? ` · ${singleOrder.partyName}` : ""}`
    : "";

  const facts: RecordFact[] = [
    ...(record.makeChallan && record.typeName
      ? [{ label: "Challan type", value: record.typeName }]
      : []),
    { label: "Date", value: fmtDay(record.date) },
    ...(showFinancialYear
      ? [
          {
            label: "Financial year",
            value: financialYearDisplay(financialYear),
          },
        ]
      : []),
    ...(singleOrder
      ? [
          {
            label: "Order",
            value: canViewOrders ? (
              <Link
                to={`/orders?task=detail:${encodeURIComponent(singleOrder.orderId)}`}
                className="record-link"
              >
                {singleOrderText}
              </Link>
            ) : (
              singleOrderText
            ),
          },
        ]
      : []),
    ...(record.tareItems.length > 0
      ? [
          {
            label: "Tare items",
            value: record.tareItems.map(tareItemText).join(", "),
            wide: true,
          },
        ]
      : []),
    ...(record.deliveryLocationLabel
      ? [{ label: "Address", value: record.deliveryLocationLabel, wide: true }]
      : []),
    ...(record.remarks
      ? [{ label: "Remarks", value: record.remarks, wide: true }]
      : []),
  ];

  const boxGroups: SavedBoxGroup[] = record.lots.map((lot) => ({
    key: lot.key,
    lotNo: lot.lotNo,
    denier: lot.denier,
    color: lot.colorLabel,
    boxes: lot.boxes.map((box) => {
      const metrics = computeBoxMetrics(box, record.tareItems);
      const net = metrics.netKg;
      return {
        key: box.key,
        boxNo: box.boxNo,
        packType: box.packType,
        cones: box.cones,
        gross: box.grossKg ? fmtKg(Number(box.grossKg)) : "",
        tare: boxTare(metrics, box.boxNo),
        net: net === null ? "" : fmtKg(net),
      };
    }),
  }));
  const sharedBoxFlags = savedBoxColumnFlags(boxGroups);

  const returnColumnsFor = (
    lot: JobWorkLotStateRecord,
  ): readonly RecordColumn<JobWorkReturnRecord>[] => [
    {
      key: "date",
      label: "Date",
      phone: "lead",
      className: "whitespace-nowrap tabular-nums",
      cell: (ret) => fmtDay(ret.date),
    },
    {
      key: "good",
      label: "Good",
      numeric: true,
      phone: "tail",
      cell: (ret) => {
        if (ret.cones === null && ret.kg === null) {
          return <span className="record-cell-muted">Not counted</span>;
        }
        if (ret.cones === null) return "";
        const good = fmtInt(Math.max(0, ret.cones - ret.rejectedCones));
        return phone ? `${good} good` : good;
      },
    },
    {
      key: "rejected",
      label: "Rejected",
      numeric: true,
      phone: "meta",
      phoneUnit: "rejected",
      cell: (ret) =>
        ret.rejectedCones > 0 ? (
          <span className="record-cell-danger">
            {fmtInt(ret.rejectedCones)}
          </span>
        ) : (
          ""
        ),
    },
    {
      key: "weight",
      label: "Weight (kg)",
      numeric: true,
      phone: "meta",
      phoneUnit: "kg",
      cell: (ret) => (ret.kg !== null ? fmtKg(ret.kg) : ""),
    },
    {
      key: "note",
      label: "Note",
      phone: "meta",
      cell: (ret) => ret.note.trim(),
    },
    ...(access.edit
      ? [
          {
            key: "actions",
            label: "Actions",
            srOnlyLabel: true,
            numeric: true,
            className: "record-col-actions",
            phone: "actions" as const,
            cell: (ret: JobWorkReturnRecord) => (
              <div className="record-table-actions">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    setEditingReturn({ lotId: lot.id, returnId: ret.id })
                  }
                >
                  <PencilLine aria-hidden />
                  Edit
                </Button>
                {access.remove && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => handleUndoReturn(lot.lotNo, ret)}
                  >
                    <Undo2 aria-hidden />
                    Undo
                  </Button>
                )}
              </div>
            ),
          },
        ]
      : []),
  ];

  const details = (
    <>
      <RecordFigures label="Job work figures" figures={figures} />
      <RecordFacts facts={facts} />

      {record.lots.map((lot, index) => {
        const state = stateById.get(lot.id);
        const badge = state ? lotStateBadge(state) : null;
        const forwardTargets = chainMaps.forwardBySourceLotId.get(lot.id) ?? [];
        const group = boxGroups[index];
        const showOrderLinks = !singleOrder;
        const hasDiff =
          state?.weightDiffKg !== null &&
          state?.weightDiffKg !== undefined &&
          Math.abs(state.weightDiffKg) > 0.0005;
        const hasMeta =
          lot.isRedye ||
          showOrderLinks ||
          lot.redyeOf.length > 0 ||
          forwardTargets.length > 0 ||
          hasDiff;

        const lotFigures: RecordFigure[] = state
          ? [
              qtyFigure("Sent", state.sentCones, state.sentKg, {
                forceZero: true,
              }),
              goodLotFigure(state),
              qtyFigure(
                "Rejected",
                state.rejectedCones,
                state.rejectedKg > 0 ? state.rejectedKg : null,
                { danger: state.rejectedCones > 0, forceZero: true },
              ),
              qtyFigure(
                "Lost",
                state.lostCones > 0 ? state.lostCones : null,
                state.lostKg > 0 ? state.lostKg : null,
                {
                  danger: state.lostCones > 0 || state.lostKg > 0,
                  forceZero: true,
                },
              ),
              state.state === "returned"
                ? { label: "Still there", value: "0", tone: "muted" }
                : qtyFigure("Still there", state.pendingCones, state.pendingKg),
            ]
          : [];

        return (
          <RecordSection
            key={lot.key}
            title={lotTitleText(lot.lotNo, lot.colorLabel, lot.denier)}
            aside={
              badge ? (
                <Badge variant={badge.variant}>{badge.label}</Badge>
              ) : null
            }
          >
            {(hasMeta || (state && access.edit)) && (
              <div className="jw-lot-bar">
                {hasMeta && (
                  <div className="jw-lot-links">
                    {lot.isRedye && lot.redyeOf.length === 0 && (
                      <span>Re-dye</span>
                    )}
                    {showOrderLinks && (
                      <span>
                        {lot.allocations.length > 0
                          ? lot.allocations.map((alloc, allocIdx) => {
                              const text = `${alloc.orderNo}${
                                alloc.partyName ? ` · ${alloc.partyName}` : ""
                              }${
                                alloc.cones !== null
                                  ? ` (${fmtInt(alloc.cones)})`
                                  : ""
                              }`;
                              return (
                                <Fragment key={alloc.orderId}>
                                  {allocIdx > 0 && ", "}
                                  {canViewOrders ? (
                                    <Link
                                      to={`/orders?task=detail:${encodeURIComponent(alloc.orderId)}`}
                                      className="record-link"
                                    >
                                      {text}
                                    </Link>
                                  ) : (
                                    text
                                  )}
                                </Fragment>
                              );
                            })
                          : "No order"}
                      </span>
                    )}
                    {lot.redyeOf.length > 0 && (
                      <span>
                        Re-dyed from{" "}
                        {lot.redyeOf.map((ref, refIdx) => {
                          const sourceRecId = chainMaps.recordByLotId.get(
                            ref.lotId,
                          );
                          const text = `${lotLabel(ref.lotNo)} (${fmtInt(ref.cones)})`;
                          return (
                            <Fragment key={ref.lotId}>
                              {refIdx > 0 && ", "}
                              {sourceRecId && onOpenRecord ? (
                                <button
                                  type="button"
                                  className="record-link"
                                  onClick={() => onOpenRecord(sourceRecId)}
                                >
                                  {text}
                                </button>
                              ) : (
                                text
                              )}
                            </Fragment>
                          );
                        })}
                      </span>
                    )}
                    {forwardTargets.length > 0 && (
                      <span>
                        Sent again as{" "}
                        {forwardTargets.map((target, targetIdx) => (
                          <Fragment key={target.lotId}>
                            {targetIdx > 0 && ", "}
                            {onOpenRecord ? (
                              <button
                                type="button"
                                className="record-link"
                                onClick={() => onOpenRecord(target.recordId)}
                              >
                                {lotLabel(target.lotNo)}
                              </button>
                            ) : (
                              lotLabel(target.lotNo)
                            )}
                          </Fragment>
                        ))}
                      </span>
                    )}
                    {hasDiff &&
                      state?.weightDiffKg !== null &&
                      state?.weightDiffKg !== undefined && (
                        <span className="tabular-nums">
                          Weight difference {fmtKg(state.weightDiffKg)} kg
                        </span>
                      )}
                  </div>
                )}
                {state && access.edit && (
                  <div className="jw-lot-actions">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      onClick={() => setAssignLot(state)}
                    >
                      <Tag aria-hidden />
                      {state.allocations.length
                        ? "Edit color / order"
                        : "Set color / order"}
                    </Button>
                    {state.state !== "returned" ? (
                      <>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={busy || oneTapReturn.isPending}
                          onClick={() => setReturnLotIds([state.id])}
                        >
                          Return with count
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          disabled={busy || oneTapReturn.isPending}
                          onClick={() =>
                            void oneTapReturn.markReturned([state.id], {
                              label: lotLabel(state.lotNo),
                            })
                          }
                        >
                          <Check aria-hidden />
                          Mark returned
                        </Button>
                      </>
                    ) : (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() => void handleReopen(state)}
                      >
                        <RotateCcw aria-hidden />
                        Reopen
                      </Button>
                    )}
                  </div>
                )}
              </div>
            )}

            {state && (
              <RecordFigures label="Lot summary" figures={lotFigures} />
            )}

            {group && (
              <SavedBoxTable
                label="Boxes"
                hideLotHead
                columnFlags={sharedBoxFlags}
                groups={[group]}
              />
            )}

            {state && state.returns && state.returns.length > 0 && (
              <div className="grid gap-(--space-2)">
                <h3 className="sub-title">Returns</h3>
                <RecordTable
                  label="Returns"
                  columns={returnColumnsFor(state)}
                  rows={state.returns}
                  rowKey={(ret) => ret.id}
                />
              </div>
            )}
          </RecordSection>
        );
      })}
    </>
  );
  const popups = (
    <>
      {oneTapReturn.sheet}
      {returnLotIds && (
        <ReturnSheet
          companyId={companyId}
          lotIds={returnLotIds}
          onClose={() => setReturnLotIds(null)}
        />
      )}
      {assignLot && (
        <AssignLotDialog
          companyId={companyId}
          lot={assignLot}
          onClose={() => setAssignLot(null)}
        />
      )}
      {editingReturn && (
        <ReturnSheet
          companyId={companyId}
          lotIds={[editingReturn.lotId]}
          editReturnId={editingReturn.returnId}
          onClose={() => setEditingReturn(null)}
        />
      )}
      {confirmDialog}
    </>
  );

  if (paperRecord)
    return (
      <ChallanPaperPage
        id="job-work-detail"
        record={paperRecord}
        title={heading}
        onBack={onBack}
        moreLabel="More job work actions"
        edit={
          access.edit
            ? { label: "Edit", onClick: () => onEdit(record, lotStates) }
            : undefined
        }
        remove={
          access.remove
            ? { label: "Delete job work", onClick: handleDelete }
            : undefined
        }
        details={details}
        overlays={popups}
      />
    );

  return (
    <WorkPage
      id="job-work-detail"
      width="compact"
      view
      title={heading}
      onBack={onBack}
      actions={actions}
      actionsClassName="job-detail-footer"
      danger={
        access.remove ? (
          <Button variant="destructive-outline" onClick={handleDelete}>
            <Trash aria-hidden />
            Delete job work
          </Button>
        ) : undefined
      }
    >
      {details}
      {popups}
    </WorkPage>
  );
}
