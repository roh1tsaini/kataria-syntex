import { Check, ChevronRight, Search, Send, Trash, Truck } from "lucide-react";
import { TextBar } from "@/ui/components/motion";
import { EmptyLoading, LoadingBadge } from "@/ui/components/register-loading";
import { Checkbox } from "@/ui/components/ui/checkbox";
import { Button } from "@/ui/components/ui/button";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/ui/components/ui/input-group";
import {
  ChipCount,
  CountPill,
  RegisterCard,
} from "@/ui/components/register-chrome";
import { useCompactDesktopList } from "@/ui/hooks/use-compact-desktop-list";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { loadingRows } from "@/ui/lib/loaded-shape";
import "@/ui/components/job-lots/job-lots.css";
import "@/ui/components/process-overview.css";
import "@/ui/components/tracker/tracker.css";
import "@/ui/styles/history.css";

/**
 * Loading frames for the screens that draw their own rows instead of a shared
 * register. Each one wears the loaded row's own classes, labels and buttons,
 * with a bar only where a fetched word or figure will stand. The route
 * skeleton and the page itself draw the same frame.
 */

const indexes = (count: number) => Array.from({ length: count }, (_, i) => i);

/* Home --------------------------------------------------------------------- */

export type HomeLaneId = "to_send" | "at_worker" | "ready";

/** Home's lists in order, with the one action each row offers. */
export const HOME_LANES: readonly {
  id: HomeLaneId;
  title: string;
  action: { label: string; icon: typeof Send };
}[] = [
  { id: "to_send", title: "Not sent", action: { label: "Send", icon: Send } },
  {
    id: "at_worker",
    title: "With job workers",
    action: { label: "Mark returned", icon: Check },
  },
  {
    id: "ready",
    title: "Ready to deliver",
    action: { label: "Deliver", icon: Truck },
  },
];

/** The name each Home list keeps its last row count under. */
export const homeLaneKey = (id: HomeLaneId) => `Home ${id}`;

/** That list's last height, kept per layout. On a phone the lists stand under
 *  each other, so one that grows would push the next ones down. */
export const homeLaneHeightKey = (id: HomeLaneId, phone: boolean) =>
  `${homeLaneKey(id)} height ${phone ? "phone" : "wide"}`;

