import { useMemo, useRef } from "react";
import { Link } from "react-router-dom";
import {
  fmtDay,
  fmtKg,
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
  type RegisterMove,
} from "./register-board";
import { RegisterCard, RegisterTable } from "./register-card";
import {
  RegisterVirtualSpacer,
  RegisterWindowRows,
  useRegisterWindow,
} from "./register-controls";
import { arrivalMatchingLabel } from "./worker-arrival-details";
import type { OverviewTask } from "./process-overview-task";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import "./process-overview.css";

type Arrival = WorkerArrivalPage["arrivals"][number];
type RecordRow =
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
  { id: "stock", label: "Factory stock" },
  { id: "job", label: "Job work" },
  { id: "returns", label: "Returns" },
] as const;

function column(row: RecordRow) {
  return row.kind === "raw" ? "stock" : row.kind === "send" ? "job" : "returns";
}

function facts(row: RecordRow) {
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
      status: !stock
        ? "Stock summary unavailable"
        : stock.requiresCheck
          ? "Physical stock check needed"
          : stock.allMaterialMoved || stock.availableKg === 0
            ? "No remaining stock recorded"
            : stock.differenceKg !== null && stock.differenceKg !== 0
              ? `Stock difference: ${stock.differenceKg > 0 ? "+" : ""}${fmtKg(stock.differenceKg)} kg`
              : "At factory",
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
      status: !balance
        ? "Worker balance unavailable"
        : balance.quantities.closed
          ? "Responsibility closed"
          : "Worker responsibility open",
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
    status: holds.join(" · "),
    link: `/receive-from-job-worker?task=detail:${encodeURIComponent(arrival.id)}`,
    extra: [arrival.notes],
  };
}

function recordName(row: RecordRow) {
  const item = facts(row);
  return `${item.name} · ${item.source}`;
}

export function ProcessOverview({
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
}: {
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
}) {
  const phone = useFormFactor();
  const rows = useMemo<RecordRow[]>(
    () => [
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
    [raw, sends, balances, arrivals, masters],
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
    item.id === "stock"
      ? rawAllowed && rawReady
      : item.id === "job"
        ? jobAllowed && jobReady
        : jobAllowed && arrivalReady,
  );
  const sentinel = useRef<HTMLDivElement>(null);
  const table = useRegisterWindow(filtered, sentinel, 110);
  const cards = useRegisterWindow(filtered, sentinel, 190);
  const tableItems = table.getVirtualItems();
  const tableBottom = tableItems.length
    ? table.getTotalSize() - tableItems[tableItems.length - 1].end
    : 0;
  const moves = (row: RecordRow): RegisterMove[] => {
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
      <div className="register-board-card-content process-record">
        <Link className="record-link" to={item.link}>
          {item.name}
        </Link>
        <p className="process-record-secondary">{item.source}</p>
        <p className="process-record-quantity">{item.quantity}</p>
        <p>{item.detail}</p>
        <p className="process-record-status">{item.status}</p>
      </div>
    );
  };
  return (
    <RegisterCard className="process-overview">
      <div className="process-toolbar">
        <Input
          type="search"
          aria-label="Search process overview"
          placeholder="Search stock, workers and returns"
          value={search}
          onChange={(event) => onSearch(event.target.value)}
        />
        <RegisterViewControl value={view} onChange={onView} />
      </div>
      <p className="process-coverage">
        Orders and sales / dispatch are not recorded yet.
      </p>
      <p className="process-coverage" role="status">
        Counts show loaded records
        {moreActive ? "; more arrivals load as you scroll" : ""}. Quantities
        refer to each source, not a combined stock total.
      </p>
      {rawReady && raw?.entries.length === 0 && (
        <p className="process-coverage">No receipts yet</p>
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
            renderCard={body}
          />
        ) : phone ? (
          <div
            className="job-phone register-virtual-list"
            style={{ height: cards.getTotalSize() }}
            role="region"
            aria-label="Company process list"
          >
            {cards.getVirtualItems().map((item) => {
              const row = filtered[item.index];
              return (
                <article
                  className="receipt-card"
                  key={row.id}
                  data-index={item.index}
                  ref={cards.measureElement}
                  style={{ transform: `translateY(${item.start}px)` }}
                >
                  {body(row)}
                  <RegisterMoveButton
                    name={recordName(row)}
                    moves={moves(row)}
                  />
                </article>
              );
            })}
          </div>
        ) : (
          <RegisterTable label="Company process list">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Source / record</th>
                  <th>Quantity</th>
                  <th>Location / pending</th>
                  <th>
                    <span className="sr-only">Actions</span>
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
                          <p className="process-record-secondary">
                            {itemFacts.source}
                          </p>
                          <p>{itemFacts.detail}</p>
                        </td>
                        <td>{itemFacts.quantity}</td>
                        <td>
                          <p>
                            {
                              COLUMNS.find((entry) => entry.id === column(row))
                                ?.label
                            }
                          </p>
                          <p className="process-record-status">
                            {itemFacts.status}
                          </p>
                        </td>
                        <td>
                          <RegisterMoveButton
                            name={recordName(row)}
                            moves={moves(row)}
                          />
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
        <p className="process-coverage">
          No matching loaded records.{" "}
          <Button variant="ghost" size="sm" onClick={() => onSearch("")}>
            Clear search
          </Button>
        </p>
      )}
      <div ref={sentinel} aria-hidden />
      <QueryMore
        active={moreActive}
        loading={moreLoading}
        load={loadMore}
        loadingLabel="arrivals"
      />
    </RegisterCard>
  );
}
