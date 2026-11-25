import {
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { BookOpen, History, Plus, Search } from "lucide-react";
import {
  SlidingChoiceGroup,
  SlidingChoiceIndicator,
} from "@/ui/components/ui/sliding-choice";
import {
  friendlyError,
  toastError,
  useAuth,
  type RegisterSort,
} from "@kataria-syntex/app-core";
import {
  MASTER_LISTS,
  canWork,
  masterKindSchema,
  masterSearchText,
  type MasterKind,
  type MasterRecord,
} from "@kataria-syntex/shared";
import { appQueryClient, registerAccountKey } from "@/lib/query";
import { masterListQuery } from "@/lib/register-queries";
import { DelayedSkeleton } from "@/ui/hooks/use-loading-delay";
import { useMasters } from "@/store/masters";
import { MasterFormPage } from "@/ui/components/master-form";
import { MasterHistoryPage } from "@/ui/components/master-history";
import { PageHeader } from "@/ui/components/page-header";
import { PageLayout } from "@/ui/components/page-layout";
import { WorkLayerSkeleton } from "@/ui/components/work-layer-skeleton";
import {
  WORK_LAYER_PARAM,
  createWorkLayers,
  isWorkLayerId,
  useWorkLayerMemory,
  useWorkLayers,
} from "@/ui/lib/work-layers";
import { RegisterRowsSkeleton } from "@/ui/components/register-loading";
import { RegisterCard, RegisterTable } from "@/ui/components/register-card";
import {
  RegisterNoMatches,
  RegisterRevealEnd,
  RegisterToolbar,
  RegisterVirtualSpacer,
  RegisterWindowRows,
  SortableHeading,
  useRegisterReveal,
  TABLE_ROW_ESTIMATE,
  useRegisterWindow,
  type RegisterSortOption,
} from "@/ui/components/register-controls";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { Button } from "@/ui/components/ui/button";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/ui/components/ui/input-group";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/ui/components/ui/empty";
import "@/ui/styles/masters.css";

const SORTS: RegisterSortOption<"name">[] = [
  { label: "Name: A to Z", sort: { key: "name", direction: "asc" } },
  { label: "Name: Z to A", sort: { key: "name", direction: "desc" } },
];
const collator = new Intl.Collator("en-IN", {
  numeric: true,
  sensitivity: "base",
});

/** Keep the active master-list tab visible inside its horizontal strip without touching vertical scroll. */
function revealActiveListTab(strip: HTMLElement | null) {
  if (!strip || strip.scrollWidth <= strip.clientWidth + 1) return;
  const active = strip.querySelector<HTMLElement>('a[aria-current="page"]');
  if (!active) return;
  const stripRect = strip.getBoundingClientRect();
  const activeRect = active.getBoundingClientRect();
  if (stripRect.width <= 0 || activeRect.width <= 0) return;
  const pad = 8;
  const leftDelta = activeRect.left - stripRect.left;
  const rightDelta = activeRect.right - stripRect.right;
  let nextLeft: number | null = null;
  if (activeRect.width >= stripRect.width - pad * 2) {
    nextLeft = strip.scrollLeft + leftDelta;
  } else if (leftDelta < pad) {
    nextLeft = strip.scrollLeft + leftDelta - pad;
  } else if (rightDelta > -pad) {
    nextLeft = strip.scrollLeft + rightDelta + pad;
  }
  if (nextLeft === null) return;
  const maxLeft = Math.max(0, strip.scrollWidth - strip.clientWidth);
  const clamped = Math.max(0, Math.min(maxLeft, nextLeft));
  if (Math.abs(clamped - strip.scrollLeft) > 0.5) {
    strip.scrollLeft = clamped;
  }
}

type MasterLayer =
  { kind: "form"; id: string | null } | { kind: "history"; id: string };

/** Master create/edit and history open as dedicated work pages. */
const masterLayers = createWorkLayers<MasterLayer>(
  (part) => {
    if (part === "form") return { kind: "form", id: null };
    const formMatch = /^form:(.+)$/.exec(part);
    if (formMatch && isWorkLayerId(formMatch[1]))
      return { kind: "form", id: formMatch[1] };
    const historyMatch = /^history:(.+)$/.exec(part);
    if (historyMatch && isWorkLayerId(historyMatch[1]))
      return { kind: "history", id: historyMatch[1] };
    return null;
  },
  (layer) =>
    layer.kind === "form"
      ? layer.id === null
        ? "form"
        : `form:${layer.id}`
      : `history:${layer.id}`,
);

function details(
  record: MasterRecord,
  partyNames: ReadonlyMap<string, string>,
): string {
  switch (record.kind) {
    case "company":
      return (
        [record.mobile, record.gstin, record.address]
          .filter(Boolean)
          .join(" · ") || "Company details not filled in"
      );
    case "party":
      return (
        [
          record.tags.join(", "),
          record.mobile,
          record.locations.length
            ? `${record.locations.length} delivery location${record.locations.length === 1 ? "" : "s"}`
            : "",
          record.jobWorker?.capacityCones
            ? `${record.jobWorker.capacityCones} cones per dye batch`
            : "",
        ]
          .filter(Boolean)
          .join(" · ") || "Party details not filled in"
      );
    case "color":
      return (
        [
          record.code,
          record.partyId === null ? undefined : partyNames.get(record.partyId),
          record.isDark ? "Dark color" : "",
          record.recipes.length
            ? `${record.recipes.length} recipe${record.recipes.length === 1 ? "" : "s"}`
            : "",
        ]
          .filter(Boolean)
          .join(" · ") || "Color details not filled in"
      );
    case "tare_item":
      return [
        record.type,
        record.grams === null
          ? "Weight not filled in"
          : `${Number((record.grams / 1000).toPrecision(12))} kg per piece`,
        record.active ? "Active" : "Inactive",
      ].join(" · ");
    case "quality":
      return "Available in material entry pickers";
  }
}

const MasterRegisterRow = memo(function MasterRegisterRow({
  record,
  index,
  start,
  measure,
  canManage,
  info,
  startForm,
  history,
}: {
  record: MasterRecord;
  index: number;
  start?: number;
  measure: (element: HTMLElement | null) => void;
  canManage: boolean;
  info: string | undefined;
  startForm: (record: MasterRecord) => void;
  history: (record: MasterRecord) => void;
}) {
  if (start !== undefined) {
    return (
      <li
        data-index={index}
        ref={measure}
        className="receipt-card"
        style={{
          transform: `translateY(${start}px)`,
        }}
      >
        <button
          type="button"
          className="receipt-title text-left"
          aria-label={`${canManage ? "Edit" : "Details for"} ${record.name}`}
          onClick={() => startForm(record)}
        >
          {record.name}
        </button>
        <div className="master-card-details">
          <p className="master-card-info">{info}</p>
          <Button
            variant="ghost"
            size="sm"
            className="master-card-history"
            aria-label={`History for ${record.name}`}
            onClick={() => history(record)}
          >
            <History className="size-4" aria-hidden />
            History
          </Button>
        </div>
      </li>
    );
  }
  return (
    <tr data-index={index} ref={measure}>
      <td>
        <button
          type="button"
          className="record-link text-left"
          aria-label={`${canManage ? "Edit" : "Details for"} ${record.name}`}
          onClick={() => startForm(record)}
        >
          {record.name}
        </button>
      </td>
      {record.kind !== "quality" && (
        <td className="text-(length:--text-dense) text-muted-foreground">
          {info}
        </td>
      )}
      <td className="text-right">
        <div className="register-row-actions">
          <Button
            variant="ghost"
            size="sm"
            aria-label={`History for ${record.name}`}
            title="History"
            onClick={() => history(record)}
          >
            <History className="size-4" aria-hidden />
            <span>History</span>
          </Button>
        </div>
      </td>
    </tr>
  );
});

export function MastersPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const parsed = masterKindSchema.safeParse(searchParams.get("list"));
  const requestedKind = parsed.success ? parsed.data : "company";
  const user = useAuth((state) => state.user);
  const canManage = canWork(user, "masters.manage");
  const account = registerAccountKey(user);
  const query = useQuery({
    ...masterListQuery(account, requestedKind),
    enabled: account !== null,
    placeholderData: (previous, query) =>
      query?.queryKey[1] === account ? previous : undefined,
  });
  const kind = query.data?.kind ?? requestedKind;
  const records = query.data?.records ?? null;
  const changingList = kind !== requestedKind;
  const error = query.error ? friendlyError(query.error) : null;
  const list =
    MASTER_LISTS.find((item) => item.kind === kind) ?? MASTER_LISTS[0];
  const parties = useMasters((s) => s.parties);
  const acceptRecord = useMasters((s) => s.acceptRecord);
  const rootRef = useRef<HTMLDivElement>(null);
  const listNavRef = useRef<HTMLDivElement>(null);
  const registerTitleRef = useRef<HTMLHeadingElement>(null);
  // The task stack is derived from the URL: browser/Android Back walks the
  // open pages, and a reload restores them.
  const layers = useMemo(
    () => masterLayers.parse(searchParams.get(WORK_LAYER_PARAM)),
    [searchParams],
  );
  const { appendLayer, closeLayers } = useWorkLayers(
    masterLayers,
    setSearchParams,
  );
  useWorkLayerMemory(rootRef, layers.length);
  const [criteriaKind, setCriteriaKind] = useState(kind);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<RegisterSort<"name">>({
    key: "name",
    direction: "asc",
  });
  if (criteriaKind !== kind) {
    setCriteriaKind(kind);
    setSearch("");
    setSort({ key: "name", direction: "asc" });
  }

  useEffect(() => {
    if (!account) return;
    void useMasters
      .getState()
      .load()
      .catch(() => undefined);
  }, [account]);

  useEffect(() => {
    if (!account || !query.isSuccess || changingList) return;
    for (const { kind: sibling } of MASTER_LISTS) {
      if (sibling !== kind)
        void appQueryClient.prefetchQuery(masterListQuery(account, sibling));
    }
  }, [account, changingList, kind, query.isSuccess]);

  const searchQuery = useDeferredValue(search);
  const hasSearch = Boolean(searchQuery.trim());
  const partyNames = useMemo(
    () => new Map(parties.map((party) => [party.id, party.name])),
    [parties],
  );
  const detailsById = useMemo(
    () =>
      new Map(
        (records ?? []).map((record) => [
          record.id,
          details(record, partyNames),
        ]),
      ),
    [records, partyNames],
  );
  const searchById = useMemo(
    () =>
      new Map(
        (hasSearch ? (records ?? []) : []).map((record) => [
          record.id,
          [...masterSearchText(record), detailsById.get(record.id)]
            .join(" ")
            .toLowerCase(),
        ]),
      ),
    [hasSearch, records, detailsById],
  );
  const sorted = useMemo(
    () =>
      [...(records ?? [])].sort(
        (a, b) =>
          (sort.direction === "asc" ? 1 : -1) *
            collator.compare(a.name, b.name) || a.id.localeCompare(b.id),
      ),
    [records, sort],
  );
  const filtered = useMemo(() => {
    const words = searchQuery.toLowerCase().trim().split(/\s+/).filter(Boolean);
    if (!words.length) return sorted;
    return sorted.filter((record) => {
      const text = searchById.get(record.id) ?? "";
      return words.every((word) => text.includes(word));
    });
  }, [searchQuery, searchById, sorted]);
  const viewKey = JSON.stringify([kind, searchQuery, sort]);
  const phone = useFormFactor();
  const listVisible = layers.length === 0;
  useLayoutEffect(() => {
    if (!listVisible) return;
    revealActiveListTab(listNavRef.current);
    let cancelled = false;
    void document.fonts?.ready.then(() => {
      if (!cancelled) revealActiveListTab(listNavRef.current);
    });
    return () => {
      cancelled = true;
    };
  }, [requestedKind, listVisible, phone]);
  const presentation = phone ? "cards" : "table";
  const reveal = useRegisterReveal(filtered, viewKey, presentation);
  const revealEnd = <RegisterRevealEnd {...reveal} />;
  const tableWindow = useRegisterWindow(
    reveal.rows,
    reveal.sentinelRef,
    TABLE_ROW_ESTIMATE,
    { enabled: !phone },
  );
  const cardsWindow = useRegisterWindow(reveal.rows, reveal.sentinelRef, 112, {
    enabled: phone,
  });
  const tableItems = tableWindow.getVirtualItems();
  const tableBottom =
    tableWindow.getTotalSize() - (tableItems.at(-1)?.end ?? 0);
  const cardsItems = cardsWindow.getVirtualItems();
  // A layer whose record vanished from the refreshed list is dropped with a toast.
  useEffect(() => {
    if (records === null || changingList) return;
    const missing = layers.findIndex((layer) => {
      const id = layer.id;
      return id !== null && !records.some((record) => record.id === id);
    });
    if (missing === -1) return;
    toastError("That record isn't available anymore.");
    closeLayers(missing);
  }, [records, layers, closeLayers, changingList]);
  const startForm = useCallback(
    (record: MasterRecord | null) => {
      if (!record && !canWork(useAuth.getState().user, "masters.manage"))
        return;
      appendLayer({ kind: "form", id: record?.id ?? null });
    },
    [appendLayer],
  );
  const saved = (record: MasterRecord) => {
    if (registerAccountKey(useAuth.getState().user) !== account) return;
    acceptRecord(record);
  };
  const formSaved = (record: MasterRecord) => {
    saved(record);
    closeLayers(layers.length - 1);
  };
  const history = useCallback(
    (record: MasterRecord) => {
      appendLayer({ kind: "history", id: record.id });
    },
    [appendLayer],
  );
  const renderLayer = (layer: MasterLayer, index: number) => {
    const top = index === layers.length - 1;
    const layerProps = {
      hidden: !top,
      inert: !top,
      "data-work-layer": index,
      className: "work-page-layer",
    };
    if (records === null || changingList)
      return (
        <div key={`${layer.kind}:${index}`} {...layerProps}>
          <WorkLayerSkeleton
            width={layer.kind === "form" ? "form" : "standard"}
          />
        </div>
      );
    if (layer.kind === "form") {
      const editing =
        layer.id === null
          ? null
          : (records.find((record) => record.id === layer.id) ?? null);
      if (layer.id !== null && !editing) return null;
      return (
        <div key={`form:${layer.id ?? "new"}:${index}`} {...layerProps}>
          <MasterFormPage
            key={`${kind}:form:${layer.id ?? "new"}`}
            kind={kind}
            editing={editing}
            onBack={() => closeLayers(index)}
            onSaved={formSaved}
          />
        </div>
      );
    }
    const record = records.find((row) => row.id === layer.id) ?? null;
    if (!record) return null;
    return (
      <div key={`history:${record.id}:${index}`} {...layerProps}>
        <MasterHistoryPage
          key={record.id}
          record={record}
          onBack={() => closeLayers(index)}
          onRestored={saved}
        />
      </div>
    );
  };
  const addLabel = `Add ${list.singular}`;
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
            title="Masters"
            titleRef={registerTitleRef}
            action={
              <>
                {canManage && (
                  <Button
                    shape="capsule"
                    className="page-primary-action"
                    disabled={changingList || records === null}
                    onClick={() => startForm(null)}
                    aria-label={addLabel}
                  >
                    <Plus className="size-4" aria-hidden />
                    <span>{addLabel}</span>
                  </Button>
                )}
              </>
            }
          />
          <div className="flex flex-col gap-2">
            <nav aria-label="Master lists">
              <SlidingChoiceGroup ref={listNavRef} className="master-list-nav">
                {MASTER_LISTS.map((item) => (
                  <Link
                    key={item.kind}
                    to={`/masters?list=${item.kind}`}
                    aria-current={
                      item.kind === requestedKind ? "page" : undefined
                    }
                    onFocus={() =>
                      void appQueryClient.prefetchQuery(
                        masterListQuery(account, item.kind),
                      )
                    }
                    onPointerEnter={() =>
                      void appQueryClient.prefetchQuery(
                        masterListQuery(account, item.kind),
                      )
                    }
                    data-choice-item=""
                  >
                    <SlidingChoiceIndicator
                      active={item.kind === requestedKind}
                      className="border-primary bg-primary shadow-none"
                    />
                    <span>{item.label}</span>
                  </Link>
                ))}
              </SlidingChoiceGroup>
            </nav>
            <div className="master-section-heading">
              <p className="text-(length:--text-body) text-muted-foreground">
                {list.description}
              </p>
            </div>
          </div>
          {error && (
            <ScreenNotice
              tone="error"
              action={
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void query.refetch()}
                  disabled={query.isFetching}
                >
                  Try again
                </Button>
              }
            >
              {error}
            </ScreenNotice>
          )}
          {!(error && records === null) && (
            <section
              className="register-section"
              inert={changingList || records === null}
            >
              {records === null ? (
                <div className="register-tools">
                  <div className="register-heading-row">
                    <div className="register-heading">
                      <h2>{list.label}</h2>
                    </div>
                  </div>
                  <div className="register-toolbar">
                    <InputGroup className="register-search" role="search">
                      <InputGroupAddon align="inline-start">
                        <Search aria-hidden className="size-4" />
                      </InputGroupAddon>
                      <InputGroupInput
                        type="search"
                        aria-label={`Search ${list.label.toLowerCase()}`}
                        placeholder="Search records"
                        value=""
                        disabled
                        readOnly
                      />
                    </InputGroup>
                    <Button
                      type="button"
                      variant="outline"
                      disabled
                      className="register-sort-picker"
                    >
                      {SORTS[0].label}
                    </Button>
                  </div>
                </div>
              ) : (
                <RegisterToolbar
                  title={list.label}
                  count={filtered.length}
                  total={records.length}
                  search={search}
                  onSearchChange={setSearch}
                  searchLabel={`Search ${list.label.toLowerCase()}`}
                  placeholder="Search records"
                  sort={sort}
                  sortOptions={SORTS}
                  onSortChange={setSort}
                  filters={[]}
                  onClearFilters={() => undefined}
                  onClearAll={() => setSearch("")}
                />
              )}
              <RegisterCard className="master-register">
                {records === null ? (
                  <DelayedSkeleton>
                    <RegisterRowsSkeleton
                      kind="masters"
                      simpleMaster={kind === "quality"}
                      label={`Loading ${list.label.toLowerCase()}`}
                    />
                  </DelayedSkeleton>
                ) : records.length === 0 ? (
                  <Empty className="m-3 border-0 md:m-4">
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <BookOpen aria-hidden />
                      </EmptyMedia>
                      <EmptyTitle>{list.emptyTitle}</EmptyTitle>
                      {canManage && (
                        <EmptyDescription>
                          Add a name now and fill in the other details when you
                          have them.
                        </EmptyDescription>
                      )}
                    </EmptyHeader>
                  </Empty>
                ) : filtered.length === 0 ? (
                  <RegisterNoMatches onClear={() => setSearch("")} />
                ) : (
                  <>
                    {!phone ? (
                      <RegisterTable
                        label={`${list.label} records`}
                        criteriaKey={viewKey}
                        footer={revealEnd}
                      >
                        <table className="data-table master-table">
                          <caption className="sr-only">{list.label}</caption>
                          <thead>
                            <tr>
                              <SortableHeading
                                column="name"
                                sort={sort}
                                onSortChange={setSort}
                              >
                                Name
                              </SortableHeading>
                              {kind !== "quality" && (
                                <th scope="col">Details</th>
                              )}
                              <th scope="col" className="text-right">
                                Actions
                              </th>
                            </tr>
                          </thead>
                          <tbody>
                            <RegisterWindowRows
                              items={tableItems}
                              colSpan={3}
                              renderRow={(virtualRow) => {
                                const record = reveal.rows[virtualRow.index];
                                return (
                                  <MasterRegisterRow
                                    key={record.id}
                                    record={record}
                                    index={virtualRow.index}
                                    measure={tableWindow.measureElement}
                                    canManage={canManage}
                                    info={detailsById.get(record.id)}
                                    startForm={startForm}
                                    history={history}
                                  />
                                );
                              }}
                            />
                            <RegisterVirtualSpacer
                              height={tableBottom}
                              colSpan={3}
                            />
                          </tbody>
                        </table>
                      </RegisterTable>
                    ) : (
                      <ul
                        className="receipt-cards register-virtual-list"
                        style={{ height: cardsWindow.getTotalSize() }}
                      >
                        {cardsItems.map((virtualRow) => {
                          const record = reveal.rows[virtualRow.index];
                          return (
                            <MasterRegisterRow
                              key={record.id}
                              record={record}
                              index={virtualRow.index}
                              start={virtualRow.start}
                              measure={cardsWindow.measureElement}
                              canManage={canManage}
                              info={detailsById.get(record.id)}
                              startForm={startForm}
                              history={history}
                            />
                          );
                        })}
                      </ul>
                    )}
                    {presentation !== "table" && revealEnd}
                  </>
                )}
              </RegisterCard>
            </section>
          )}
        </PageLayout>
      </div>
      {layers.map(renderLayer)}
    </>
  );
}
