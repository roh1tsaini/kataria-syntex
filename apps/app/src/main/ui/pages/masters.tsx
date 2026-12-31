import { slashTitle } from "@/ui/components/heading-text";
import { useLiveSearchParams } from "@/ui/hooks/use-live-search-params";
import { useIdlePreload } from "@/ui/hooks/use-idle-preload";
import { MASTER_NOUNS } from "@/ui/lib/register-nouns";
import {
  memo,
  Suspense,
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
import { LazyLoadBoundary } from "@/ui/components/ui/lazy-boundary";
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
  RegisterColumns,
  RegisterRowsSkeleton,
  registerTableStyle,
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
  RegisterTable,
  type RegisterAction,
} from "@/ui/components/register-card";
import {
  RegisterNoMatches,
  RegisterToolbar,
  RegisterVirtualSpacer,
  RegisterWindowRows,
  SortableHeading,
  TABLE_ROW_ESTIMATE,
  useRegisterWindow,
  type RegisterSortOption,
} from "@/ui/components/register-controls";
import { useRestartState } from "@/ui/hooks/use-restart-state";
import { useDebouncedValue } from "@/ui/hooks/use-debounced-value";
import { useFormFactor, useWideLayout } from "@/ui/hooks/use-form-factor";
import { useSectionChipsScroll } from "@/ui/hooks/use-section-chips-scroll";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { useConfirm } from "@/ui/components/confirm-dialog";
import { Button } from "@/ui/components/ui/button";
import { WorkLayerStack } from "@/ui/components/work-layer-stack";
import { WorkPage } from "@/ui/components/work-page";
import {
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/ui/components/ui/empty";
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
  quality: "Search denier or quality",
  tare_item: "Search tare items",
};

function masterTitle(singular: string): string {
  return singular.slice(0, 1).toUpperCase() + singular.slice(1);
}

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

const MasterRegisterRow = memo(function MasterRegisterRow({
  record,
  index,
  isLast,
  start,
  measure,
  onOpen,
  onEdit,
  onDelete,
}: {
  record: MasterRecord;
  index: number;
  isLast: boolean;
  start?: number;
  measure: (element: HTMLElement | null) => void;
  onOpen: (record: MasterRecord) => void;
  onEdit: ((record: MasterRecord) => void) | null;
  onDelete: ((record: MasterRecord) => void) | null;
}) {
  const actions: RegisterAction[] = [];
  if (onEdit)
    actions.push({
      label: "Edit",
      name: `Edit ${record.name}`,
      icon: PencilLine,
      onSelect: () => onEdit(record),
    });
  if (onDelete)
    actions.push({
      label: "Delete",
      name: `Delete ${record.name}`,
      icon: Trash,
      destructive: true,
      onSelect: () => onDelete(record),
    });
  if (start !== undefined) {
    const facts = cardFacts(record);
    return (
      <li
        data-index={index}
        data-last={isLast ? "" : undefined}
        ref={measure}
        className="receipt-card"
        style={{
          transform: `translateY(${start}px)`,
        }}
      >
        <RegisterCardHead
          actions={
            actions.length > 0 ? (
              <RegisterActions record={record.name} actions={actions} />
            ) : null
          }
        >
          <button
            type="button"
            className="receipt-title text-left"
            onClick={() => onOpen(record)}
          >
            {record.name}
          </button>
          {facts.length > 0 && <RegisterCardFacts facts={facts} />}
        </RegisterCardHead>
      </li>
    );
  }
  return (
    <tr data-index={index} ref={measure} data-opens-record="">
      <td>
        <button
          type="button"
          className="record-link text-left"
          onClick={() => onOpen(record)}
        >
          {record.name}
        </button>
      </td>
      {renderMasterCells(record)}
      {actions.length > 0 && (
        <td className="register-col-actions text-right" data-actions="">
          <div className="register-row-actions">
            <RegisterActions record={record.name} actions={actions} />
          </div>
        </td>
      )}
    </tr>
  );
});

