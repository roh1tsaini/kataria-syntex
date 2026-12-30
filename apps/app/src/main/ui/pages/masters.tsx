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
  type CSSProperties,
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
import { fmtKg } from "@kataria-syntex/shared/format";
import { deleteMasterRecord } from "@/lib/business-api";
import { lazyRoute } from "@/lib/lazy-route";
import { appQueryClient, registerAccountKey } from "@/lib/query";
import {
  masterDetailQuery,
  masterRegisterPageQuery,
} from "@/lib/master-register-queries";
import { DelayedSkeleton } from "@/ui/hooks/use-loading-delay";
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
  RegisterRowsSkeleton,
  masterListRowLayout,
} from "@/ui/components/register-loading";
import {
  RegisterActions,
  RegisterCard,
  RegisterCardActions,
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
import {
  listWidth,
  measureEms,
  rememberedListWidth,
  rememberListWidth,
} from "@/ui/lib/list-width";
import { useDebouncedValue } from "@/ui/hooks/use-debounced-value";
import { useFormFactor, useWideLayout } from "@/ui/hooks/use-form-factor";
import { useSectionChipsScroll } from "@/ui/hooks/use-section-chips-scroll";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { useConfirm } from "@/ui/components/confirm-dialog";
import { Button } from "@/ui/components/ui/button";
import { CloseButton } from "@/ui/components/icon-button";
import { Skeleton } from "@/ui/components/motion";
import { SheetTopBar } from "@/ui/components/ui/sheet-top-bar";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
} from "@/ui/components/ui/dialog";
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

type MasterLayer = { kind: "form"; id: string | null };

/** Master create and edit open as dedicated work pages. */
const masterLayers = createWorkLayers<MasterLayer>(
  (part) => {
    if (part === "form") return { kind: "form", id: null };
    const formMatch = /^form:(.+)$/.exec(part);
    if (formMatch && isWorkLayerId(formMatch[1]))
      return { kind: "form", id: formMatch[1] };
    return null;
  },
  (layer) => (layer.id === null ? "form" : `form:${layer.id}`),
);

/** The line under a master's name on both layouts. */
type MasterDetail = { text: string };

/** Joins the facts a record holds, or omits the line when it holds none. */
function facts(
  parts: readonly (string | false | null | undefined)[],
): MasterDetail | undefined {
  const text = parts.filter(Boolean).join(" · ");
  return text ? { text } : undefined;
}

function details(record: MasterRecord): MasterDetail | undefined {
  switch (record.kind) {
    case "company":
      return facts([
        record.phones.join(", "),
        record.email,
        record.gstin,
        record.address,
      ]);
    case "party":
      return facts([
        record.mobile,
        record.gstin,
        record.locations.length
          ? `${record.locations.length} address${record.locations.length === 1 ? "" : "es"}`
          : "",
      ]);
    case "color":
      // A color holds only its name, so its row carries no details line.
      return undefined;
    case "quality":
      // A quality holds only its name, so its row carries no details line.
      return undefined;
    case "tare_item":
      return {
        text: `${fmtKg(record.weightKg ?? 0)} kg · ${TARE_APPLIES_TO_LABELS[record.appliesTo]}`,
      };
  }
}

