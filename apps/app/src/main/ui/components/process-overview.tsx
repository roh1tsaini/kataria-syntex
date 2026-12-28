/**
 * Calm, compact Home view with three urgent lists drawn directly from order
 * rows: Not sent, With job workers, and Ready to deliver. Each list shows its
 * count, the few earliest-due entries, one clear next action, and a See all
 * link.
 */
import { Link } from "react-router-dom";
import { Check, Plus, Send, Truck } from "lucide-react";
import { fmtInt } from "@kataria-syntex/shared/format";
import type { OrderRowItem } from "@kataria-syntex/shared/job-work-flow";
import { HOME_LANE_LIMIT } from "@/lib/job-work-flow-queries";
import { todayIso } from "../lib/date-iso";
import {
  orderRowHeadline,
  orderRowIsOverdue,
  orderRowMetaFacts,
  orderRowStatusLine,
  orderRowsHandoffHref,
} from "./order-rows/order-row-helpers";
import { Skeleton } from "./motion";
import { ScreenNotice } from "./screen-notice";
import { Badge } from "./ui/badge";
import { Button, buttonVariants } from "./ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "./ui/empty";
import "./process-overview.css";

export type HomeLaneData = {
  id: "to_send" | "at_worker" | "ready";
  title: string;
  count: number;
  rows: readonly OrderRowItem[];
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  seeAllTo: string;
  /** Whether the lane's one action (send, return or deliver) is allowed. */
  canAct: boolean;
  emptyText: string;
};

/** What the first-run state offers, already narrowed to what is allowed. */
export type HomeStart = {
  addParty: boolean;
  addDenier: boolean;
  makeOrder: boolean;
};

function HomeLaneRow({
  laneId,
  row,
  today,
  canAct,
  onMarkReturned,
  returningRowId,
}: {
  laneId: HomeLaneData["id"];
  row: OrderRowItem;
  today: string;
  canAct: boolean;
  onMarkReturned: (row: OrderRowItem) => void;
  returningRowId: string | null;
}) {
  const headline = orderRowHeadline(row);
  const meta = orderRowMetaFacts(row);
  const status = orderRowStatusLine(row);
  const overdue = orderRowIsOverdue(row, today);
  const detailTo = `/orders?task=detail:${encodeURIComponent(row.orderId)}`;
  const isReturning = returningRowId === row.id;

  return (
    <li className="home-lane-row" data-row-id={row.id}>
      <div className="home-lane-row-main">
        <div className="home-lane-row-title">
          <Link to={detailTo} className="record-link">
            {headline}
          </Link>
          {overdue && <Badge variant="destructive">Overdue</Badge>}
        </div>
        <div className="home-lane-row-meta">
          <span>
            {row.partyName} ·{" "}
            <span className="home-lane-row-order">{row.orderNo}</span>
          </span>
          {meta.dueLabel && <span>Due {meta.dueLabel}</span>}
        </div>
        <div className="home-lane-row-status">
          {status.main}
          {status.rejected && (
            <span className="home-lane-row-rejected"> · {status.rejected}</span>
          )}
        </div>
      </div>

      <div className="home-lane-row-action">
        {!canAct ? null : laneId === "to_send" ? (
          <Link
            to={orderRowsHandoffHref("/job-work", [row.id])}
            className={buttonVariants({ variant: "outline", size: "xs" })}
          >
            <Send aria-hidden />
            Send
          </Link>
        ) : laneId === "at_worker" ? (
          <Button
            type="button"
            variant="outline"
            size="xs"
            disabled={Boolean(returningRowId)}
            onClick={() => onMarkReturned(row)}
          >
            <Check aria-hidden />
            {isReturning ? "Saving…" : "Mark returned"}
          </Button>
        ) : (
          <Link
            to={orderRowsHandoffHref("/challans", [row.id])}
            className={buttonVariants({ variant: "outline", size: "xs" })}
          >
            <Truck aria-hidden />
            Deliver
          </Link>
        )}
      </div>
    </li>
  );
}

