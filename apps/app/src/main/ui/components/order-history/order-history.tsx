/**
 * Row history dialog / phone sheet for Order details: shows the complete
 * timeline of an order row in order (ordered, each lot sent, each return,
 * rejects and re-dyeing, each delivery) with dates and links.
 */
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import {
  ArrowUpRight,
  ClipboardList,
  Factory,
  ReceiptText,
  RotateCcw,
  Send,
  TriangleAlert,
} from "lucide-react";
import { api } from "@kataria-syntex/app-core/api";
import {
  listJobWorkLots,
  readJobWorkRecord,
} from "@kataria-syntex/app-core/job-work-flow";
import { readOperationRecord } from "@kataria-syntex/app-core/operation-registers";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { fmtDay, fmtInt } from "@kataria-syntex/shared/format";
import { challanRowWeights } from "@kataria-syntex/shared/challan-core";
import { roundKg } from "@kataria-syntex/shared/weight";
import type { JobWorkLotStateRecord } from "@kataria-syntex/shared/job-work-flow";
import {
  orderEnvelopeSchema,
  type OrderLinkedRecord,
} from "@kataria-syntex/shared/orders";
import { registerAccountKey } from "@/lib/query";
import { canOpenHref } from "@/ui/lib/route-access";
import { CloseButton } from "@/ui/components/icon-button";
import { TextBar } from "@/ui/components/motion";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { Button } from "@/ui/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
} from "@/ui/components/ui/dialog";
import { SheetTopBar } from "@/ui/components/ui/sheet-top-bar";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import "@/ui/styles/masters.css";
import {
  buildOrderHistoryEvents,
  formatHistoryGood,
  formatHistoryQty,
  formatWeightDiff,
  historyRowSubtitle,
  historyRowTitle,
  type HistoryDeliveryItem,
  type HistoryEventKind,
  type OrderHistoryRow,
} from "./order-history-format";
import "./order-history.css";

function estimateHistorySteps(row: OrderHistoryRow): HistoryEventKind[] {
  const steps: HistoryEventKind[] = ["order"];
  if (row.sentCones > 0 || row.sentKg > 0) steps.push("send");
  if (
    !row.counted ||
    row.goodCones > 0 ||
    row.goodKg > 0 ||
    row.rejectedOpenCones > 0
  ) {
    steps.push("return");
  }
  if (row.lostCones > 0 || row.lostKg > 0) steps.push("return");
  if (row.deliveredCones > 0 || row.deliveredKg > 0) steps.push("delivery");
  return steps;
}

function eventIcon(kind: HistoryEventKind) {
  switch (kind) {
    case "order":
      return <ClipboardList className="size-3.5" aria-hidden />;
    case "send":
      return <Send className="size-3.5" aria-hidden />;
    case "return":
      return <RotateCcw className="size-3.5" aria-hidden />;
    case "redye":
      return <Factory className="size-3.5" aria-hidden />;
    case "reject":
      return <TriangleAlert className="size-3.5" aria-hidden />;
    case "delivery":
      return <ReceiptText className="size-3.5" aria-hidden />;
  }
}