const MasterRegisterRow = memo(function MasterRegisterRow({
  record,
  index,
  isLast,
  start,
  measure,
  info,
  startForm,
  onDelete,
}: {
  record: MasterRecord;
  index: number;
  isLast: boolean;
  start?: number;
  measure: (element: HTMLElement | null) => void;
  info: MasterDetail | undefined;
  /** Null without Edit, or for firms when not a manager. */
  startForm: ((record: MasterRecord) => void) | null;
  onDelete: ((record: MasterRecord) => void) | null;
}) {
  // The name button opens the record itself; the menu carries the row's
  // other actions, Edit and Delete.
  const actions: RegisterAction[] = [];
  if (startForm)
    actions.push({
      label: "Edit",
      name: `Edit ${record.name}`,
      icon: PencilLine,
      onSelect: () => startForm(record),
    });
  if (onDelete)
    actions.push({
      label: "Delete",
      name: `Delete ${record.name}`,
      icon: Trash,
      destructive: true,
      onSelect: () => onDelete(record),
    });
  // One mapping owns how this list paints its rows, so the card, the wide
  // row and the loading skeleton never drift apart.
  const { hasDetails } = masterListRowLayout(record.kind);
  if (start !== undefined) {
    const titleButton = startForm ? (
      <button
        type="button"
        className="receipt-title text-left"
        aria-label={`Edit ${record.name}`}
        onClick={() => startForm(record)}
      >
        {record.name}
      </button>
    ) : (
      <p className="receipt-title">{record.name}</p>
    );
    const infoLine = info ? (
      <p className="master-card-info">{info.text}</p>
    ) : null;
    const menu = <RegisterActions record={record.name} actions={actions} />;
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
        <RegisterCardHead actions={actions.length > 0 ? menu : null}>
          {titleButton}
          {infoLine}
        </RegisterCardHead>
      </li>
    );
  }
  return (
    <tr data-index={index} ref={measure} data-opens-record="">
      <td>
        {startForm ? (
          <button
            type="button"
            className="record-link text-left"
            aria-label={`Edit ${record.name}`}
            onClick={() => startForm(record)}
          >
            {record.name}
          </button>
        ) : (
          <span className="font-medium text-foreground">{record.name}</span>
        )}
      </td>
      {hasDetails && (
        <td className="text-(length:--text-dense) text-muted-foreground">
          {info?.text}
        </td>
      )}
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
  windowKey,
  detailsById,
  startForm,
  onDelete,
}: {
  records: readonly MasterRecord[];
  windowKey: string;
  detailsById: ReadonlyMap<string, MasterDetail | undefined>;
  startForm: ((record: MasterRecord | null) => void) | null;
  onDelete: ((record: MasterRecord) => void) | null;
}) {
  const listRef = useRef<HTMLUListElement | null>(null);
  const cardsWindow = useRegisterWindow(records, listRef, 112, {
    enabled: true,
    anchorIsList: true,
    windowKey,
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
            info={detailsById.get(record.id)}
            startForm={startForm}
            onDelete={onDelete}
          />
        );
      })}
    </ul>
  );
});

