import {
  useCallback,
  useId,
  useMemo,
  type ReactNode,
  type RefObject,
} from "react";
import { Link } from "react-router-dom";
import type { VirtualItem } from "@tanstack/react-virtual";
import {
  ArrowDownToLine,
  ArrowRightLeft,
  ArrowUpFromLine,
  CircleCheck,
  ClipboardCheck,
  Info,
  Link2,
  LockKeyhole,
  Scale,
  Search,
  X,
} from "lucide-react";
import { fmtDay, fmtKg } from "@kataria-syntex/shared/format";
import { formatOrderNumber } from "@kataria-syntex/shared/orders-core";
import type { OrderRecord } from "@kataria-syntex/shared/orders";
import type { JobSend } from "@kataria-syntex/shared/job-work";
import type { MasterRecord } from "@kataria-syntex/shared/masters";
import type { RawEntry } from "@kataria-syntex/shared/business";
import type { RawStockRegister } from "@kataria-syntex/shared/raw-stock-operation";
import type { WorkerArrivalPage } from "@kataria-syntex/shared/worker-arrival";
import type { WorkerSendBalanceRecord } from "@kataria-syntex/shared/worker-send-balance";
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
import { Badge } from "./ui/badge";
import { todayIso } from "./ui/date-field";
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
import { arrivalMatchingLabel } from "./worker-arrival-details";
import type { OverviewTask } from "./process-overview-task";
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

type Arrival = WorkerArrivalPage["arrivals"][number];
type RecordRow =
  | { id: string; kind: "order"; order: OrderRecord }
  | {
      id: string;
      kind: "raw";
      entry: RawEntry;
      stock: RawStockRegister["stock"][string] | undefined;
    }
  | {
      id: string;
      kind: "send";
      send: JobSend;
      balance: WorkerSendBalanceRecord | undefined;
    }
  | { id: string; kind: "arrival"; arrival: Arrival; worker: string };

/** Stands in for a window that is not on screen, so nothing computes rows for
    the presentation the person is not looking at. */
const NO_WINDOW_ROWS: readonly VirtualItem[] = [];

const COLUMNS = [
  {
    id: "orders",
    label: "Orders",
    seeAllTo: "/orders",
    seeAllLabel: "See all orders",
  },
  {
    id: "stock",
    label: "Factory stock",
    seeAllTo: "/raw-material",
    seeAllLabel: "See all factory stock",
  },
  {
    id: "job",
    label: "Job work",
    seeAllTo: "/job-work",
    seeAllLabel: "See all job work",
  },
  {
    id: "returns",
    label: "Returns",
    seeAllTo: "/job-work/received",
    seeAllLabel: "See all returns",
  },
] as const;

const COLUMN_LABELS = new Map(COLUMNS.map(({ id, label }) => [id, label]));

