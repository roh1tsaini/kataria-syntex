/**
 * Row story popup / phone sheet for Tracker: shows the complete timeline of a
 * selected order row or advance lot in order (ordered, each lot sent, each
 * return, rejects and re-dyeing, each delivery) with dates and links.
 */
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import {
  TriangleAlert,
  ArrowUpRight,
  ClipboardList,
  ReceiptText,
  Factory,
  RotateCcw,
  Send,
} from "lucide-react";
import { api } from "@kataria-syntex/app-core/api";
import {
  listJobWorkLots,
  readJobWorkRecord,
} from "@kataria-syntex/app-core/job-work-flow";
import {
  listChallans,
  readOperationRecord,
} from "@kataria-syntex/app-core/operation-registers";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { fmtDay, fmtInt } from "@kataria-syntex/shared/format";
import { challanRowWeights } from "@kataria-syntex/shared/challan-core";
import { roundKg } from "@kataria-syntex/shared/weight";
import type {
  JobWorkLotStateRecord,
  TrackerEntry,
} from "@kataria-syntex/shared/job-work-flow";
import { orderEnvelopeSchema } from "@kataria-syntex/shared/orders";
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
  buildStoryEvents,
  formatTrackerGood,
  formatTrackerQty,
  formatWeightDiff,
  trackerRowSubtitle,
  trackerRowTitle,
  type StoryDeliveryItem,
  type StoryEventKind,
} from "./tracker-format";

function estimateStorySteps(entry: TrackerEntry): StoryEventKind[] {
  const steps: StoryEventKind[] = [];
  if (entry.kind === "order_row") steps.push("order");
  const hasSent =
    entry.kind === "no_order_lot" ||
    (entry.sentCones !== null && entry.sentCones > 0) ||
    (entry.sentKg !== null && entry.sentKg > 0);
  if (hasSent) steps.push("send");
  const hasReturn =
    !entry.counted ||
    (entry.goodCones !== null && entry.goodCones > 0) ||
    (entry.goodKg !== null && entry.goodKg > 0) ||
    entry.rejectedCones > 0;
  if (hasReturn) steps.push("return");
  if (entry.lostCones > 0 || entry.lostKg > 0) steps.push("return");
  if (entry.deliveredCones > 0 || entry.deliveredKg > 0) steps.push("delivery");
  return steps.length > 0 ? steps : ["order"];
}