/** Owns the wide table virtualizer so scrolling never re-renders MastersPage chrome. */
const MasterTableList = memo(function MasterTableList({
  records,
  windowKey,
  label,
  sort,
  onSortChange,
  hasDetails,
  detailsById,
  startForm,
  onDelete,
  footer,
}: {
  records: readonly MasterRecord[];
  windowKey: string;
  label: string;
  sort: RegisterSort<"name">;
  onSortChange: (next: RegisterSort<"name">) => void;
  /** Lists whose records hold no facts paint no Details column. */
  hasDetails: boolean;
  detailsById: ReadonlyMap<string, MasterDetail | undefined>;
  startForm: ((record: MasterRecord | null) => void) | null;
  onDelete: ((record: MasterRecord) => void) | null;
  footer: ReactNode;
}) {
  const listRef = useRef<HTMLTableSectionElement | null>(null);
  const tableWindow = useRegisterWindow(records, listRef, TABLE_ROW_ESTIMATE, {
    enabled: true,
    anchorIsList: true,
    windowKey,
  });
  const tableItems = tableWindow.getVirtualItems();
  const tableBottom =
    tableWindow.getTotalSize() - (tableItems.at(-1)?.end ?? 0);
  const hasActions = Boolean(startForm || onDelete);
  const columnCount = 1 + (hasDetails ? 1 : 0) + (hasActions ? 1 : 0);
  return (
    <RegisterTable
      label={`${label} records`}
      criteriaKey={windowKey}
      footer={footer}
    >
      <table className="data-table master-table">
        <caption className="sr-only">{label}</caption>
        <thead>
          <tr>
            <SortableHeading
              column="name"
              sort={sort}
              onSortChange={onSortChange}
            >
              Name
            </SortableHeading>
            {hasDetails && <th scope="col">Details</th>}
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
                  info={detailsById.get(record.id)}
                  startForm={startForm}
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

/** A popup skeleton shown while a layer's record loads, with a working Close. */
function MasterLoadingDialog({
  title,
  onBack,
}: {
  title: string;
  onBack: () => void;
}) {
  const phone = useFormFactor();
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) onBack();
      }}
    >
      <DialogContent
        presentation="form"
        className="master-dialog"
        showCloseButton={false}
      >
        {phone ? (
          <SheetTopBar
            title={title}
            back={{ label: "Close", onClick: onBack }}
          />
        ) : (
          <div className="master-dialog-header">
            <DialogTitle>{title}</DialogTitle>
            <DialogClose
              render={<CloseButton className="master-dialog-close" />}
            />
          </div>
        )}
        <div className="master-dialog-body" role="status" aria-label="Loading…">
          <div className="work-loading-fields" aria-hidden>
            {[0, 1, 2, 3].map((field) => (
              <Skeleton
                key={field}
                className="h-(--control-h) w-full rounded-(--radius-control)"
              />
            ))}
          </div>
          <Skeleton
            className="h-24 w-full rounded-(--radius-control)"
            aria-hidden
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** A popup error shown when a layer's record fails to load. */
function MasterErrorDialog({
  message,
  onBack,
  onRetry,
  retryLabel = "Try again",
}: {
  message: string;
  onBack: () => void;
  onRetry: () => void;
  retryLabel?: string;
}) {
  const phone = useFormFactor();
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) onBack();
      }}
    >
      <DialogContent
        presentation="form"
        className="master-dialog"
        showCloseButton={false}
        data-work-page="master-error"
      >
        {phone ? (
          <SheetTopBar
            title="Master record"
            back={{ label: "Close", onClick: onBack }}
          />
        ) : (
          <div className="master-dialog-header">
            <DialogTitle>Master record</DialogTitle>
            <DialogClose
              render={<CloseButton className="master-dialog-close" />}
            />
          </div>
        )}
        <div className="master-dialog-body">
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
        </div>
      </DialogContent>
    </Dialog>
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
    placeholderData: (previous, query) =>
      query?.queryKey[1] === account ? previous : undefined,
  });
  const pages = query.data?.pages;
  const firstPage = pages?.[0];
  const kind = firstPage?.kind ?? requestedKind;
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
  const changingList = kind !== requestedKind;
  const error =
    query.error && !query.isFetchNextPageError
      ? friendlyError(query.error)
      : null;
  const list =
    MASTER_LISTS.find((item) => item.kind === kind) ?? MASTER_LISTS[0];
  // One mapping owns the list's row shape for the table, the cards and the
  // loading skeleton alike.
  const rowLayout = masterListRowLayout(kind);
  // Firms are managed by managers only; every other list follows Masters.
  const access = useAccess("masters");
  const manager = useIsManager();
  const canEdit = kind === "company" ? manager : access.edit;
  const canDelete = kind === "company" ? manager : access.remove;
  const acceptRecord = useMasters((s) => s.acceptRecord);
  const removeRecord = useMasters((s) => s.removeRecord);
  const setActiveCompany = useMasters((s) => s.setActiveCompany);
  const { confirm, dialog: confirmDialog } = useConfirm();
  const registerTitleRef = useRef<HTMLHeadingElement>(null);
  // The task stack is derived from the URL: browser/Android Back walks the
  // open pages, and a reload restores them.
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
    ...new Set(layers.flatMap((layer) => (layer.id ? [layer.id] : []))),
  ];
  const detailQueries = useQueries({
    queries: detailIds.map((id) => ({
      ...masterDetailQuery(account, requestedKind, id),
      enabled: Boolean(account),
    })),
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

  // Opening Masters prefetches the sibling lists once the active list has
  // settled, so switching lists shows rows instead of a skeleton; the
  // active read always finishes first and is never competed with.
  useEffect(() => {
    if (!account || !query.isSuccess || changingList) return;
    for (const { kind: sibling } of MASTER_LISTS) {
      if (sibling !== kind)
        void appQueryClient.prefetchInfiniteQuery(
          masterRegisterPageQuery(account, sibling),
        );
    }
  }, [account, changingList, kind, query.isSuccess]);

  // Chip hover/focus warms the sibling both at its default shape (what a
  // switch lands on, since switching resets search and sort) and at the
  // shape currently on screen, when that differs.
  const warmSiblingList = (sibling: MasterKind) => {
    void appQueryClient.prefetchInfiniteQuery(
      masterRegisterPageQuery(account, sibling),
    );
    if (registerCriteria.q || registerCriteria.direction !== "asc")
      void appQueryClient.prefetchInfiniteQuery(
        masterRegisterPageQuery(account, sibling, registerCriteria),
      );
  };

  const detailsById = useMemo(() => {
    return new Map(
      (records ?? []).map((record) => [record.id, details(record)]),
    );
  }, [records]);
  const filtered = records ?? [];
  const viewKey = useMemo(
    () => JSON.stringify([kind, searchQuery, sort]),
    [kind, searchQuery, sort],
  );
  const phone = useFormFactor();
  const wide = useWideLayout();
  // The list takes its width from its own words when it opens, and keeps it
  // while it is searched, scrolled or edited. Only another list changes it.
  const [openedWidth, setOpenedWidth] = useState<{
    kind: MasterKind;
    width: number;
  } | null>(null);
  const searched = search.trim() !== "" || searchQuery.trim() !== "";
  if (records?.length && openedWidth?.kind !== kind && !searched)
    setOpenedWidth({
      kind,
      width: listWidth(
        records.map((record) => ({
          name: record.name,
          detail: detailsById.get(record.id)?.text,
        })),
        rowLayout.hasDetails,
        measureEms,
      ),
    });
  const width =
    openedWidth?.kind === kind
      ? openedWidth.width
      : rememberedListWidth(list.label);
  useEffect(() => {
    if (openedWidth?.kind === kind)
      rememberListWidth(list.label, openedWidth.width);
  }, [openedWidth, kind, list.label]);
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
    const error = layer.id ? detailById.get(layer.id)?.error : null;
    return error instanceof ApiError && error.status === 404;
  });
  useEffect(() => {
    if (missing === -1) return;
    toastError("That record isn't available anymore.");
    closeLayers(missing);
  }, [missing, closeLayers]);
  const startForm = useCallback(
    (record: MasterRecord | null) => {
      appendLayer({ kind: "form", id: record?.id ?? null });
    },
    [appendLayer],
  );
  const saved = (record: MasterRecord) => {
    if (registerAccountKey(useAuth.getState().user) !== account) return;
    acceptRecord(record);
  };
  const formSaved = (record: MasterRecord, editing: boolean) => {
    const accountMatches =
      registerAccountKey(useAuth.getState().user) === account;
    const hadActiveCompany = Boolean(useMasters.getState().activeCompanyId);
    const shouldSelect =
      accountMatches &&
      !editing &&
      record.kind === "company" &&
      (searchParams.get("select") === "1" || !hadActiveCompany);
    saved(record);
    closeLayers(layers.length - 1);
    if (shouldSelect) setActiveCompany(record.id);
  };
  const deleteRecord = useCallback(
    (record: MasterRecord) => {
      void confirm({
        title: "Move to Recycle bin?",
        confirmLabel: "Delete",
        destructive: true,
        onConfirm: async () => {
          try {
            await deleteMasterRecord(record.kind, record.id);
            const current = registerAccountKey(useAuth.getState().user);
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
            toastSuccess("Moved to the Recycle bin");
          } catch (error) {
            toastError("Could not delete", friendlyError(error));
            throw error;
          }
        },
      });
    },
    [account, confirm, removeRecord],
  );
  const renderLayer = (layer: MasterLayer, index: number) => {
    // Only the top layer renders; each layer is a popup Dialog over the
    // register, which stays mounted and visible underneath.
    if (index !== layers.length - 1) return null;
    const detail = layer.id ? detailById.get(layer.id) : undefined;
    const detailRecord = detail?.data?.record;
    const record = detailRecord?.kind === kind ? detailRecord : undefined;
    if (
      detail?.error &&
      !(detail.error instanceof ApiError && detail.error.status === 404)
    )
      return (
        <MasterErrorDialog
          key={`${layer.kind}:${index}`}
          message={friendlyError(detail.error)}
          onBack={() => closeLayers(index)}
          onRetry={() => void detail.refetch()}
        />
      );
    if ((layer.id && !record) || changingList) {
      // The heading of the layer being opened is static per list and mode,
      // so the loading popup already shows it.
      const loadingTitle = `${layer.id ? "Edit" : "Add"} ${list.singular}`;
      return (
        <MasterLoadingDialog
          key={`${layer.kind}:${index}`}
          title={loadingTitle}
          onBack={() => closeLayers(index)}
        />
      );
    }
    if (layer.id === null) {
      return (
        <LazyLoadBoundary
          key={`${kind}:form:new`}
          fallback={
            <MasterErrorDialog
              message="This form could not load. Close it and try again."
              retryLabel="Close"
              onBack={() => closeLayers(index)}
              onRetry={() => closeLayers(index)}
            />
          }
        >
          <Suspense
            fallback={
              <MasterLoadingDialog
                title={`Add ${list.singular}`}
                onBack={() => closeLayers(index)}
              />
            }
          >
            <MasterFormPage
              kind={kind}
              editing={null}
              onBack={() => closeLayers(index)}
              onSaved={(savedRecord) => formSaved(savedRecord, false)}
            />
          </Suspense>
        </LazyLoadBoundary>
      );
    }
    if (!record) return null;
    return (
      <LazyLoadBoundary
        key={`${kind}:form:${record.id}`}
        fallback={
          <MasterErrorDialog
            message="This form could not load. Close it and try again."
            retryLabel="Close"
            onBack={() => closeLayers(index)}
            onRetry={() => closeLayers(index)}
          />
        }
      >
        <Suspense
          fallback={
            <MasterLoadingDialog
              title={`Edit ${list.singular}`}
              onBack={() => closeLayers(index)}
            />
          }
        >
          <MasterFormPage
            kind={kind}
            editing={record}
            onBack={() => closeLayers(index)}
            onSaved={(savedRecord) => formSaved(savedRecord, true)}
          />
        </Suspense>
      </LazyLoadBoundary>
    );
  };
  const addLabel = `Add ${list.singular}`;
  const addAction = canEdit && (
    <PagePrimaryAction
      disabled={changingList || (records === null && !error)}
      onClick={() => startForm(null)}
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
  return (
    <>
      <div className="work-page-host">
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
            className="register-section fitted-list"
            style={{ "--fitted-list-w": width } as CSSProperties}
            inert={changingList || (records === null && !error)}
          >
            {wide && listNav}
            <RegisterToolbar
              srOnlyTitle
              title={list.label}
              loading={records === null && !error}
              count={firstPage?.count ?? (error ? 0 : undefined)}
              total={firstPage?.total ?? (error ? 0 : undefined)}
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
              lead={wide ? undefined : listNav}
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
                <DelayedSkeleton
                  reserve={
                    <div className="register-loading-reserve" aria-hidden />
                  }
                >
                  <RegisterRowsSkeleton
                    kind={rowLayout.skeletonKind}
                    list={list.label}
                    label={`Loading ${list.label.toLowerCase()}…`}
                  />
                </DelayedSkeleton>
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
                      // The table names its register kind from its own
                      // column labels once, so a list switch remounts it
                      // rather than keeping the previous list's kind.
                      key={kind}
                      records={filtered}
                      windowKey={viewKey}
                      label={list.label}
                      sort={sort}
                      onSortChange={setSort}
                      hasDetails={rowLayout.hasDetails}
                      detailsById={detailsById}
                      startForm={canEdit ? startForm : null}
                      onDelete={canDelete ? deleteRecord : null}
                      footer={revealEnd}
                    />
                  ) : (
                    <MasterCardList
                      records={filtered}
                      windowKey={viewKey}
                      detailsById={detailsById}
                      startForm={canEdit ? startForm : null}
                      onDelete={canDelete ? deleteRecord : null}
                    />
                  )}
                  {phone && revealEnd}
                </>
              )}
            </RegisterCard>
          </section>
        </PageLayout>
      </div>
      {layers.map(renderLayer)}
      {confirmDialog}
    </>
  );
}