function column(row: RecordRow) {
  return row.kind === "order"
    ? "orders"
    : row.kind === "raw"
      ? "stock"
      : row.kind === "send"
        ? "job"
        : "returns";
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
      detail: [
        order.orderType === "own_yarn"
          ? "Our yarn"
          : order.orderType === "party_yarn"
            ? "Party's yarn"
            : null,
        order.partyReference,
      ]
        .filter(Boolean)
        .join(" · "),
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
        order.partyReference,
        order.notes,
        ...order.lines.flatMap((item) => [
          item.denier,
          item.colorName,
          item.colorCode,
          item.notes,
        ]),
      ],
    };
  }
  if (row.kind === "raw") {
    const { entry, stock } = row;
    const hasKg =
      stock !== undefined && !stock.requiresCheck && stock.availableKg !== null;
    const titleFallback =
      entry.entryKind === "opening_stock"
        ? "Opening stock"
        : (entry.supplierName ?? "Receipt");
    const sourceLabel =
      entry.entryKind === "opening_stock"
        ? `Opening stock · ${fmtDay(entry.date)}`
        : `Receipt · ${entry.supplierName ?? "No sender recorded"} · ${fmtDay(entry.date)}`;
    return {
      name: entry.lotNo ? `Lot ${entry.lotNo}` : titleFallback,
      source: sourceLabel,
      quantity: !stock
        ? "Stock unavailable"
        : stock.requiresCheck
          ? "Check stock before moving"
          : stock.availableKg === null
            ? "Available: Unknown"
            : `Available: ${fmtKg(stock.availableKg)} kg`,
      quantityKg: hasKg ? `${fmtKg(stock.availableKg ?? 0)} kg` : undefined,
      quantitySub: hasKg ? "Available" : undefined,
      detail: [
        entry.ownerName,
        entry.denier,
        stock?.requiresCheck
          ? "Physical check"
          : stock && stock.differenceKg !== null && stock.differenceKg !== 0
            ? `${stock.differenceKg > 0 ? "+" : ""}${fmtKg(stock.differenceKg)} kg difference`
            : null,
      ]
        .filter(Boolean)
        .join(" · "),
      chips: [
        ...(entry.entryKind === "opening_stock"
          ? [{ label: "Opening stock", tone: "secondary" as const }]
          : []),
        ...(entry.creditNoteWithStock
          ? [{ label: "Credit note", tone: "secondary" as const }]
          : []),
        !stock
          ? { label: "Stock unknown", tone: "secondary" }
          : stock.requiresCheck
            ? {
                label: "Check needed",
                tone: "destructive",
              }
            : stock.differenceKg !== null && stock.differenceKg !== 0
              ? {
                  label: "Stock difference",
                  tone: "warning",
                }
              : { label: "At factory", tone: "default" },
      ],
      link: `/raw-material?entry=${encodeURIComponent(entry.id)}`,
      extra: [entry.doNo, entry.challanNo, entry.invoiceNo, entry.notes],
    };
  }
  if (row.kind === "send") {
    const { send, balance } = row;
    const hasKg =
      balance !== undefined && balance.quantities.pendingKg !== null;
    return {
      name: send.workerName,
      sourceId: send.number,
      source: `Send ${send.number} · ${fmtDay(send.date)}`,
      quantity: !balance
        ? "Pending weight unavailable"
        : balance.quantities.pendingKg === null
          ? "Pending weight: Unknown"
          : `Pending: ${fmtKg(balance.quantities.pendingKg)} kg`,
      quantityKg: hasKg
        ? `${fmtKg(balance.quantities.pendingKg ?? 0)} kg`
        : undefined,
      quantitySub: hasKg ? "Pending" : undefined,
      detail: `${fmtKg(send.netKg)} kg sent · ${send.lotNo ? `Lot ${send.lotNo}` : "No lot"} · ${send.ownerName}`,
      chips: [
        {
          label: !balance ? "Balance unknown" : "With worker",
          tone: !balance ? "secondary" : "default",
        },
      ],
      link: `/job-work?task=detail:${encodeURIComponent(send.id)}`,
      extra: [send.denier, send.remarks],
    };
  }
  const { arrival, worker } = row;
  const chips: Chip[] = [
    {
      label: arrivalMatchingLabel(arrival.matchingStatus),
      tone: arrival.matchingStatus === "needs_matching" ? "warning" : "default",
    },
    ...(arrival.uncheckedPortionCount > 0
      ? [
          {
            label: `${arrival.uncheckedPortionCount} awaiting QC`,
            tone: "warning" as const,
          },
        ]
      : []),
    ...(arrival.failedPortionCount
      ? [
          {
            label: `${arrival.failedPortionCount} failed`,
            tone: "destructive" as const,
          },
        ]
      : []),
  ];
  return {
    name: worker,
    source: `Arrival · ${arrival.challanNo ?? "No challan"} · ${fmtDay(arrival.date)}`,
    quantity:
      arrival.netKg === null
        ? "Arrived weight: Unknown"
        : `Arrived: ${fmtKg(arrival.netKg)} kg`,
    quantityKg:
      arrival.netKg !== null ? `${fmtKg(arrival.netKg)} kg` : undefined,
    quantitySub: arrival.netKg !== null ? "Arrived" : undefined,
    detail: `${arrival.portionCount} ${arrival.portionCount === 1 ? "portion" : "portions"} recorded`,
    chips,
    link: `/job-work/received?task=detail:${encodeURIComponent(arrival.id)}`,
    extra: [arrival.notes],
  };
}