function eventIcon(kind: StoryEventKind) {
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

async function fetchTrackerStoryData(
  companyId: string,
  entry: TrackerEntry,
  signal?: AbortSignal,
): Promise<{
  lots: JobWorkLotStateRecord[];
  forwardRedyes: JobWorkLotStateRecord[];
  deliveries: StoryDeliveryItem[];
}> {
  let baseLots: JobWorkLotStateRecord[] = [];
  if (entry.kind === "order_row") {
    const page = await listJobWorkLots(
      {
        company: companyId,
        orderLine: entry.id,
        state: "all",
        unassigned: false,
      },
      undefined,
      signal,
    );
    baseLots = page.lots;
  } else {
    const page = await listJobWorkLots(
      {
        company: companyId,
        ids: [entry.id],
        state: "all",
        unassigned: false,
      },
      undefined,
      signal,
    );
    baseLots = page.lots;
  }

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

  // Load deliveries matching this order row or lot.
  const deliveries: StoryDeliveryItem[] = [];
  if (entry.kind === "order_row" && entry.orderId) {
    const envelopeRaw = await api<unknown>(
      `/orders/${encodeURIComponent(entry.orderId)}?company=${encodeURIComponent(companyId)}`,
      { signal },
    ).catch(() => null);
    const parsed = envelopeRaw
      ? orderEnvelopeSchema.safeParse(envelopeRaw)
      : null;
    const challanLinks = parsed?.success
      ? (parsed.data.linkedRecords ?? []).filter(
          (rec) => rec.kind === "challan",
        )
      : [];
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
      if (!link) continue;
      if (detail) {
        const matchingRows = detail.record.rows.filter(
          (row) => row.orderLineId === entry.id,
        );
        if (matchingRows.length === 0) continue;
        let cones = 0;
        let hasCones = false;
        let netKg = 0;
        for (const row of matchingRows) {
          const rowCones = Number(row.cones);
          if (row.cones && Number.isFinite(rowCones) && rowCones > 0) {
            hasCones = true;
            cones += Math.round(rowCones);
          }
          netKg += Math.max(
            0,
            challanRowWeights(row, detail.record.tareItems).netKg,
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
    }
  } else if (
    entry.kind === "no_order_lot" &&
    (entry.deliveredCones > 0 || entry.deliveredKg > 0) &&
    entry.lotNo
  ) {
    const reg = await listChallans(
      {
        company: companyId,
        q: entry.lotNo,
        challanType: "delivery",
        sort: "date",
        direction: "desc",
      },
      undefined,
      signal,
    ).catch(() => null);
    if (reg) {
      const details = await Promise.all(
        reg.records
          .slice(0, 10)
          .map((rec) =>
            readOperationRecord("challan", companyId, rec.id, signal).catch(
              () => null,
            ),
          ),
      );
      for (const detail of details) {
        if (!detail) continue;
        const matchingRows = detail.record.rows.filter(
          (row) => row.lotId === entry.id,
        );
        if (matchingRows.length === 0) continue;
        let cones = 0;
        let hasCones = false;
        let netKg = 0;
        for (const row of matchingRows) {
          const rowCones = Number(row.cones);
          if (row.cones && Number.isFinite(rowCones) && rowCones > 0) {
            hasCones = true;
            cones += Math.round(rowCones);
          }
          netKg += Math.max(
            0,
            challanRowWeights(row, detail.record.tareItems).netKg,
          );
        }
        deliveries.push({
          challanId: detail.record.id,
          challanNo: detail.record.challanNo,
          date: detail.record.date,
          cones: hasCones ? cones : null,
          netKg: roundKg(netKg),
        });
      }
    }
  }

  return { lots, forwardRedyes, deliveries };
}

export function TrackerStoryDialog({
  companyId,
  entry,
  onClose,
}: {
  companyId: string;
  entry: TrackerEntry | null;
  onClose: () => void;
}) {
  const account = useAuth((state) => registerAccountKey(state.user));
  const user = useAuth((state) => state.user);
  const storyQuery = useQuery({
    queryKey: ["tracker", account, companyId, "story", entry?.kind, entry?.id],
    enabled: Boolean(account && companyId && entry),
    queryFn: ({ signal }) => {
      if (!entry) throw new Error("Missing entry");
      return fetchTrackerStoryData(companyId, entry, signal);
    },
  });

  const phone = useFormFactor();

  if (!entry) return null;

  const title = trackerRowTitle(entry);
  const subtitle = trackerRowSubtitle(entry);
  const ordered = formatTrackerQty(entry.orderedCones, entry.orderedKg);
  const sent = formatTrackerQty(entry.sentCones, entry.sentKg, {
    zeroAsDash: false,
  });
  const good = formatTrackerGood(entry);
  const delivered = formatTrackerQty(entry.deliveredCones, entry.deliveredKg);
  const left = formatTrackerQty(entry.leftCones, entry.leftKg);
  const weightDiff = formatWeightDiff(entry.weightDiffKg);

  const events = storyQuery.data
    ? buildStoryEvents({
        entry,
        lots: storyQuery.data.lots,
        forwardRedyes: storyQuery.data.forwardRedyes,
        deliveries: storyQuery.data.deliveries,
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

        <div className="master-dialog-body tracker-story-body">
          {subtitle && (
            <p className="m-0 text-(length:--text-meta) text-muted-foreground">
              {subtitle}
            </p>
          )}
          <div className="tracker-story-summary" aria-label="Row totals">
            {entry.kind === "order_row" && (
              <div className="tracker-story-stat">
                <span className="tracker-story-stat-label">Ordered</span>
                <span
                  className="tracker-story-stat-value"
                  data-muted={ordered.muted ? "true" : undefined}
                >
                  {ordered.primary}
                </span>
                {ordered.secondary && (
                  <span className="tracker-story-stat-kg">
                    {ordered.secondary}
                  </span>
                )}
              </div>
            )}
            <div className="tracker-story-stat">
              <span className="tracker-story-stat-label">Sent</span>
              <span
                className="tracker-story-stat-value"
                data-muted={sent.muted ? "true" : undefined}
              >
                {sent.primary}
              </span>
              {sent.secondary && (
                <span className="tracker-story-stat-kg">{sent.secondary}</span>
              )}
            </div>
            <div className="tracker-story-stat">
              <span className="tracker-story-stat-label">Good</span>
              <span
                className="tracker-story-stat-value"
                data-muted={good.muted ? "true" : undefined}
              >
                {good.primary}
              </span>
              {good.secondary && (
                <span className="tracker-story-stat-kg">{good.secondary}</span>
              )}
            </div>
            <div className="tracker-story-stat">
              <span className="tracker-story-stat-label">Rejected open</span>
              <span
                className="tracker-story-stat-value"
                data-tone={entry.rejectedOpenCones > 0 ? "reject" : undefined}
              >
                {fmtInt(entry.rejectedOpenCones)}
              </span>
            </div>
            <div className="tracker-story-stat">
              <span className="tracker-story-stat-label">Lost</span>
              <span
                className="tracker-story-stat-value"
                data-tone={entry.lostCones > 0 ? "lost" : undefined}
              >
                {fmtInt(entry.lostCones)}
              </span>
            </div>
            <div className="tracker-story-stat">
              <span className="tracker-story-stat-label">Delivered</span>
              <span
                className="tracker-story-stat-value"
                data-muted={delivered.muted ? "true" : undefined}
              >
                {delivered.primary}
              </span>
              {delivered.secondary && (
                <span className="tracker-story-stat-kg">
                  {delivered.secondary}
                </span>
              )}
            </div>
            {entry.kind === "order_row" && (
              <div className="tracker-story-stat">
                <span className="tracker-story-stat-label">Left</span>
                <span
                  className="tracker-story-stat-value"
                  data-muted={left.muted ? "true" : undefined}
                >
                  {left.primary}
                </span>
                {left.secondary && (
                  <span className="tracker-story-stat-kg">
                    {left.secondary}
                  </span>
                )}
              </div>
            )}
            <div className="tracker-story-stat">
              <span className="tracker-story-stat-label">Weight diff</span>
              <span
                className="tracker-story-stat-value"
                data-muted={weightDiff.muted ? "true" : undefined}
              >
                {weightDiff.text}
              </span>
            </div>
          </div>

          {storyQuery.isLoading ? (
            <ol
              className="tracker-timeline"
              role="status"
              aria-label="Loading story…"
            >
              {estimateStorySteps(entry).map((kind, index) => (
                <li
                  key={`${kind}:${index}`}
                  className="tracker-event"
                  data-kind={kind}
                  aria-hidden
                >
                  <span className="tracker-event-dot">{eventIcon(kind)}</span>
                  <div className="tracker-event-card">
                    <div className="tracker-event-top">
                      <span className="tracker-event-title">
                        <TextBar className="w-36" />
                      </span>
                      <span className="tracker-event-date">
                        <TextBar className="w-16" />
                      </span>
                    </div>
                    <div className="tracker-event-detail">
                      <TextBar className="w-44" />
                    </div>
                  </div>
                </li>
              ))}
            </ol>
          ) : storyQuery.isError ? (
            <ScreenNotice
              tone="error"
              action={
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void storyQuery.refetch()}
                >
                  Try again
                </Button>
              }
            >
              Could not load the full story for this line.
            </ScreenNotice>
          ) : (
            <ol className="tracker-timeline" aria-label="Line story">
              {events.map((event) => (
                <li
                  key={event.id}
                  className="tracker-event"
                  data-kind={event.kind}
                  data-has-reject={event.rejectedText ? "true" : undefined}
                  data-has-lost={event.lostText ? "true" : undefined}
                >
                  <span className="tracker-event-dot">
                    {eventIcon(event.kind)}
                  </span>
                  <div className="tracker-event-card">
                    <div className="tracker-event-top">
                      <span className="tracker-event-title">{event.title}</span>
                      <span className="tracker-event-date">
                        {fmtDay(event.date)}
                      </span>
                    </div>
                    <div className="tracker-event-detail">
                      {event.detail}
                      {event.rejectedText && (
                        <>
                          {" · "}
                          <span className="tracker-event-reject">
                            {event.rejectedText}
                          </span>
                        </>
                      )}
                      {event.lostText && (
                        <>
                          {" · "}
                          <span className="tracker-event-lost">
                            {event.lostText}
                          </span>
                        </>
                      )}
                    </div>
                    {event.sub && (
                      <div className="tracker-event-sub">{event.sub}</div>
                    )}
                    {event.links.length > 0 && (
                      <div className="tracker-event-links">
                        {event.links
                          .filter((link) => canOpenHref(user, link.to))
                          .map((link) => (
                            <Link
                              key={`${event.id}:${link.to}`}
                              to={link.to}
                              className="tracker-story-link"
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
              {events.length === 1 && entry.kind === "order_row" && (
                <li>
                  <p className="tracker-empty-note">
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