async function fetchOrderHistoryData(
  companyId: string,
  row: OrderHistoryRow,
  knownLinkedRecords?: readonly OrderLinkedRecord[],
  signal?: AbortSignal,
): Promise<{
  lots: JobWorkLotStateRecord[];
  forwardRedyes: JobWorkLotStateRecord[];
  deliveries: HistoryDeliveryItem[];
}> {
  const page = await listJobWorkLots(
    {
      company: companyId,
      orderLine: row.id,
      state: "all",
      unassigned: false,
    },
    undefined,
    signal,
  );
  const baseLots = page.lots;

  // Hydrate full returns[] history from each job work record.
  const recordIds = [...new Set(baseLots.map((lot) => lot.recordId))];
  const details = await Promise.all(
    recordIds.map((id) =>
      readJobWorkRecord(companyId, id, signal).catch(() => null),
    ),
  );
  const fullStateByLotId = new Map<string, JobWorkLotStateRecord>();
  for (const detail of details) {
    if (!detail) continue;
    for (const lotState of detail.lotStates) {
      fullStateByLotId.set(lotState.id, lotState);
    }
  }
  const lots = baseLots.map((lot) => fullStateByLotId.get(lot.id) ?? lot);

  // If any lot had cones sent for re-dyeing, load forward re-dye lots whose
  // `redyeOf` references one of our lots (even if unassigned to this order).
  const sourceIds = new Set(lots.map((lot) => lot.id));
  const hasRedye = lots.some((lot) => lot.redyedFromCones > 0);
  let forwardRedyes: JobWorkLotStateRecord[] = [];
  if (hasRedye && sourceIds.size > 0) {
    const allLotsPage = await listJobWorkLots(
      {
        company: companyId,
        redyeOf: [...sourceIds],
        state: "all",
        unassigned: false,
      },
      undefined,
      signal,
    ).catch(() => null);
    if (allLotsPage) {
      const candidates = allLotsPage.lots.filter(
        (lot) => !sourceIds.has(lot.id),
      );
      const forwardRecordIds = [
        ...new Set(candidates.map((lot) => lot.recordId)),
      ];
      const forwardDetails = await Promise.all(
        forwardRecordIds.map((id) =>
          readJobWorkRecord(companyId, id, signal).catch(() => null),
        ),
      );
      const forwardMap = new Map<string, JobWorkLotStateRecord>();
      for (const detail of forwardDetails) {
        if (!detail) continue;
        for (const lotState of detail.lotStates) {
          forwardMap.set(lotState.id, lotState);
        }
      }
      forwardRedyes = candidates.map((lot) => forwardMap.get(lot.id) ?? lot);
    }
  }

  // Load deliveries matching this order row.
  const deliveries: HistoryDeliveryItem[] = [];
  let challanLinks: readonly OrderLinkedRecord[];
  if (knownLinkedRecords) {
    challanLinks = knownLinkedRecords.filter((rec) => rec.kind === "challan");
  } else {
    const envelopeRaw = await api<unknown>(
      `/orders/${encodeURIComponent(row.orderId)}?company=${encodeURIComponent(companyId)}`,
      { signal },
    ).catch(() => null);
    const parsed = envelopeRaw
      ? orderEnvelopeSchema.safeParse(envelopeRaw)
      : null;
    challanLinks = parsed?.success
      ? (parsed.data.linkedRecords ?? []).filter(
          (rec) => rec.kind === "challan",
        )
      : [];
  }

  const challanDetails = await Promise.all(
    challanLinks.map((rec) =>
      readOperationRecord("challan", companyId, rec.id, signal).catch(
        () => null,
      ),
    ),
  );
  for (let i = 0; i < challanLinks.length; i++) {
    const link = challanLinks[i];
    const detail = challanDetails[i];
    if (!link || !detail) continue;
    const matchingRows = detail.record.rows.filter(
      (item) => item.orderLineId === row.id,
    );
    if (matchingRows.length === 0) continue;
    let cones = 0;
    let hasCones = false;
    let netKg = 0;
    for (const item of matchingRows) {
      const rowCones = Number(item.cones);
      if (item.cones && Number.isFinite(rowCones) && rowCones > 0) {
        hasCones = true;
        cones += Math.round(rowCones);
      }
      netKg += Math.max(
        0,
        challanRowWeights(item, detail.record.tareItems).netKg,
      );
    }
    deliveries.push({
      challanId: link.id,
      challanNo: detail.record.challanNo || link.number,
      date: detail.record.date,
      cones: hasCones ? cones : null,
      netKg: roundKg(netKg),
    });
  }

  return { lots, forwardRedyes, deliveries };
}

