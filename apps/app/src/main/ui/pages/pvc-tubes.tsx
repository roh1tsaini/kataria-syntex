import { useLiveSearchParams } from "@/ui/hooks/use-live-search-params";
import {
  memo,
  useCallback,
  useDeferredValue,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import {
  Cylinder,
  FileQuestionMark,
  Layers,
  PencilLine,
  Plus,
} from "lucide-react";
import {
  PVC_DIRECTION_LABELS,
  PVC_LEDGER_DIRECTIONS,
  PVC_TUBE_ENTRY_OPERATION_SCOPE,
  PVC_TUBE_ITEM_OPERATION_SCOPE,
  formatPvcPieceWeight,
  gramsToKg,
  kgToGrams,
  pvcAllowanceKg,
  pvcWeightPerPieceKg,
  type PvcLedgerDirection,
  type PvcTubeEntry,
  type PvcTubeItem,
  type PvcTubeLedgerRow,
} from "@kataria-syntex/shared/pvc-tubes-core";
import { canWork } from "@kataria-syntex/shared/work-role-core";
import { fmtDay, fmtKg } from "@kataria-syntex/shared/format";
import {
  pvcDefaultOpeningYear,
  pvcTubeEntryInputSchema,
  pvcTubeItemInputSchema,
  type PvcTubeEntryInput,
  type PvcTubeItemInput,
} from "@kataria-syntex/shared/pvc-tubes";
import type { StockOperationReference } from "@kataria-syntex/shared/stock-operation-core";
import { ApiError } from "@kataria-syntex/app-core/api";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { isUncertainSaveError } from "@kataria-syntex/app-core/save-outcome-save";
import { randomId } from "@kataria-syntex/app-core/id";
import type { RegisterSort } from "@kataria-syntex/app-core/registers";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { toastSuccess, toastUpdate } from "@kataria-syntex/app-core/toast";
import {
  createPvcTubeEntry,
  createPvcTubeItem,
  lookupPvcOperation,
  pvcTubeItemsQuery,
  pvcTubeLedgerPageQuery,
  updatePvcTubeEntry,
  updatePvcTubeItem,
} from "@/lib/pvc-tubes-api";
import { appQueryClient, registerAccountKey } from "@/lib/query";
import { useMasters } from "@/store/masters";
import { LoadingButton } from "@/ui/components/loading-button";
import { MetricStrip } from "@/ui/components/metric-strip";
import { PageHeader } from "@/ui/components/page-header";
import { PageLayout } from "@/ui/components/page-layout";
import { PagePrimaryAction } from "@/ui/components/page-primary-action";
import {
  RegisterActions,
  RegisterCard,
  RegisterCardActions,
  RegisterCardFacts,
  RegisterCardHeader,
  RegisterTable,
  type RegisterAction,
} from "@/ui/components/register-card";
import { RegisterRowsSkeleton } from "@/ui/components/register-loading";
import { RegisterServerEnd } from "@/ui/components/register-server-end";
import {
  REGISTER_NO_MATCH_SEARCH,
  RegisterNoMatches,
  RegisterRevealEnd,
  RegisterToolbar,
  RegisterVirtualSpacer,
  RegisterWindowRows,
  SortableHeading,
  TABLE_ROW_ESTIMATE,
  useRegisterReveal,
  useRegisterWindow,
  type RegisterSortOption,
} from "@/ui/components/register-controls";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { UnitSuffixInput } from "@/ui/components/suffix-input";
import { WeightInput } from "@/ui/components/weight-input";
import { Button } from "@/ui/components/ui/button";
import { DateField, todayIso } from "@/ui/components/ui/date-field";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/ui/components/ui/empty";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/ui/components/ui/field";
import { Input } from "@/ui/components/ui/input";
import { PickerField } from "@/ui/components/ui/picker";
import { focusFirstInvalid } from "@/ui/components/ui/row-sheet";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/ui/components/ui/select";
import { WorkLayerSkeleton } from "@/ui/components/work-layer-skeleton";
import { WorkPage } from "@/ui/components/work-page";
import { useDiscardGuard } from "@/ui/hooks/use-discard-guard";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { DelayedSkeleton } from "@/ui/hooks/use-loading-delay";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
import {
  WORK_LAYER_PARAM,
  createWorkLayers,
  isWorkLayerId,
  useWorkLayerMemory,
  useWorkLayers,
} from "@/ui/lib/work-layers";
import "@/ui/styles/pvc-tubes.css";
import { foldSearch } from "@kataria-syntex/shared/format";

type PvcLayer =
  { kind: "item"; id?: string } | { kind: "ledger"; itemId: string };

const pvcLayers = createWorkLayers<PvcLayer>(
  (part) => {
    if (part === "new") return { kind: "item" };
    const ledger = /^ledger:(.+)$/.exec(part);
    if (ledger && isWorkLayerId(ledger[1]))
      return { kind: "ledger", itemId: ledger[1] };
    const edit = /^edit:(.+)$/.exec(part);
    if (edit && isWorkLayerId(edit[1])) return { kind: "item", id: edit[1] };
    return null;
  },
  (layer) =>
    layer.kind === "ledger"
      ? `ledger:${layer.itemId}`
      : layer.id
        ? `edit:${layer.id}`
        : "new",
);

type PvcSortKey = "supplier" | "size" | "balance";

const DEFAULT_SORT: RegisterSort<PvcSortKey> = {
  key: "supplier",
  direction: "asc",
};

const SORT_OPTIONS: RegisterSortOption<PvcSortKey>[] = [
  { label: "Supplier: A to Z", sort: DEFAULT_SORT },
  { label: "Supplier: Z to A", sort: { key: "supplier", direction: "desc" } },
  { label: "Tube size", sort: { key: "size", direction: "asc" } },
  {
    label: "Balance: high to low",
    sort: { key: "balance", direction: "desc" },
  },
  { label: "Balance: low to high", sort: { key: "balance", direction: "asc" } },
];

/** One formatter for every count on the page, so a row never builds its own. */
const countFormat = new Intl.NumberFormat("en-IN");

const nameOrder = new Intl.Collator("en-IN", {
  numeric: true,
  sensitivity: "base",
});

function kgLabel(kg: number) {
  return `${fmtKg(kg)} kg`;
}

function allowanceLabel(percent: number) {
  return `${fmtKg(percent)}%`;
}

/** One tube's weight reads in grams until it reaches a kilogram. */
function pieceWeightLabel(kg: number | null) {
  if (kg === null) return "Not counted";
  if (kg < 1) return `${countFormat.format(Math.round(kg * 10000) / 10)} g`;
  return `${formatPvcPieceWeight(kg)} kg`;
}

/** What really left the shop for one outward row: weight less its allowance. */
function outwardNote(entry: PvcTubeEntry) {
  const net = gramsToKg(kgToGrams(entry.kg) - kgToGrams(entry.allowanceKg));
  return `Net ${fmtKg(net)} kg · ${allowanceLabel(entry.lossPercent)} allowance (−${fmtKg(entry.allowanceKg)} kg)`;
}

/** Typed text becomes a number, or null for a blank optional field. */
function numberOrNull(text: string): number | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : null;
}

function pvcIssueMessage(path: string): string {
  switch (path) {
    case "supplierId":
      return "Choose the supplier.";
    case "size":
      return "Enter the tube size, such as 57x170.";
    case "piecesPerBag":
      return "Enter whole pieces per bag.";
    case "lossPercent":
      return "Enter a percentage from 0 to 100.";
    case "openingKg":
      return "Enter the opening weight in kg.";
    case "openingYear":
      return "Enter the year as 2026-27.";
    case "date":
      return "Choose the movement date.";
    case "bags":
      return "Enter whole bags.";
    case "pieces":
      return "Enter whole pieces for an inward movement.";
    case "kg":
      return "Enter the weight in kg.";
    default:
      return "Check this field.";
  }
}

