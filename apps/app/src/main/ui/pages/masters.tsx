import { useLiveSearchParams } from "@/ui/hooks/use-live-search-params";
import { useIdlePreload } from "@/ui/hooks/use-idle-preload";
import { MASTER_NOUNS } from "@/ui/lib/register-nouns";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Link } from "react-router-dom";
import { useInfiniteQuery, useQueries } from "@tanstack/react-query";
import { NotebookTabs, PencilLine, Plus, Trash } from "lucide-react";
import { ApiError } from "@kataria-syntex/app-core/api";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import type { RegisterSort } from "@kataria-syntex/app-core/registers";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { toastError, toastSuccess } from "@kataria-syntex/app-core/toast";
import {
  MASTER_LISTS,
  type MasterKind,
} from "@kataria-syntex/shared/master-kinds";
import {
  masterKindSchema,
  TARE_APPLIES_TO_LABELS,
  type MasterRecord,
} from "@kataria-syntex/shared/masters";
import { fmtInt, fmtKg } from "@kataria-syntex/shared/format";
import { formatPhone } from "@kataria-syntex/shared/phone";
import { deleteMasterRecord } from "@/lib/business-api";
import { lazyRoute } from "@/lib/lazy-route";
import { appQueryClient, keepRowsWhen, registerAccountKey } from "@/lib/query";
import {
  masterDetailQuery,
  masterRegisterPageQuery,
} from "@/lib/master-register-queries";
import { useMasters } from "@/store/masters";
import { blockUnsavedTabs } from "@/ui/lib/save-guard";
import { PageHeader } from "@/ui/components/page-header";
import { PagePrimaryAction } from "@/ui/components/page-primary-action";
import { useAccess, useIsManager } from "@/ui/hooks/use-access";
import { PageLayout } from "@/ui/components/page-layout";
import {
  RegisterServerEnd,
  RegisterServerStart,
} from "@/ui/components/register-server-end";
import {
  WORK_LAYER_PARAM,
  createWorkLayers,
  isWorkLayerId,
  useWorkLayers,
} from "@/ui/lib/work-layers";
import {
  RegisterRowsSkeleton,
  masterListRowLayout,
} from "@/ui/components/register-loading";
import {
  MasterDetailsSkeleton,
  MasterFormSkeleton,
} from "@/ui/components/work-layer-skeleton";
import { MasterDetailsPage } from "@/ui/components/master-details";
import {
  RegisterActions,
  RegisterCard,
  RegisterCardFacts,
  RegisterCardHead,
  type RegisterAction,
} from "@/ui/components/register-card";
import {
  RegisterNoMatches,
  RegisterToolbar,
  SortableHeading,
  type RegisterSortOption,
  RegisterError,
  RegisterEmpty,
} from "@/ui/components/register-controls";
import { useRowFocusRecovery } from "@/ui/hooks/use-row-focus-recovery";
import { useRestartState } from "@/ui/hooks/use-restart-state";
import { useDebouncedValue } from "@/ui/hooks/use-debounced-value";
import { useFormFactor, useWideLayout } from "@/ui/hooks/use-form-factor";
import { useSectionChipsScroll } from "@/ui/hooks/use-section-chips-scroll";
import { useConfirm } from "@/ui/components/confirm-dialog";
import { WorkLayerStack } from "@/ui/components/work-layer-stack";
import { WorkLayerError, LazyWorkLayer } from "@/ui/components/lazy-work-layer";
import {
  RegisterCardList,
  RegisterTableList,
} from "@/ui/components/register-list";
import { LoadErrorNotice } from "@/ui/components/ui/load-error-notice";
import "@/ui/styles/masters.css";

const MasterFormPage = lazyRoute(() =>
  import("@/ui/components/master-form").then((module) => ({
    default: module.MasterFormPage,
  })),
);
const preloadMasterForm = () => {
  void MasterFormPage.preload().catch(() => {});
};
const PAGE_LAYERS = [MasterFormPage];

const SORTS: RegisterSortOption<"name">[] = [
  { label: "Name: A to Z", sort: { key: "name", direction: "asc" } },
  { label: "Name: Z to A", sort: { key: "name", direction: "desc" } },
];

