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
import { recordGone } from "@/lib/record-gone";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { fmtDay, fmtInt, fmtKg } from "@kataria-syntex/shared/format";
import { NO_CHALLAN_LABEL } from "@kataria-syntex/shared/flow-core";
import type {
  JobWorkAllocation,
  JobWorkLotStateRecord,
  JobWorkRecord,
  JobWorkReturnRecord,
} from "@kataria-syntex/shared/job-work-flow";
import { usePrintedYear } from "@/lib/challan-types";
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
import { RecordUnavailable } from "@/ui/components/record-unavailable";
import {
  RecordFacts,
  RecordFigures,
  RecordSection,
  RecordTable,
  type RecordColumn,
  goodFigure,
  quantityFigure,
  weightFigures,
} from "@/ui/components/record-view";
import {
  SavedBoxTable,
  savedBoxColumnFlags,
  type SavedBoxGroup,
} from "@/ui/components/saved-box-table";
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

/** The lots these were re-dyed from, and the lots re-dyed from these. */
async function readLotChain(
  company: string,
  lots: JobWorkRecord["lots"],
  signal: AbortSignal,
): Promise<JobWorkLotStateRecord[]> {
  const read = (filter: "ids" | "redyeOf", ids: readonly string[]) => {
    const unique = [...new Set(ids.filter(Boolean))];
    const pages: string[][] = [];
    for (let start = 0; start < unique.length; start += 200)
      pages.push(unique.slice(start, start + 200));
    return pages.map((page) =>
      listJobWorkLots(
        { company, [filter]: page, state: "all", unassigned: false },
        undefined,
        signal,
      ),
    );
  };
  const answers = await Promise.all([
    ...read(
      "ids",
      lots.flatMap((lot) => lot.redyeOf.map((ref) => ref.lotId)),
    ),
    ...read(
      "redyeOf",
      lots.map((lot) => lot.id),
    ),
  ]);
  return answers.flatMap((answer) => answer.lots);
}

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
  const year = usePrintedYear(companyId, recordForTypes);

  const lots = detailQuery.data?.record.lots;
  const chainQuery = useQuery({
    queryKey: [
      "job-work-flow",
      account,
      companyId,
      "lot-chain",
      recordId,
      // Only other lots or links change the chain, never a return.
      lots?.map((lot) => [lot.id, lot.redyeOf.map((ref) => ref.lotId)]),
    ],
    enabled: lots !== undefined,
    staleTime: 15_000,
    queryFn: ({ signal }) => readLotChain(companyId, lots ?? [], signal),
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
    () => buildChainMaps(chainQuery.data ?? []),
    [chainQuery.data],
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

  if (detailQuery.isPending || (lots && chainQuery.isPending)) {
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

  if (!detailQuery.data || recordGone(detailQuery.error)) {
    return (
      <RecordUnavailable
        name="Job work"
        register="job work"
        restorable={access.remove}
        error={detailQuery.error}
        busy={detailQuery.isFetching}
        onRetry={() => void detailQuery.refetch()}
        onBack={onBack}
      />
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
  const singleLot = record.lots.length === 1 ? record.lots[0] : null;
  const singleOrder =
    singleLot && singleLot.allocations.length === 1
      ? singleLot.allocations[0]
      : null;

  const orderLink = (
    { orderId, orderNo, partyName }: JobWorkAllocation,
    cones?: number | null,
  ) => {
    const text = `${orderNo}${partyName ? ` · ${partyName}` : ""}${cones ? ` (${fmtInt(cones)})` : ""}`;
    return canViewOrders ? (
      <Link
        to={`/orders?task=detail:${encodeURIComponent(orderId)}`}
        className="record-link"
      >
        {text}
      </Link>
    ) : (
      text
    );
  };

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
      void invalidateFlowQueries(companyId);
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
          void invalidateFlowQueries(companyId);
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
          void invalidateFlowQueries(companyId);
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
  const figures = weighed
    ? weightFigures({
        ...weights,
        netKg: record.totalNetKg ?? 0,
        boxes: record.totalBoxes,
        cones: record.totalCones,
      })
    : [
        ...(record.totalLots > 1
          ? [quantityFigure("Lots", record.totalLots, null)]
          : []),
        quantityFigure("Boxes", record.totalBoxes, null),
        quantityFigure("Cones", record.totalCones, null),
      ];

  const facts = [
    { label: "Challan type", value: record.makeChallan && record.typeName },
    { label: "Date", value: fmtDay(record.date) },
    { label: "Financial year", value: record.makeChallan && year },
    { label: "Order", value: singleOrder && orderLink(singleOrder) },
    {
      label: "Tare items",
      value: record.tareItems.map(tareItemText).join(", "),
      wide: true,
    },
    { label: "Address", value: record.deliveryLocationLabel, wide: true },
    { label: "Remarks", value: record.remarks, wide: true },
  ];

  let serial = 0;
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
        serial: (serial += 1),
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
        const weightDiffKg = state?.weightDiffKg ?? 0;
        const hasDiff = Math.abs(weightDiffKg) > 0.0005;
        const hasMeta =
          lot.isRedye ||
          showOrderLinks ||
          lot.redyeOf.length > 0 ||
          forwardTargets.length > 0 ||
          hasDiff;

        const lotFigures = state
          ? [
              quantityFigure("Sent", state.sentCones, state.sentKg),
              goodFigure({
                hasReturn: state.hasReturn,
                counted: state.counted,
                cones: state.goodCones ?? state.returnedCones,
                kg: state.goodKg ?? state.returnedKg,
              }),
              quantityFigure(
                "Rejected",
                state.rejectedCones,
                state.rejectedKg,
                "danger",
              ),
              quantityFigure("Lost", state.lostCones, state.lostKg, "danger"),
              state.state === "returned"
                ? quantityFigure("Still there", 0, null)
                : quantityFigure(
                    "Still there",
                    state.pendingCones,
                    state.pendingKg,
                  ),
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
                          ? lot.allocations.map((alloc, position) => (
                              <Fragment key={alloc.orderId}>
                                {position > 0 && ", "}
                                {orderLink(alloc, alloc.cones)}
                              </Fragment>
                            ))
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
                    {hasDiff && (
                      <span className="tabular-nums">
                        Weight difference {fmtKg(weightDiffKg)} kg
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

            {state?.returns && state.returns.length > 0 && (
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
