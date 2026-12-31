/**
 * Record detail view for a saved `job_work` record: summary, lots with sent
 * vs returned comparison, boxes, returns history (edit & undo), re-dye chain
 * in both directions, print, reopen, assign color/order, and delete with clear
 * refusal message when in use.
 */
import { slashTitle } from "@/ui/components/heading-text";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import {
  Check,
  PencilLine,
  Printer,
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
import type {
  JobWorkLotStateRecord,
  JobWorkRecord,
  JobWorkReturnRecord,
} from "@kataria-syntex/shared/job-work-flow";
import {
  invalidateFlowQueries,
  jobWorkRecordDetailQuery,
} from "@/lib/job-work-flow-queries";
import { printJobWorkRecord } from "@/lib/operation-print";
import { registerAccountKey } from "@/lib/query";
import { useConfirm } from "@/ui/components/confirm-dialog";
import { MoreMenu, type MoreMenuItem } from "@/ui/components/more-menu";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { toast } from "@/ui/components/toast";
import { Badge } from "@/ui/components/ui/badge";
import { Button } from "@/ui/components/ui/button";
import { JobWorkDetailsSkeleton } from "@/ui/components/work-layer-skeleton";
import { WorkPage } from "@/ui/components/work-page";
import { useAccess } from "@/ui/hooks/use-access";
import {
  TareWorking,
  tareItemText,
  totalTareText,
} from "@/ui/components/tare-controls";
import {
  computeBoxMetrics,
  sumBoxMetrics,
  type BoxMetrics,
} from "@/ui/lib/weight-field";
import { AssignLotDialog } from "./assign-lot-dialog";
import {
  formatQtyPair,
  formatReturnedQty,
  formatSentQty,
  lotLabel,
  lotStateBadge,
  lotTitleText,
} from "./job-work-format";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { ReturnSheet, useMarkReturned } from "./return-sheet";
import { SavedBoxTable } from "@/ui/components/saved-box-table";
import "@/ui/styles/job-work.css";
import "@/ui/styles/draft-forms.css";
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

function formatChainList(lots: readonly { lotNo: string }[]): string {
  const names = lots.map((item) => lotLabel(item.lotNo));
  if (names.length <= 1) return names[0] ?? "";
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

export function JobWorkDetails({
  companyId,
  recordId,
  known,
  onBack,
  onEdit,
  onOpenRecord,
  onDeleted,
}: {
  companyId: string;
  recordId: string;
  /** The record as the list holds it, for the frame shown while it is read. */
  known?: JobWorkRecord;
  onBack: () => void;
  onEdit: (record: JobWorkRecord, lotStates: JobWorkLotStateRecord[]) => void;
  onOpenRecord?: (targetRecordId: string) => void;
  onDeleted: () => void;
}) {
  const account = useAuth((state) => registerAccountKey(state.user));
  const access = useAccess("job_work");
  const canViewOrders = useAccess("orders").view;
  const detailQuery = useQuery({
    ...jobWorkRecordDetailQuery(account, companyId, recordId),
    enabled: Boolean(account && companyId && recordId),
  });

  // Resolve backward re-dye sources ("Re-dyed from lot 98 and 101") by exact
  // `ids` and forward targets ("Sent again as lot 120") by `redyeOf`.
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
  const phone = useFormFactor();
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
    const knownDescription = knownRecord
      ? `Sent ${fmtDay(knownRecord.date)} · ${fmtInt(knownRecord.totalLots)} ${knownRecord.totalLots === 1 ? "lot" : "lots"} · ${fmtInt(knownRecord.totalBoxes)} ${knownRecord.totalBoxes === 1 ? "box" : "boxes"}`
      : undefined;
    return (
      <JobWorkDetailsSkeleton
        title={knownTitle}
        description={knownDescription}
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

  const handlePrint = (triplicate = false) => {
    void printJobWorkRecord(record, { triplicate }).catch((error: unknown) => {
      toast.error("Could not print", {
        description: friendlyError(error),
      });
    });
  };

  const handleReopen = async (lot: JobWorkLotStateRecord) => {
    if (busy) return;
    setBusy(true);
    try {
      await reopenJobWorkLot(companyId, lot.id);
      await invalidateFlowQueries(companyId);
      toast.success(`${lotLabel(lot.lotNo)} reopened`);
    } catch (error) {
      toast.error("Could not reopen lot", {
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
          toast.success("Return removed");
        } catch (error) {
          toast.error("Could not undo return", {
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
          toast.error("Could not delete job work", {
            description: friendlyError(error),
          });
          throw error;
        }
      },
    });
  };

  const moreItems: MoreMenuItem[] = canPrint
    ? [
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

  const actions = (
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
  );

  const weights = sumBoxMetrics(
    record.lots.flatMap((lot) =>
      lot.boxes.map((box) => computeBoxMetrics(box, record.tareItems)),
    ),
  );

  return (
    <WorkPage
      id="job-work-detail"
      width="compact"
      title={heading}
      description={`Sent ${fmtDay(record.date)} · ${fmtInt(record.totalLots)} ${record.totalLots === 1 ? "lot" : "lots"} · ${fmtInt(record.totalBoxes)} ${record.totalBoxes === 1 ? "box" : "boxes"}`}
      onBack={onBack}
      actions={access.edit || moreItems.length > 0 ? actions : undefined}
      actionsClassName="job-detail-footer"
    >
      <section className="jw-panel job-summary" aria-label="Record summary">
        <div className="job-summary-head">
          <div className="job-summary-lead">
            <span className="job-summary-label">Total sent</span>
            <div className="job-summary-figure">
              <span className="job-summary-value">
                {formatQtyPair(record.totalCones, record.totalNetKg) ?? "-"}
              </span>
            </div>
            {weights.grossKg > 0 && (
              <p className="text-(length:--text-meta) text-muted-foreground">
                Gross {fmtKg(weights.grossKg)} · Tare {totalTareText(weights)}{" "}
                kg
              </p>
            )}
          </div>
        </div>
        {(record.tareItems.length > 0 ||
          record.deliveryLocationLabel ||
          record.remarks) && (
          <dl className="job-facts">
            {record.tareItems.length > 0 && (
              <div>
                <dt>Tare items</dt>
                <dd>{record.tareItems.map(tareItemText).join(", ")}</dd>
              </div>
            )}
            {record.deliveryLocationLabel && (
              <div>
                <dt>Address</dt>
                <dd className="whitespace-pre-wrap wrap-anywhere">
                  {record.deliveryLocationLabel}
                </dd>
              </div>
            )}
            {record.remarks && (
              <div>
                <dt>Remarks</dt>
                <dd className="whitespace-pre-wrap wrap-anywhere">
                  {record.remarks}
                </dd>
              </div>
            )}
          </dl>
        )}
      </section>

      <section className="job-section" aria-label="Lots">
        <h2 className="section-title">Lots</h2>
        {record.lots.map((lot) => {
          const state = stateById.get(lot.id);
          const badge = state ? lotStateBadge(state) : null;
          const forwardTargets =
            chainMaps.forwardBySourceLotId.get(lot.id) ?? [];

          return (
            <article key={lot.key} className="job-batch">
              <div className="flex flex-wrap items-start justify-between gap-(--space-2)">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-(--space-2)">
                    <h3 className="sub-title tabular-nums">
                      {lotTitleText(lot.lotNo, lot.colorLabel, lot.denier)}
                    </h3>
                    {badge && (
                      <Badge variant={badge.variant}>{badge.label}</Badge>
                    )}
                    {lot.isRedye && <Badge variant="warning">Re-dye</Badge>}
                  </div>
                  <div className="jw-lot-meta-list mt-(--space-1)">
                    {lot.allocations.length > 0 ? (
                      lot.allocations.map((alloc) => {
                        const label = `${alloc.partyName || "Order"} ${alloc.orderNo}${
                          alloc.cones !== null
                            ? ` (${fmtInt(alloc.cones)})`
                            : ""
                        }`;
                        return canViewOrders ? (
                          <Link
                            key={alloc.orderLineId}
                            to={`/orders?task=detail:${encodeURIComponent(alloc.orderId)}`}
                            className="jw-chain-link"
                          >
                            {label}
                          </Link>
                        ) : (
                          <span key={alloc.orderLineId}>{label}</span>
                        );
                      })
                    ) : (
                      <span>No order</span>
                    )}
                  </div>
                </div>
                {state && access.edit && (
                  <div className="flex flex-wrap gap-(--space-1-5)">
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

              {(lot.redyeOf.length > 0 || forwardTargets.length > 0) && (
                <div className="grid gap-(--space-1)">
                  {lot.redyeOf.length > 0 && (
                    <div className="jw-chain-links">
                      <span>Re-dyed from {formatChainList(lot.redyeOf)}:</span>
                      {lot.redyeOf.map((ref) => {
                        const sourceRecId = chainMaps.recordByLotId.get(
                          ref.lotId,
                        );
                        return sourceRecId && onOpenRecord ? (
                          <button
                            key={ref.lotId}
                            type="button"
                            className="jw-chain-link"
                            onClick={() => onOpenRecord(sourceRecId)}
                          >
                            {lotLabel(ref.lotNo)} ({fmtInt(ref.cones)})
                          </button>
                        ) : (
                          <span key={ref.lotId} className="jw-chain-link">
                            {lotLabel(ref.lotNo)} ({fmtInt(ref.cones)})
                          </span>
                        );
                      })}
                    </div>
                  )}
                  {forwardTargets.length > 0 && (
                    <div className="jw-chain-links">
                      <span>
                        Sent again as {formatChainList(forwardTargets)}:
                      </span>
                      {forwardTargets.map((target) =>
                        onOpenRecord ? (
                          <button
                            key={target.lotId}
                            type="button"
                            className="jw-chain-link"
                            onClick={() => onOpenRecord(target.recordId)}
                          >
                            {lotLabel(target.lotNo)}
                          </button>
                        ) : (
                          <span key={target.lotId} className="jw-chain-link">
                            {lotLabel(target.lotNo)}
                          </span>
                        ),
                      )}
                    </div>
                  )}
                </div>
              )}

              {state && (
                <dl className="job-facts jw-lot-facts">
                  <div>
                    <dt>Sent</dt>
                    <dd>{formatSentQty(state)}</dd>
                  </div>
                  <div>
                    <dt>Returned good</dt>
                    <dd>{formatReturnedQty(state)}</dd>
                  </div>
                  <div>
                    <dt>Rejected</dt>
                    <dd
                      className={
                        state.rejectedCones > 0 ? "jw-bad-ink" : undefined
                      }
                    >
                      {state.rejectedCones > 0
                        ? formatQtyPair(
                            state.rejectedCones,
                            state.rejectedKg > 0 ? state.rejectedKg : null,
                          )
                        : "-"}
                    </dd>
                  </div>
                  <div>
                    <dt>Lost</dt>
                    <dd>
                      {state.lostCones > 0 || state.lostKg > 0
                        ? formatQtyPair(
                            state.lostCones > 0 ? state.lostCones : null,
                            state.lostKg > 0 ? state.lostKg : null,
                          )
                        : "-"}
                    </dd>
                  </div>
                  <div>
                    <dt>Still with job worker</dt>
                    <dd>
                      {state.state === "returned"
                        ? "0"
                        : (formatQtyPair(state.pendingCones, state.pendingKg) ??
                          "-")}
                    </dd>
                  </div>
                  {state.weightDiffKg !== null && (
                    <div>
                      <dt>Weight difference</dt>
                      <dd>{fmtKg(state.weightDiffKg)} kg</dd>
                    </div>
                  )}
                </dl>
              )}

              {phone && (
                <div className="jw-lot-table-wrap">
                  <table className="jw-lot-table">
                    <thead>
                      <tr>
                        <th>Box</th>
                        <th>Cones</th>
                        <th>Gross kg</th>
                        <th>Tare kg</th>
                        <th>Net kg</th>
                      </tr>
                    </thead>
                    <tbody>
                      {lot.boxes.map((box) => {
                        const metrics = computeBoxMetrics(
                          box,
                          record.tareItems,
                        );
                        const net = metrics.netKg;
                        return (
                          <tr key={box.key}>
                            <td>
                              {box.boxNo
                                ? `${box.packType === "bag" ? "Bag " : ""}${box.boxNo}`
                                : "-"}
                            </td>
                            <td>{box.cones || "-"}</td>
                            <td>
                              {box.grossKg ? fmtKg(Number(box.grossKg)) : "-"}
                            </td>
                            <td>{boxTare(metrics, box.boxNo) || "-"}</td>
                            <td className="font-medium">
                              {net === null ? "-" : fmtKg(net)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {state?.returns && state.returns.length > 0 && (
                <div className="grid gap-(--space-2)">
                  <h4 className="job-fact-label">Returns history</h4>
                  <ul className="jw-return-history">
                    {state.returns.map((ret) => {
                      const summary =
                        ret.cones === null && ret.kg === null
                          ? UNCOUNTED_RETURN_LABEL
                          : (formatQtyPair(ret.cones, ret.kg) ??
                            UNCOUNTED_RETURN_LABEL);
                      return (
                        <li key={ret.id} className="jw-return-history-item">
                          <div className="min-w-0">
                            <div className="font-medium tabular-nums">
                              {fmtDay(ret.date)} · {summary}
                              {ret.rejectedCones > 0 && (
                                <span className="jw-bad-ink">
                                  {" "}
                                  · {fmtInt(ret.rejectedCones)} rejected
                                </span>
                              )}
                            </div>
                            {ret.note && (
                              <div className="text-(length:--text-meta) text-muted-foreground">
                                {ret.note}
                              </div>
                            )}
                          </div>
                          {access.edit && (
                            <div className="flex items-center gap-(--space-1-5)">
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() =>
                                  setEditingReturn({
                                    lotId: lot.id,
                                    returnId: ret.id,
                                  })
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
                                  onClick={() =>
                                    handleUndoReturn(lot.lotNo, ret)
                                  }
                                >
                                  <Undo2 aria-hidden />
                                  Undo
                                </Button>
                              )}
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </article>
          );
        })}
      </section>

      {!phone && (
        <section className="job-section" aria-label="Boxes">
          <h2 className="section-title">Boxes</h2>
          <SavedBoxTable
            label="Boxes"
            groups={record.lots.map((lot) => ({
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
            }))}
          />
        </section>
      )}

      {access.remove && (
        <div className="job-detail-danger">
          <Button variant="destructive-outline" onClick={handleDelete}>
            <Trash aria-hidden />
            Delete job work
          </Button>
        </div>
      )}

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
    </WorkPage>
  );
}