/** Each list names what it searches, like the other registers. */
const SEARCH_PLACEHOLDERS: Record<MasterKind, string> = {
  company: "Search companies",
  party: "Search parties",
  color: "Search colors",
  quality: "Search deniers",
  tare_item: "Search tare items",
};

type MasterLayer = { kind: "new" } | { kind: "view" | "edit"; id: string };

const masterLayers = createWorkLayers<MasterLayer>(
  (part) => {
    if (part === "new") return { kind: "new" };
    const match = /^(view|edit):(.+)$/.exec(part);
    if (!match || !isWorkLayerId(match[2])) return null;
    return { kind: match[1] === "view" ? "view" : "edit", id: match[2] };
  },
  (layer) => (layer.kind === "new" ? "new" : `${layer.kind}:${layer.id}`),
);

function cardFacts(record: MasterRecord): readonly string[] {
  switch (record.kind) {
    case "company":
      return [
        record.phones.map(formatPhone).join(", "),
        record.email,
        record.gstin,
      ].filter(Boolean);
    case "party":
      return [
        record.mobile ? formatPhone(record.mobile) : "",
        record.gstin,
        record.locations.length
          ? `${fmtInt(record.locations.length)} address${record.locations.length === 1 ? "" : "es"}`
          : "",
      ].filter(Boolean);
    case "tare_item":
      return [
        `${fmtKg(record.weightKg ?? 0)} kg`,
        TARE_APPLIES_TO_LABELS[record.appliesTo],
      ];
    case "color":
    case "quality":
      return [];
  }
}

function BlankCell() {
  return <span className="text-muted-foreground">-</span>;
}

function renderMasterCells(record: MasterRecord) {
  switch (record.kind) {
    case "company":
      return (
        <>
          <td className="tabular-nums">
            {record.phones.length > 0 ? (
              record.phones.map((phone) => (
                <div key={phone} className="whitespace-nowrap">
                  {formatPhone(phone)}
                </div>
              ))
            ) : (
              <BlankCell />
            )}
          </td>
          <td className="wrap-anywhere">{record.email || <BlankCell />}</td>
          <td className="tabular-nums whitespace-nowrap">
            {record.gstin || <BlankCell />}
          </td>
        </>
      );
    case "party":
      return (
        <>
          <td className="tabular-nums whitespace-nowrap">
            {record.mobile ? formatPhone(record.mobile) : <BlankCell />}
          </td>
          <td className="tabular-nums whitespace-nowrap">
            {record.gstin || <BlankCell />}
          </td>
          <td className="text-right tabular-nums">
            {record.locations.length > 0 ? (
              fmtInt(record.locations.length)
            ) : (
              <BlankCell />
            )}
          </td>
        </>
      );
    case "tare_item":
      return (
        <>
          <td className="text-right tabular-nums">
            {fmtKg(record.weightKg ?? 0)}
          </td>
          <td>{TARE_APPLIES_TO_LABELS[record.appliesTo]}</td>
        </>
      );
    case "color":
    case "quality":
      return null;
  }
}

function renderMasterHeaders(kind: MasterKind) {
  switch (kind) {
    case "company":
      return (
        <>
          <th scope="col">Phone</th>
          <th scope="col">Email</th>
          <th scope="col">GST number</th>
        </>
      );
    case "party":
      return (
        <>
          <th scope="col">Phone</th>
          <th scope="col">GST number</th>
          <th scope="col" className="numeric text-right">
            Addresses
          </th>
        </>
      );
    case "tare_item":
      return (
        <>
          <th scope="col" className="numeric text-right">
            Weight (kg)
          </th>
          <th scope="col">Applies to</th>
        </>
      );
    case "color":
    case "quality":
      return null;
  }
}

const EMPTY_RECORDS: readonly MasterRecord[] = [];