export function ProcessOverview({
  lanes,
  start,
  onMarkReturned,
  returningRowId,
}: {
  lanes: readonly HomeLaneData[];
  start: HomeStart;
  onMarkReturned: (row: OrderRowItem) => void;
  returningRowId: string | null;
}) {
  const today = todayIso();
  const anyLoading = lanes.some((lane) => lane.loading);
  const anyError = lanes.some((lane) => Boolean(lane.error));
  const totalCount = lanes.reduce((sum, lane) => sum + lane.count, 0);

  if (!anyLoading && !anyError && totalCount === 0) {
    const canStart = start.addParty || start.addDenier || start.makeOrder;
    return (
      <section className="process-overview" aria-label="Home overview">
        <div className="home-lane">
          <Empty className="register-empty">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Plus aria-hidden />
              </EmptyMedia>
              <EmptyTitle>
                {canStart ? "Ready to start" : "Nothing needs action"}
              </EmptyTitle>
              {canStart && (
                <EmptyDescription>
                  Add a party and a denier, then create your first order to
                  track work from here.
                </EmptyDescription>
              )}
            </EmptyHeader>
            {canStart && (
              <div className="home-empty-steps">
                {start.addParty && (
                  <Link
                    to="/masters?list=party&task=form"
                    className={buttonVariants({
                      variant: "outline",
                      size: "sm",
                    })}
                  >
                    Add a party
                  </Link>
                )}
                {start.addDenier && (
                  <Link
                    to="/masters?list=quality&task=form"
                    className={buttonVariants({
                      variant: "outline",
                      size: "sm",
                    })}
                  >
                    Add a denier
                  </Link>
                )}
                {start.makeOrder && (
                  <Link
                    to="/orders?task=new"
                    className={buttonVariants({
                      variant: "default",
                      size: "sm",
                    })}
                  >
                    <Plus aria-hidden />
                    Make an order
                  </Link>
                )}
              </div>
            )}
          </Empty>
        </div>
      </section>
    );
  }

  return (
    <section className="process-overview" aria-label="Home overview">
      <div className="home-lanes">
        {lanes.map((lane) => {
          const shown = lane.rows.slice(0, HOME_LANE_LIMIT);
          return (
            <section
              key={lane.id}
              className="home-lane"
              aria-label={lane.title}
            >
              <div className="home-lane-head">
                <div className="home-lane-title-group">
                  <h2 className="home-lane-title">{lane.title}</h2>
                  {!lane.loading && !lane.error && (
                    <span className="home-lane-count">
                      {fmtInt(lane.count)}
                    </span>
                  )}
                </div>
                <Link to={lane.seeAllTo} className="home-lane-see-all">
                  See all
                </Link>
              </div>

              {lane.error ? (
                <div className="p-3">
                  <ScreenNotice
                    tone="error"
                    action={
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={lane.onRetry}
                      >
                        Try again
                      </Button>
                    }
                  >
                    {lane.error}
                  </ScreenNotice>
                </div>
              ) : lane.loading ? (
                <div
                  className="home-lane-loading"
                  role="status"
                  aria-label={`Loading ${lane.title}…`}
                >
                  <Skeleton className="h-14 w-full" />
                  <Skeleton className="h-14 w-full" />
                  <Skeleton className="h-14 w-full" />
                </div>
              ) : shown.length === 0 ? (
                <p className="home-lane-empty">{lane.emptyText}</p>
              ) : (
                <ul className="home-lane-list">
                  {shown.map((row) => (
                    <HomeLaneRow
                      key={row.id}
                      laneId={lane.id}
                      row={row}
                      today={today}
                      canAct={lane.canAct}
                      onMarkReturned={onMarkReturned}
                      returningRowId={returningRowId}
                    />
                  ))}
                </ul>
              )}
            </section>
          );
        })}
      </div>
    </section>
  );
}