function issuesByField(issues: readonly { path: PropertyKey[] }[]) {
  return Object.fromEntries(
    issues.map((issue) => [
      issue.path.join("."),
      pvcIssueMessage(String(issue.path[0] ?? "")),
    ]),
  );
}

type PvcSavePhase = "idle" | "saving" | "checking" | "uncertain" | "committed";

const PVC_UNCERTAIN_MESSAGE =
  "The save could not be confirmed. Check its status or retry the original save.";
const PVC_MISMATCH_MESSAGE =
  "This save could not be matched to your entry. Use Check save status to see what was saved.";

/** A refused operation reference must never be retried as a fresh save. */
function pvcRetryBlocked(failure: unknown): boolean {
  return (
    failure instanceof ApiError &&
    (failure.code === "operation_conflict" ||
      failure.code === "operation_expired")
  );
}

function matchesPvcItemSave(
  payload: PvcTubeItemInput,
  item: PvcTubeItem,
): boolean {
  return (
    item.supplierId === payload.supplierId &&
    item.size === payload.size &&
    item.piecesPerBag === payload.piecesPerBag &&
    item.lossPercent === payload.lossPercent &&
    item.openingKg === payload.openingKg &&
    item.openingYear === payload.openingYear
  );
}

function matchesPvcEntrySave(
  payload: PvcTubeEntryInput,
  entry: PvcTubeEntry,
): boolean {
  return (
    entry.itemId === payload.itemId &&
    entry.direction === payload.direction &&
    entry.date === payload.date &&
    entry.challanNo === payload.challanNo &&
    entry.bags === payload.bags &&
    entry.pieces === payload.pieces &&
    entry.kg === payload.kg
  );
}

/**
 * The unresolved-save panel shared by both create forms: the submitted
 * values stay locked while staff check the receipt or retry that exact
 * save, so a tube or movement is never recorded twice.
 */
function PvcSaveRecovery({
  phase,
  message,
  retryBlocked,
  onCheck,
  onRetry,
}: {
  phase: PvcSavePhase;
  message: string;
  retryBlocked: boolean;
  onCheck: () => void;
  onRetry: () => void;
}) {
  const busy = phase === "saving" || phase === "checking";
  const statusText =
    phase === "checking"
      ? "Checking the original save…"
      : phase === "saving"
        ? "Retrying the original save…"
        : message;
  return (
    <div className="receipt-recovery">
      <p
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="receipt-recovery-status"
      >
        {statusText}
      </p>
      <div className="receipt-recovery-actions">
        <LoadingButton
          type="button"
          variant="outline"
          loading={phase === "checking"}
          disabled={busy}
          onClick={onCheck}
        >
          Check save status
        </LoadingButton>
        <LoadingButton
          type="button"
          variant="outline"
          loading={phase === "saving"}
          disabled={busy || retryBlocked}
          onClick={onRetry}
        >
          Retry original save
        </LoadingButton>
      </div>
    </div>
  );
}

function usePartyOptions(
  preservedSupplier?: { id: string; name: string } | null,
) {
  const parties = useMasters((state) => state.parties);
  return useMemo(() => {
    const options = [...parties].map((party) => ({
      id: party.id,
      name: party.name,
      tags: party.tags,
    }));
    if (
      preservedSupplier &&
      !options.some((party) => party.id === preservedSupplier.id)
    ) {
      options.push({
        id: preservedSupplier.id,
        name: preservedSupplier.name,
        tags: [],
      });
    }
    return options.sort((a, b) => nameOrder.compare(a.name, b.name));
  }, [parties, preservedSupplier]);
}

type PvcFact = { label: string; value: string };