export function MastersPage() {
  useIdlePreload(PAGE_LAYERS);
  const [searchParams, setSearchParams] = useLiveSearchParams();
  const parsed = masterKindSchema.safeParse(searchParams.get("list"));
  const requestedKind = parsed.success ? parsed.data : "company";
  const listNavRef = useSectionChipsScroll(requestedKind);
  const user = useAuth((state) => state.user);
  const account = registerAccountKey(user);
  const [criteriaKind, setCriteriaKind] = useState(requestedKind);
  const [search, setSearch] = useRestartState("/masters:search", "");
  const [sort, setSort] = useRestartState<RegisterSort<"name">>(
    "/masters:sort",
    SORTS[0].sort,
  );
  if (criteriaKind !== requestedKind) {
    setCriteriaKind(requestedKind);
    setSearch("");
    setSort(SORTS[0].sort);
  }
  const searchQuery = useDebouncedValue(search);
  const registerCriteria = {
    q: searchQuery.trim().slice(0, 1000) || undefined,
    direction: sort.direction,
  };
  const query = useInfiniteQuery({
    ...masterRegisterPageQuery(account, requestedKind, registerCriteria),
    enabled: account !== null,
    placeholderData: keepRowsWhen(
      ([dataset, owner, listKind]) =>
        dataset === "master-register" &&
        owner === account &&
        listKind === requestedKind,
    ),
  });
  const pages = query.data?.pages;
  const firstPage = pages?.[0];
  const kind = requestedKind;
  const records = useMemo(
    () =>
      pages
        ? [
            ...new Map(
              pages
                .flatMap((page) => page.records)
                .map((record) => [record.id, record]),
            ).values(),
          ]
        : null,
    [pages],
  );
  const error =
    query.error && !query.isFetchNextPageError
      ? friendlyError(query.error)
      : null;
  const list =
    MASTER_LISTS.find((item) => item.kind === kind) ?? MASTER_LISTS[0];
  // Firms are managed by managers only; every other list follows Masters.
  const access = useAccess("masters");
  const manager = useIsManager();
  const canEdit = kind === "company" ? manager : access.edit;
  const canDelete = kind === "company" ? manager : access.remove;
  const rowLayout = masterListRowLayout(kind, canEdit || canDelete);
  const acceptRecord = useMasters((s) => s.acceptRecord);
  const removeRecord = useMasters((s) => s.removeRecord);
  const setActiveCompany = useMasters((s) => s.setActiveCompany);
  const { confirm, dialog: confirmDialog } = useConfirm();
  const registerTitleRef = useRef<HTMLHeadingElement>(null);
  const layers = useMemo(
    () => masterLayers.parse(searchParams.get(WORK_LAYER_PARAM)),
    [searchParams],
  );
  const setLayerParams = useCallback(
    (
      next: URLSearchParams | ((current: URLSearchParams) => URLSearchParams),
      options?: { replace?: boolean },
    ) => {
      setSearchParams((current) => {
        const base = typeof next === "function" ? next(current) : next;
        const updated = new URLSearchParams(base);
        if (masterLayers.parse(updated.get(WORK_LAYER_PARAM)).length === 0) {
          updated.delete("select");
        }
        return updated;
      }, options);
    },
    [setSearchParams],
  );
  const { appendLayer, closeLayers } = useWorkLayers(
    masterLayers,
    setLayerParams,
  );
  const detailIds = [
    ...new Set(
      layers.flatMap((layer) => (layer.kind === "new" ? [] : [layer.id])),
    ),
  ];
  const detailQueries = useQueries({
    queries: detailIds.map((id) => {
      const listed = records?.find(
        (item) => item.id === id && item.kind === kind,
      );
      return {
        ...masterDetailQuery(account, kind, id),
        enabled: Boolean(account),
        initialData: listed ? { record: listed } : undefined,
        initialDataUpdatedAt: listed ? 0 : undefined,
      };
    }),
  });
  const detailById = new Map(
    detailIds.map((id, index) => [id, detailQueries[index]]),
  );

  useEffect(() => {
    if (!account) return;
    void useMasters
      .getState()
      .load()
      .catch(() => undefined);
  }, [account]);

  useEffect(() => {
    if (!account || !query.isSuccess) return;
    for (const { kind: sibling } of MASTER_LISTS) {
      if (sibling !== kind)
        void appQueryClient.prefetchInfiniteQuery(
          masterRegisterPageQuery(account, sibling),
        );
    }
  }, [account, kind, query.isSuccess]);

  const warmSiblingList = (sibling: MasterKind) => {
    void appQueryClient.prefetchInfiniteQuery(
      masterRegisterPageQuery(account, sibling),
    );
    if (registerCriteria.q || registerCriteria.direction !== "asc")
      void appQueryClient.prefetchInfiniteQuery(
        masterRegisterPageQuery(account, sibling, registerCriteria),
      );
  };

  const filtered = records ?? EMPTY_RECORDS;
  const sectionRef = useRef<HTMLElement>(null);
  const { recoverRowFocus } = useRowFocusRecovery(filtered, sectionRef);
  const viewKey = useMemo(
    () => JSON.stringify([kind, searchQuery, sort]),
    [kind, searchQuery, sort],
  );
  const phone = useFormFactor();
  const wide = useWideLayout();
  const sentinelRef = useRef<HTMLDivElement>(null);
  const revealStart = (
    <RegisterServerStart
      active={query.hasPreviousPage && !query.isPlaceholderData}
      loading={query.isFetchingPreviousPage}
      error={query.isFetchPreviousPageError ? query.error : null}
      load={query.fetchPreviousPage}
      version={filtered.length}
    />
  );
  const revealEnd = (
    <RegisterServerEnd
      sentinelRef={sentinelRef}
      active={query.hasNextPage && !query.isPlaceholderData}
      loading={query.isFetchingNextPage}
      error={query.isFetchNextPageError ? query.error : null}
      load={query.fetchNextPage}
      shown={filtered.length}
      total={firstPage?.count ?? 0}
    />
  );
  const missing = layers.findIndex((layer) => {
    const detailError =
      layer.kind === "new" ? null : detailById.get(layer.id)?.error;
    return detailError instanceof ApiError && detailError.status === 404;
  });
  useEffect(() => {
    if (missing === -1) return;
    toastError("Record not found", "It may have been deleted.");
    closeLayers(missing);
  }, [missing, closeLayers]);
  const openView = useCallback(
    (record: MasterRecord) => {
      appendLayer({ kind: "view", id: record.id });
    },
    [appendLayer],
  );
  const openEdit = useCallback(
    (record: MasterRecord) => {
      appendLayer({ kind: "edit", id: record.id });
    },
    [appendLayer],
  );
  const formSaved = (record: MasterRecord, editing: boolean, index: number) => {
    const accountMatches =
      registerAccountKey(useAuth.getState().user) === account;
    const hadActiveCompany = Boolean(useMasters.getState().activeCompanyId);
    const shouldSelect =
      accountMatches &&
      !editing &&
      record.kind === "company" &&
      (searchParams.get("select") === "1" || !hadActiveCompany);
    if (accountMatches) {
      acceptRecord(record);
      if (record.kind === "color" || record.kind === "quality") {
        void appQueryClient.invalidateQueries({
          queryKey: ["color-recipes", account],
        });
      }
    }
    closeLayers(index);
    if (shouldSelect) setActiveCompany(record.id);
  };
  const deleteRecord = useCallback(
    (record: MasterRecord, closeAfter = false) => {
      // Deleting the firm in use moves every tab to another one.
      if (
        record.id === useMasters.getState().activeCompanyId &&
        blockUnsavedTabs()
      )
        return;
      void confirm({
        title: "Move to Recycle bin?",
        confirmLabel: "Delete",
        destructive: true,
        onConfirm: async () => {
          try {
            await deleteMasterRecord(record.kind, record.id);
            recoverRowFocus(record.id);
            const current = registerAccountKey(useAuth.getState().user);
            if (closeAfter) closeLayers(0);
            if (current === account) {
              removeRecord(record.kind, record.id);
              if (record.kind === "company") {
                void useMasters
                  .getState()
                  .load(true)
                  .catch(() => undefined);
              }
            }
            await appQueryClient.invalidateQueries({
              queryKey: ["recycle-bin"],
            });
            toastSuccess("Moved to Recycle bin");
          } catch (cause) {
            toastError("Could not delete", friendlyError(cause));
            throw cause;
          }
        },
      });
    },
    [account, closeLayers, confirm, recoverRowFocus, removeRecord],
  );
  const menu = useCallback(
    (record: MasterRecord) => {
      const actions: RegisterAction[] = [];
      if (canEdit)
        actions.push({
          label: "Edit",
          name: `Edit ${record.name}`,
          icon: PencilLine,
          onSelect: () => openEdit(record),
        });
      if (canDelete)
        actions.push({
          label: "Delete",
          name: `Delete ${record.name}`,
          icon: Trash,
          destructive: true,
          onSelect: () => deleteRecord(record),
        });
      return <RegisterActions record={record.name} actions={actions} />;
    },
    [canDelete, canEdit, deleteRecord, openEdit],
  );
  const hasActions = canEdit || canDelete;
  const renderRow = useCallback(
    (record: MasterRecord) => (
      <>
        <td>
          <button
            type="button"
            className="record-link"
            onClick={() => openView(record)}
          >
            {record.name}
          </button>
        </td>
        {renderMasterCells(record)}
        {hasActions && (
          <td className="register-col-actions" data-actions="">
            <div className="register-row-actions">{menu(record)}</div>
          </td>
        )}
      </>
    ),
    [hasActions, menu, openView],
  );
  const renderCard = useCallback(
    (record: MasterRecord) => (
      <RegisterCardHead actions={hasActions && menu(record)}>
        <button
          type="button"
          className="receipt-title text-left"
          onClick={() => openView(record)}
        >
          {record.name}
        </button>
        <RegisterCardFacts facts={cardFacts(record)} />
      </RegisterCardHead>
    ),
    [hasActions, menu, openView],
  );
  const tableHead = (
    <>
      <SortableHeading column="name" sort={sort} onSortChange={setSort}>
        Name
      </SortableHeading>
      {renderMasterHeaders(kind)}
      {hasActions && (
        <th scope="col" className="register-col-actions text-right">
          Actions
        </th>
      )}
    </>
  );
  const addLabel = `Add ${list.singular}`;
  const addAction = canEdit && (
    <PagePrimaryAction
      disabled={records === null && !error}
      onClick={() => appendLayer({ kind: "new" })}
      onPointerEnter={preloadMasterForm}
      onFocus={preloadMasterForm}
      icon={<Plus aria-hidden />}
      label={addLabel}
    />
  );
  const listNav = (
    <nav aria-label="Master lists">
      <div
        ref={listNavRef}
        className="section-chips register-section-chips master-list-nav"
      >
        {MASTER_LISTS.map((item) => (
          <Link
            key={item.kind}
            to={`/masters?list=${item.kind}`}
            aria-current={item.kind === requestedKind ? "page" : undefined}
            onFocus={() => warmSiblingList(item.kind)}
            onPointerEnter={() => warmSiblingList(item.kind)}
            className="section-chip"
          >
            {item.label}
          </Link>
        ))}
      </div>
    </nav>
  );
  const editLabel = `Edit ${list.singular}`;

  return (
    <>
      <WorkLayerStack
        layers={layers.map((layer, index) => {
          const back = () => closeLayers(index);
          const detail =
            layer.kind === "new" ? undefined : detailById.get(layer.id);
          const detailRecord = detail?.data?.record;
          const record = detailRecord?.kind === kind ? detailRecord : undefined;
          // The list already knows the name, so the loading frame carries it.
          const listedName =
            layer.kind === "new"
              ? undefined
              : records?.find((item) => item.id === layer.id)?.name;
          const key =
            layer.kind === "new" ? "new" : `${layer.kind}:${layer.id}`;
          let content: ReactNode;
          if (layer.kind === "new") {
            content = (
              <LazyWorkLayer
                title={addLabel}
                width="form"
                skeleton={<MasterFormSkeleton kind={kind} onBack={back} />}
                onBack={back}
              >
                <MasterFormPage
                  kind={kind}
                  editing={null}
                  onBack={back}
                  onSaved={(saved) => formSaved(saved, false, index)}
                />
              </LazyWorkLayer>
            );
          } else if (
            detail?.error &&
            !(detail.error instanceof ApiError && detail.error.status === 404)
          ) {
            content = (
              <WorkLayerError
                title={layer.kind === "edit" ? editLabel : list.label}
                name={listedName}
                message={friendlyError(detail.error)}
                onBack={back}
                onRetry={() => void detail.refetch()}
              />
            );
          } else if (!record) {
            content =
              layer.kind === "edit" ? (
                <MasterFormSkeleton
                  kind={kind}
                  editing
                  name={listedName}
                  onBack={back}
                />
              ) : (
                <MasterDetailsSkeleton
                  kind={kind}
                  name={listedName}
                  onBack={back}
                />
              );
          } else if (layer.kind === "view") {
            content = (
              <MasterDetailsPage
                record={record}
                canEdit={canEdit}
                canDelete={canDelete}
                onBack={back}
                onEdit={() => openEdit(record)}
                onDelete={() => deleteRecord(record, true)}
              />
            );
          } else {
            content = (
              <LazyWorkLayer
                title={editLabel}
                name={record.name}
                width="form"
                skeleton={
                  <MasterFormSkeleton
                    kind={kind}
                    editing
                    name={record.name}
                    onBack={back}
                  />
                }
                onBack={back}
              >
                <MasterFormPage
                  kind={kind}
                  editing={record}
                  onBack={back}
                  onSaved={(saved) => formSaved(saved, true, index)}
                />
              </LazyWorkLayer>
            );
          }
          return { key, content };
        })}
      >
        <PageLayout>
          <PageHeader
            title="Masters"
            titleRef={registerTitleRef}
            action={wide ? undefined : addAction}
          />
          <section
            ref={sectionRef}
            className="register-section"
            inert={records === null && !error}
          >
            <RegisterToolbar
              title={list.label}
              criteriaKey={viewKey}
              loading={records === null && !error}
              error={Boolean(error && records === null)}
              count={firstPage?.count}
              total={firstPage?.total}
              search={search}
              onSearchChange={setSearch}
              searchLabel={SEARCH_PLACEHOLDERS[kind]}
              placeholder={SEARCH_PLACEHOLDERS[kind]}
              sort={sort}
              sortOptions={SORTS}
              onSortChange={setSort}
              onClearAll={() => setSearch("")}
              actions={wide ? addAction : undefined}
              noun={MASTER_NOUNS[kind]}
              lead={listNav}
            />
            {error && records !== null && (
              <LoadErrorNotice
                message={error}
                busy={query.isFetching}
                onRetry={() => void query.refetch()}
              />
            )}
            <RegisterCard>
              {error && records === null ? (
                <RegisterError
                  message={error}
                  busy={query.isFetching}
                  onRetry={() => void query.refetch()}
                />
              ) : records === null ? (
                <RegisterRowsSkeleton
                  kind={rowLayout.skeletonKind}
                  list={list.label}
                  label={`Loading ${list.label.toLowerCase()}…`}
                />
              ) : firstPage?.total === 0 ? (
                <RegisterEmpty icon={NotebookTabs} title={list.emptyTitle} />
              ) : filtered.length === 0 ? (
                <RegisterNoMatches onClear={() => setSearch("")} />
              ) : (
                <>
                  {revealStart}
                  {phone ? (
                    <RegisterCardList
                      rows={filtered}
                      windowKey={viewKey}
                      list={list.label}
                      estimate={64}
                      render={renderCard}
                      footer={revealEnd}
                    />
                  ) : (
                    <RegisterTableList
                      key={kind}
                      rows={filtered}
                      windowKey={viewKey}
                      list={list.label}
                      label={`${list.label} records`}
                      kind={rowLayout.skeletonKind}
                      head={tableHead}
                      render={renderRow}
                      footer={revealEnd}
                    />
                  )}
                </>
              )}
            </RegisterCard>
          </section>
        </PageLayout>
      </WorkLayerStack>
      {confirmDialog}
    </>
  );
}
