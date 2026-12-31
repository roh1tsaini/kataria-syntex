import { useSyncExternalStore } from "react";
import { useSectionChipsScroll } from "@/ui/hooks/use-section-chips-scroll";
import { Check, Plus, Search, Send, Trash, Truck } from "lucide-react";
import { TextBar } from "@/ui/components/motion";
import {
  EmptyLoading,
  LoadingBadge,
  LoadingMoreButton,
  type RegisterKind,
} from "@/ui/components/register-loading";
import { Checkbox } from "@/ui/components/ui/checkbox";
import { Button } from "@/ui/components/ui/button";
import {
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/ui/components/ui/empty";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/ui/components/ui/input-group";
import { ChipCount } from "@/ui/components/register-chrome";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { loadedRowHeights, loadingRows } from "@/ui/lib/loaded-shape";
import "@/ui/components/job-lots/job-lots.css";
import "@/ui/components/process-overview.css";
import "@/ui/styles/history.css";
import "@/ui/styles/order-rows.css";

/**
 * Loading frames for the screens that draw their own rows instead of a shared
 * register. Each one wears the loaded row's own classes, labels and buttons,
 * with a bar only where a fetched word or figure will stand. The route
 * skeleton and the page itself draw the same frame.
 */

const indexes = (count: number) => Array.from({ length: count }, (_, i) => i);

/* Home --------------------------------------------------------------------- */

export type HomeLaneId = "to_send" | "at_worker" | "ready";

const BOARD_THREE_COL_QUERY = "(min-width: 1100px)";
let boardMedia: MediaQueryList | null = null;
function getBoardMedia() {
  if (!boardMedia && typeof window !== "undefined") {
    boardMedia = window.matchMedia(BOARD_THREE_COL_QUERY);
  }
  return boardMedia;
}
function subscribeBoardLayout(onChange: () => void) {
  const media = getBoardMedia();
  if (!media) return () => {};
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}
/** True when Home shows all three columns side by side (>= 1100px). */
export function useBoardThreeColumns(): boolean {
  return useSyncExternalStore(
    subscribeBoardLayout,
    () => getBoardMedia()?.matches ?? true,
    () => true,
  );
}

/** Home's columns in order, with the one button each card offers. */
export const HOME_LANES: readonly {
  id: HomeLaneId;
  title: string;
  action: { label: string; icon: typeof Send };
}[] = [
  { id: "to_send", title: "Not sent", action: { label: "Send", icon: Send } },
  {
    id: "at_worker",
    title: "With job worker",
    action: { label: "Mark returned", icon: Check },
  },
  {
    id: "ready",
    title: "Ready to deliver",
    action: { label: "Deliver", icon: Truck },
  },
];

/** The name each Home column keeps its last row count under. */
export const homeLaneKey = (id: HomeLaneId) => `Home ${id}`;

/** Home's column chips while loading (used below 1100px). */
export function HomeLaneChipsSkeleton({
  active = "to_send",
}: {
  active?: HomeLaneId;
}) {
  const stripRef = useSectionChipsScroll(active);
  return (
    <div ref={stripRef} className="section-chips register-section-chips">
      {HOME_LANES.map(({ id, title }) => (
        <span
          key={id}
          className="section-chip"
          aria-current={id === active ? "page" : undefined}
        >
          {title}
          <ChipCount />
        </span>
      ))}
    </div>
  );
}

/** One Home column's cards while they load. */
export function HomeLaneLoading({
  id,
  canAct,
  selectable = false,
  hasMenu = true,
}: {
  id: HomeLaneId;
  canAct: boolean;
  selectable?: boolean;
  hasMenu?: boolean;
}) {
  const phone = useFormFactor();
  const rows = loadingRows(homeLaneKey(id), 3, 5);
  const heights = loadedRowHeights(homeLaneKey(id), phone);
  const lane = HOME_LANES.find((item) => item.id === id);
  const label = `Loading ${lane?.title ?? "column"}…`;
  if (rows === 0) {
    return (
      <p className="home-lane-empty" role="status" aria-label={label}>
        <TextBar className="w-40" />
      </p>
    );
  }
  const Icon = lane?.action.icon;
  return (
    <div className="home-lane-list" role="status" aria-label={label}>
      {indexes(rows).map((row) => (
        <div
          key={row}
          className="home-lane-item"
          style={{ height: heights[row] }}
          aria-hidden
        >
          <div className="board-card">
            <div className="board-card-top">
              {selectable && !phone && (
                <span className="board-card-check">
                  <Checkbox aria-label="Select" disabled />
                </span>
              )}
              <div className="board-card-main">
                <div className="board-card-title-row">
                  <span className="board-card-title">
                    <TextBar className="w-32" />
                  </span>
                </div>
                <div className="board-card-meta">
                  <span>
                    <TextBar className="w-40" />
                  </span>
                </div>
              </div>
            </div>
            <div className="board-card-foot">
              <div className="board-card-qty">
                <span className="board-card-qty-primary">
                  <TextBar className="w-20" />
                </span>
              </div>
              <div className="board-card-actions">
                {canAct && Icon && (
                  <Button type="button" variant="outline" size="sm" disabled>
                    <Icon aria-hidden />
                    {lane.action.label}
                  </Button>
                )}
                {hasMenu && <LoadingMoreButton />}
              </div>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * Home's columns before anything is known. A Home that held nothing last time
 * waits as its one empty card, not as three columns that then disappear.
 */
export function HomeLanesSkeleton({
  canAct,
  selectable = false,
  activeLane = "to_send",
  threeColumns = true,
  start,
}: {
  canAct: Record<HomeLaneId, boolean>;
  selectable?: boolean;
  activeLane?: HomeLaneId;
  threeColumns?: boolean;
  start?: { addParty: boolean; addDenier: boolean; makeOrder: boolean };
}) {
  if (HOME_LANES.every(({ id }) => loadingRows(homeLaneKey(id), 3, 5) === 0)) {
    const canStart = Boolean(
      start && (start.addParty || start.addDenier || start.makeOrder),
    );
    return (
      <section
        className="process-overview"
        aria-label="Home overview"
        role="status"
      >
        <span className="sr-only">Loading Home…</span>
        <div className="home-lane">
          <Empty
            data-slot="empty-loading"
            className="register-empty"
            aria-hidden
          >
            <EmptyHeader>
              <EmptyMedia variant="icon" />
              <EmptyTitle>
                <TextBar className="w-36" />
              </EmptyTitle>
            </EmptyHeader>
            {canStart && (
              <div className="home-empty-steps">
                {start?.addParty && (
                  <Button type="button" variant="outline" size="sm" disabled>
                    Add a party
                  </Button>
                )}
                {start?.addDenier && (
                  <Button type="button" variant="outline" size="sm" disabled>
                    Add a denier
                  </Button>
                )}
                {start?.makeOrder && (
                  <Button type="button" variant="default" size="sm" disabled>
                    <Plus aria-hidden />
                    Make an order
                  </Button>
                )}
              </div>
            )}
          </Empty>
        </div>
      </section>
    );
  }
  const visible = threeColumns
    ? HOME_LANES
    : HOME_LANES.filter((lane) => lane.id === activeLane);
  return (
    <section className="process-overview" aria-label="Home overview">
      <div className="home-lanes">
        {visible.map(({ id, title }) => (
          <section key={id} className="home-lane" aria-label={title}>
            <div className="home-lane-head">
              <div className="home-lane-title-group">
                <h2 className="home-lane-title">{title}</h2>
                <span className="home-lane-count" aria-hidden />
              </div>
            </div>
            <div className="home-lane-scroll">
              <HomeLaneLoading
                id={id}
                canAct={canAct[id]}
                selectable={selectable}
              />
            </div>
          </section>
        ))}
      </div>
    </section>
  );
}

/* Orders ------------------------------------------------------------------- */

export const ORDERS_LIST = "Orders";

export function OrdersListSkeleton({
  lines,
  showActions,
}: {
  lines: boolean;
  showActions: boolean;
}) {
  const rows = loadingRows(ORDERS_LIST);
  if (rows === 0) {
    return (
      <div
        className="register-loading"
        role="status"
        aria-label="Loading orders…"
      >
        <EmptyLoading />
      </div>
    );
  }
  if (lines) {
    return (
      <div
        className="orders-list-frame register-loading"
        role="status"
        aria-label="Loading orders…"
        data-actionless={showActions ? undefined : ""}
      >
        <div className="orders-list-header-row" aria-hidden>
          <span role="columnheader">Order / party</span>
          <span role="columnheader">Items</span>
          <span role="columnheader">Dates</span>
          <span role="columnheader" className="orders-list-num">
            Ordered
          </span>
          {showActions && (
            <span role="columnheader" className="orders-list-num">
              Actions
            </span>
          )}
        </div>
        {indexes(rows).map((row) => (
          <div
            key={row}
            className="orders-list-line orders-list-line-loading"
            aria-hidden
          >
            <div className="orders-list-cell-main">
              <span className="record-link">
                <TextBar className="w-36" />
              </span>
            </div>
            <div className="orders-list-cell-items">
              <TextBar className="w-40" />
            </div>
            <div className="orders-list-cell-dates">
              <span>
                <TextBar className="w-20" />
              </span>
            </div>
            <div className="orders-list-cell-ordered">
              <span className="orders-list-ordered-primary">
                <TextBar className="w-12" />
              </span>
            </div>
            {showActions && (
              <div className="orders-list-cell-actions">
                <LoadingMoreButton />
              </div>
            )}
          </div>
        ))}
      </div>
    );
  }
  return (
    <div
      className="orders-loading-cards register-loading"
      role="status"
      aria-label="Loading orders…"
    >
      {indexes(rows).map((row) => (
        <div key={row} className="orders-list-card" aria-hidden>
          <div className="orders-card-top">
            <div className="orders-card-title">
              <span className="record-link">
                <TextBar className="w-40" />
              </span>
            </div>
            <div className="orders-card-aside">
              <span className="orders-list-ordered-primary">
                <TextBar className="w-12" />
              </span>
              {showActions && <LoadingMoreButton />}
            </div>
          </div>
          <p className="orders-card-items">
            <TextBar className="w-44" />
          </p>
          <p className="orders-card-meta">
            <TextBar className="w-28" />
          </p>
        </div>
      ))}
    </div>
  );
}

/* Job work ----------------------------------------------------------------- */

export const JOB_WORKERS_LIST = "At job workers";

const WORKER_COLUMNS = [
  "Job worker",
  "Sent",
  "Good",
  "Rejected",
  "Lost",
  "Still there",
] as const;

export type JobWorkTab = "workers" | "returned" | "rejected";

/** Remembered row count key for each Job work lots view. */
export function jobWorkListKey(tab: "out" | "returned"): string {
  return tab === "out" ? "Job work" : "Job work returned";
}

/** Loading table/card shape for each Job work lots view and edit permission. */
export function jobWorkSkeletonKind(
  tab: "out" | "returned",
  canEdit: boolean,
): RegisterKind {
  if (!canEdit) return "lotsReadOnly";
  return tab === "returned" ? "lotsReturned" : "lots";
}

const JOB_WORK_TABS: readonly { id: JobWorkTab; label: string }[] = [
  { id: "workers", label: "Job workers" },
  { id: "returned", label: "Returned" },
  { id: "rejected", label: "Rejected" },
];

/** Job workers summary list while it loads, in the same frame as loaded rows. */
export function JobWorkersSkeleton() {
  const phone = useFormFactor();
  const rows = loadingRows(JOB_WORKERS_LIST, 2, 50);
  if (rows === 0) {
    return (
      <div
        className="register-loading"
        role="status"
        aria-label="Loading job workers…"
      >
        <EmptyLoading />
      </div>
    );
  }
  if (phone) {
    return (
      <ul
        className="jw-workers-cards"
        role="status"
        aria-label="Loading job workers…"
      >
        {indexes(rows).map((row) => (
          <li key={row} className="jw-worker-card" aria-hidden>
            <div className="jw-worker-card-top">
              <span className="jw-worker-card-name">
                <TextBar className="w-32" />
              </span>
              <span className="jw-worker-card-pending">
                <TextBar className="w-20" />
              </span>
            </div>
            <div className="jw-worker-card-stats">
              <span>
                <TextBar className="w-48" />
              </span>
            </div>
          </li>
        ))}
      </ul>
    );
  }
  return (
    <div
      className="jw-workers-scroll"
      role="status"
      aria-label="Loading job workers…"
    >
      <table className="jw-workers-table" aria-hidden>
        <thead>
          <tr>
            {WORKER_COLUMNS.map((column) => (
              <th key={column} scope="col">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {indexes(rows).map((row) => (
            <tr key={row}>
              {WORKER_COLUMNS.map((column, index) => (
                <td key={column}>
                  <TextBar className={index === 0 ? "w-36" : "w-14"} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Job work's section chips before their figures arrive. */
export function JobWorkChipsSkeleton({
  tab = "workers",
}: {
  tab?: JobWorkTab;
}) {
  const tabsRef = useSectionChipsScroll(tab);
  return (
    <div ref={tabsRef} className="section-chips register-section-chips">
      {JOB_WORK_TABS.map(({ id, label }) => (
        <span
          key={id}
          className="section-chip"
          aria-current={id === tab ? "page" : undefined}
        >
          {label}
          <ChipCount />
        </span>
      ))}
    </div>
  );
}

/** Job work's phone search field directly below the chips while loading. */
export function JobWorkPhoneSearchSkeleton() {
  return (
    <InputGroup className="register-search" role="search">
      <InputGroupAddon align="inline-start">
        <Search aria-hidden />
      </InputGroupAddon>
      <InputGroupInput
        type="search"
        aria-label="Search lots"
        placeholder="Search lot, denier, color or worker"
        value=""
        onChange={() => {}}
        disabled
      />
    </InputGroup>
  );
}

/** Rejected cones while they load, one box a row like the loaded list. */
export function RejectRowsSkeleton({ canEdit }: { canEdit: boolean }) {
  const rows = loadingRows("Rejected", 2);
  return (
    <div role="status" aria-label="Loading rejected cones…">
      {rows === 0 ? (
        <EmptyLoading />
      ) : (
        <div className="jw-reject-list" aria-hidden>
          {indexes(rows).map((row) => (
            <div key={row} className="jw-reject-row">
              <div className="jw-reject-check">
                {canEdit && <Checkbox aria-label="Select" disabled />}
                <div className="jw-reject-info">
                  <div className="jw-reject-title">
                    <TextBar className="w-40" />
                  </div>
                  <div className="jw-reject-meta">
                    <TextBar className="w-56" />
                  </div>
                </div>
              </div>
              <div className="jw-reject-end">
                <span className="jw-reject-count">
                  <TextBar className="w-16" />
                </span>
                {canEdit && (
                  <Button type="button" variant="outline" size="sm" disabled>
                    <Trash aria-hidden />
                    Remove
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* Logs --------------------------------------------------------------------- */

/** The logs' day heading and change rows while they load. */
export function HistoryRowsSkeleton() {
  const rows = loadingRows("Logs", 6);
  return (
    <div className="register-loading" role="status" aria-label="Loading logs…">
      {rows === 0 ? (
        <EmptyLoading />
      ) : (
        <ul className="history-list" aria-hidden>
          <li data-kind="day">
            <h2 className="history-day">
              <TextBar className="w-16" />
            </h2>
          </li>
          {indexes(rows).map((row) => (
            <li
              key={row}
              data-kind="entry"
              data-last={row === rows - 1 ? "" : undefined}
            >
              <div className="history-entry">
                <div className="history-entry-head">
                  <div className="history-entry-title">
                    <LoadingBadge className="w-14" />
                    <h3>
                      <TextBar className="w-40" />
                    </h3>
                  </div>
                  <p className="history-entry-meta">
                    <TextBar className="w-56" />
                  </p>
                </div>
                <div className="history-changes">
                  <p>
                    <TextBar className="w-48" />
                  </p>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