/** Owns the phone card virtualizer so scrolling never re-renders MastersPage chrome. */
const MasterCardList = memo(function MasterCardList({
  records,
  label,
  windowKey,
  onOpen,
  onEdit,
  onDelete,
}: {
  records: readonly MasterRecord[];
  label: string;
  windowKey: string;
  onOpen: (record: MasterRecord) => void;
  onEdit: ((record: MasterRecord) => void) | null;
  onDelete: ((record: MasterRecord) => void) | null;
}) {
  const listRef = useRef<HTMLUListElement | null>(null);
  const cardsWindow = useRegisterWindow(records, listRef, 112, {
    enabled: true,
    anchorIsList: true,
    windowKey,
    list: label,
  });
  const cardsItems = cardsWindow.getVirtualItems();
  const cardsHeight = cardsWindow.getTotalSize();
  return (
    <ul
      ref={listRef}
      className="receipt-cards register-virtual-list"
      style={{ height: cardsHeight }}
    >
      {cardsItems.map((virtualRow) => {
        const record = records[virtualRow.index];
        return (
          <MasterRegisterRow
            key={record.id}
            record={record}
            index={virtualRow.index}
            isLast={virtualRow.index === records.length - 1}
            start={virtualRow.start}
            measure={cardsWindow.measureElement}
            onOpen={onOpen}
            onEdit={onEdit}
            onDelete={onDelete}
          />
        );
      })}
    </ul>
  );
});

/** Owns the wide table virtualizer so scrolling never re-renders MastersPage chrome. */
const MasterTableList = memo(function MasterTableList({
  kind,
  records,
  windowKey,
  label,
  sort,
  onSortChange,
  onOpen,
  onEdit,
  onDelete,
  footer,
}: {
  kind: MasterKind;
  records: readonly MasterRecord[];
  windowKey: string;
  label: string;
  sort: RegisterSort<"name">;
  onSortChange: (next: RegisterSort<"name">) => void;
  onOpen: (record: MasterRecord) => void;
  onEdit: ((record: MasterRecord) => void) | null;
  onDelete: ((record: MasterRecord) => void) | null;
  footer: ReactNode;
}) {
  const listRef = useRef<HTMLTableSectionElement | null>(null);
  const tableWindow = useRegisterWindow(records, listRef, TABLE_ROW_ESTIMATE, {
    enabled: true,
    anchorIsList: true,
    windowKey,
    list: label,
  });
  const tableItems = tableWindow.getVirtualItems();
  const tableBottom =
    tableWindow.getTotalSize() - (tableItems.at(-1)?.end ?? 0);
  const hasActions = Boolean(onEdit || onDelete);
  const { skeletonKind } = masterListRowLayout(kind, hasActions);
  const extraCols =
    kind === "company" || kind === "party" ? 3 : kind === "tare_item" ? 2 : 0;
  const columnCount = 1 + extraCols + (hasActions ? 1 : 0);
  return (
    <RegisterTable
      label={`${label} records`}
      criteriaKey={windowKey}
      footer={footer}
    >
      <table
        className="data-table master-table"
        style={registerTableStyle(skeletonKind)}
      >
        <caption className="sr-only">{label}</caption>
        <RegisterColumns kind={skeletonKind} />
        <thead>
          <tr>
            <SortableHeading
              column="name"
              sort={sort}
              onSortChange={onSortChange}
            >
              Name
            </SortableHeading>
            {renderMasterHeaders(kind)}
            {hasActions && (
              <th scope="col" className="register-col-actions text-right">
                Actions
              </th>
            )}
          </tr>
        </thead>
        <tbody ref={listRef}>
          <RegisterWindowRows
            items={tableItems}
            colSpan={columnCount}
            renderRow={(virtualRow) => {
              const record = records[virtualRow.index];
              return (
                <MasterRegisterRow
                  key={record.id}
                  record={record}
                  index={virtualRow.index}
                  isLast={virtualRow.index === records.length - 1}
                  measure={tableWindow.measureElement}
                  onOpen={onOpen}
                  onEdit={onEdit}
                  onDelete={onDelete}
                />
              );
            }}
          />
          <RegisterVirtualSpacer height={tableBottom} colSpan={columnCount} />
        </tbody>
      </table>
    </RegisterTable>
  );
});

