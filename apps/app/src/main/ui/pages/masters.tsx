import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { BookOpen, History, Plus, RefreshCw } from "lucide-react";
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
import { listMasterRecords } from "@/lib/business-api";
import { useMasters } from "@/store/masters";
import { IconButton } from "@/ui/components/icon-button";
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
import { RawEntryRowSkeleton } from "@/ui/components/page-skeletons";
import {
  RegisterCard,
  RegisterTable,
  RegisterToolbarSkeleton,
} from "@/ui/components/register-card";
import {
  RegisterNoMatches,
  RegisterRevealEnd,
  RegisterToolbar,
  RegisterVirtualSpacer,
  RegisterWindowRows,
  SortableHeading,
  useRegisterReveal,
  useRegisterWindow,
  type RegisterSortOption,
} from "@/ui/components/register-controls";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { Button } from "@/ui/components/ui/button";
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
  parties: ReturnType<typeof useMasters.getState>["parties"],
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
          parties.find((party) => party.id === record.partyId)?.name,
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

export function MastersPage() {
  const [params] = useSearchParams();
  const parsed = masterKindSchema.safeParse(params.get("list"));
  const kind = parsed.success ? parsed.data : "company";
  return <MastersList key={kind} kind={kind} />;
}

function MastersList({ kind }: { kind: MasterKind }) {
  const user = useAuth((state) => state.user);
  const canManage = canWork(user, "masters.manage");
  const accountId = useAuth((s) => s.user?.id);
  const list =
    MASTER_LISTS.find((item) => item.kind === kind) ?? MASTER_LISTS[0];
  const parties = useMasters((s) => s.parties);
  const acceptRecord = useMasters((s) => s.acceptRecord);
  const [records, setRecords] = useState<MasterRecord[] | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const rootRef = useRef<HTMLDivElement>(null);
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
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<RegisterSort<"name">>({
    key: "name",
    direction: "asc",
  });
  const [refreshing, setRefreshing] = useState(true);
  useEffect(() => {
    let alive = true;
    setRefreshing(true);
    void Promise.all([
      listMasterRecords(kind),
      useMasters.getState().load(true),
    ])
      .then(([result]) => {
        if (alive) {
          setRecords(result.records);
          setError(null);
        }
      })
      .catch((cause: unknown) => {
        if (alive) setError(friendlyError(cause));
      })
      .finally(() => {
        if (alive) setRefreshing(false);
      });
    return () => {
      alive = false;
    };
  }, [kind, reload]);

  const filtered = useMemo(() => {
    const words = search.toLowerCase().trim().split(/\s+/).filter(Boolean);
    return (records ?? [])
      .filter((record) => {
        const text = [...masterSearchText(record), details(record, parties)]
          .join(" ")
          .toLowerCase();
        return words.every((word) => text.includes(word));
      })
      .sort(
        (a, b) =>
          (sort.direction === "asc" ? 1 : -1) *
            collator.compare(a.name, b.name) || a.id.localeCompare(b.id),
      );
  }, [records, search, sort, parties]);
  const viewKey = JSON.stringify([kind, search, sort]);
  const phone = useFormFactor();
  const reveal = useRegisterReveal(filtered, viewKey);
  const tableWindow = useRegisterWindow(reveal.rows, reveal.sentinelRef, 64);
  const cardsWindow = useRegisterWindow(reveal.rows, reveal.sentinelRef, 112);
  const tableItems = tableWindow.getVirtualItems();
  const tableBottom = tableItems.length
    ? tableWindow.getTotalSize() - tableItems[tableItems.length - 1].end
    : 0;
  const cardsItems = cardsWindow.getVirtualItems();
  // A layer whose record vanished from the refreshed list is dropped with a toast.
  useEffect(() => {
    if (records === null) return;
    const missing = layers.findIndex((layer) => {
      const id = layer.id;
      return id !== null && !records.some((record) => record.id === id);
    });
    if (missing === -1) return;
    toastError("That record isn't available anymore.");
    closeLayers(missing);
  }, [records, layers, closeLayers]);
  const startForm = (record: MasterRecord | null) => {
    if (!record && !canWork(useAuth.getState().user, "masters.manage")) return;
    appendLayer({ kind: "form", id: record?.id ?? null });
  };
  const saved = (record: MasterRecord) => {
    if (useAuth.getState().user?.id !== accountId) return;
    setRecords((current) => [
      ...(current ?? []).filter((row) => row.id !== record.id),
      record,
    ]);
    acceptRecord(record);
  };
  const formSaved = (record: MasterRecord) => {
    saved(record);
    closeLayers(layers.length - 1);
  };
  const history = (record: MasterRecord) => {
    appendLayer({ kind: "history", id: record.id });
  };
  const renderLayer = (layer: MasterLayer, index: number) => {
    const top = index === layers.length - 1;
    const layerProps = {
      hidden: !top,
      inert: !top,
      "data-work-layer": index,
      className: "work-page-layer",
    };
    if (records === null)
      return (
        <div key={`${layer.kind}:${index}`} {...layerProps}>
          <WorkLayerSkeleton width="standard" />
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
            description="Manage the details used in your stock entries."
            titleRef={registerTitleRef}
            action={
              canManage ? (
                <Button
                  shape="capsule"
                  className="page-primary-action"
                  disabled={refreshing || records === null}
                  onClick={() => startForm(null)}
                  aria-label={addLabel}
                >
                  <Plus className="size-4" aria-hidden />
                  <span>{addLabel}</span>
                </Button>
              ) : undefined
            }
          />
          <nav aria-label="Master lists">
            <SlidingChoiceGroup className="master-list-nav">
              {MASTER_LISTS.map((item) => (
                <Link
                  key={item.kind}
                  to={`/masters?list=${item.kind}`}
                  aria-current={item.kind === kind ? "page" : undefined}
                  data-choice-item=""
                >
                  <SlidingChoiceIndicator
                    active={item.kind === kind}
                    className="border-primary bg-primary shadow-none"
                  />
                  <span>{item.label}</span>
                </Link>
              ))}
            </SlidingChoiceGroup>
          </nav>
          <div className="master-section-heading">
            <p className="text-sm text-muted-foreground">{list.description}</p>
            <IconButton
              variant="ghost"
              disabled={refreshing}
              aria-label="Refresh masters"
              title="Refresh"
              onClick={() => setReload((value) => value + 1)}
            >
              <RefreshCw className="size-4" aria-hidden />
            </IconButton>
          </div>
          {error && (
            <ScreenNotice
              tone="error"
              action={
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setReload((value) => value + 1)}
                  disabled={refreshing}
                >
                  Try again
                </Button>
              }
            >
              {error}
            </ScreenNotice>
          )}
          {!(error && records === null) && (
            <RegisterCard className="master-register">
              {records === null ? (
                <RegisterToolbarSkeleton />
              ) : (
                <RegisterToolbar
                  title={list.label}
                  count={filtered.length}
                  total={records.length}
                  search={search}
                  onSearchChange={setSearch}
                  searchLabel={`Search ${list.label.toLowerCase()}`}
                  placeholder="Search names and details…"
                  sort={sort}
                  sortOptions={SORTS}
                  onSortChange={setSort}
                  filters={[]}
                  onClearFilters={() => undefined}
                  onClearAll={() => setSearch("")}
                />
              )}
              {records === null ? (
                <div
                  role="status"
                  aria-label={`Loading ${list.label.toLowerCase()}`}
                >
                  {[0, 1, 2, 3].map((index) => (
                    <RawEntryRowSkeleton key={index} />
                  ))}
                </div>
              ) : records.length === 0 ? (
                <Empty className="m-3 border-0 md:m-4">
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <BookOpen aria-hidden />
                    </EmptyMedia>
                    <EmptyTitle>{list.emptyTitle}</EmptyTitle>
                    <EmptyDescription>
                      {canManage
                        ? "Add a name now and fill in the other details when you have them."
                        : "No records have been added yet."}
                    </EmptyDescription>
                  </EmptyHeader>
                </Empty>
              ) : filtered.length === 0 ? (
                <RegisterNoMatches onClear={() => setSearch("")} />
              ) : (
                <>
                  {!phone ? (
                    <RegisterTable label={`${list.label} records`}>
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
                            {kind !== "quality" && <th scope="col">Details</th>}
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
                                <tr
                                  key={record.id}
                                  data-index={virtualRow.index}
                                  ref={tableWindow.measureElement}
                                >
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
                                  {kind !== "quality" && (
                                    <td className="text-sm text-muted-foreground">
                                      {details(record, parties)}
                                    </td>
                                  )}
                                  <td>
                                    <div className="flex justify-end gap-1">
                                      <IconButton
                                        variant="ghost"
                                        size="icon-sm"
                                        aria-label={`History for ${record.name}`}
                                        title="History"
                                        onClick={() => history(record)}
                                      >
                                        <History
                                          className="size-4"
                                          aria-hidden
                                        />
                                      </IconButton>
                                    </div>
                                  </td>
                                </tr>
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
                          <li
                            key={record.id}
                            data-index={virtualRow.index}
                            ref={cardsWindow.measureElement}
                            className="receipt-card"
                            style={{
                              transform: `translateY(${virtualRow.start}px)`,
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
                            <p className="mt-2 text-sm break-words text-muted-foreground">
                              {details(record, parties)}
                            </p>
                            <div className="receipt-footer justify-end">
                              <Button
                                variant="ghost"
                                size="sm"
                                aria-label={`History for ${record.name}`}
                                onClick={() => history(record)}
                              >
                                <History className="size-4" aria-hidden />
                                History
                              </Button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  <RegisterRevealEnd
                    shown={reveal.shown}
                    total={reveal.total}
                    allShown={reveal.allShown}
                    sentinelRef={reveal.sentinelRef}
                  />
                </>
              )}
            </RegisterCard>
          )}
        </PageLayout>
      </div>
      {layers.map(renderLayer)}
    </>
  );
}
