import { useMemo, useRef } from "react";
import { Link } from "react-router-dom";
import { Info, Search, X } from "lucide-react";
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
  RegisterMoveButton,
  RegisterViewControl,
  type BoardCardContent,
  type RegisterMove,
} from "./register-board";
import { Badge } from "./ui/badge";
import { RegisterCard, RegisterTable } from "./register-card";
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
import "./process-overview.css";
import { Empty, EmptyHeader, EmptyTitle } from "./ui/empty";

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
  { id: "orders", label: "Orders" },
  { id: "stock", label: "Factory stock" },
  { id: "job", label: "Job work" },
  { id: "returns", label: "Returns" },
] as const;

function column(row: RecordRow) {
  return row.kind === "order"
    ? "orders"
    : row.kind === "raw"
      ? "stock"
      : row.kind === "send"
        ? "job"
        : "returns";
}

type Chip = { label: string; tone?: "warning" | "destructive" };
type RecordFacts = {
  name: string;
  source: string;
  quantity: string;
  detail: string;
  chips: Chip[];
  link: string;
  extra: (string | null | undefined)[];
};

function facts(row: RecordRow) {
  const item = recordFacts(row);
  return { ...item, status: item.chips.map((chip) => chip.label).join(" · ") };
}

function recordFacts(row: RecordRow): RecordFacts {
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
    const today = new Date();
    const localDate = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    const overdue =
      order.dueDate &&
      order.dueDate < localDate &&
      (order.status === "open" || order.status === "in_progress");
    return {
      name: order.partyName,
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
      detail: `${entry.ownerName}${entry.denier ? ` · ${entry.denier}` : ""}`,
      chips: [
        !stock
          ? { label: "Stock summary unavailable" }
          : stock.requiresCheck
            ? {
                label: "Physical stock check needed",
                tone: "destructive" as const,
              }
            : stock.allMaterialMoved || stock.availableKg === 0
              ? { label: "No remaining stock recorded" }
              : stock.differenceKg !== null && stock.differenceKg !== 0
                ? {
                    label: `Stock difference: ${stock.differenceKg > 0 ? "+" : ""}${fmtKg(stock.differenceKg)} kg`,
                    tone: "warning" as const,
                  }
                : { label: "At factory" },
      ],
      link: `/raw-material?entry=${encodeURIComponent(entry.id)}`,
      extra: [entry.challanNo, entry.notes],
    };
  }
  if (row.kind === "send") {
    const { send, balance } = row;
    return {
      name: send.workerName,
      source: `Send ${send.number} · ${fmtDay(send.date)}`,
      quantity: !balance
        ? "Pending weight unavailable"
        : balance.quantities.pendingKg === null
          ? "Pending weight: Unknown"
          : `Pending: ${fmtKg(balance.quantities.pendingKg)} kg`,
      detail: `${fmtKg(send.netKg)} kg sent · ${send.lotNo ? `Lot ${send.lotNo}` : "No lot"} · ${send.ownerName}`,
      chips: [
        {
          label: !balance
            ? "Worker balance unavailable"
            : balance.quantities.closed
              ? "Responsibility closed"
              : "Worker responsibility open",
        },
      ],
      link: `/send-to-job-worker?task=detail:${encodeURIComponent(send.id)}`,
      extra: [send.denier, send.remarks],
    };
  }
  const { arrival, worker } = row;
  const holds = [
    arrivalMatchingLabel(arrival.matchingStatus),
    ...(arrival.uncheckedPortionCount > 0
      ? [
          `${arrival.uncheckedPortionCount} ${arrival.uncheckedPortionCount === 1 ? "portion" : "portions"} awaiting QC`,
        ]
      : []),
    ...(arrival.failedPortionCount
      ? [
          `${arrival.failedPortionCount} failed ${arrival.failedPortionCount === 1 ? "portion" : "portions"}`,
        ]
      : []),
    ...(arrival.pendingRecoveryPortionCount
      ? [
          `${arrival.pendingRecoveryPortionCount} recovered ${arrival.pendingRecoveryPortionCount === 1 ? "portion" : "portions"} awaiting allocation`,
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
    detail: `${arrival.portionCount} ${arrival.portionCount === 1 ? "portion" : "portions"} recorded`,
    chips: holds.map((label) => ({ label })),
    link: `/receive-from-job-worker?task=detail:${encodeURIComponent(arrival.id)}`,
    extra: [arrival.notes],
  };
}

function recordName(row: RecordRow) {
  const item = facts(row);
  return `${item.name} · ${item.source}`;
}

export function ProcessOverview({
  orders,
  ordersAllowed,
  ordersReady,
  canManageOrders,
  raw,
  sends,
  balances,
  arrivals,
  masters,
  rawAllowed,
  jobAllowed,
  rawReady,
  jobReady,
  arrivalReady,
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
  canManageOrders: boolean;
  raw: RawStockRegister | null;
  sends: JobSend[];
  balances: Record<string, WorkerSendBalanceRecord>;
  arrivals: Arrival[];
  masters: MasterRecord[];
  rawAllowed: boolean;
  jobAllowed: boolean;
  rawReady: boolean;
  jobReady: boolean;
  arrivalReady: boolean;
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
  const rows = useMemo<RecordRow[]>(
    () => [
      ...orders.map((order) => ({
        id: `order:${order.id}`,
        kind: "order" as const,
        order,
      })),
      ...(raw?.entries ?? []).map((entry) => ({
        id: `raw:${entry.id}`,
        kind: "raw" as const,
        entry,
        stock: raw?.stock[entry.id],
      })),
      ...sends.map((send) => ({
        id: `send:${send.id}`,
        kind: "send" as const,
        send,
        balance: balances[send.id],
      })),
      ...arrivals.map((arrival) => ({
        id: `arrival:${arrival.id}`,
        kind: "arrival" as const,
        arrival,
        worker:
          masters.find((master) => master.id === arrival.workerId)?.name ??
          sends.find((send) => send.workerId === arrival.workerId)
            ?.workerName ??
          "Worker unavailable",
      })),
    ],
    [orders, raw, sends, balances, arrivals, masters],
  );
  const filtered = useMemo(() => {
    const term = search.trim().toLocaleLowerCase();
    if (!term) return rows;
    return rows.filter((row) => {
      const item = facts(row);
      return [
        column(row),
        COLUMNS.find((entry) => entry.id === column(row))?.label,
        row.id,
        item.name,
        item.source,
        item.quantity,
        item.detail,
        item.status,
        ...item.extra,
      ]
        .join(" ")
        .toLocaleLowerCase()
        .includes(term);
    });
  }, [rows, search]);
  const columns = COLUMNS.filter((item) =>
    item.id === "orders"
      ? ordersAllowed && ordersReady
      : item.id === "stock"
        ? rawAllowed && rawReady
        : item.id === "job"
          ? jobAllowed && jobReady
          : jobAllowed && arrivalReady,
  );
  const sentinel = useRef<HTMLDivElement>(null);
  const table = useRegisterWindow(filtered, sentinel, 110);
  const cards = useRegisterWindow(filtered, sentinel, 190);
  const tableItems = table.getVirtualItems();
  const tableBottom = table.getTotalSize() - (tableItems.at(-1)?.end ?? 0);
  const moves = (row: RecordRow): RegisterMove[] => {
    if (row.kind === "order" && canManageOrders)
      return [
        {
          targetId: "orders",
          label: "Update order status",
          onMove: () => onTask({ kind: "order_status", id: row.order.id }),
        },
      ];
    if (row.kind === "raw" && row.stock?.requiresCheck && canCheck)
      return [
        {
          targetId: "stock",
          label: "Check remaining stock",
          onMove: () => onTask({ kind: "check", id: row.entry.id }),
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
          targetId: "job",
          label: "Send to job worker",
          onMove: () => onTask({ kind: "send", id: row.entry.id }),
        },
      ];
    if (
      row.kind === "send" &&
      row.balance?.quantities.closed === false &&
      canReceive
    ) {
      const actions: RegisterMove[] = [
        {
          targetId: "returns",
          label: "Receive yarn",
          onMove: () => onTask({ kind: "receive", id: row.send.id }),
        },
      ];
      if (row.balance.revision > 0)
        actions.push({
          targetId: "job",
          label: "Review completion",
          onMove: () => onTask({ kind: "review", id: row.send.id }),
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
          targetId: "returns",
          label: "Match arrival",
          onMove: () => onTask({ kind: "match", id: row.arrival.id }),
        },
      ];
    return [];
  };
  const body = (row: RecordRow) => {
    const item = facts(row);
    return (
      <div className="register-record">
        <div className="register-record-identity">
          <Link className="record-link" to={item.link}>
            {item.name}
          </Link>
          <p className="register-record-secondary">{item.source}</p>
        </div>
        <div className="register-record-identity">
          <p className="register-record-quantity">{item.quantity}</p>
          {item.detail && <p>{item.detail}</p>}
        </div>
        {item.status && <p className="register-record-status">{item.status}</p>}
      </div>
    );
  };
  const boardCard = (row: RecordRow): BoardCardContent => {
    const item = facts(row);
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
      status: item.chips.map((chip) => (
        <Badge
          key={chip.label}
          variant={chip.tone ?? "outline"}
          title={chip.label}
        >
          {chip.label}
        </Badge>
      )),
    };
  };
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
        <p>
          <span>
            Sales / dispatch are not recorded yet. Orders do not reserve or
            deduct stock yet.
          </span>{" "}
          <span role="status">
            Counts show loaded records
            {moreActive ? "; more orders or arrivals load as you scroll" : ""}.
            Quantities refer to each source, not a combined stock total.
          </span>
          {rawReady && raw?.entries.length === 0 && (
            <>
              {" "}
              <span>No receipts yet</span>
            </>
          )}
        </p>
      </div>
      <RegisterCard>
        {loading && columns.length === 0 && (
          <DelayedSkeleton>
            <RegisterRowsSkeleton
              kind="overview"
              view={view}
              label="Loading process records"
            />
          </DelayedSkeleton>
        )}
        {loading && columns.length > 0 && (
          <p className="process-loading" role="status">
            Loading remaining process records…
          </p>
        )}
        {columns.length > 0 &&
          (view === "board" ? (
            <RegisterBoard
              label="Company process board"
              columns={columns}
              records={filtered}
              columnFor={column}
              recordName={recordName}
              movesFor={moves}
              dragMovesFor={(row) =>
                moves(row).filter((move) => move.targetId !== column(row))
              }
              renderCard={boardCard}
            />
          ) : phone ? (
            <div
              className="process-list register-virtual-list"
              style={{ height: cards.getTotalSize() }}
              role="region"
              aria-label="Company process list"
            >
              {cards.getVirtualItems().map((item) => {
                const row = filtered[item.index];
                const rowMoves = moves(row);
                return (
                  <article
                    className="receipt-card"
                    key={row.id}
                    data-index={item.index}
                    ref={cards.measureElement}
                    style={{ transform: `translateY(${item.start}px)` }}
                  >
                    {body(row)}
                    {rowMoves.length > 0 && (
                      <div className="receipt-footer">
                        <div className="receipt-actions">
                          <RegisterMoveButton
                            name={recordName(row)}
                            moves={rowMoves}
                          />
                        </div>
                      </div>
                    )}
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
                    <th scope="col" className="numeric">
                      Quantity
                    </th>
                    <th scope="col">Location / pending</th>
                    <th scope="col" className="register-col-actions text-right">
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
                      const itemFacts = facts(row);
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
                          <td className="numeric process-quantity">
                            {itemFacts.quantity}
                          </td>
                          <td>
                            <p>
                              {
                                COLUMNS.find(
                                  (entry) => entry.id === column(row),
                                )?.label
                              }
                            </p>
                            {itemFacts.status && (
                              <p className="table-secondary">
                                {itemFacts.status}
                              </p>
                            )}
                          </td>
                          <td className="register-col-actions">
                            <div className="register-row-actions">
                              <RegisterMoveButton
                                name={recordName(row)}
                                moves={moves(row)}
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
          ))}
        {search && filtered.length === 0 && rows.length > 0 && (
          <Empty>
            <EmptyHeader>
              <EmptyTitle>No matching loaded records.</EmptyTitle>
            </EmptyHeader>
          </Empty>
        )}
        {(view !== "list" || phone || columns.length === 0) && scrollFooter}
      </RegisterCard>
    </section>
  );
}