/** One Home list's rows while they load. */
export function HomeLaneLoading({
  id,
  canAct,
}: {
  id: HomeLaneId;
  canAct: boolean;
}) {
  const phone = useFormFactor();
  const rows = loadingRows(homeLaneKey(id), 3, 5);
  const height = loadingRows(homeLaneHeightKey(id, phone), 0, Infinity);
  const lane = HOME_LANES.find((item) => item.id === id);
  const label = `Loading ${lane?.title ?? "list"}…`;
  if (rows === 0) {
    return (
      <p className="home-lane-empty" role="status" aria-label={label}>
        <TextBar className="w-40" />
      </p>
    );
  }
  const Icon = lane?.action.icon;
  return (
    <div
      className="home-lane-list"
      role="status"
      aria-label={label}
      style={height > 0 ? { minHeight: `${height}px` } : undefined}
    >
      {indexes(rows).map((row) => (
        <div key={row} className="home-lane-row" aria-hidden>
          <div className="home-lane-row-main">
            <div className="home-lane-row-title">
              <span className="record-link">
                <TextBar className="w-32" />
              </span>
            </div>
            <div className="home-lane-row-meta">
              <span>
                <TextBar className="w-40" />
              </span>
            </div>
            <div className="home-lane-row-status">
              <TextBar className="w-24" />
            </div>
          </div>
          <div className="home-lane-row-action">
            {canAct && Icon && (
              <Button type="button" variant="outline" size="xs" disabled>
                <Icon aria-hidden />
                {lane.action.label}
              </Button>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * Home's lists before anything is known. A Home that held nothing last time
 * waits as its one empty card, not as three lists that then disappear.
 */
export function HomeLanesSkeleton({
  canAct,
}: {
  canAct: Record<HomeLaneId, boolean>;
}) {
  if (HOME_LANES.every(({ id }) => loadingRows(homeLaneKey(id), 3, 5) === 0)) {
    return (
      <section className="process-overview" aria-label="Home overview">
        <div className="home-lane">
          <EmptyLoading />
        </div>
      </section>
    );
  }
  return (
    <section className="process-overview" aria-label="Home overview">
      <div className="home-lanes">
        {HOME_LANES.map(({ id, title }) => (
          <section key={id} className="home-lane" aria-label={title}>
            <div className="home-lane-head">
              <div className="home-lane-title-group">
                <h2 className="home-lane-title">{title}</h2>
                <span className="home-lane-count" aria-hidden />
              </div>
              <span className="home-lane-see-all">See all</span>
            </div>
            <HomeLaneLoading id={id} canAct={canAct[id]} />
          </section>
        ))}
      </div>
    </section>
  );
}

/* Job work ----------------------------------------------------------------- */

export const JOB_WORKERS_LIST = "At job workers";
/** That block's last height, kept per layout: a worker's row grows with its
 *  notes, and everything under the block stands on its height. */
export const jobWorkersHeightKey = (phone: boolean) =>
  `${JOB_WORKERS_LIST} height ${phone ? "phone" : "wide"}`;

const WORKER_COLUMNS = [
  "Job worker",
  "Sent",
  "Good",
  "Rejected",
  "Lost",
  "Still there",
] as const;

/** The job worker totals above the lots; a firm with none keeps no room. */
export function JobWorkersSkeleton() {
  const phone = useFormFactor();
  const rows = loadingRows(JOB_WORKERS_LIST, 2, 50);
  const height = loadingRows(jobWorkersHeightKey(phone), 0, Infinity);
  if (rows === 0) return null;
  return (
    <section
      className="jw-workers-section"
      style={height > 0 ? { minHeight: `${height}px` } : undefined}
      role="status"
      aria-label="Loading job workers…"
    >
      <div className="jw-workers-head">
        <h2 className="section-title">At job workers</h2>
      </div>
      {phone ? (
        <div className="jw-workers-cards" aria-hidden>
          {indexes(rows).map((row) => (
            <div key={row} className="jw-worker-card">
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
            </div>
          ))}
        </div>
      ) : (
        <div className="jw-workers-scroll" aria-hidden>
          <table className="jw-workers-table">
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
      )}
    </section>
  );
}

/** Job work's tabs and search before their figures arrive. */
export function JobWorkBarSkeleton() {
  return (
    <div className="jw-section-bar" aria-hidden>
      <div className="section-chips">
        {["With job worker", "Returned", "All", "Rejected"].map(
          (label, index) => (
            <span
              key={label}
              className="section-chip"
              aria-current={index === 0 ? "page" : undefined}
            >
              {label}
              <ChipCount />
            </span>
          ),
        )}
      </div>
      <InputGroup className="jw-search">
        <InputGroupAddon align="inline-start">
          <Search aria-hidden />
        </InputGroupAddon>
        <InputGroupInput
          type="search"
          aria-label="Search lots"
          placeholder="Search lot, denier, color or worker"
          disabled
        />
      </InputGroup>
    </div>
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

/* Challans ----------------------------------------------------------------- */

export const DRAFTS_LIST = "Challan drafts";

/** The drafts above the challans, only where this device held some before. */
export function ChallanDraftsSkeleton() {
  const rows = loadingRows(DRAFTS_LIST, 0, 50);
  if (rows === 0) return null;
  return (
    <section
      className="register-section"
      role="status"
      aria-label="Loading drafts…"
    >
      <div className="register-heading">
        <h2 className="section-title">Drafts</h2>
        <CountPill>{"\u2007"}</CountPill>
      </div>
      <RegisterCard>
        <div className="draft-list" aria-hidden>
          {indexes(rows).map((row) => (
            <div key={row} className="draft-row">
              <div className="register-record draft-row-text">
                <span className="record-link draft-row-title">
                  <TextBar className="w-40" />
                </span>
                <p className="register-record-secondary">
                  <TextBar className="w-56" />
                </p>
              </div>
              <div className="draft-row-actions">
                <Button type="button" size="sm" variant="outline" disabled>
                  Open
                </Button>
                <Button type="button" size="sm" variant="ghost" disabled>
                  <Trash aria-hidden />
                </Button>
              </div>
            </div>
          ))}
        </div>
      </RegisterCard>
    </section>
  );
}

/* Tracker ------------------------------------------------------------------ */

const TRACKER_COLUMNS = {
  orders: [
    "Party · Order",
    "Ordered",
    "Sent",
    "Good",
    "Rejected",
    "Lost",
    "Delivered",
    "Left",
    "Weight diff",
  ],
  noOrder: [
    "Lot · Job worker",
    "Sent",
    "Good",
    "Rejected",
    "Lost",
    "Delivered",
    "Weight diff",
  ],
  workers: [
    "Job worker",
    "Sent",
    "Good",
    "Rejected",
    "Lost",
    "Still there",
    "Weight diff",
  ],
} as const;

/** Tracker's rows in each of its three views while they load. */
export function TrackerRowsSkeleton({
  view = "orders",
}: {
  view?: keyof typeof TRACKER_COLUMNS;
}) {
  const wide = useCompactDesktopList();
  const rows = loadingRows(`Tracker ${view}`);
  const columns = TRACKER_COLUMNS[view];
  if (rows === 0) {
    return (
      <div
        className="register-loading"
        role="status"
        aria-label="Loading tracker…"
      >
        <EmptyLoading />
      </div>
    );
  }
  if (wide) {
    const first = view === "workers" ? "tracker-col-worker" : "tracker-col-row";
    const rest =
      view === "workers" ? "tracker-col-worker-num" : "tracker-col-num";
    return (
      <div
        className="tracker-table-frame register-loading"
        role="status"
        aria-label="Loading tracker…"
      >
        <div className="tracker-table-scroll" aria-hidden>
          <table className="tracker-table">
            <thead>
              <tr>
                {columns.map((column, index) => (
                  <th
                    key={column}
                    scope="col"
                    className={index === 0 ? first : rest}
                  >
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {indexes(rows).map((row) => (
                <tr key={row}>
                  {columns.map((column, index) => (
                    <td key={column}>
                      {index === 0 ? (
                        <div className="tracker-row-btn">
                          <span className="tracker-row-primary">
                            <TextBar className="w-36" />
                          </span>
                          <span className="tracker-row-secondary">
                            <TextBar className="w-24" />
                          </span>
                        </div>
                      ) : (
                        <>
                          <span className="tracker-cell-primary">
                            <TextBar className="w-10" />
                          </span>
                          <span className="tracker-cell-kg">
                            <TextBar className="w-12" />
                          </span>
                        </>
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }
  return (
    <div
      className="tracker-cards register-loading"
      role="status"
      aria-label="Loading tracker…"
    >
      {indexes(rows).map((row) => (
        <div key={row} className="tracker-card" aria-hidden>
          <div className="tracker-card-head">
            <div className="tracker-card-titles">
              <span className="tracker-card-title">
                <TextBar className="w-40" />
              </span>
              <span className="tracker-card-sub">
                <TextBar className="w-28" />
              </span>
            </div>
            <ChevronRight
              className="size-(--icon-size-sm) shrink-0 text-muted-foreground mt-0.5"
              aria-hidden
            />
          </div>
          <div className="tracker-card-grid">
            {columns.slice(1, -1).map((column) => (
              <div key={column} className="tracker-card-stat">
                <span className="tracker-card-stat-label">{column}</span>
                <span className="tracker-card-stat-value">
                  <TextBar className="w-8" />
                </span>
                <span className="tracker-card-stat-kg">
                  <TextBar className="w-10" />
                </span>
              </div>
            ))}
          </div>
          <div className="tracker-card-foot">
            <span>
              Weight diff: <TextBar className="w-12" />
            </span>
          </div>
        </div>
      ))}
    </div>
  );
}

/* History ------------------------------------------------------------------ */

/** History's day heading and change rows while they load. */
export function HistoryRowsSkeleton() {
  const rows = loadingRows("History", 6);
  return (
    <div
      className="history-list register-loading"
      role="status"
      aria-label="Loading History…"
    >
      {rows === 0 ? (
        <EmptyLoading />
      ) : (
        <>
          <p className="history-day" aria-hidden>
            <TextBar className="w-16" />
          </p>
          {indexes(rows).map((row) => (
            <div key={row} className="history-entry" aria-hidden>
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
          ))}
        </>
      )}
    </div>
  );
}
