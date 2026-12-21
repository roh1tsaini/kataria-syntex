import {
  memo,
  useCallback,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { Link } from "react-router-dom";
import {
  ArrowRightLeft,
  CircleCheck,
  FileText,
  Info,
  LockKeyhole,
  PackagePlus,
  Search,
  Send,
  Undo2,
  X,
} from "lucide-react";
import { fmtDay, fmtInt, fmtKg } from "@kataria-syntex/shared/format";
import { financialYearDisplay } from "@kataria-syntex/shared/print-format";
import { formatOrderNumber } from "@kataria-syntex/shared/orders-core";
import type { OrderRecord } from "@kataria-syntex/shared/orders";
import type { OverviewLane } from "@kataria-syntex/shared/overview";
import type {
  ChallanRecord,
  JobWorkSendRecord,
  PackingRecord,
} from "@kataria-syntex/shared/packing-challan";
import { CHALLAN_SERIES_LABELS } from "@kataria-syntex/shared/packing-challan-core";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import {
  orderLineSummary,
  orderStatusBadgeVariant,
} from "@/ui/lib/order-status";
import {
  RegisterBoard,
  RegisterViewControl,
  RegisterViewPanel,
  type BoardCardContent,
  type BoardColumnDef,
  type RegisterMove,
} from "./register-board";
import {
  RegisterSectionChips,
  REGISTER_ALL_SECTION,
} from "./register-sections";
import { Badge } from "./ui/badge";
import { useTooltip } from "./ui/tooltip";
import { todayIso } from "../lib/date-iso";
import {
  RegisterActions,
  RegisterCard,
  RegisterCardActions,
  RegisterTable,
  type RegisterAction,
} from "./register-card";
import { RegisterRowsSkeleton } from "./register-loading";
import { DelayedSkeleton } from "@/ui/hooks/use-loading-delay";
import {
  REGISTER_NO_MATCH_SEARCH,
  RegisterHeading,
  RegisterNoMatches,
  RegisterVirtualSpacer,
  RegisterWindowRows,
  useRegisterWindow,
} from "./register-controls";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "./ui/input-group";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "./ui/popover";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "./ui/empty";
import "./process-overview.css";
import { foldSearch } from "@kataria-syntex/shared/format";

type RecordRow =
  | { id: string; kind: "order"; order: OrderRecord }
  | { id: string; kind: "job_work"; record: JobWorkSendRecord }
  | { id: string; kind: "packing"; record: PackingRecord }
  | { id: string; kind: "challan"; record: ChallanRecord };

type LaneColumn = {
  id: OverviewLane;
  label: string;
  seeAllTo: string;
  seeAllLabel: string;
};

const COLUMNS: readonly LaneColumn[] = [
  {
    id: "orders",
    label: "Active orders",
    seeAllTo: "/orders",
    seeAllLabel: "See all orders",
  },
  {
    id: "job_work",
    label: "With job workers",
    seeAllTo: "/job-work",
    seeAllLabel: "See all job work sends",
  },
  {
    id: "packing",
    label: "Available packed stock",
    seeAllTo: "/packing",
    seeAllLabel: "See all packing",
  },
  {
    id: "challans",
    label: "Challans",
    seeAllTo: "/challans",
    seeAllLabel: "See all challans",
  },
];

const COLUMN_LABELS = new Map<OverviewLane, string>(
  COLUMNS.map(({ id, label }) => [id, label]),
);

function column(row: RecordRow): OverviewLane {
  switch (row.kind) {
    case "order":
      return "orders";
    case "job_work":
      return "job_work";
    case "packing":
      return "packing";
    case "challan":
      return "challans";
  }
}

type BadgeTone =
  "default" | "secondary" | "warning" | "success" | "destructive";
type Chip = { label: string; tone: BadgeTone; status?: string };

type RecordFacts = {
  name: string;
  source: string;
  sourceId?: string;
  quantity: string;
  /** Numeric kg figure when the quantity cell should right-align in wide list. */
  quantityKg?: string;
  quantitySub?: string;
  detail: string;
  chips: Chip[];
  link: string;
  extra: (string | null | undefined)[];
};

function facts(row: RecordRow, today: string) {
  const item = recordFacts(row, today);
  return { ...item, status: item.chips.map((chip) => chip.label).join(" · ") };
}

/** ISO date `days` before `iso`, read in UTC so a local offset never moves it. */
function isoDaysBefore(iso: string, days: number) {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

/**
 * A send is overdue once its own due date has passed, or once it has waited a
 * week without one. The lane record carries no job worker alert days, so the
 * fallback week matches the server's default for its overdue count.
 */
function sendOverdue(record: JobWorkSendRecord, today: string) {
  if (record.dueDate) return record.dueDate < today;
  return record.date < isoDaysBefore(today, 7);
}

function recordFacts(row: RecordRow, today: string): RecordFacts {
  if (row.kind === "order") {
    const order = row.order;
    const statuses = {
      open: "Open",
      in_progress: "In progress",
      completed: "Completed",
      cancelled: "Cancelled",
    };
    const completed = order.lines.filter(
      (item) => item.status === "completed",
    ).length;
    const overdue =
      order.dueDate &&
      order.dueDate < today &&
      (order.status === "open" || order.status === "in_progress");
    return {
      name: order.partyName,
      sourceId: formatOrderNumber(order.number),
      source: `${formatOrderNumber(order.number)} · ${fmtDay(order.date)}${order.dueDate ? ` · Due ${fmtDay(order.dueDate)}` : " · No due date"}`,
      quantity: orderLineSummary(order),
      detail: "",
      chips: [
        {
          label: statuses[order.status],
          tone: orderStatusBadgeVariant(order.status),
          status: order.status,
        },
        ...(order.lines.length > 1
          ? [
              {
                label: `${completed} of ${order.lines.length} done`,
                tone: "secondary" as const,
              },
            ]
          : []),
        ...(overdue
          ? [{ label: "Overdue", tone: "destructive" as const }]
          : []),
      ],
      link: `/orders?task=detail:${encodeURIComponent(order.id)}`,
      extra: [
        formatOrderNumber(order.number),
        order.notes,
        ...order.lines.flatMap((item) => [
          item.denier,
          item.colorName,
          item.notes,
        ]),
      ],
    };
  }
  if (row.kind === "job_work") {
    const record = row.record;
    // Good kilograms received so far reduce the send; rejects stay out, as
    // on the server's pending figure.
    const pendingKg = Math.max(
      record.totalNetKg - (record.receivedGoodKg ?? 0),
      0,
    );
    const pendingCones = Math.max(
      record.totalCones - (record.receivedCones ?? 0),
      0,
    );
    const overdue = sendOverdue(record, today);
    return {
      name: record.jobWorkerName,
      sourceId: record.sendNo,
      source: `${record.sendNo} · ${fmtDay(record.date)}`,
      quantity: `${fmtKg(pendingKg)} kg`,
      quantityKg: `${fmtKg(pendingKg)} kg`,
      quantitySub: "Pending",
      detail: [
        `${fmtInt(pendingCones)} ${pendingCones === 1 ? "cone" : "cones"} pending`,
        record.orderNo ? `Order ${record.orderNo}` : null,
        record.dueDate ? `Due ${fmtDay(record.dueDate)}` : null,
      ]
        .filter(Boolean)
        .join(" · "),
      chips: [
        ...(record.pendingStatus === "partial"
          ? [{ label: "Partly received", tone: "warning" as const }]
          : []),
        ...(overdue
          ? [{ label: "Overdue", tone: "destructive" as const }]
          : []),
        ...(record.pendingStatus !== "partial" && !overdue
          ? [{ label: "Pending", tone: "secondary" as const }]
          : []),
      ],
      link: `/job-work?tab=sent&task=view:${encodeURIComponent(record.id)}`,
      extra: [
        record.sendNo,
        record.jobWorkerName,
        record.orderNo,
        record.remarks,
        ...record.rows.flatMap((item) => [
          item.lotNo,
          item.boxNo,
          item.denier,
          item.colorLabel,
        ]),
      ],
    };
  }
  if (row.kind === "packing") {
    const record = row.record;
    // The lane holds only entries with a free box, and the server fills the
    // available figures when it reads them; an older payload without them
    // falls back to the entry's own totals under a plain Packed chip.
    const available =
      record.availableBoxes !== undefined &&
      record.availableNetKg !== undefined;
    const boxes = record.availableBoxes ?? record.totalBoxes;
    const netKg = record.availableNetKg ?? record.totalNetKg;
    return {
      name: record.lotNo
        ? `Lot ${record.lotNo}`
        : record.colorLabel || "Packing entry",
      sourceId: record.financialYear,
      source: `Packing · ${fmtDay(record.date)}${record.financialYear ? ` · ${financialYearDisplay(record.financialYear)}` : ""}`,
      quantity: `${fmtKg(netKg)} kg`,
      quantityKg: `${fmtKg(netKg)} kg`,
      quantitySub: available ? "Available" : "Net",
      detail: [
        available
          ? `${fmtInt(boxes)} of ${fmtInt(record.totalBoxes)} ${record.totalBoxes === 1 ? "box" : "boxes"} available`
          : `${fmtInt(boxes)} ${boxes === 1 ? "box" : "boxes"}`,
        record.denier,
        record.colorLabel,
      ]
        .filter(Boolean)
        .join(" · "),
      chips: [
        {
          label: available ? "Available" : "Packed",
          tone: "default" as const,
        },
        ...(record.rejectBoxes > 0
          ? [
              {
                label: `${record.rejectBoxes} reject`,
                tone: "warning" as const,
              },
            ]
          : []),
      ],
      link: `/packing?task=view:${encodeURIComponent(record.id)}`,
      extra: [
        record.remarks,
        record.customerName,
        ...record.boxes.map((box) => box.boxNo),
      ],
    };
  }
  const record = row.record;
  const typeLabel = CHALLAN_SERIES_LABELS[record.challanType];
  return {
    name: record.partyName,
    sourceId: record.challanNo,
    source: `${record.challanNo} · ${fmtDay(record.date)}`,
    quantity: `${fmtKg(record.totalNetKg)} kg`,
    quantityKg: `${fmtKg(record.totalNetKg)} kg`,
    quantitySub: "Net",
    detail: [
      `${record.totalRows} ${record.totalRows === 1 ? "row" : "rows"}`,
      record.challanType === "custom" ? record.customHeading : null,
    ]
      .filter(Boolean)
      .join(" · "),
    chips: [{ label: typeLabel, tone: "secondary" as const }],
    link: `/challans?task=view:${encodeURIComponent(record.id)}`,
    extra: [
      record.remarks,
      ...record.rows.flatMap((item) => [
        item.lotNo,
        item.boxNo,
        item.denier,
        item.colorLabel,
      ]),
    ],
  };
}

function StatusBadge({ chip }: { chip: Chip }) {
  // The pill's own words name it; the styled tooltip only mirrors them for a
  // reader whose column clipped the badge, and never joins the accessible
  // name.
  const tooltip = useTooltip(chip.label);
  return (
    <Badge
      variant={chip.tone}
      className="status-badge"
      data-status={chip.status}
      {...tooltip}
    >
      {chip.label}
    </Badge>
  );
}

function StatusBadges({ chips }: { chips: readonly Chip[] }) {
  return (
    <div className="register-badges">
      {chips.map((chip) => (
        <StatusBadge key={chip.label} chip={chip} />
      ))}
    </div>
  );
}

const ProcessOverviewCardRow = memo(function ProcessOverviewCardRow({
  row,
  index,
  isLast,
  start,
  measure,
  factsFor,
  actionsFor,
  recordName,
}: {
  row: RecordRow;
  index: number;
  isLast: boolean;
  start: number;
  measure: (element: HTMLElement | null) => void;
  factsFor: (row: RecordRow) => ReturnType<typeof facts>;
  actionsFor: (row: RecordRow) => readonly RegisterAction[];
  recordName: (row: RecordRow) => string;
}) {
  const itemFacts = factsFor(row);
  const rowActions = actionsFor(row);
  return (
    <article
      className="receipt-card"
      data-index={index}
      data-last={isLast ? "" : undefined}
      ref={measure}
      style={{ transform: `translateY(${start}px)` }}
    >
      <div className="register-record">
        <div className="register-record-identity">
          <div className="receipt-identity">
            <Link className="record-link" to={itemFacts.link}>
              {itemFacts.name}
            </Link>
          </div>
          <p className="register-record-secondary">{itemFacts.source}</p>
        </div>
        <div className="register-record-identity">
          {/* A summary line such as an order's targets is the card's second
           * level, so only a recorded kg figure takes the full-strength
           * quantity line. */}
          <p
            className={
              itemFacts.quantityKg === undefined
                ? "register-record-summary"
                : "register-record-quantity"
            }
          >
            {itemFacts.quantity}
          </p>
          {itemFacts.detail && (
            <p className="register-record-secondary">{itemFacts.detail}</p>
          )}
        </div>
      </div>
      <RegisterCardActions status={<StatusBadges chips={itemFacts.chips} />}>
        <RegisterActions record={recordName(row)} actions={rowActions} />
      </RegisterCardActions>
    </article>
  );
});

const ProcessOverviewTableRow = memo(function ProcessOverviewTableRow({
  row,
  index,
  measure,
  factsFor,
  actionsFor,
  recordName,
}: {
  row: RecordRow;
  index: number;
  measure: (element: HTMLElement | null) => void;
  factsFor: (row: RecordRow) => ReturnType<typeof facts>;
  actionsFor: (row: RecordRow) => readonly RegisterAction[];
  recordName: (row: RecordRow) => string;
}) {
  const itemFacts = factsFor(row);
  const isKg = itemFacts.quantityKg !== undefined;
  return (
    <tr data-index={index} data-opens-record="" ref={measure}>
      <td>
        <Link className="record-link" to={itemFacts.link}>
          {itemFacts.name}
        </Link>
        <p className="table-secondary">{itemFacts.source}</p>
        {itemFacts.detail && (
          <p className="table-secondary">{itemFacts.detail}</p>
        )}
      </td>
      <td
        className={
          isKg
            ? "numeric process-quantity"
            : "process-quantity process-quantity-text"
        }
      >
        {isKg ? (
          <>
            <p>{itemFacts.quantityKg}</p>
            {itemFacts.quantitySub && (
              <p className="table-secondary">{itemFacts.quantitySub}</p>
            )}
          </>
        ) : (
          itemFacts.quantity
        )}
      </td>
      <td>
        <p className="mb-1 text-foreground">{COLUMN_LABELS.get(column(row))}</p>
        <StatusBadges chips={itemFacts.chips} />
      </td>
      <td className="register-col-actions" data-actions="">
        <div className="register-row-actions">
          <RegisterActions record={recordName(row)} actions={actionsFor(row)} />
        </div>
      </td>
    </tr>
  );
});

/** Owns the phone card virtualizer so scrolling never re-renders ProcessOverview chrome. */
const ProcessOverviewCardList = memo(function ProcessOverviewCardList({
  rows,
  windowKey,
  revealStart,
  factsFor,
  actionsFor,
  recordName,
}: {
  rows: readonly RecordRow[];
  windowKey: string;
  revealStart?: ReactNode;
  factsFor: (row: RecordRow) => ReturnType<typeof facts>;
  actionsFor: (row: RecordRow) => readonly RegisterAction[];
  recordName: (row: RecordRow) => string;
}) {
  const listRef = useRef<HTMLDivElement | null>(null);
  const cards = useRegisterWindow(rows, listRef, 190, {
    enabled: true,
    anchorIsList: true,
    windowKey,
  });
  const cardItems = cards.getVirtualItems();
  const cardsHeight = cards.getTotalSize();
  return (
    <>
      {revealStart}
      <div
        ref={listRef}
        // `receipt-cards` is the class the shell's register detector reads
        // (app-shell.tsx `hasRegisterContent`), the same class the Orders
        // card list carries: without it Home never states `data-register`,
        // so the page keeps the smaller float clearance and the last card can
        // slide under the bottom-left Search circle.
        className="receipt-cards process-list register-virtual-list"
        style={{ height: cardsHeight }}
        role="region"
        aria-label="Company process list"
      >
        {cardItems.map((item) => {
          const row = rows[item.index];
          return (
            <ProcessOverviewCardRow
              key={row.id}
              row={row}
              index={item.index}
              isLast={item.index === rows.length - 1}
              start={item.start}
              measure={cards.measureElement}
              factsFor={factsFor}
              actionsFor={actionsFor}
              recordName={recordName}
            />
          );
        })}
      </div>
    </>
  );
});

/** Owns the wide table virtualizer so scrolling never re-renders ProcessOverview chrome. */
const ProcessOverviewTableList = memo(function ProcessOverviewTableList({
  rows,
  windowKey,
  revealStart,
  scrollFooter,
  factsFor,
  actionsFor,
  recordName,
}: {
  rows: readonly RecordRow[];
  windowKey: string;
  revealStart?: ReactNode;
  scrollFooter: ReactNode;
  factsFor: (row: RecordRow) => ReturnType<typeof facts>;
  actionsFor: (row: RecordRow) => readonly RegisterAction[];
  recordName: (row: RecordRow) => string;
}) {
  const listRef = useRef<HTMLTableSectionElement | null>(null);
  const table = useRegisterWindow(rows, listRef, 110, {
    enabled: true,
    anchorIsList: true,
    windowKey,
  });
  const tableItems = table.getVirtualItems();
  const tableBottom = table.getTotalSize() - (tableItems.at(-1)?.end ?? 0);
  return (
    <>
      {revealStart}
      <RegisterTable
        label="Company process list"
        criteriaKey={windowKey}
        footer={scrollFooter}
      >
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">Source / record</th>
              <th scope="col" className="numeric text-right">
                Quantity
              </th>
              <th scope="col">Stage / status</th>
              <th scope="col" className="register-col-actions text-right">
                Actions
              </th>
            </tr>
          </thead>
          <tbody ref={listRef}>
            <RegisterWindowRows
              items={tableItems}
              colSpan={4}
              renderRow={(item) => {
                const row = rows[item.index];
                return (
                  <ProcessOverviewTableRow
                    key={row.id}
                    row={row}
                    index={item.index}
                    measure={table.measureElement}
                    factsFor={factsFor}
                    actionsFor={actionsFor}
                    recordName={recordName}
                  />
                );
              }}
            />
            <RegisterVirtualSpacer height={tableBottom} colSpan={4} />
          </tbody>
        </table>
      </RegisterTable>
    </>
  );
});

export function ProcessOverview({
  orders,
  jobWork,
  packing,
  challans,
  ordersAllowed,
  jobWorkAllowed,
  packingAllowed,
  challansAllowed,
  ordersReady,
  jobWorkReady,
  packingReady,
  challansReady,
  ordersLoading = false,
  jobWorkLoading = false,
  packingLoading = false,
  challansLoading = false,
  canManageOrders,
  counts,
  totalCount,
  search,
  criteriaKey = search,
  onSearch,
  view,
  onView,
  onOrderStatus,
  onOpenTask,
  moreActive,
  sentinelRef,
  revealStart,
  revealEnd,
  loading = false,
}: {
  orders: OrderRecord[];
  jobWork: JobWorkSendRecord[];
  packing: PackingRecord[];
  challans: ChallanRecord[];
  ordersAllowed: boolean;
  jobWorkAllowed: boolean;
  packingAllowed: boolean;
  challansAllowed: boolean;
  ordersReady: boolean;
  jobWorkReady: boolean;
  packingReady: boolean;
  challansReady: boolean;
  ordersLoading?: boolean;
  jobWorkLoading?: boolean;
  packingLoading?: boolean;
  challansLoading?: boolean;
  canManageOrders: boolean;
  counts?: Partial<Record<OverviewLane, number>>;
  totalCount?: number;
  search: string;
  criteriaKey?: string;
  onSearch: (value: string) => void;
  view: "list" | "board";
  onView: (value: "list" | "board") => void;
  /** Order status changes stay in a floating sheet over the board or list. */
  onOrderStatus: (order: OrderRecord) => void;
  /** Opens a prefilled form for a card's next step. */
  onOpenTask: (to: string) => void;
  moreActive: boolean;
  sentinelRef: RefObject<HTMLDivElement | null>;
  revealStart?: ReactNode;
  revealEnd?: ReactNode;
  loading?: boolean;
}) {
  const phone = useFormFactor();
  const headingId = useId();
  // Phone's one view control replaces the List/Board switch: All first, then
  // each source with the overview's own count.
  const [section, setSection] = useState<string>(REGISTER_ALL_SECTION);

  // Decision 9 (spec.md Kanban, lists and orders): include only items needing
  // action; exclude finished records in both Board and List views.
  const rows = useMemo<RecordRow[]>(
    () => [
      ...orders
        .filter(
          (order) => order.status === "open" || order.status === "in_progress",
        )
        .map((order) => ({
          id: `order:${order.id}`,
          kind: "order" as const,
          order,
        })),
      ...jobWork.map((record) => ({
        id: `job_work:${record.id}`,
        kind: "job_work" as const,
        record,
      })),
      ...packing.map((record) => ({
        id: `packing:${record.id}`,
        kind: "packing" as const,
        record,
      })),
      ...challans.map((record) => ({
        id: `challan:${record.id}`,
        kind: "challan" as const,
        record,
      })),
    ],
    [orders, jobWork, packing, challans],
  );

  const today = todayIso();
  const factsFor = useMemo(() => {
    const cache = new WeakMap<RecordRow, ReturnType<typeof facts>>();
    return (row: RecordRow) => {
      const previous = cache.get(row);
      if (previous) return previous;
      const item = facts(row, today);
      cache.set(row, item);
      return item;
    };
  }, [today]);

  const term = foldSearch(search.trim());
  const searching = term.length > 0;
  const filtered = rows;
  const sectionRows = useMemo(
    () =>
      section === REGISTER_ALL_SECTION
        ? filtered
        : filtered.filter((row) => column(row) === section),
    [section, filtered],
  );

  // Draw every permitted column from the first frame while loading or ready,
  // hiding a source whose load errored so it never displays a false zero.
  const columns = useMemo<BoardColumnDef[]>(() => {
    const reading: Record<
      OverviewLane,
      { allowed: boolean; ready: boolean; loading: boolean }
    > = {
      orders: {
        allowed: ordersAllowed,
        ready: ordersReady,
        loading: ordersLoading,
      },
      job_work: {
        allowed: jobWorkAllowed,
        ready: jobWorkReady,
        loading: jobWorkLoading,
      },
      packing: {
        allowed: packingAllowed,
        ready: packingReady,
        loading: packingLoading,
      },
      challans: {
        allowed: challansAllowed,
        ready: challansReady,
        loading: challansLoading,
      },
    };
    return COLUMNS.filter(({ id }) => {
      const source = reading[id];
      return source.allowed && (source.ready || source.loading);
    }).map((item) => ({ ...item, loading: reading[item.id].loading }));
  }, [
    ordersAllowed,
    ordersReady,
    ordersLoading,
    jobWorkAllowed,
    jobWorkReady,
    jobWorkLoading,
    packingAllowed,
    packingReady,
    packingLoading,
    challansAllowed,
    challansReady,
    challansLoading,
  ]);

  const recordName = useCallback(
    (row: RecordRow) => {
      const item = factsFor(row);
      return `${item.name} · ${item.source}`;
    },
    [factsFor],
  );
  // The chip row offers exactly the sources this work role may read, with the
  // same counts the board columns show.
  const sections = useMemo(() => {
    const visible = new Set(columns.map((item) => item.id));
    return COLUMNS.filter((item) => visible.has(item.id)).map((item) => ({
      id: item.id,
      label: item.label,
      count: counts?.[item.id],
    }));
  }, [columns, counts]);

  const actionsFor = useCallback(
    (row: RecordRow): RegisterAction[] => {
      const name = recordName(row);
      if (row.kind === "order")
        return [
          {
            label: "Pack",
            name: `Pack for ${name}`,
            icon: PackagePlus,
            onSelect: () =>
              onOpenTask(
                `/packing?task=new&orderId=${encodeURIComponent(row.order.id)}`,
              ),
          },
          {
            label: "Send to job worker",
            name: `Send ${name} to a job worker`,
            icon: Send,
            onSelect: () =>
              onOpenTask(
                `/job-work?tab=sent&task=new&orderId=${encodeURIComponent(row.order.id)}`,
              ),
          },
          {
            label: "Make challan",
            name: `Make a challan for ${name}`,
            icon: FileText,
            onSelect: () =>
              onOpenTask(
                `/challans?task=new&orderId=${encodeURIComponent(row.order.id)}`,
              ),
          },
          ...(canManageOrders
            ? [
                {
                  label: "Change status",
                  name: `Change status for ${name}`,
                  icon: ArrowRightLeft,
                  onSelect: () => onOrderStatus(row.order),
                },
              ]
            : []),
        ];
      if (row.kind === "job_work")
        return [
          {
            label: "Receive back",
            name: `Receive back ${name}`,
            icon: Undo2,
            onSelect: () =>
              onOpenTask(
                `/job-work?tab=received&task=new&sendId=${encodeURIComponent(row.record.id)}`,
              ),
          },
        ];
      if (row.kind === "packing")
        return [
          {
            label: "Send to job worker",
            name: `Send ${name} to a job worker`,
            icon: Send,
            onSelect: () =>
              onOpenTask(
                `/job-work?tab=sent&task=new&packingId=${encodeURIComponent(row.record.id)}`,
              ),
          },
          {
            label: "Make challan",
            name: `Make a challan for ${name}`,
            icon: FileText,
            onSelect: () =>
              onOpenTask(
                `/challans?task=new&packingId=${encodeURIComponent(row.record.id)}`,
              ),
          },
        ];
      return [];
    },
    [recordName, canManageOrders, onOrderStatus, onOpenTask],
  );

  const dragMoves = useCallback((_row: RecordRow): RegisterMove[] => [], []);

  const boardCard = useCallback(
    (row: RecordRow): BoardCardContent => {
      const item = factsFor(row);
      return {
        title: (
          <Link className="record-link" to={item.link}>
            {item.name}
          </Link>
        ),
        titleText: item.name,
        meta: item.source,
        quantity: item.quantity,
        quantityIsText: item.quantityKg === undefined,
        detail: item.detail || undefined,
        status: <StatusBadges chips={item.chips} />,
      };
    },
    [factsFor],
  );

  const scrollFooter = revealEnd ?? <div ref={sentinelRef} aria-hidden />;

  const listLoading = loading && rows.length === 0;
  const anyReady =
    ordersReady || jobWorkReady || packingReady || challansReady || !loading;
  const emptyTotal =
    totalCount === undefined ? rows.length === 0 : totalCount === 0;
  // A work role can cover none of the four sources, so Home says so once
  // instead of showing an empty border with nothing to search or read.
  const noneAllowed =
    !ordersAllowed && !jobWorkAllowed && !packingAllowed && !challansAllowed;
  // A search that matches nothing replaces the board or list, so the person
  // never reads an empty column grid beside a second message saying so.
  const noMatches = searching && filtered.length === 0;
  const showCount = !loading && totalCount !== undefined;

  return (
    <section
      className="register-section process-overview"
      data-view={view}
      aria-labelledby={headingId}
    >
      <div className="register-tools">
        <RegisterHeading
          id={headingId}
          title="Needs action"
          count={showCount ? totalCount : undefined}
          countLabel="records need action"
          // Holds the count pill's slot with a same-height placeholder while
          // the overview loads, so the heading never jumps when it resolves.
          loading={loading}
        />
        {/* A role that reads none of the four sources gets no search box and
         * no scope note, so Home never offers a control that cannot find anything. */}
        {!noneAllowed && !phone && (
          <div className="register-toolbar process-toolbar">
            <InputGroup className="register-search" role="search">
              <InputGroupAddon align="inline-start">
                <Search aria-hidden />
              </InputGroupAddon>
              <InputGroupInput
                type="search"
                aria-label="Search process overview"
                placeholder="Search overview"
                value={search}
                onChange={(event) => onSearch(event.target.value)}
                autoComplete="off"
                spellCheck={false}
              />
              {search.length > 0 && (
                <InputGroupButton
                  size="icon-sm"
                  shape="circle"
                  className="ui-search-clear"
                  aria-label="Clear search"
                  onClick={() => onSearch("")}
                >
                  <X aria-hidden />
                </InputGroupButton>
              )}
            </InputGroup>
            <RegisterViewControl value={view} onChange={onView} />
          </div>
        )}
      </div>
      {!noneAllowed && (
        <div className="register-note" role="note">
          <Info aria-hidden />
          <div className="process-note-line">
            {/* The last word and its trigger wrap as one unit, with a real
                non-breaking space between them and no JSX text in between. */}
            <span>Only records that still need action appear </span>
            <span className="process-why-unit">
              {[
                "here.\u00A0",
                <Popover key="why">
                  <PopoverTrigger
                    render={
                      // An inline link: its ::after keeps the touch target, so the
                      // global coarse-pointer height must not push the line down.
                      <button
                        type="button"
                        className="process-why-trigger"
                        data-variant="link"
                      >
                        Why?
                      </button>
                    }
                  />
                  <PopoverContent
                    align="start"
                    collisionPadding={12}
                    className="process-why-popover"
                  >
                    <PopoverTitle>What appears here</PopoverTitle>
                    <p>
                      Open and in-progress orders, sends still out with a job
                      worker, packing with a free box, and recent challans.
                      Finished records stay in their registers under See all.
                    </p>
                    <p className="mt-2" role="status">
                      Counts include all matching active records
                      {moreActive ? "; more items load as you scroll" : ""}.
                      Quantities refer to each source, not a combined stock
                      total.
                    </p>
                  </PopoverContent>
                </Popover>,
              ]}
            </span>
          </div>
        </div>
      )}
      {/* On phone the section strip sits above the card, never inside
       * it, and only where the card would list records. */}
      {phone &&
        columns.length > 0 &&
        !noneAllowed &&
        !noMatches &&
        !(emptyTotal && !searching && anyReady) && (
          <RegisterSectionChips
            label="Overview sections"
            sections={sections}
            value={section}
            onChange={setSection}
            allCount={totalCount}
          />
        )}
      {(columns.length > 0 || noMatches || noneAllowed) && (
        <RegisterCard>
          {noneAllowed ? (
            <Empty className="register-empty">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <LockKeyhole aria-hidden />
                </EmptyMedia>
                <EmptyTitle>Nothing to show with your access</EmptyTitle>
                <EmptyDescription>
                  Orders, job work, packing and challans are not part of your
                  work role. Ask the owner for access.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : noMatches ? (
            <RegisterNoMatches
              description={REGISTER_NO_MATCH_SEARCH}
              onClear={() => onSearch("")}
            />
          ) : (
            <RegisterViewPanel view={phone ? "list" : view}>
              {!phone && view === "board" ? (
                <RegisterBoard
                  label="Company process board"
                  columns={columns}
                  records={filtered}
                  counts={counts}
                  columnFor={column}
                  recordName={recordName}
                  actionsFor={actionsFor}
                  dragMovesFor={dragMoves}
                  renderCard={boardCard}
                />
              ) : listLoading ? (
                <DelayedSkeleton>
                  <RegisterRowsSkeleton
                    kind="overview"
                    view="list"
                    label="Loading process records…"
                  />
                </DelayedSkeleton>
              ) : emptyTotal && !searching && anyReady ? (
                <Empty className="register-empty">
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <CircleCheck aria-hidden />
                    </EmptyMedia>
                    <EmptyTitle>All caught up</EmptyTitle>
                    <EmptyDescription>
                      No pending orders, job work, packing or challans right
                      now.
                    </EmptyDescription>
                  </EmptyHeader>
                </Empty>
              ) : phone ? (
                sectionRows.length === 0 ? (
                  <Empty className="register-empty">
                    <EmptyHeader>
                      <EmptyTitle>Nothing in this section</EmptyTitle>
                      <EmptyDescription>
                        Pick All or another section to see more records.
                      </EmptyDescription>
                    </EmptyHeader>
                  </Empty>
                ) : (
                  <ProcessOverviewCardList
                    rows={sectionRows}
                    windowKey={`${criteriaKey}:${section}`}
                    revealStart={revealStart}
                    factsFor={factsFor}
                    actionsFor={actionsFor}
                    recordName={recordName}
                  />
                )
              ) : (
                <ProcessOverviewTableList
                  rows={filtered}
                  windowKey={criteriaKey}
                  revealStart={revealStart}
                  scrollFooter={scrollFooter}
                  factsFor={factsFor}
                  actionsFor={actionsFor}
                  recordName={recordName}
                />
              )}
            </RegisterViewPanel>
          )}
          {columns.length > 0 &&
            !noMatches &&
            (view !== "list" || phone) &&
            scrollFooter}
        </RegisterCard>
      )}
    </section>
  );
}
