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
  Info,
  LockKeyhole,
  Search,
  X,
} from "lucide-react";
import { fmtDay, fmtKg } from "@kataria-syntex/shared/format";
import { formatOrderNumber } from "@kataria-syntex/shared/orders-core";
import type { OrderRecord } from "@kataria-syntex/shared/orders";
import type {
  ChallanRecord,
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
  | { id: string; kind: "packing"; record: PackingRecord }
  | { id: string; kind: "challan"; record: ChallanRecord };

const COLUMNS = [
  {
    id: "orders",
    label: "Orders",
    seeAllTo: "/orders",
    seeAllLabel: "See all orders",
  },
  {
    id: "packing",
    label: "Packing",
    seeAllTo: "/packing",
    seeAllLabel: "See all packing",
  },
  {
    id: "challans",
    label: "Challans",
    seeAllTo: "/challans",
    seeAllLabel: "See all challans",
  },
] as const;

const COLUMN_LABELS = new Map(COLUMNS.map(({ id, label }) => [id, label]));

function column(row: RecordRow) {
  return row.kind === "order"
    ? "orders"
    : row.kind === "packing"
      ? "packing"
      : "challans";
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
  if (row.kind === "packing") {
    const record = row.record;
    return {
      name: record.lotNo
        ? `Lot ${record.lotNo}`
        : record.colorLabel || "Packing entry",
      sourceId: record.financialYear,
      source: `Packing · ${fmtDay(record.date)}${record.financialYear ? ` · ${record.financialYear}` : ""}`,
      quantity: `${fmtKg(record.totalNetKg)} kg`,
      quantityKg: `${fmtKg(record.totalNetKg)} kg`,
      quantitySub: "Net",
      detail: [
        `${record.totalBoxes} ${record.totalBoxes === 1 ? "box" : "boxes"}`,
        record.denier,
        record.colorLabel,
      ]
        .filter(Boolean)
        .join(" · "),
      chips: [
        { label: "Packed", tone: "default" as const },
        ...(record.rejectBoxes > 0
          ? [
              {
                label: `${record.rejectBoxes} reject`,
                tone: "warning" as const,
              },
            ]
          : []),
      ],
      link: `/packing?task=detail:${encodeURIComponent(record.id)}`,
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
      record.challanType === "custom" && record.customHeading
        ? record.customHeading
        : typeLabel,
    ]
      .filter(Boolean)
      .join(" · "),
    chips: [{ label: typeLabel, tone: "secondary" as const }],
    link: `/challans?task=detail:${encodeURIComponent(record.id)}`,
    extra: [
      record.vehicleNo,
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
        <RegisterActions
          record={recordName(row)}
          actions={rowActions}
          layout="card"
        />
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
          <RegisterActions
            record={recordName(row)}
            actions={actionsFor(row)}
            layout="row"
          />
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
        className="process-list register-virtual-list"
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
              <th scope="col">Quantity</th>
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
  packing,
  challans,
  ordersAllowed,
  packingAllowed,
  challansAllowed,
  ordersReady,
  packingReady,
  challansReady,
  ordersLoading = false,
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
  moreActive,
  sentinelRef,
  revealStart,
  revealEnd,
  loading = false,
}: {
  orders: OrderRecord[];
  packing: PackingRecord[];
  challans: ChallanRecord[];
  ordersAllowed: boolean;
  packingAllowed: boolean;
  challansAllowed: boolean;
  ordersReady: boolean;
  packingReady: boolean;
  challansReady: boolean;
  ordersLoading?: boolean;
  packingLoading?: boolean;
  challansLoading?: boolean;
  canManageOrders: boolean;
  counts?: Partial<Record<"orders" | "packing" | "challans", number>>;
  totalCount?: number;
  search: string;
  criteriaKey?: string;
  onSearch: (value: string) => void;
  view: "list" | "board";
  onView: (value: "list" | "board") => void;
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
    [orders, packing, challans],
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
  const columns = useMemo<BoardColumnDef[]>(
    () =>
      COLUMNS.filter((item) =>
        item.id === "orders"
          ? ordersAllowed && (ordersReady || ordersLoading)
          : item.id === "packing"
            ? packingAllowed && (packingReady || packingLoading)
            : challansAllowed && (challansReady || challansLoading),
      ).map((item) => ({
        ...item,
        loading:
          item.id === "orders"
            ? ordersLoading
            : item.id === "packing"
              ? packingLoading
              : challansLoading,
      })),
    [
      ordersAllowed,
      ordersReady,
      ordersLoading,
      packingAllowed,
      packingReady,
      packingLoading,
      challansAllowed,
      challansReady,
      challansLoading,
    ],
  );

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
      if (row.kind === "order" && canManageOrders)
        return [
          {
            label: "Change status",
            name: `Change status for ${name}`,
            icon: ArrowRightLeft,
            onSelect: () => onOrderStatus(row.order),
          },
        ];
      return [];
    },
    [recordName, canManageOrders, onOrderStatus],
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
  const anyReady = ordersReady || packingReady || challansReady || !loading;
  const emptyTotal =
    totalCount === undefined ? rows.length === 0 : totalCount === 0;
  // A work role can cover none of the three sources, so Home says so once
  // instead of showing an empty border with nothing to search or read.
  const noneAllowed = !ordersAllowed && !packingAllowed && !challansAllowed;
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
        {/* A role that reads none of the three sources gets no search box and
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
            <span>Only records that still need action appear here.</span>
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
                  Open and in-progress orders, and every saved packing entry and
                  challan. Finished records stay in their registers under See
                  all.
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
            <Empty className="register-empty">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <LockKeyhole aria-hidden />
                </EmptyMedia>
                <EmptyTitle>Nothing to show with your access</EmptyTitle>
                <EmptyDescription>
                  Orders, packing and challans are not part of your work role.
                  Ask the owner for access.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : noMatches ? (
            <RegisterNoMatches
              description={REGISTER_NO_MATCH_SEARCH}
              onClear={() => onSearch("")}
            />
          ) : (
            <>
              {phone && !(emptyTotal && !searching && anyReady) && (
                <RegisterSectionChips
                  label="Overview sections"
                  sections={sections}
                  value={section}
                  onChange={setSection}
                  allCount={totalCount}
                />
              )}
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
                        No open orders, packing entries or challans right now.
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
            </>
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