export function OrderHistoryDialog({
  companyId,
  row,
  linkedRecords,
  onClose,
}: {
  companyId: string;
  row: OrderHistoryRow | null;
  linkedRecords?: readonly OrderLinkedRecord[];
  onClose: () => void;
}) {
  const account = useAuth((state) => registerAccountKey(state.user));
  const user = useAuth((state) => state.user);
  const historyQuery = useQuery({
    queryKey: ["orders", account, companyId, "history", row?.id],
    enabled: Boolean(account && companyId && row),
    queryFn: ({ signal }) => {
      if (!row) throw new Error("Missing row");
      return fetchOrderHistoryData(companyId, row, linkedRecords, signal);
    },
  });

  const phone = useFormFactor();

  if (!row) return null;

  const title = historyRowTitle(row);
  const subtitle = historyRowSubtitle(row);
  const ordered = formatHistoryQty(row.orderedCones, row.orderedKg);
  const sent = formatHistoryQty(row.sentCones, row.sentKg, {
    zeroAsDash: false,
  });
  const good = formatHistoryGood(row);
  const lost = formatHistoryQty(
    row.lostCones > 0 ? row.lostCones : row.lostKg > 0 ? null : 0,
    row.lostKg > 0 ? row.lostKg : null,
    { zeroAsDash: false },
  );
  const delivered = formatHistoryQty(row.deliveredCones, row.deliveredKg);
  const left = formatHistoryQty(row.leftCones, row.leftKg);
  const weightDiff = formatWeightDiff(row.weightDiffKg, {
    uncounted: row.hasReturn && !row.counted,
  });

  const events = historyQuery.data
    ? buildOrderHistoryEvents({
        row,
        lots: historyQuery.data.lots,
        forwardRedyes: historyQuery.data.forwardRedyes,
        deliveries: historyQuery.data.deliveries,
      })
    : [];

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        presentation="form"
        className="master-dialog"
        showCloseButton={false}
      >
        {phone ? (
          <SheetTopBar
            title={title}
            back={{ label: "Close", onClick: onClose }}
          />
        ) : (
          <div className="master-dialog-header">
            <DialogTitle>{title}</DialogTitle>
            <DialogClose
              render={<CloseButton className="master-dialog-close" />}
            />
          </div>
        )}

        <div className="master-dialog-body order-history-body">
          {subtitle && (
            <p className="m-0 text-(length:--text-meta) text-muted-foreground">
              {subtitle}
            </p>
          )}
          <div className="order-history-summary" aria-label="Row totals">
            <div className="order-history-stat">
              <span className="order-history-stat-label">Ordered</span>
              <span
                className="order-history-stat-value"
                data-muted={ordered.muted ? "true" : undefined}
              >
                {ordered.primary}
              </span>
              {ordered.secondary && (
                <span className="order-history-stat-kg">
                  {ordered.secondary}
                </span>
              )}
            </div>
            <div className="order-history-stat">
              <span className="order-history-stat-label">Sent</span>
              <span
                className="order-history-stat-value"
                data-muted={sent.muted ? "true" : undefined}
              >
                {sent.primary}
              </span>
              {sent.secondary && (
                <span className="order-history-stat-kg">{sent.secondary}</span>
              )}
            </div>
            <div className="order-history-stat">
              <span className="order-history-stat-label">Good</span>
              <span
                className="order-history-stat-value"
                data-muted={good.muted ? "true" : undefined}
              >
                {good.primary}
              </span>
              {good.secondary && (
                <span className="order-history-stat-kg">{good.secondary}</span>
              )}
            </div>
            <div className="order-history-stat">
              <span className="order-history-stat-label">Rejected</span>
              <span
                className="order-history-stat-value"
                data-tone={row.rejectedOpenCones > 0 ? "reject" : undefined}
              >
                {fmtInt(row.rejectedOpenCones)}
              </span>
            </div>
            <div className="order-history-stat">
              <span className="order-history-stat-label">Lost</span>
              <span
                className="order-history-stat-value"
                data-tone={
                  row.lostCones > 0 || row.lostKg > 0 ? "lost" : undefined
                }
              >
                {lost.primary}
              </span>
              {lost.secondary && (
                <span className="order-history-stat-kg">{lost.secondary}</span>
              )}
            </div>
            <div className="order-history-stat">
              <span className="order-history-stat-label">Delivered</span>
              <span
                className="order-history-stat-value"
                data-muted={delivered.muted ? "true" : undefined}
              >
                {delivered.primary}
              </span>
              {delivered.secondary && (
                <span className="order-history-stat-kg">
                  {delivered.secondary}
                </span>
              )}
            </div>
            <div className="order-history-stat">
              <span className="order-history-stat-label">Left</span>
              <span
                className="order-history-stat-value"
                data-muted={left.muted ? "true" : undefined}
              >
                {left.primary}
              </span>
              {left.secondary && (
                <span className="order-history-stat-kg">{left.secondary}</span>
              )}
            </div>
            <div className="order-history-stat">
              <span className="order-history-stat-label">Weight diff</span>
              <span
                className="order-history-stat-value"
                data-muted={weightDiff.muted ? "true" : undefined}
              >
                {weightDiff.text}
              </span>
            </div>
          </div>

          {historyQuery.isLoading ? (
            <ol
              className="order-history-timeline"
              role="status"
              aria-label="Loading history…"
            >
              {estimateHistorySteps(row).map((kind, index) => (
                <li
                  key={`${kind}:${index}`}
                  className="order-history-event"
                  data-kind={kind}
                  aria-hidden
                >
                  <span className="order-history-event-dot">
                    {eventIcon(kind)}
                  </span>
                  <div className="order-history-event-card">
                    <div className="order-history-event-top">
                      <span className="order-history-event-title">
                        <TextBar className="w-36" />
                      </span>
                      <span className="order-history-event-date">
                        <TextBar className="w-16" />
                      </span>
                    </div>
                    <div className="order-history-event-detail">
                      <TextBar className="w-44" />
                    </div>
                  </div>
                </li>
              ))}
            </ol>
          ) : historyQuery.isError ? (
            <ScreenNotice
              tone="error"
              action={
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void historyQuery.refetch()}
                >
                  Try again
                </Button>
              }
            >
              Could not load the history for this row.
            </ScreenNotice>
          ) : (
            <ol className="order-history-timeline" aria-label="Row history">
              {events.map((event) => (
                <li
                  key={event.id}
                  className="order-history-event"
                  data-kind={event.kind}
                  data-has-reject={event.rejectedText ? "true" : undefined}
                  data-has-lost={event.lostText ? "true" : undefined}
                >
                  <span className="order-history-event-dot">
                    {eventIcon(event.kind)}
                  </span>
                  <div className="order-history-event-card">
                    <div className="order-history-event-top">
                      <span className="order-history-event-title">
                        {event.title}
                      </span>
                      <span className="order-history-event-date">
                        {fmtDay(event.date)}
                      </span>
                    </div>
                    <div className="order-history-event-detail">
                      {event.detail}
                      {event.rejectedText && (
                        <>
                          {" · "}
                          <span className="order-history-event-reject">
                            {event.rejectedText}
                          </span>
                        </>
                      )}
                      {event.lostText && (
                        <>
                          {" · "}
                          <span className="order-history-event-lost">
                            {event.lostText}
                          </span>
                        </>
                      )}
                    </div>
                    {event.sub && (
                      <div className="order-history-event-sub">{event.sub}</div>
                    )}
                    {event.links.length > 0 && (
                      <div className="order-history-event-links">
                        {event.links
                          .filter((link) => canOpenHref(user, link.to))
                          .map((link) => (
                            <Link
                              key={`${event.id}:${link.to}`}
                              to={link.to}
                              className="order-history-link"
                              onClick={onClose}
                            >
                              {link.label}
                              <ArrowUpRight className="size-3" aria-hidden />
                            </Link>
                          ))}
                      </div>
                    )}
                  </div>
                </li>
              ))}
              {events.length === 1 && (
                <li>
                  <p className="order-history-empty-note">
                    Nothing has been sent to job work or delivered for this row
                    yet.
                  </p>
                </li>
              )}
            </ol>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
