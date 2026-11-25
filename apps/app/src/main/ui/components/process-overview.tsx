import { useCallback, useMemo, useRef } from "react";
import { Link } from "react-router-dom";
import {
  ArrowDownToLine,
  ArrowRightLeft,
  ArrowUpFromLine,
  ClipboardCheck,
  Info,
  Link2,
  Scale,
  Search,
  X,
} from "lucide-react";
import {
  fmtDay,
  fmtKg,
  formatOrderNumber,
  type OrderRecord,
  type JobSend,
  type MasterRecord,
  type RawEntry,
  type RawStockRegister,
  type WorkerArrivalPage,
  type WorkerSendBalanceRecord,
} from "@kataria-syntex/shared";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { QueryMore } from "./query-more";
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
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "./ui/empty";
import "./process-overview.css";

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
    seeAllTo: "/send-to-job-worker",
    seeAllLabel: "See all job work",
  },
  {
    id: "returns",
    label: "Returns",
    seeAllTo: "/receive-from-job-worker",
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
    const first = order.lines[0];
    const line = first
      ? `${first.denier}${first.colorName ? ` · ${first.colorName}` : " · Undyed"}${first.targetKg !== null ? ` · Target ~${fmtKg(first.targetKg)} kg` : ""}${first.targetCones !== null ? ` · Target ${first.targetCones} cones` : ""}`
      : "No items";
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
    const statusTone: BadgeTone =
      order.status === "in_progress"
        ? "warning"
        : order.status === "completed"
          ? "success"
          : order.status === "cancelled"
            ? "secondary"
            : "default";
    return {
      name: order.partyName,
      sourceId: formatOrderNumber(order.number),
      source: `${formatOrderNumber(order.number)} · ${fmtDay(order.date)}${order.dueDate ? ` · Due ${fmtDay(order.dueDate)}` : ""}`,
      quantity:
        order.lines.length > 1 ? `${order.lines.length} items · ${line}` : line,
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
          label: `${statuses[order.status]}${order.lines.length > 1 ? ` · ${completed}/${order.lines.length} completed` : ""}`,
          tone: statusTone,
          status: order.status,
        },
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
    return {
      name: entry.lotNo
        ? `Lot ${entry.lotNo}`
        : (entry.supplierName ?? "Receipt"),
      source: `Receipt · ${entry.supplierName ?? "No sender recorded"} · ${fmtDay(entry.date)}`,
      quantity: !stock
        ? "Stock unavailable"
        : stock.requiresCheck
          ? "Check stock before moving"
          : stock.availableKg === null
            ? "Available: Unknown"
            : `Available: ${fmtKg(stock.availableKg)} kg`,
      quantityKg: hasKg ? `${fmtKg(stock.availableKg ?? 0)} kg` : undefined,
      quantitySub: hasKg ? "Available" : undefined,
      detail: `${entry.ownerName}${entry.denier ? ` · ${entry.denier}` : ""}`,
      chips: [
        !stock
          ? { label: "Stock summary unavailable", tone: "secondary" }
          : stock.requiresCheck
            ? {
                label: "Physical stock check needed",
                tone: "destructive",
              }
            : stock.differenceKg !== null && stock.differenceKg !== 0
              ? {
                  label: `Stock difference: ${stock.differenceKg > 0 ? "+" : ""}${fmtKg(stock.differenceKg)} kg`,
                  tone: "warning",
                }
              : { label: "At factory", tone: "default" },
      ],
      link: `/raw-material?entry=${encodeURIComponent(entry.id)}`,
      extra: [entry.challanNo, entry.notes],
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
          label: !balance
            ? "Worker balance unavailable"
            : "Worker responsibility open",
          tone: !balance ? "secondary" : "default",
        },
      ],
      link: `/send-to-job-worker?task=detail:${encodeURIComponent(send.id)}`,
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
            label: `${arrival.uncheckedPortionCount} ${arrival.uncheckedPortionCount === 1 ? "portion" : "portions"} awaiting QC`,
            tone: "warning" as const,
          },
        ]
      : []),
    ...(arrival.failedPortionCount
      ? [
          {
            label: `${arrival.failedPortionCount} failed ${arrival.failedPortionCount === 1 ? "portion" : "portions"}`,
            tone: "destructive" as const,
          },
        ]
      : []),
    ...(arrival.pendingRecoveryPortionCount
      ? [
          {
            label: `${arrival.pendingRecoveryPortionCount} recovered ${arrival.pendingRecoveryPortionCount === 1 ? "portion" : "portions"} awaiting allocation`,
            tone: "default" as const,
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
    link: `/receive-from-job-worker?task=detail:${encodeURIComponent(arrival.id)}`,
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
  rawAllowed,
  jobAllowed,
  rawReady,
  rawLoading = false,
  jobLoading = false,
  arrivalLoading = false,
  canCheck,
  canSend,
  canReceive,
  search,
  onSearch,
  view,
  onView,
  onTask,
  moreActive,
  moreLoading,
  loadMore,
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
  rawAllowed: boolean;
  jobAllowed: boolean;
  rawReady: boolean;
  rawLoading?: boolean;
  jobLoading?: boolean;
  arrivalLoading?: boolean;
  canCheck: boolean;
  canSend: boolean;
  canReceive: boolean;
  search: string;
  onSearch: (value: string) => void;
  view: "list" | "board";
  onView: (value: "list" | "board") => void;
  onTask: (task: OverviewTask) => void;
  moreActive: boolean;
  moreLoading: boolean;
  loadMore: () => Promise<void>;
  loading?: boolean;
}) {
  const phone = useFormFactor();
  const workerNames = useMemo(() => {
    const names = new Map<string, string>();
    for (const master of masters) {
      if (!names.has(master.id)) names.set(master.id, master.name);
    }
    for (const send of sends) {
      if (!names.has(send.workerId)) names.set(send.workerId, send.workerName);
    }
    return names;
  }, [masters, sends]);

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
          worker: workerNames.get(arrival.workerId) ?? "Worker unavailable",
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

  const term = search.trim().toLocaleLowerCase();
  const searching = term.length > 0;
  const searchKeys = useMemo(() => {
    if (!searching) return null;
    return rows.map((row) => {
      const item = facts(row, today);
      const columnId = column(row);
      return [
        columnId,
        COLUMN_LABELS.get(columnId),
        row.id,
        item.name,
        item.source,
        item.quantity,
        item.detail,
        item.status,
        ...item.extra,
      ]
        .join(" ")
        .toLocaleLowerCase();
    });
  }, [rows, searching, today]);

  const filtered = useMemo(() => {
    if (!searchKeys) return rows;
    return rows.filter((_, index) => searchKeys[index].includes(term));
  }, [rows, term, searchKeys]);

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

  const sentinel = useRef<HTMLDivElement>(null);
  const table = useRegisterWindow(filtered, sentinel, 110, {
    enabled: view === "list" && !phone,
  });
  const cards = useRegisterWindow(filtered, sentinel, 190, {
    enabled: view === "list" && phone,
  });
  const tableItems = table.getVirtualItems();
  const tableBottom = table.getTotalSize() - (tableItems.at(-1)?.end ?? 0);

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
            onSelect: () => onTask({ kind: "order_status", id: row.order.id }),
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
    [recordName, canManageOrders, canCheck, canSend, canReceive, onTask],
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
        detail: item.detail || undefined,
        status: <StatusBadges chips={item.chips} />,
      };
    },
    [factsFor],
  );

  const scrollFooter = (
    <>
      <div ref={sentinel} aria-hidden />
      <QueryMore
        active={moreActive}
        loading={moreLoading}
        load={loadMore}
        loadingLabel="orders and arrivals"
      />
    </>
  );

  const listLoading = loading && rows.length === 0;
  const anyReady = ordersReady || rawReady || !loading;

  return (
    <section className="register-section process-overview">
      <div className="register-toolbar process-toolbar">
        <InputGroup className="register-search" role="search">
          <InputGroupAddon align="inline-start">
            <Search aria-hidden className="size-4" />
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
              aria-label="Clear search"
              onClick={() => onSearch("")}
            >
              <X className="size-4" aria-hidden />
            </InputGroupButton>
          )}
        </InputGroup>
        <RegisterViewControl value={view} onChange={onView} />
      </div>
      <div className="register-note" role="note">
        <Info aria-hidden />
        <div className="process-note-line">
          <span>
            Showing items needing action
            {rawReady && raw?.entries.length === 0 ? " · No receipts yet" : ""}.
          </span>
          <Popover>
            <PopoverTrigger
              render={
                <button type="button" className="process-why-trigger">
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
                and dispatch are not recorded yet, and orders do not reserve or
                deduct stock yet.
              </p>
              <p className="mt-2" role="status">
                Counts show loaded records
                {moreActive
                  ? "; more orders or arrivals load as you scroll"
                  : ""}
                . Quantities refer to each source, not a combined stock total.
              </p>
            </PopoverContent>
          </Popover>
        </div>
      </div>
      <RegisterCard>
        {columns.length > 0 && (
          <RegisterViewPanel view={view}>
            {view === "board" ? (
              <RegisterBoard
                label="Company process board"
                columns={columns}
                records={filtered}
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
            ) : filtered.length === 0 && !searching && anyReady ? (
              <Empty className="m-3 border-0 md:m-4">
                <EmptyHeader>
                  <EmptyTitle>All caught up</EmptyTitle>
                  <EmptyDescription>
                    No open orders, factory stock, open job work or unmatched
                    returns right now.
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : phone ? (
              <div
                className="process-list register-virtual-list"
                style={{ height: cards.getTotalSize() }}
                role="region"
                aria-label="Company process list"
              >
                {cards.getVirtualItems().map((item) => {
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
                          <Link className="record-link" to={itemFacts.link}>
                            {itemFacts.name}
                          </Link>
                          <p className="register-record-secondary">
                            {itemFacts.source}
                          </p>
                        </div>
                        <div className="register-record-identity">
                          <p className="register-record-quantity">
                            {itemFacts.quantity}
                          </p>
                          {itemFacts.detail && <p>{itemFacts.detail}</p>}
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
            ) : (
              <RegisterTable
                label="Company process list"
                criteriaKey={search}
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
                            ref={table.measureElement}
                          >
                            <td>
                              <Link className="record-link" to={itemFacts.link}>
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
                            <td className="register-col-actions">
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
                    <RegisterVirtualSpacer height={tableBottom} colSpan={4} />
                  </tbody>
                </table>
              </RegisterTable>
            )}
          </RegisterViewPanel>
        )}
        {search && filtered.length === 0 && rows.length > 0 && (
          <Empty className="m-3 border-0 md:m-4">
            <EmptyHeader>
              <EmptyTitle>No matching loaded records</EmptyTitle>
            </EmptyHeader>
          </Empty>
        )}
        {(view !== "list" || phone || columns.length === 0) && scrollFooter}
      </RegisterCard>
    </section>
  );
}