function StatusBadges({ chips }: { chips: readonly Chip[] }) {
  return (
    <div className="register-badges">
      {chips.map((chip) => (
        <Badge
          key={chip.label}
          variant={chip.tone}
          className="status-badge"
          data-status={chip.status}
          title={chip.label}
        >
          {chip.label}
        </Badge>
      ))}
    </div>
  );
}

export function ProcessOverview({
  orders,
  ordersAllowed,
  ordersReady,
  ordersLoading = false,
  canManageOrders,
  raw,
  sends,
  balances,
  arrivals,
  masters,
  workerNames: providedWorkerNames,
  rawAllowed,
  jobAllowed,
  rawReady,
  rawHasReceipts,
  counts,
  totalCount,
  rawLoading = false,
  jobLoading = false,
  arrivalLoading = false,
  canCheck,
  canSend,
  canReceive,
  search,
  criteriaKey = search,
  onSearch,
  view,
  onView,
  onTask,
  onOrderStatus,
  moreActive,
  sentinelRef,
  revealStart,
  revealEnd,
  loading = false,
}: {
  orders: OrderRecord[];
  ordersAllowed: boolean;
  ordersReady: boolean;
  ordersLoading?: boolean;
  canManageOrders: boolean;
  raw: RawStockRegister | null;
  sends: JobSend[];
  balances: Record<string, WorkerSendBalanceRecord>;
  arrivals: Arrival[];
  masters: MasterRecord[];
  workerNames?: Record<string, string>;
  rawAllowed: boolean;
  jobAllowed: boolean;
  rawReady: boolean;
  rawHasReceipts?: boolean;
  counts?: Partial<Record<"orders" | "stock" | "job" | "returns", number>>;
  totalCount?: number;
  rawLoading?: boolean;
  jobLoading?: boolean;
  arrivalLoading?: boolean;
  canCheck: boolean;
  canSend: boolean;
  canReceive: boolean;
  search: string;
  criteriaKey?: string;
  onSearch: (value: string) => void;
  view: "list" | "board";
  onView: (value: "list" | "board") => void;
  onTask: (task: OverviewTask) => void;
  /** Order status changes stay in a floating sheet over the board or list. */
  onOrderStatus: (order: OrderRecord) => void;
  moreActive: boolean;
  sentinelRef: RefObject<HTMLDivElement | null>;
  revealStart?: ReactNode;
  revealEnd?: ReactNode;
  loading?: boolean;
}) {
  const phone = useFormFactor();
  const headingId = useId();
  const workerNames = useMemo(() => {
    const names = new Map<string, string>(
      Object.entries(providedWorkerNames ?? {}),
    );
    for (const master of masters) {
      if (!names.has(master.id)) names.set(master.id, master.name);
    }
    for (const send of sends) {
      if (!names.has(send.workerId)) names.set(send.workerId, send.workerName);
    }
    return names;
  }, [providedWorkerNames, masters, sends]);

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
      ...(raw?.entries ?? [])
        .filter((entry) => {
          const stock = raw?.stock[entry.id];
          if (!stock) return true;
          if (stock.requiresCheck) return true;
          return (
            !stock.allMaterialMoved &&
            (stock.availableKg === null || stock.availableKg > 0)
          );
        })
        .map((entry) => ({
          id: `raw:${entry.id}`,
          kind: "raw" as const,
          entry,
          stock: raw?.stock[entry.id],
        })),
      ...sends
        .filter((send) => {
          const balance = balances[send.id];
          return !balance || balance.quantities.closed === false;
        })
        .map((send) => ({
          id: `send:${send.id}`,
          kind: "send" as const,
          send,
          balance: balances[send.id],
        })),
      ...arrivals
        .filter((arrival) => arrival.matchingStatus !== "matched")
        .map((arrival) => ({
          id: `arrival:${arrival.id}`,
          kind: "arrival" as const,
          arrival,
          worker:
            arrival.workerName ??
            workerNames.get(arrival.workerId) ??
            "Worker unavailable",
        })),
    ],
    [orders, raw, sends, balances, arrivals, workerNames],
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

  // Draw every permitted column from the first frame while loading or ready,
  // hiding a source whose load errored so it never displays a false zero.
  const columns = useMemo<BoardColumnDef[]>(
    () =>
      COLUMNS.filter((item) =>
        item.id === "orders"
          ? ordersAllowed && (ordersReady || ordersLoading)
          : item.id === "stock"
            ? rawAllowed && (rawReady || rawLoading)
            : jobAllowed,
      ).map((item) => ({
        ...item,
        loading:
          item.id === "orders"
            ? ordersLoading
            : item.id === "stock"
              ? rawLoading
              : item.id === "job"
                ? jobLoading
                : arrivalLoading,
      })),
    [
      ordersAllowed,
      ordersReady,
      ordersLoading,
      rawAllowed,
      rawReady,
      rawLoading,
      jobAllowed,
      jobLoading,
      arrivalLoading,
    ],
  );

  const table = useRegisterWindow(filtered, sentinelRef, 110, {
    enabled: view === "list" && !phone,
    windowKey: criteriaKey,
  });
  const cards = useRegisterWindow(filtered, sentinelRef, 190, {
    enabled: view === "list" && phone,
    windowKey: criteriaKey,
  });
  // Only the presentation on screen computes its window; the other one stays
  // cold until it is shown.
  const tableActive = view === "list" && !phone;
  const cardsActive = view === "list" && phone;
  const tableItems = tableActive ? table.getVirtualItems() : NO_WINDOW_ROWS;
  const tableBottom = tableActive
    ? table.getTotalSize() - (tableItems.at(-1)?.end ?? 0)
    : 0;
  const cardItems = cardsActive ? cards.getVirtualItems() : NO_WINDOW_ROWS;
  const cardsHeight = cardsActive ? cards.getTotalSize() : 0;

  const recordName = useCallback(
    (row: RecordRow) => {
      const item = factsFor(row);
      return `${item.name} · ${item.source}`;
    },
    [factsFor],
  );

  const actionsFor = useCallback(
    (row: RecordRow): RegisterAction[] => {
      const name = recordName(row);
      if (row.kind === "order" && canManageOrders)
        return [
          {
            label: "Change status",
            name: `Change status for ${name}`,
            icon: ArrowRightLeft,
            onSelect: () => onOrderStatus(row.order),
          },
        ];
      if (row.kind === "raw" && row.stock?.requiresCheck && canCheck)
        return [
          {
            label: "Check stock",
            name: `Check stock for ${name}`,
            icon: Scale,
            onSelect: () => onTask({ kind: "check", id: row.entry.id }),
          },
        ];
      if (
        row.kind === "raw" &&
        row.stock &&
        !row.stock.requiresCheck &&
        !row.stock.allMaterialMoved &&
        row.stock.availableKg !== 0 &&
        canSend
      )
        return [
          {
            label: "Send",
            name: `Send ${name}`,
            icon: ArrowUpFromLine,
            onSelect: () => onTask({ kind: "send", id: row.entry.id }),
          },
        ];
      if (
        row.kind === "send" &&
        row.balance?.quantities.closed === false &&
        canReceive
      ) {
        const actions: RegisterAction[] = [
          {
            label: "Receive",
            name: `Receive yarn for ${name}`,
            icon: ArrowDownToLine,
            onSelect: () => onTask({ kind: "receive", id: row.send.id }),
          },
        ];
        if (row.balance.revision > 0)
          actions.push({
            label: "Review",
            name: `Review completion for ${name}`,
            icon: ClipboardCheck,
            onSelect: () => onTask({ kind: "review", id: row.send.id }),
          });
        return actions;
      }
      if (
        row.kind === "arrival" &&
        row.arrival.matchingStatus !== "matched" &&
        canReceive
      )
        return [
          {
            label: "Match",
            name: `Match arrival ${name}`,
            icon: Link2,
            onSelect: () => onTask({ kind: "match", id: row.arrival.id }),
          },
        ];
      return [];
    },
    [
      recordName,
      canManageOrders,
      canCheck,
      canSend,
      canReceive,
      onTask,
      onOrderStatus,
    ],
  );

  const dragMoves = useCallback(
    (row: RecordRow): RegisterMove[] => {
      if (
        row.kind === "raw" &&
        row.stock &&
        !row.stock.requiresCheck &&
        !row.stock.allMaterialMoved &&
        row.stock.availableKg !== 0 &&
        canSend
      )
        return [
          {
            targetId: "job",
            label: "Send to job worker",
            onMove: () => onTask({ kind: "send", id: row.entry.id }),
          },
        ];
      if (
        row.kind === "send" &&
        row.balance?.quantities.closed === false &&
        canReceive
      )
        return [
          {
            targetId: "returns",
            label: "Receive yarn",
            onMove: () => onTask({ kind: "receive", id: row.send.id }),
          },
        ];
      return [];
    },
    [canSend, canReceive, onTask],
  );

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
  const anyReady = ordersReady || rawReady || !loading;
  const emptyTotal =
    totalCount === undefined ? rows.length === 0 : totalCount === 0;
  // A work role can cover none of the four sources, so Home says so once
  // instead of showing an empty border with nothing to search or read.
  const noneAllowed = !ordersAllowed && !rawAllowed && !jobAllowed;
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
        {/* A role that reads none of the four sources gets no search box and no
         * scope note, so Home never offers a control that cannot find anything. */}
        {!noneAllowed && (
          <div className="register-toolbar process-toolbar">
            {!phone && (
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
            )}
            <RegisterViewControl value={view} onChange={onView} />
          </div>
        )}
      </div>
      {!noneAllowed && (
        <div className="register-note" role="note">
          <Info aria-hidden />
          <div className="process-note-line">
            <span>
              Only records that still need action appear here
              {rawReady && !(rawHasReceipts ?? (raw?.entries.length ?? 0) > 0)
                ? " · No receipts yet"
                : ""}
              .
            </span>
            <Popover>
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
                  Finished records stay in their registers under See all. Sales
                  and dispatch are not recorded yet, and orders do not reserve
                  or deduct stock yet.
                </p>
                <p className="mt-2" role="status">
                  Counts include all matching active records
                  {moreActive ? "; more items load as you scroll" : ""}.
                  Quantities refer to each source, not a combined stock total.
                </p>
              </PopoverContent>
            </Popover>
          </div>
        </div>
      )}
      {(columns.length > 0 || noMatches || noneAllowed) && (
        <RegisterCard>
          {noneAllowed ? (
            <Empty className="m-3 border-0 md:m-4">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <LockKeyhole aria-hidden />
                </EmptyMedia>
                <EmptyTitle>Nothing to show with your access</EmptyTitle>
                <EmptyDescription>
                  Orders, receipts, job work and returns are not part of your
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
            <RegisterViewPanel view={view}>
              {view === "board" ? (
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
                    label="Loading process records"
                  />
                </DelayedSkeleton>
              ) : emptyTotal && !searching && anyReady ? (
                <Empty className="m-3 border-0 md:m-4">
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <CircleCheck aria-hidden />
                    </EmptyMedia>
                    <EmptyTitle>All caught up</EmptyTitle>
                    <EmptyDescription>
                      No open orders, factory stock, open job work or unmatched
                      returns right now.
                    </EmptyDescription>
                  </EmptyHeader>
                </Empty>
              ) : phone ? (
                <>
                  {revealStart}
                  <div
                    className="process-list register-virtual-list"
                    style={{ height: cardsHeight }}
                    role="region"
                    aria-label="Company process list"
                  >
                    {cardItems.map((item) => {
                      const row = filtered[item.index];
                      const itemFacts = factsFor(row);
                      const rowActions = actionsFor(row);
                      return (
                        <article
                          className="receipt-card"
                          key={row.id}
                          data-index={item.index}
                          data-last={
                            item.index === filtered.length - 1 ? "" : undefined
                          }
                          ref={cards.measureElement}
                          style={{ transform: `translateY(${item.start}px)` }}
                        >
                          <div className="register-record">
                            <div className="register-record-identity">
                              <div className="receipt-identity">
                                <Link
                                  className="record-link"
                                  to={itemFacts.link}
                                >
                                  {itemFacts.name}
                                </Link>
                              </div>
                              <p className="register-record-secondary">
                                {itemFacts.source}
                              </p>
                            </div>
                            <div className="register-record-identity">
                              {/* A summary line such as an order's targets is
                               * the card's second level, so only a recorded kg
                               * figure takes the full-strength quantity line. */}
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
                                <p className="register-record-secondary">
                                  {itemFacts.detail}
                                </p>
                              )}
                            </div>
                          </div>
                          <RegisterCardActions
                            status={<StatusBadges chips={itemFacts.chips} />}
                          >
                            <RegisterActions
                              record={recordName(row)}
                              actions={rowActions}
                              layout="card"
                            />
                          </RegisterCardActions>
                        </article>
                      );
                    })}
                  </div>
                </>
              ) : (
                <>
                  {revealStart}
                  <RegisterTable
                    label="Company process list"
                    criteriaKey={criteriaKey}
                    footer={scrollFooter}
                  >
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th scope="col">Source / record</th>
                          <th scope="col">Quantity</th>
                          <th scope="col">Stage / status</th>
                          <th
                            scope="col"
                            className="register-col-actions text-right"
                          >
                            Actions
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        <RegisterWindowRows
                          items={tableItems}
                          colSpan={4}
                          renderRow={(item) => {
                            const row = filtered[item.index];
                            const itemFacts = factsFor(row);
                            const isKg = itemFacts.quantityKg !== undefined;
                            return (
                              <tr
                                key={row.id}
                                data-index={item.index}
                                data-opens-record=""
                                ref={table.measureElement}
                              >
                                <td>
                                  <Link
                                    className="record-link"
                                    to={itemFacts.link}
                                  >
                                    {itemFacts.name}
                                  </Link>
                                  <p className="table-secondary">
                                    {itemFacts.source}
                                  </p>
                                  {itemFacts.detail && (
                                    <p className="table-secondary">
                                      {itemFacts.detail}
                                    </p>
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
                                        <p className="table-secondary">
                                          {itemFacts.quantitySub}
                                        </p>
                                      )}
                                    </>
                                  ) : (
                                    itemFacts.quantity
                                  )}
                                </td>
                                <td>
                                  <p className="mb-1 text-foreground">
                                    {COLUMN_LABELS.get(column(row))}
                                  </p>
                                  <StatusBadges chips={itemFacts.chips} />
                                </td>
                                <td
                                  className="register-col-actions"
                                  data-actions=""
                                >
                                  <div className="register-row-actions">
                                    <RegisterActions
                                      record={recordName(row)}
                                      actions={actionsFor(row)}
                                      layout="row"
                                    />
                                  </div>
                                </td>
                              </tr>
                            );
                          }}
                        />
                        <RegisterVirtualSpacer
                          height={tableBottom}
                          colSpan={4}
                        />
                      </tbody>
                    </table>
                  </RegisterTable>
                </>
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