function PvcFacts({ facts }: { facts: readonly PvcFact[] }) {
  return (
    <section className="ui-surface" aria-label="Tube item details">
      <dl className="pvc-facts">
        {facts.map((fact) => (
          <div key={fact.label}>
            <dt>{fact.label}</dt>
            <dd>{fact.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

export function PvcTubesPage() {
  const user = useAuth((state) => state.user);
  const account = registerAccountKey(user);
  const canManage = canWork(user, "pvc.manage");
  const canManageMasters = canWork(user, "masters.manage");
  const phone = useFormFactor();
  const [params, setParams] = useLiveSearchParams();
  const layers = useMemo(
    () => pvcLayers.parse(params.get(WORK_LAYER_PARAM)),
    [params],
  );
  const { appendLayer, closeLayers } = useWorkLayers(pvcLayers, setParams);
  const rootRef = useRef<HTMLDivElement>(null);
  useWorkLayerMemory(rootRef, layers.length);

  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<RegisterSort<PvcSortKey>>(DEFAULT_SORT);
  const deferredSearch = useDeferredValue(search);

  const itemsQuery = useQuery({
    ...pvcTubeItemsQuery(account),
    enabled: Boolean(account),
  });
  const items = useMemo(() => itemsQuery.data?.items ?? [], [itemsQuery.data]);

  const filtered = useMemo(() => {
    const words = deferredSearch
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    const list = items.filter((item) => {
      if (!words.length) return true;
      const haystack = [item.supplierName, item.size, item.openingYear]
        .join(" ")
        .toLowerCase();
      return words.every((word) => haystack.includes(word));
    });
    const direction = sort.direction === "asc" ? 1 : -1;
    return [...list].sort((a, b) => {
      if (sort.key === "balance")
        return (a.totals.balanceKg - b.totals.balanceKg) * direction;
      if (sort.key === "size")
        return nameOrder.compare(a.size, b.size) * direction;
      return nameOrder.compare(a.supplierName, b.supplierName) * direction;
    });
  }, [deferredSearch, items, sort]);

  const totals = useMemo(
    () =>
      items.reduce(
        (sum, item) => ({
          inKg: sum.inKg + item.totals.inKg,
          netOutKg: sum.netOutKg + item.totals.netOutKg,
          balanceKg: sum.balanceKg + item.totals.balanceKg,
          openingKg: sum.openingKg + item.totals.openingKg,
        }),
        { inKg: 0, netOutKg: 0, balanceKg: 0, openingKg: 0 },
      ),
    [items],
  );

  const loading = itemsQuery.isPending || itemsQuery.isError;
  const viewKey = JSON.stringify([account, deferredSearch, sort]);
  const presentation = phone ? "cards" : "table";
  const reveal = useRegisterReveal(filtered, viewKey, presentation);
  const revealEnd = <RegisterRevealEnd {...reveal} />;
  const tableWindow = useRegisterWindow(
    reveal.rows,
    reveal.sentinelRef,
    TABLE_ROW_ESTIMATE,
    { enabled: !phone && reveal.rows.length > 0, windowKey: viewKey },
  );
  const cardsWindow = useRegisterWindow(reveal.rows, reveal.sentinelRef, 132, {
    enabled: phone && reveal.rows.length > 0,
    windowKey: viewKey,
  });
  const tableItems = tableWindow.getVirtualItems();
  const tableBottom =
    tableWindow.getTotalSize() - (tableItems.at(-1)?.end ?? 0);
  const cardsItems = cardsWindow.getVirtualItems();

  const refresh = () =>
    void appQueryClient
      .invalidateQueries({ queryKey: ["pvc-tubes", account] })
      .catch(() => undefined);

  const actionsFor = (item: PvcTubeItem): RegisterAction[] => [
    {
      label: "Ledger",
      name: `Open the ledger for ${item.supplierName} ${item.size}`,
      icon: Layers,
      onSelect: () => appendLayer({ kind: "ledger", itemId: item.id }),
    },
    ...(canManage
      ? [
          {
            label: "Edit",
            name: `Edit the ${item.size} tube from ${item.supplierName}`,
            icon: PencilLine,
            onSelect: () => appendLayer({ kind: "item", id: item.id }),
          },
        ]
      : []),
  ];

  return (
    <>
      <div
        ref={rootRef}
        hidden={layers.length > 0}
        inert={layers.length > 0}
        className="work-page-host"
      >
        <PageLayout>
          <PageHeader
            title="PVC tubes"
            action={
              canManage && (
                <PagePrimaryAction
                  onClick={() => appendLayer({ kind: "item" })}
                  icon={<Plus aria-hidden />}
                  label="New tube item"
                />
              )
            }
          />

          <MetricStrip
            className="register-summary"
            label="PVC tube summary"
            metrics={[
              {
                label: "Inward",
                value: loading ? undefined : fmtKg(totals.inKg),
                unit: "kg",
              },
              {
                label: "Outward",
                value: loading ? undefined : fmtKg(totals.netOutKg),
                unit: "kg",
                detail: "After loss allowance",
                explain: true,
              },
              {
                label: "Balance",
                value: loading ? undefined : fmtKg(totals.balanceKg),
                unit: "kg",
                // A factual note, so phone keeps it: inward minus outward
                // alone never adds up to the balance once a year starts on
                // stock that is already held.
                detail:
                  !loading && totals.openingKg > 0
                    ? `Includes ${fmtKg(totals.openingKg)} kg opening`
                    : undefined,
              },
            ]}
          />

          <section className="register-section">
            <RegisterToolbar
              title="Tube items"
              loading={itemsQuery.isPending}
              count={loading ? undefined : filtered.length}
              total={loading ? undefined : items.length}
              search={search}
              onSearchChange={setSearch}
              searchLabel="Search PVC tubes"
              placeholder="Search tubes"
              sort={sort}
              sortOptions={SORT_OPTIONS}
              onSortChange={setSort}
              filters={[]}
              onClearFilters={() => undefined}
              onClearAll={() => setSearch("")}
            />

            <RegisterCard>
              {itemsQuery.isError ? (
                <div className="m-3 md:m-4">
                  <ScreenNotice
                    tone="error"
                    action={
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => void itemsQuery.refetch()}
                      >
                        Try again
                      </Button>
                    }
                  >
                    Could not load the PVC tube register. Check the connection
                    and try again.
                  </ScreenNotice>
                </div>
              ) : itemsQuery.isPending ? (
                <DelayedSkeleton
                  reserve={
                    <div className="register-loading-reserve" aria-hidden />
                  }
                >
                  <RegisterRowsSkeleton
                    kind="pvc"
                    rows={3}
                    label="Loading PVC tube items"
                  />
                </DelayedSkeleton>
              ) : items.length === 0 ? (
                <Empty className="m-3 border-0 md:m-4">
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <Cylinder aria-hidden />
                    </EmptyMedia>
                    <EmptyTitle>No tube items yet</EmptyTitle>
                    <EmptyDescription>
                      Add each supplier&apos;s tube size once, then record its
                      inward, outward and returned tubes. PVC stock is counted
                      separately from yarn.
                    </EmptyDescription>
                  </EmptyHeader>
                </Empty>
              ) : filtered.length === 0 ? (
                <RegisterNoMatches
                  description={REGISTER_NO_MATCH_SEARCH}
                  onClear={() => setSearch("")}
                />
              ) : phone ? (
                <>
                  <ul
                    className="receipt-cards register-virtual-list"
                    style={{ height: cardsWindow.getTotalSize() }}
                  >
                    {cardsItems.map((virtualRow) => {
                      const item = reveal.rows[virtualRow.index];
                      return (
                        <li
                          key={item.id}
                          data-index={virtualRow.index}
                          data-last={
                            virtualRow.index === reveal.rows.length - 1
                              ? ""
                              : undefined
                          }
                          ref={cardsWindow.measureElement}
                          className="receipt-card"
                          style={{
                            transform: `translateY(${virtualRow.start}px)`,
                          }}
                        >
                          <RegisterCardHeader
                            quantity={
                              <div className="receipt-weight">
                                <p className="receipt-weight-value">
                                  <span className="receipt-weight-number">
                                    {fmtKg(item.totals.balanceKg)}
                                  </span>
                                  <span className="receipt-weight-unit">
                                    kg balance
                                  </span>
                                </p>
                              </div>
                            }
                          >
                            <button
                              type="button"
                              className="receipt-title text-left"
                              onClick={() =>
                                appendLayer({
                                  kind: "ledger",
                                  itemId: item.id,
                                })
                              }
                            >
                              {item.supplierName}
                            </button>
                          </RegisterCardHeader>
                          <RegisterCardFacts
                            facts={[
                              // The same first fact the wide row puts under
                              // the supplier, so both layouts say where the
                              // balance starts.
                              `Opening ${kgLabel(item.totals.openingKg)} · ${item.openingYear}`,
                              item.size,
                              `${countFormat.format(item.piecesPerBag)} pieces per bag`,
                              item.totals.weightPerPieceKg === null
                                ? "Tube weight not counted"
                                : `${formatPvcPieceWeight(item.totals.weightPerPieceKg)} kg per tube`,
                              `${allowanceLabel(item.lossPercent)} allowance`,
                            ]}
                          />
                          <RegisterCardActions>
                            <RegisterActions
                              record={`${item.supplierName} ${item.size}`}
                              actions={actionsFor(item)}
                              layout="card"
                            />
                          </RegisterCardActions>
                        </li>
                      );
                    })}
                  </ul>
                  {revealEnd}
                </>
              ) : (
                <RegisterTable
                  label="PVC tube items"
                  criteriaKey={viewKey}
                  footer={revealEnd}
                >
                  <table className="data-table">
                    <thead>
                      <tr>
                        <SortableHeading
                          column="supplier"
                          sort={sort}
                          onSortChange={setSort}
                        >
                          Supplier
                        </SortableHeading>
                        <SortableHeading
                          column="size"
                          sort={sort}
                          onSortChange={setSort}
                        >
                          Tube size
                        </SortableHeading>
                        <th scope="col" className="numeric">
                          Pieces / bag
                        </th>
                        <th scope="col" className="numeric">
                          Weight / tube kg
                        </th>
                        <th scope="col" className="numeric">
                          Allowance
                        </th>
                        <SortableHeading
                          column="balance"
                          numeric
                          sort={sort}
                          onSortChange={setSort}
                        >
                          Balance kg
                        </SortableHeading>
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
                        colSpan={7}
                        renderRow={(virtualRow) => {
                          const item = reveal.rows[virtualRow.index];
                          return (
                            <tr
                              key={item.id}
                              data-index={virtualRow.index}
                              data-opens-record=""
                              data-last={
                                virtualRow.index === reveal.rows.length - 1
                                  ? ""
                                  : undefined
                              }
                              ref={tableWindow.measureElement}
                            >
                              <td>
                                <div className="min-w-0">
                                  <button
                                    type="button"
                                    className="record-link"
                                    onClick={() =>
                                      appendLayer({
                                        kind: "ledger",
                                        itemId: item.id,
                                      })
                                    }
                                  >
                                    {item.supplierName}
                                  </button>
                                  <div className="table-secondary">
                                    Opening {kgLabel(item.totals.openingKg)} ·{" "}
                                    {item.openingYear}
                                  </div>
                                </div>
                              </td>
                              <td className="text-foreground">{item.size}</td>
                              <td className="numeric text-foreground">
                                {countFormat.format(item.piecesPerBag)}
                              </td>
                              <td className="numeric text-foreground">
                                {item.totals.weightPerPieceKg === null ? (
                                  <span className="text-muted-foreground">
                                    Not counted
                                  </span>
                                ) : (
                                  formatPvcPieceWeight(
                                    item.totals.weightPerPieceKg,
                                  )
                                )}
                              </td>
                              <td className="numeric">
                                {allowanceLabel(item.lossPercent)}
                              </td>
                              <td className="numeric font-semibold text-foreground">
                                {fmtKg(item.totals.balanceKg)}
                              </td>
                              <td
                                className="register-col-actions"
                                data-actions=""
                              >
                                <div className="register-row-actions">
                                  <RegisterActions
                                    record={`${item.supplierName} ${item.size}`}
                                    actions={actionsFor(item)}
                                    layout="row"
                                  />
                                </div>
                              </td>
                            </tr>
                          );
                        }}
                      />
                      <RegisterVirtualSpacer height={tableBottom} colSpan={7} />
                    </tbody>
                  </table>
                </RegisterTable>
              )}
            </RegisterCard>
          </section>
        </PageLayout>
      </div>

      {layers.map((layer, index) => {
        const visible = index === layers.length - 1;
        const back = () => closeLayers(index);
        const itemId = layer.kind === "ledger" ? layer.itemId : layer.id;
        const seed =
          layer.kind === "item" ? items.find((row) => row.id === itemId) : null;
        return (
          <div
            key={`${layer.kind}-${itemId ?? "new"}-${index}`}
            data-work-layer={index}
            hidden={!visible}
            inert={!visible}
            className="work-page-host"
          >
            {layer.kind === "ledger" ? (
              <PvcLedgerPage
                account={account}
                itemId={layer.itemId}
                canManage={canManage}
                onBack={back}
                onChanged={refresh}
              />
            ) : layer.id && !seed ? (
              <PvcItemLookupState
                isPending={itemsQuery.isPending}
                isError={itemsQuery.isError}
                actionLabel={canManage ? "Save changes" : undefined}
                onRetry={() => void itemsQuery.refetch()}
                onBack={back}
              />
            ) : (
              <PvcItemForm
                key={seed?.id ?? "new"}
                item={seed ?? null}
                siblings={items}
                canManage={canManage}
                canManageMasters={canManageMasters}
                onBack={back}
                onSaved={() => {
                  refresh();
                  back();
                }}
              />
            )}
          </div>
        );
      })}
    </>
  );
}

function PvcItemLookupState({
  isPending,
  isError,
  actionLabel,
  onRetry,
  onBack,
}: {
  isPending: boolean;
  isError: boolean;
  /** Real static save label of the editor being opened, when allowed. */
  actionLabel?: string;
  onRetry: () => void;
  onBack: () => void;
}) {
  if (!isError && isPending) {
    // The editor's heading and description are static, so the loading layer
    // shows them instead of grey bars.
    return (
      <WorkLayerSkeleton
        width="form"
        title="Edit tube item"
        description="A new allowance applies to later outward movements; saved rows keep their own figures."
        actionLabel={actionLabel}
        onBack={onBack}
      />
    );
  }
  if (isError) {
    return (
      <WorkPage
        id="pvc-tube-item"
        width="form"
        title="Edit tube item"
        onBack={onBack}
      >
        <ScreenNotice
          tone="error"
          action={
            <Button variant="outline" size="sm" onClick={onRetry}>
              Try again
            </Button>
          }
        >
          Could not load this tube item. Check the connection and try again.
        </ScreenNotice>
      </WorkPage>
    );
  }
  // A missing item never loads on a second try, so it gets a calm empty
  // state with the way back instead of a retry that fails every time.
  return (
    <WorkPage
      id="pvc-tube-item"
      width="compact"
      title="Tube item"
      onBack={onBack}
    >
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <FileQuestionMark aria-hidden />
          </EmptyMedia>
          <EmptyTitle>Tube item not found</EmptyTitle>
          <EmptyDescription>
            This item is no longer in the PVC tube list, so there is nothing to
            edit here. Go back and pick another item.
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button variant="outline" onClick={onBack}>
            Back to PVC tubes
          </Button>
        </EmptyContent>
      </Empty>
    </WorkPage>
  );
}

function PvcItemForm({
  item,
  siblings,
  canManage,
  canManageMasters,
  onBack,
  onSaved,
}: {
  item: PvcTubeItem | null;
  siblings: readonly PvcTubeItem[];
  canManage: boolean;
  canManageMasters: boolean;
  onBack: () => void;
  onSaved: () => void;
}) {
  const preservedSupplier = useMemo(
    () => (item ? { id: item.supplierId, name: item.supplierName } : undefined),
    [item],
  );
  const parties = usePartyOptions(preservedSupplier);
  const formId = useId();
  const defaultYear = useMemo(() => pvcDefaultOpeningYear(), []);
  const initialSupplierId = item?.supplierId ?? "";
  const initialSize = item?.size ?? "";
  const initialPieces = item ? String(item.piecesPerBag) : "";
  const initialLoss = item ? String(item.lossPercent) : "";
  const initialOpening = String(item?.openingKg ?? 0);
  const initialYear = item?.openingYear ?? defaultYear;

  const [supplierId, setSupplierId] = useState(initialSupplierId);
  const [size, setSize] = useState(initialSize);
  const [pieces, setPieces] = useState(initialPieces);
  const [loss, setLoss] = useState(initialLoss);
  const [opening, setOpening] = useState(initialOpening);
  const [year, setYear] = useState(initialYear);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [phase, setPhase] = useState<PvcSavePhase>("idle");
  const [recoveryMessage, setRecoveryMessage] = useState<string | null>(null);
  const [retryBlocked, setRetryBlocked] = useState(false);
  const pending = useRef(false);
  const operation = useRef<StockOperationReference | null>(null);
  const lastPayloadKey = useRef<string | null>(null);
  const uncertainAttempt = useRef<{
    payload: PvcTubeItemInput;
    reference: StockOperationReference;
  } | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const locked =
    phase === "saving" ||
    phase === "checking" ||
    phase === "uncertain" ||
    phase === "committed";
  usePendingSaveGuard(locked);

  const dirty =
    canManage &&
    (supplierId !== initialSupplierId ||
      size !== initialSize ||
      pieces !== initialPieces ||
      loss !== initialLoss ||
      opening !== initialOpening ||
      year !== initialYear);
  const { requestBack, dialog } = useDiscardGuard(dirty, onBack);

  const clearFieldError = (key: string) => {
    setErrors((current) => {
      if (!(key in current)) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
  };

  function enterUncertain(
    payload: PvcTubeItemInput,
    reference: StockOperationReference,
    blocked: boolean,
    message: string,
  ) {
    uncertainAttempt.current = { payload, reference };
    setRetryBlocked(blocked);
    setRecoveryMessage(message);
    setPhase("uncertain");
  }

  function commitCreated() {
    uncertainAttempt.current = null;
    setRetryBlocked(false);
    setRecoveryMessage(null);
    setPhase("committed");
    toastSuccess("Tube item added");
    onSaved();
  }

  async function submit() {
    if (!canManage || pending.current || phase !== "idle") return;
    const candidate: PvcTubeItemInput = {
      supplierId,
      size,
      piecesPerBag: numberOrNull(pieces) ?? Number.NaN,
      lossPercent: numberOrNull(loss) ?? Number.NaN,
      openingKg: numberOrNull(opening) ?? Number.NaN,
      openingYear: year.trim(),
    };
    const parsed = pvcTubeItemInputSchema.safeParse(candidate);
    if (!parsed.success) {
      setErrors(issuesByField(parsed.error.issues));
      setError("Check the highlighted fields before saving.");
      requestAnimationFrame(() => focusFirstInvalid(formRef.current));
      return;
    }
    const taken = siblings.some(
      (row) =>
        row.id !== item?.id &&
        row.supplierId === parsed.data.supplierId &&
        foldSearch(row.size) === foldSearch(parsed.data.size),
    );
    if (taken) {
      setErrors({ size: "This supplier already has a tube of this size." });
      setError("Check the highlighted fields before saving.");
      requestAnimationFrame(() => focusFirstInvalid(formRef.current));
      return;
    }
    pending.current = true;
    setPhase("saving");
    setError(null);
    setErrors({});
    try {
      if (item) {
        await updatePvcTubeItem(item.id, parsed.data);
        toastUpdate("Tube details saved");
        onSaved();
      } else {
        const payloadKey = JSON.stringify(parsed.data);
        if (
          lastPayloadKey.current !== null &&
          lastPayloadKey.current !== payloadKey
        )
          operation.current = null;
        lastPayloadKey.current = payloadKey;
        operation.current ??= {
          id: randomId(),
          createdAt: new Date().toISOString(),
        };
        const reference = operation.current;
        const saved = await createPvcTubeItem(parsed.data, reference);
        if (matchesPvcItemSave(parsed.data, saved.item)) {
          commitCreated();
        } else {
          enterUncertain(parsed.data, reference, true, PVC_MISMATCH_MESSAGE);
        }
      }
    } catch (cause) {
      if (item) {
        setError(friendlyError(cause));
        setPhase("idle");
      } else if (pvcRetryBlocked(cause) && operation.current) {
        enterUncertain(
          parsed.data,
          operation.current,
          true,
          friendlyError(cause),
        );
      } else if (isUncertainSaveError(cause) && operation.current) {
        enterUncertain(
          parsed.data,
          operation.current,
          false,
          friendlyError(cause, PVC_UNCERTAIN_MESSAGE),
        );
      } else {
        setError(friendlyError(cause));
        setPhase("idle");
      }
    } finally {
      pending.current = false;
    }
  }

  async function handleRecovery(mode: "check" | "retry") {
    const attempt = uncertainAttempt.current;
    if (!attempt || pending.current || phase !== "uncertain") return;
    if (mode === "check" || retryBlocked) {
      pending.current = true;
      setPhase("checking");
      try {
        const lookup = await lookupPvcOperation(
          attempt.reference.id,
          attempt.reference.createdAt,
        );
        if (lookup.status === "committed") {
          if (
            lookup.scope === PVC_TUBE_ITEM_OPERATION_SCOPE &&
            matchesPvcItemSave(attempt.payload, lookup.result.item)
          ) {
            commitCreated();
          } else {
            setRetryBlocked(true);
            setRecoveryMessage(PVC_MISMATCH_MESSAGE);
            setPhase("uncertain");
          }
        } else if (lookup.status === "not_saved") {
          uncertainAttempt.current = null;
          operation.current = null;
          lastPayloadKey.current = null;
          setRetryBlocked(false);
          setRecoveryMessage(null);
          setPhase("idle");
          setError(
            "The earlier save did not go through. Review the fields and save again.",
          );
        } else {
          setRecoveryMessage(
            "The earlier save is still unconfirmed. Check again or retry the original save.",
          );
          setPhase("uncertain");
        }
      } catch (cause) {
        setRecoveryMessage(
          friendlyError(
            cause,
            "Could not check the earlier save. Try checking again.",
          ),
        );
        setPhase("uncertain");
      } finally {
        pending.current = false;
      }
      return;
    }
    pending.current = true;
    setPhase("saving");
    try {
      const saved = await createPvcTubeItem(attempt.payload, attempt.reference);
      if (matchesPvcItemSave(attempt.payload, saved.item)) {
        commitCreated();
      } else {
        setRetryBlocked(true);
        setRecoveryMessage(PVC_MISMATCH_MESSAGE);
        setPhase("uncertain");
      }
    } catch (cause) {
      if (pvcRetryBlocked(cause)) {
        setRetryBlocked(true);
        setRecoveryMessage(friendlyError(cause));
      } else {
        setRecoveryMessage(friendlyError(cause, PVC_UNCERTAIN_MESSAGE));
      }
      setPhase("uncertain");
    } finally {
      pending.current = false;
    }
  }

  return (
    <WorkPage
      id="pvc-tube-item"
      width="form"
      title={item ? "Edit tube item" : "New tube item"}
      description={
        item
          ? "A new allowance applies to later outward movements; saved rows keep their own figures."
          : "Record one supplier's tube size once. Its ledger then tracks bags, pieces and weight."
      }
      onBack={() => {
        if (phase === "idle") requestBack();
      }}
      backDisabled={locked}
    >
      {dialog}
      <form
        ref={formRef}
        id={formId}
        noValidate
        className="work-page-form"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <fieldset disabled={locked || !canManage} className="work-page-form">
          {error && <ScreenNotice tone="error">{error}</ScreenNotice>}
          <PickerField
            label="Tube supplier"
            value={supplierId || null}
            options={parties}
            onChange={(next) => {
              setSupplierId(next ?? "");
              clearFieldError("supplierId");
            }}
            addLabel={canManageMasters ? "Add supplier" : undefined}
            onAdd={
              canManageMasters
                ? async (name) =>
                    (await useMasters.getState().addParty(name, "supplier")).id
                : undefined
            }
            placeholder={
              canManageMasters
                ? "Choose or add a supplier"
                : "Choose a supplier"
            }
            error={errors.supplierId}
            required
          />
          <div className="pvc-field-grid">
            <Field data-invalid={Boolean(errors.size) || undefined}>
              <FieldLabel htmlFor="pvc-size">Tube size</FieldLabel>
              <Input
                id="pvc-size"
                value={size}
                maxLength={40}
                placeholder="57x170"
                autoComplete="off"
                required
                aria-invalid={Boolean(errors.size) || undefined}
                onChange={(event) => {
                  setSize(event.target.value);
                  clearFieldError("size");
                }}
              />
              {errors.size ? (
                <FieldError>{errors.size}</FieldError>
              ) : (
                <FieldDescription>
                  As the supplier prints it, for example 57x170.
                </FieldDescription>
              )}
            </Field>
            <Field data-invalid={Boolean(errors.piecesPerBag) || undefined}>
              <FieldLabel htmlFor="pvc-pieces">Pieces per bag</FieldLabel>
              <UnitSuffixInput
                id="pvc-pieces"
                suffix="pieces"
                inputMode="numeric"
                value={pieces}
                placeholder="350"
                required
                aria-invalid={Boolean(errors.piecesPerBag) || undefined}
                onChange={(value) => {
                  setPieces(value);
                  clearFieldError("piecesPerBag");
                }}
              />
              {errors.piecesPerBag && (
                <FieldError>{errors.piecesPerBag}</FieldError>
              )}
            </Field>
            <Field data-invalid={Boolean(errors.lossPercent) || undefined}>
              <FieldLabel htmlFor="pvc-loss">Outward allowance</FieldLabel>
              <UnitSuffixInput
                id="pvc-loss"
                suffix="%"
                inputMode="decimal"
                value={loss}
                placeholder="2"
                required
                aria-invalid={Boolean(errors.lossPercent) || undefined}
                onChange={(value) => {
                  setLoss(value);
                  clearFieldError("lossPercent");
                }}
              />
              {errors.lossPercent ? (
                <FieldError>{errors.lossPercent}</FieldError>
              ) : (
                <FieldDescription>
                  Taken off each outward weight, usually 2% or 3%.
                </FieldDescription>
              )}
            </Field>
            <Field data-invalid={Boolean(errors.openingYear) || undefined}>
              <FieldLabel htmlFor="pvc-year">Opening year</FieldLabel>
              <Input
                id="pvc-year"
                value={year}
                maxLength={9}
                placeholder="2026-27"
                autoComplete="off"
                required
                aria-invalid={Boolean(errors.openingYear) || undefined}
                onChange={(event) => {
                  setYear(event.target.value);
                  clearFieldError("openingYear");
                }}
              />
              {errors.openingYear && (
                <FieldError>{errors.openingYear}</FieldError>
              )}
            </Field>
            <Field data-invalid={Boolean(errors.openingKg) || undefined}>
              <FieldLabel htmlFor="pvc-opening">Opening balance</FieldLabel>
              <WeightInput
                id="pvc-opening"
                label="Opening balance"
                showUnit
                unit="kg"
                value={opening}
                placeholder="0.000"
                required
                aria-invalid={Boolean(errors.openingKg) || undefined}
                onChange={(value) => {
                  setOpening(value);
                  clearFieldError("openingKg");
                }}
              />
              {errors.openingKg ? (
                <FieldError>{errors.openingKg}</FieldError>
              ) : (
                <FieldDescription>
                  Tubes already held at the start of this ledger.
                </FieldDescription>
              )}
            </Field>
          </div>
        </fieldset>
      </form>
      {canManage && (
        <div className="work-page-actions">
          {!item &&
          (phase === "uncertain" ||
            phase === "checking" ||
            (phase === "saving" && uncertainAttempt.current !== null)) ? (
            <PvcSaveRecovery
              phase={phase}
              message={recoveryMessage ?? PVC_UNCERTAIN_MESSAGE}
              retryBlocked={retryBlocked}
              onCheck={() => void handleRecovery("check")}
              onRetry={() => void handleRecovery("retry")}
            />
          ) : (
            <LoadingButton
              type="submit"
              form={formId}
              loading={phase === "saving"}
              disabled={locked}
            >
              {item ? "Save changes" : "Add tube item"}
            </LoadingButton>
          )}
        </div>
      )}
    </WorkPage>
  );
}

/** Owns the movement virtualizer so form typing never re-renders the list. */
const PvcMovementsList = memo(function PvcMovementsList({
  rows,
  canManage,
  windowKey,
  onCorrect,
  footer,
}: {
  rows: readonly PvcTubeLedgerRow[];
  canManage: boolean;
  windowKey: string;
  onCorrect: (entry: PvcTubeEntry) => void;
  footer: ReactNode;
}) {
  const listRef = useRef<HTMLUListElement | null>(null);
  const movementsWindow = useRegisterWindow(rows, listRef, 84, {
    enabled: rows.length > 0,
    anchorIsList: true,
    windowKey,
  });
  const items = movementsWindow.getVirtualItems();
  return (
    <>
      <ul
        ref={listRef}
        className="pvc-movements register-virtual-list"
        style={{ height: movementsWindow.getTotalSize() }}
      >
        {items.map((virtualRow) => {
          const row = rows[virtualRow.index];
          return (
            <li
              key={row.id}
              data-index={virtualRow.index}
              ref={movementsWindow.measureElement}
              className="pvc-movement"
              style={{
                transform: `translateY(${virtualRow.start}px)`,
                ...(virtualRow.index === 0
                  ? {}
                  : { borderTop: "var(--border-w) solid var(--border)" }),
              }}
            >
              <div className="pvc-movement-identity">
                <p className="pvc-movement-title">
                  {PVC_DIRECTION_LABELS[row.direction]}
                  <span className="pvc-movement-meta">{fmtDay(row.date)}</span>
                </p>
                <p className="pvc-movement-meta">
                  {[
                    row.challanNo ? `Challan ${row.challanNo}` : null,
                    row.bags !== null ? `${row.bags} bags` : null,
                    row.pieces !== null ? `${row.pieces} pieces` : null,
                  ]
                    .filter(Boolean)
                    .join(" · ") || "No challan or counts recorded"}
                </p>
              </div>
              <div className="pvc-movement-figures">
                {kgLabel(row.kg)}
                {row.direction === "out" && row.allowanceKg > 0 && (
                  <div className="pvc-movement-note">{outwardNote(row)}</div>
                )}
                <div className="pvc-movement-note">
                  Balance {fmtKg(row.balanceKg)} kg
                </div>
              </div>
              {canManage && (
                <div className="pvc-movement-actions">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    aria-label={`Correct the ${PVC_DIRECTION_LABELS[row.direction]} of ${fmtDay(row.date)}`}
                    onClick={() => onCorrect(row)}
                  >
                    <PencilLine aria-hidden />
                    Correct
                  </Button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {footer}
    </>
  );
});

function PvcLedgerPage({
  account,
  itemId,
  canManage,
  onBack,
  onChanged,
}: {
  account: string | null;
  itemId: string;
  canManage: boolean;
  onBack: () => void;
  onChanged: () => void;
}) {
  const ledgerQuery = useInfiniteQuery({
    ...pvcTubeLedgerPageQuery(account, itemId),
    enabled: Boolean(account),
  });
  const pages = ledgerQuery.data?.pages;
  const firstPage = pages?.[0];
  const rows = useMemo(
    () =>
      pages
        ? [
            ...new Map(
              pages.flatMap((page) => page.rows).map((row) => [row.id, row]),
            ).values(),
          ]
        : [],
    [pages],
  );
  const windowSentinel = useRef<HTMLDivElement>(null);
  // A stable footer element keeps form typing from invalidating the memoised
  // movements list below it.
  const ledgerFooter = useMemo(
    () => (
      <RegisterServerEnd
        sentinelRef={windowSentinel}
        active={ledgerQuery.hasNextPage}
        loading={ledgerQuery.isFetchingNextPage}
        error={ledgerQuery.isFetchNextPageError ? ledgerQuery.error : null}
        load={ledgerQuery.fetchNextPage}
        shown={rows.length}
        total={rows.length}
      />
    ),
    [
      ledgerQuery.error,
      ledgerQuery.fetchNextPage,
      ledgerQuery.hasNextPage,
      ledgerQuery.isFetchNextPageError,
      ledgerQuery.isFetchingNextPage,
      rows.length,
    ],
  );
  const formId = useId();
  const initialDate = useMemo(() => todayIso(), []);
  const [editing, setEditing] = useState<PvcTubeEntry | null>(null);
  const [direction, setDirection] = useState<PvcLedgerDirection>("in");
  const [date, setDate] = useState(initialDate);
  const [challan, setChallan] = useState("");
  const [bags, setBags] = useState("");
  const [pieces, setPieces] = useState("");
  const [kg, setKg] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [phase, setPhase] = useState<PvcSavePhase>("idle");
  const [recoveryMessage, setRecoveryMessage] = useState<string | null>(null);
  const [retryBlocked, setRetryBlocked] = useState(false);
  const pending = useRef(false);
  const operation = useRef<StockOperationReference | null>(null);
  const lastPayloadKey = useRef<string | null>(null);
  const uncertainAttempt = useRef<{
    payload: PvcTubeEntryInput;
    reference: StockOperationReference;
  } | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const formHeadingRef = useRef<HTMLHeadingElement>(null);
  const locked =
    phase === "saving" ||
    phase === "checking" ||
    phase === "uncertain" ||
    phase === "committed";
  usePendingSaveGuard(locked);

  const dirty =
    canManage &&
    (editing
      ? direction !== editing.direction ||
        date !== editing.date ||
        challan !== (editing.challanNo ?? "") ||
        bags !== (editing.bags === null ? "" : String(editing.bags)) ||
        pieces !== (editing.pieces === null ? "" : String(editing.pieces)) ||
        kg !== String(editing.kg)
      : direction !== "in" ||
        date !== initialDate ||
        challan !== "" ||
        bags !== "" ||
        pieces !== "" ||
        kg !== "");
  const { requestBack, dialog } = useDiscardGuard(dirty, onBack);

  const clearFieldError = (key: string) => {
    setErrors((current) => {
      if (!(key in current)) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
  };

  const startEdit = useCallback(
    (entry: PvcTubeEntry) => {
      if (locked) return;
      setEditing(entry);
      setDirection(entry.direction);
      setDate(entry.date);
      setChallan(entry.challanNo ?? "");
      setBags(entry.bags === null ? "" : String(entry.bags));
      setPieces(entry.pieces === null ? "" : String(entry.pieces));
      setKg(String(entry.kg));
      setErrors({});
      setError(null);
      operation.current = null;
      lastPayloadKey.current = null;
      requestAnimationFrame(() => {
        const reduced =
          typeof window !== "undefined" &&
          typeof window.matchMedia === "function" &&
          window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        formRef.current?.scrollIntoView({
          behavior: reduced ? "auto" : "smooth",
          block: "nearest",
        });
        formHeadingRef.current?.focus({ preventScroll: true });
      });
    },
    [locked],
  );

  const resetForm = () => {
    setEditing(null);
    setDirection("in");
    setDate(initialDate);
    setChallan("");
    setBags("");
    setPieces("");
    setKg("");
    setErrors({});
    setError(null);
    operation.current = null;
    lastPayloadKey.current = null;
    uncertainAttempt.current = null;
    setRetryBlocked(false);
    setRecoveryMessage(null);
    setPhase("idle");
  };

  function enterUncertain(
    payload: PvcTubeEntryInput,
    reference: StockOperationReference,
    blocked: boolean,
    message: string,
  ) {
    uncertainAttempt.current = { payload, reference };
    setRetryBlocked(blocked);
    setRecoveryMessage(message);
    setPhase("uncertain");
  }

  function commitCreated() {
    toastSuccess("Movement added");
    resetForm();
    onChanged();
  }

  async function submit() {
    if (!canManage || pending.current || phase !== "idle") return;
    const parsed = pvcTubeEntryInputSchema.safeParse({
      itemId,
      direction,
      date,
      challanNo: challan.trim() || null,
      bags: numberOrNull(bags),
      pieces: numberOrNull(pieces),
      kg: numberOrNull(kg) ?? Number.NaN,
    });
    if (!parsed.success) {
      setErrors(issuesByField(parsed.error.issues));
      setError("Check the highlighted fields before saving.");
      requestAnimationFrame(() => focusFirstInvalid(formRef.current));
      return;
    }
    pending.current = true;
    setPhase("saving");
    setError(null);
    setErrors({});
    try {
      if (editing) {
        await updatePvcTubeEntry(editing.id, parsed.data);
        toastUpdate("Movement corrected");
        resetForm();
        onChanged();
      } else {
        const payloadKey = JSON.stringify(parsed.data);
        if (
          lastPayloadKey.current !== null &&
          lastPayloadKey.current !== payloadKey
        )
          operation.current = null;
        lastPayloadKey.current = payloadKey;
        operation.current ??= {
          id: randomId(),
          createdAt: new Date().toISOString(),
        };
        const reference = operation.current;
        const saved = await createPvcTubeEntry(parsed.data, reference);
        if (
          matchesPvcEntrySave(parsed.data, saved.entry) &&
          saved.item.id === parsed.data.itemId
        ) {
          commitCreated();
        } else {
          enterUncertain(parsed.data, reference, true, PVC_MISMATCH_MESSAGE);
        }
      }
    } catch (cause) {
      if (editing) {
        setError(friendlyError(cause));
        setPhase("idle");
      } else if (pvcRetryBlocked(cause) && operation.current) {
        enterUncertain(
          parsed.data,
          operation.current,
          true,
          friendlyError(cause),
        );
      } else if (isUncertainSaveError(cause) && operation.current) {
        enterUncertain(
          parsed.data,
          operation.current,
          false,
          friendlyError(cause, PVC_UNCERTAIN_MESSAGE),
        );
      } else {
        setError(friendlyError(cause));
        setPhase("idle");
      }
    } finally {
      pending.current = false;
    }
  }

  async function handleRecovery(mode: "check" | "retry") {
    const attempt = uncertainAttempt.current;
    if (!attempt || pending.current || phase !== "uncertain") return;
    if (mode === "check" || retryBlocked) {
      pending.current = true;
      setPhase("checking");
      try {
        const lookup = await lookupPvcOperation(
          attempt.reference.id,
          attempt.reference.createdAt,
        );
        if (lookup.status === "committed") {
          if (
            lookup.scope === PVC_TUBE_ENTRY_OPERATION_SCOPE &&
            matchesPvcEntrySave(attempt.payload, lookup.result.entry) &&
            lookup.result.item.id === attempt.payload.itemId
          ) {
            commitCreated();
          } else {
            setRetryBlocked(true);
            setRecoveryMessage(PVC_MISMATCH_MESSAGE);
            setPhase("uncertain");
          }
        } else if (lookup.status === "not_saved") {
          uncertainAttempt.current = null;
          operation.current = null;
          lastPayloadKey.current = null;
          setRetryBlocked(false);
          setRecoveryMessage(null);
          setPhase("idle");
          setError(
            "The earlier save did not go through. Review the movement and save again.",
          );
        } else {
          setRecoveryMessage(
            "The earlier save is still unconfirmed. Check again or retry the original save.",
          );
          setPhase("uncertain");
        }
      } catch (cause) {
        setRecoveryMessage(
          friendlyError(
            cause,
            "Could not check the earlier save. Try checking again.",
          ),
        );
        setPhase("uncertain");
      } finally {
        pending.current = false;
      }
      return;
    }
    pending.current = true;
    setPhase("saving");
    try {
      const saved = await createPvcTubeEntry(
        attempt.payload,
        attempt.reference,
      );
      if (
        matchesPvcEntrySave(attempt.payload, saved.entry) &&
        saved.item.id === attempt.payload.itemId
      ) {
        commitCreated();
      } else {
        setRetryBlocked(true);
        setRecoveryMessage(PVC_MISMATCH_MESSAGE);
        setPhase("uncertain");
      }
    } catch (cause) {
      if (pvcRetryBlocked(cause)) {
        setRetryBlocked(true);
        setRecoveryMessage(friendlyError(cause));
      } else {
        setRecoveryMessage(friendlyError(cause, PVC_UNCERTAIN_MESSAGE));
      }
      setPhase("uncertain");
    } finally {
      pending.current = false;
    }
  }

  if (!firstPage) {
    if (ledgerQuery.isError) {
      return (
        <WorkPage
          id="pvc-ledger"
          width="form"
          title="Supplier ledger"
          onBack={onBack}
        >
          <ScreenNotice
            tone="error"
            action={
              <Button
                variant="outline"
                size="sm"
                onClick={() => void ledgerQuery.refetch()}
              >
                Try again
              </Button>
            }
          >
            Could not load this tube ledger. Check the connection and try again.
          </ScreenNotice>
        </WorkPage>
      );
    }
    // The ledger is a form-width work page, so it waits in that shape. Its
    // heading names the fetched item, but the movement save action is static.
    return (
      <WorkLayerSkeleton
        width="form"
        actionLabel={canManage ? "Add movement" : undefined}
        onBack={onBack}
      />
    );
  }

  const item = firstPage.item;
  const derivedPerPiece =
    direction === "in"
      ? (pvcWeightPerPieceKg(Number(kg), Number(pieces)) ??
        item.totals.weightPerPieceKg)
      : item.totals.weightPerPieceKg;
  const effectiveLossPercent =
    editing && editing.direction === "out"
      ? editing.lossPercent
      : item.lossPercent;
  const enteredKg = numberOrNull(kg);
  const outwardAllowancePreview =
    direction === "out" &&
    enteredKg !== null &&
    enteredKg > 0 &&
    enteredKg === Math.round(enteredKg * 1000) / 1000
      ? pvcAllowanceKg(enteredKg, effectiveLossPercent)
      : null;
  const directionItems = PVC_LEDGER_DIRECTIONS.map((value) => (
    <SelectItem key={value} value={value}>
      {PVC_DIRECTION_LABELS[value]}
    </SelectItem>
  ));

  return (
    <WorkPage
      id="pvc-ledger"
      width="form"
      title={`${item.supplierName} · ${item.size}`}
      onBack={() => {
        if (phase === "idle") requestBack();
      }}
      backDisabled={locked}
    >
      {dialog}
      <PvcFacts
        facts={[
          {
            label: "Pieces per bag",
            value: countFormat.format(item.piecesPerBag),
          },
          {
            label: "Weight per tube",
            value: pieceWeightLabel(item.totals.weightPerPieceKg),
          },
          {
            label: "Outward allowance",
            value: allowanceLabel(item.lossPercent),
          },
          {
            label: `Opening ${item.openingYear}`,
            value: kgLabel(item.totals.openingKg),
          },
        ]}
      />

      <MetricStrip
        className="register-summary"
        label="Supplier tube ledger"
        metrics={[
          {
            label: "Inward",
            value: fmtKg(item.totals.inKg),
            unit: "kg",
            detail: `${countFormat.format(item.totals.inBags)} bags`,
          },
          {
            label: "Outward",
            value: fmtKg(item.totals.netOutKg),
            unit: "kg",
            detail: `Less ${fmtKg(item.totals.allowanceKg)} kg allowance`,
          },
          {
            label: "Balance",
            value: fmtKg(item.totals.balanceKg),
            unit: "kg",
            detail:
              item.totals.returnKg > 0
                ? `Includes ${fmtKg(item.totals.returnKg)} kg returned`
                : undefined,
          },
        ]}
      />

      <RegisterCard>
        {rows.length === 0 ? (
          <Empty className="m-3 border-0 md:m-4">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Layers aria-hidden />
              </EmptyMedia>
              <EmptyTitle>No movements yet</EmptyTitle>
              <EmptyDescription>
                Record the inward bags and pieces this supplier sent, then each
                outward issue and any used tubes that come back.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <PvcMovementsList
            rows={rows}
            canManage={canManage}
            windowKey={JSON.stringify([account, itemId])}
            onCorrect={startEdit}
            footer={ledgerFooter}
          />
        )}
      </RegisterCard>

      {canManage && (
        <form
          ref={formRef}
          id={formId}
          noValidate
          className="work-page-form"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <fieldset disabled={locked} className="work-page-form">
            {error && <ScreenNotice tone="error">{error}</ScreenNotice>}
            <div className="pvc-form-heading">
              <h2
                ref={formHeadingRef}
                tabIndex={-1}
                className="pvc-form-title focus:outline-none"
              >
                {editing ? "Correct movement" : "Add movement"}
              </h2>
              {editing && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={resetForm}
                >
                  Cancel
                </Button>
              )}
            </div>
            <div className="pvc-field-grid">
              <Field data-invalid={Boolean(errors.direction) || undefined}>
                <FieldLabel id="pvc-direction-label" required>
                  Movement
                </FieldLabel>
                <Select
                  value={direction}
                  items={PVC_LEDGER_DIRECTIONS.map((value) => ({
                    value,
                    label: PVC_DIRECTION_LABELS[value],
                  }))}
                  onValueChange={(next) => {
                    if (!next) return;
                    const value = next as PvcLedgerDirection;
                    setDirection(value);
                    clearFieldError("direction");
                    if (value !== "in") clearFieldError("pieces");
                  }}
                  sheetTitle="Movement"
                >
                  <SelectTrigger
                    aria-labelledby="pvc-direction-label"
                    layout="field"
                    required
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent alignItemWithTrigger={false}>
                    {directionItems}
                  </SelectContent>
                </Select>
                <FieldDescription>
                  Inward is new tubes from the supplier. Returned is used tubes
                  that came back.
                </FieldDescription>
              </Field>
              <Field data-invalid={Boolean(errors.date) || undefined}>
                <DateField
                  label="Movement date"
                  value={date}
                  onChange={(value) => {
                    setDate(value);
                    clearFieldError("date");
                  }}
                  error={errors.date}
                  required
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="pvc-challan">Challan number</FieldLabel>
                <Input
                  id="pvc-challan"
                  value={challan}
                  maxLength={40}
                  autoComplete="off"
                  onChange={(event) => {
                    setChallan(event.target.value);
                    clearFieldError("challanNo");
                  }}
                />
                {errors.challanNo && (
                  <FieldError>{errors.challanNo}</FieldError>
                )}
              </Field>
              <Field data-invalid={Boolean(errors.bags) || undefined}>
                <FieldLabel htmlFor="pvc-bags">Bags</FieldLabel>
                <UnitSuffixInput
                  id="pvc-bags"
                  suffix="bags"
                  inputMode="numeric"
                  value={bags}
                  aria-invalid={Boolean(errors.bags) || undefined}
                  onChange={(value) => {
                    setBags(value);
                    clearFieldError("bags");
                  }}
                />
                {errors.bags && <FieldError>{errors.bags}</FieldError>}
              </Field>
              <Field data-invalid={Boolean(errors.pieces) || undefined}>
                <FieldLabel htmlFor="pvc-pieces-in">Pieces</FieldLabel>
                <UnitSuffixInput
                  id="pvc-pieces-in"
                  suffix="pieces"
                  inputMode="numeric"
                  value={pieces}
                  placeholder={direction === "in" ? "7000" : undefined}
                  required={direction === "in"}
                  aria-invalid={Boolean(errors.pieces) || undefined}
                  onChange={(value) => {
                    setPieces(value);
                    clearFieldError("pieces");
                  }}
                />
                {errors.pieces && <FieldError>{errors.pieces}</FieldError>}
              </Field>
              <Field data-invalid={Boolean(errors.kg) || undefined}>
                <FieldLabel htmlFor="pvc-kg">Weight</FieldLabel>
                <WeightInput
                  id="pvc-kg"
                  label="Weight"
                  showUnit
                  unit="kg"
                  value={kg}
                  placeholder="000.000"
                  required
                  aria-invalid={Boolean(errors.kg) || undefined}
                  onChange={(value) => {
                    setKg(value);
                    clearFieldError("kg");
                  }}
                />
                {errors.kg ? (
                  <FieldError>{errors.kg}</FieldError>
                ) : (
                  <FieldDescription>
                    {outwardAllowancePreview !== null
                      ? `${allowanceLabel(effectiveLossPercent)} allowance takes off ${fmtKg(outwardAllowancePreview)} kg.`
                      : derivedPerPiece
                        ? `${formatPvcPieceWeight(derivedPerPiece)} kg per tube`
                        : "Pieces and weight set the weight per tube."}
                  </FieldDescription>
                )}
              </Field>
            </div>
          </fieldset>
        </form>
      )}

      {canManage && (
        <div className="work-page-actions pvc-ledger-actions">
          {!editing &&
          (phase === "uncertain" ||
            phase === "checking" ||
            (phase === "saving" && uncertainAttempt.current !== null)) ? (
            <PvcSaveRecovery
              phase={phase}
              message={recoveryMessage ?? PVC_UNCERTAIN_MESSAGE}
              retryBlocked={retryBlocked}
              onCheck={() => void handleRecovery("check")}
              onRetry={() => void handleRecovery("retry")}
            />
          ) : (
            <LoadingButton
              type="submit"
              form={formId}
              loading={phase === "saving"}
              disabled={locked}
            >
              {editing ? "Save correction" : "Add movement"}
            </LoadingButton>
          )}
        </div>
      )}
    </WorkPage>
  );
}