function MasterErrorPage({
  title,
  message,
  onBack,
  onRetry,
  retryLabel = "Try again",
}: {
  title: string;
  message: string;
  onBack: () => void;
  onRetry: () => void;
  retryLabel?: string;
}) {
  return (
    <WorkPage id="master-error" width="compact" title={title} onBack={onBack}>
      <ScreenNotice
        tone="error"
        action={
          <Button variant="outline" size="sm" onClick={onRetry}>
            {retryLabel}
          </Button>
        }
      >
        {message}
      </ScreenNotice>
    </WorkPage>
  );
}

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

  const filtered = records ?? [];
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
      void confirm({
        title: "Move to Recycle bin?",
        confirmLabel: "Delete",
        destructive: true,
        onConfirm: async () => {
          try {
            await deleteMasterRecord(record.kind, record.id);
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
    [account, closeLayers, confirm, removeRecord],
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
  const viewTitle = masterTitle(list.singular);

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
              <LazyLoadBoundary
                fallback={
                  <MasterErrorPage
                    title={addLabel}
                    message="This form could not load. Close it and try again."
                    retryLabel="Close"
                    onBack={back}
                    onRetry={back}
                  />
                }
              >
                <Suspense
                  fallback={
                    <MasterFormSkeleton
                      kind={kind}
                      title={addLabel}
                      onBack={back}
                    />
                  }
                >
                  <MasterFormPage
                    kind={kind}
                    editing={null}
                    onBack={back}
                    onSaved={(savedRecord) =>
                      formSaved(savedRecord, false, index)
                    }
                  />
                </Suspense>
              </LazyLoadBoundary>
            );
          } else if (
            detail?.error &&
            !(detail.error instanceof ApiError && detail.error.status === 404)
          ) {
            content = (
              <MasterErrorPage
                title={listedName ?? viewTitle}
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
                  title={listedName && slashTitle(listedName, "Edit")}
                  onBack={back}
                />
              ) : (
                <MasterDetailsSkeleton
                  kind={kind}
                  title={listedName}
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
              <LazyLoadBoundary
                fallback={
                  <MasterErrorPage
                    title={slashTitle(record.name, "Edit")}
                    message="This form could not load. Close it and try again."
                    retryLabel="Close"
                    onBack={back}
                    onRetry={back}
                  />
                }
              >
                <Suspense
                  fallback={
                    <MasterFormSkeleton
                      kind={kind}
                      editing
                      title={slashTitle(record.name, "Edit")}
                      onBack={back}
                    />
                  }
                >
                  <MasterFormPage
                    kind={kind}
                    editing={record}
                    onBack={back}
                    onSaved={(savedRecord) =>
                      formSaved(savedRecord, true, index)
                    }
                  />
                </Suspense>
              </LazyLoadBoundary>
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
          {error && records !== null && (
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
          <section
            className="register-section"
            inert={records === null && !error}
          >
            <RegisterToolbar
              srOnlyTitle
              title={list.label}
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
              filters={[]}
              onClearFilters={() => undefined}
              onClearAll={() => setSearch("")}
              actions={wide ? addAction : undefined}
              noun={MASTER_NOUNS[kind]}
              lead={listNav}
            />
            <RegisterCard className="master-register">
              {error && records === null ? (
                <div className="m-3 md:m-4">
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
                </div>
              ) : records === null ? (
                <RegisterRowsSkeleton
                  kind={rowLayout.skeletonKind}
                  list={list.label}
                  label={`Loading ${list.label.toLowerCase()}…`}
                />
              ) : firstPage?.total === 0 ? (
                <Empty className="register-empty">
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <NotebookTabs aria-hidden />
                    </EmptyMedia>
                    <EmptyTitle>{list.emptyTitle}</EmptyTitle>
                  </EmptyHeader>
                </Empty>
              ) : filtered.length === 0 ? (
                <RegisterNoMatches onClear={() => setSearch("")} />
              ) : (
                <>
                  {revealStart}
                  {!phone ? (
                    <MasterTableList
                      key={kind}
                      kind={kind}
                      records={filtered}
                      windowKey={viewKey}
                      label={list.label}
                      sort={sort}
                      onSortChange={setSort}
                      onOpen={openView}
                      onEdit={canEdit ? openEdit : null}
                      onDelete={canDelete ? deleteRecord : null}
                      footer={revealEnd}
                    />
                  ) : (
                    <MasterCardList
                      label={list.label}
                      records={filtered}
                      windowKey={viewKey}
                      onOpen={openView}
                      onEdit={canEdit ? openEdit : null}
                      onDelete={canDelete ? deleteRecord : null}
                    />
                  )}
                  {phone && revealEnd}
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
