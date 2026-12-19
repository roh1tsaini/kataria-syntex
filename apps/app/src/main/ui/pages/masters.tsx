import { useLiveSearchParams } from "@/ui/hooks/use-live-search-params";
import {
  lazy,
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
import { BookOpen, PencilLine, Plus, RotateCcwClock } from "lucide-react";
import { ApiError } from "@kataria-syntex/app-core/api";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import type { RegisterSort } from "@kataria-syntex/app-core/registers";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { toastError } from "@kataria-syntex/app-core/toast";
import {
  MASTER_LISTS,
  type MasterKind,
} from "@kataria-syntex/shared/master-kinds";
import {
  QUALITY_FAMILY_LABELS,
  SHADE_SYSTEM_LABELS,
  TARE_TYPE_LABELS,
  TUBE_MATERIAL_LABELS,
  colorDisplayName,
} from "@kataria-syntex/shared/master-normalize";
import { canWork } from "@kataria-syntex/shared/work-role-core";
import {
  masterKindSchema,
  type MasterRecord,
} from "@kataria-syntex/shared/masters";
import { appQueryClient, registerAccountKey } from "@/lib/query";
import {
  masterDetailQuery,
  masterRegisterPageQuery,
} from "@/lib/master-register-queries";
import { DelayedSkeleton } from "@/ui/hooks/use-loading-delay";
import { useMasters } from "@/store/masters";
import { MasterFormPage } from "@/ui/components/master-form";
const MasterHistoryPage = lazy(() =>
  import("@/ui/components/master-history").then((module) => ({
    default: module.MasterHistoryPage,
  })),
);
import { PageHeader } from "@/ui/components/page-header";
import { PagePrimaryAction } from "@/ui/components/page-primary-action";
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
import { RegisterRowsSkeleton } from "@/ui/components/register-loading";
import {
  RegisterActions,
  RegisterCard,
  RegisterCardActions,
  RegisterTable,
  type RegisterAction,
} from "@/ui/components/register-card";
import {
  REGISTER_NO_MATCH_SEARCH,
  RegisterNoMatches,
  RegisterToolbar,
  RegisterVirtualSpacer,
  RegisterWindowRows,
  SortableHeading,
  TABLE_ROW_ESTIMATE,
  useRegisterWindow,
  type RegisterSortOption,
} from "@/ui/components/register-controls";
import { useDebouncedValue } from "@/ui/hooks/use-debounced-value";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { useSectionChipsScroll } from "@/ui/hooks/use-section-chips-scroll";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { Button } from "@/ui/components/ui/button";
import { CloseButton } from "@/ui/components/icon-button";
import { Skeleton } from "@/ui/components/motion";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
} from "@/ui/components/ui/dialog";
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

/** Each list names what it searches, like the other registers. */
const SEARCH_PLACEHOLDERS: Record<MasterKind, string> = {
  company: "Search companies",
  party: "Search parties",
  color: "Search colors",
  quality: "Search denier or quality",
  tare_item: "Search tare items",
};

/** What each empty list will hold, shown to every reader of the list. */
const EMPTY_DESCRIPTIONS: Record<MasterKind, string> = {
  company: "Company details appear here once added.",
  party: "Suppliers, customers and job workers appear here once added.",
  color: "Saved shades appear here once added.",
  quality: "Denier and quality names appear here once added.",
  tare_item: "Tube, box and bag weights appear here once added.",
};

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

/** The line under a master's name on both layouts. */
type MasterDetail = {
  text: string;
  /** True when the record holds no fact yet and the line is only a stand-in,
   * so a sentence never reads like recorded data. */
  missing: boolean;
};

/** Joins the facts a record holds, or states that it holds none. */
function facts(
  parts: readonly (string | false | null | undefined)[],
  fallback: string,
): MasterDetail {
  const text = parts.filter(Boolean).join(" · ");
  return text ? { text, missing: false } : { text: fallback, missing: true };
}

function details(
  record: MasterRecord,
  partyNames: ReadonlyMap<string, string>,
  recipeCount: number,
): MasterDetail {
  switch (record.kind) {
    case "company":
      return facts(
        [
          (record.phones ?? []).length
            ? record.phones.join(", ")
            : record.mobile,
          record.email,
          record.gstin,
          record.address,
        ],
        "Company details not filled in",
      );
    case "party":
      return facts(
        [
          record.shortCode,
          record.tags.join(", "),
          record.city,
          record.mobile,
          record.printNameOnDocument ? "" : "Name not printed",
          record.locations.length
            ? `${record.locations.length} delivery location${record.locations.length === 1 ? "" : "s"}`
            : "",
          record.jobWorker?.capacityCones
            ? `${record.jobWorker.capacityCones} cones per dye batch`
            : "",
        ],
        "Party details not filled in",
      );
    case "color":
      return facts(
        [
          record.code ? colorDisplayName(record) : "",
          record.code ? SHADE_SYSTEM_LABELS[record.shadeSystem] : "",
          record.partyId === null ? undefined : partyNames.get(record.partyId),
          record.isDark ? "Dark color" : "",
          recipeCount
            ? `${recipeCount} recipe${recipeCount === 1 ? "" : "s"}`
            : "",
        ],
        "Color details not filled in",
      );
    case "tare_item":
      // A tare item always names its type and state, so its line is a fact
      // line even while the weight is unrecorded.
      return {
        text: [
          record.material
            ? `${TUBE_MATERIAL_LABELS[record.material]} ${TARE_TYPE_LABELS[record.type].toLowerCase()}`
            : TARE_TYPE_LABELS[record.type],
          record.grams === null
            ? "Weight not filled in"
            : `${Number((record.grams / 1000).toPrecision(12))} kg per piece`,
          record.active ? "Active" : "Inactive",
        ].join(" · "),
        missing: false,
      };
    case "quality":
      return facts(
        [
          record.family ? QUALITY_FAMILY_LABELS[record.family] : "",
          record.hsnCode ? `HSN ${record.hsnCode}` : "",
          record.tubeColor ? `${record.tubeColor} tube nose` : "",
          record.aliases.length ? `Also ${record.aliases.join(", ")}` : "",
        ],
        "Quality details not filled in",
      );
  }
}

const MasterRegisterRow = memo(function MasterRegisterRow({
  record,
  index,
  isLast,
  start,
  measure,
  canManage,
  info,
  startForm,
  history,
}: {
  record: MasterRecord;
  index: number;
  isLast: boolean;
  start?: number;
  measure: (element: HTMLElement | null) => void;
  canManage: boolean;
  info: MasterDetail | undefined;
  startForm: (record: MasterRecord) => void;
  history: (record: MasterRecord) => void;
}) {
  // The name button opens the record itself; the menu carries the row's
  // other actions, Edit for a manager beside History for everyone.
  const actions: RegisterAction[] = [
    ...(canManage
      ? [
          {
            label: "Edit",
            name: `Edit ${record.name}`,
            icon: PencilLine,
            onSelect: () => startForm(record),
          },
        ]
      : []),
    {
      label: "History",
      name: `Change history for ${record.name}`,
      icon: RotateCcwClock,
      title: "Change history",
      onSelect: () => history(record),
    },
  ];
  if (start !== undefined) {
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
        <button
          type="button"
          className="receipt-title text-left"
          aria-label={`${canManage ? "Edit" : "Details for"} ${record.name}`}
          onClick={() => startForm(record)}
        >
          {record.name}
        </button>
        <p
          className="master-card-info"
          data-missing={info?.missing || undefined}
        >
          {info?.text}
        </p>
        <RegisterCardActions>
          <RegisterActions
            record={record.name}
            actions={actions}
            layout="card"
          />
        </RegisterCardActions>
      </li>
    );
  }
  return (
    <tr data-index={index} ref={measure} data-opens-record="">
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
      <td
        className="text-(length:--text-dense) text-muted-foreground"
        data-missing={info?.missing || undefined}
      >
        {info?.text}
      </td>
      <td className="register-col-actions text-right" data-actions="">
        <div className="register-row-actions">
          <RegisterActions
            record={record.name}
            actions={actions}
            layout="row"
          />
        </div>
      </td>
    </tr>
  );
});

/** Owns the phone card virtualizer so scrolling never re-renders MastersPage chrome. */
const MasterCardList = memo(function MasterCardList({
  records,
  windowKey,
  canManage,
  detailsById,
  startForm,
  history,
}: {
  records: readonly MasterRecord[];
  windowKey: string;
  canManage: boolean;
  detailsById: ReadonlyMap<string, MasterDetail>;
  startForm: (record: MasterRecord | null) => void;
  history: (record: MasterRecord) => void;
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
            canManage={canManage}
            info={detailsById.get(record.id)}
            startForm={startForm}
            history={history}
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
  canManage,
  detailsById,
  startForm,
  history,
  footer,
}: {
  records: readonly MasterRecord[];
  windowKey: string;
  label: string;
  sort: RegisterSort<"name">;
  onSortChange: (next: RegisterSort<"name">) => void;
  canManage: boolean;
  detailsById: ReadonlyMap<string, MasterDetail>;
  startForm: (record: MasterRecord | null) => void;
  history: (record: MasterRecord) => void;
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
            <th scope="col">Details</th>
            <th scope="col" className="register-col-actions text-right">
              Actions
            </th>
          </tr>
        </thead>
        <tbody ref={listRef}>
          <RegisterWindowRows
            items={tableItems}
            colSpan={3}
            renderRow={(virtualRow) => {
              const record = records[virtualRow.index];
              return (
                <MasterRegisterRow
                  key={record.id}
                  record={record}
                  index={virtualRow.index}
                  isLast={virtualRow.index === records.length - 1}
                  measure={tableWindow.measureElement}
                  canManage={canManage}
                  info={detailsById.get(record.id)}
                  startForm={startForm}
                  history={history}
                />
              );
            }}
          />
          <RegisterVirtualSpacer height={tableBottom} colSpan={3} />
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
        <div className="master-dialog-header">
          <DialogTitle>{title}</DialogTitle>
          <DialogClose
            render={<CloseButton className="master-dialog-close" />}
          />
        </div>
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
}: {
  message: string;
  onBack: () => void;
  onRetry: () => void;
}) {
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
        <div className="master-dialog-header">
          <DialogTitle>Master record</DialogTitle>
          <DialogClose
            render={<CloseButton className="master-dialog-close" />}
          />
        </div>
        <div className="master-dialog-body">
          <ScreenNotice
            tone="error"
            action={
              <Button variant="outline" size="sm" onClick={onRetry}>
                Try again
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
  const [searchParams, setSearchParams] = useLiveSearchParams();
  const parsed = masterKindSchema.safeParse(searchParams.get("list"));
  const requestedKind = parsed.success ? parsed.data : "company";
  const listNavRef = useSectionChipsScroll(requestedKind);
  const user = useAuth((state) => state.user);
  const canManage = canWork(user, "masters.manage");
  const account = registerAccountKey(user);
  const [criteriaKind, setCriteriaKind] = useState(requestedKind);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<RegisterSort<"name">>(SORTS[0].sort);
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
  const parties = useMasters((s) => s.parties);
  const acceptRecord = useMasters((s) => s.acceptRecord);
  const setActiveCompany = useMasters((s) => s.setActiveCompany);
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

  const partyNames = useMemo(
    () => new Map(parties.map((party) => [party.id, party.name])),
    [parties],
  );
  const detailsById = useMemo(() => {
    const recipeCounts = new Map(
      pages?.flatMap((page) => Object.entries(page.recipeCounts)),
    );
    return new Map(
      (records ?? []).map((record) => [
        record.id,
        details(record, partyNames, recipeCounts.get(record.id) ?? 0),
      ]),
    );
  }, [pages, records, partyNames]);
  const filtered = records ?? [];
  const viewKey = useMemo(
    () => JSON.stringify([kind, searchQuery, sort]),
    [kind, searchQuery, sort],
  );
  const phone = useFormFactor();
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
  const history = useCallback(
    (record: MasterRecord) => {
      appendLayer({ kind: "history", id: record.id });
    },
    [appendLayer],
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
      const loadingTitle =
        layer.kind === "history"
          ? "Change history"
          : `${canManage ? (layer.id ? "Edit" : "Add") : "View"} ${list.singular}`;
      return (
        <MasterLoadingDialog
          key={`${layer.kind}:${index}`}
          title={loadingTitle}
          onBack={() => closeLayers(index)}
        />
      );
    }
    if (layer.kind === "form") {
      if (layer.id === null) {
        return (
          <MasterFormPage
            key={`${kind}:form:new`}
            kind={kind}
            editing={null}
            onBack={() => closeLayers(index)}
            onSaved={(savedRecord) => formSaved(savedRecord, false)}
          />
        );
      }
      if (!record) return null;
      return (
        <MasterFormPage
          key={`${kind}:form:${record.id}`}
          kind={kind}
          editing={record}
          onBack={() => closeLayers(index)}
          onSaved={(savedRecord) => formSaved(savedRecord, true)}
        />
      );
    }
    if (!record) return null;
    return (
      <Suspense
        key={`history:${record.id}:${index}`}
        fallback={
          <MasterLoadingDialog
            title="Change history"
            onBack={() => closeLayers(index)}
          />
        }
      >
        <MasterHistoryPage
          key={record.id}
          record={record}
          onBack={() => closeLayers(index)}
          onRestored={saved}
        />
      </Suspense>
    );
  };
  const addLabel = `Add ${list.singular}`;
  return (
    <>
      <div className="work-page-host">
        <PageLayout>
          <PageHeader
            title="Masters"
            titleRef={registerTitleRef}
            action={
              <>
                {canManage && (
                  <PagePrimaryAction
                    disabled={changingList || records === null}
                    onClick={() => startForm(null)}
                    icon={<Plus aria-hidden />}
                    label={addLabel}
                  />
                )}
              </>
            }
          />
          <div className="flex flex-col gap-2">
            <nav aria-label="Master lists">
              <div ref={listNavRef} className="section-chips master-list-nav">
                {MASTER_LISTS.map((item) => (
                  <Link
                    key={item.kind}
                    to={`/masters?list=${item.kind}`}
                    aria-current={
                      item.kind === requestedKind ? "page" : undefined
                    }
                    onFocus={() => warmSiblingList(item.kind)}
                    onPointerEnter={() => warmSiblingList(item.kind)}
                    className="section-chip"
                  >
                    {item.label}
                  </Link>
                ))}
              </div>
            </nav>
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
              <RegisterToolbar
                title={list.label}
                // The list's scope belongs with its title and count, not in
                // a separate block under the list chips.
                description={list.description}
                loading={records === null}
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
              />
              <RegisterCard className="master-register">
                {records === null ? (
                  <DelayedSkeleton
                    reserve={
                      <div className="register-loading-reserve" aria-hidden />
                    }
                  >
                    <RegisterRowsSkeleton
                      kind="masters"
                      label={`Loading ${list.label.toLowerCase()}…`}
                    />
                  </DelayedSkeleton>
                ) : firstPage?.total === 0 ? (
                  <Empty className="register-empty">
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <BookOpen aria-hidden />
                      </EmptyMedia>
                      <EmptyTitle>{list.emptyTitle}</EmptyTitle>
                      <EmptyDescription>
                        {EMPTY_DESCRIPTIONS[kind]}
                      </EmptyDescription>
                    </EmptyHeader>
                  </Empty>
                ) : filtered.length === 0 ? (
                  <RegisterNoMatches
                    description={REGISTER_NO_MATCH_SEARCH}
                    onClear={() => setSearch("")}
                  />
                ) : (
                  <>
                    {revealStart}
                    {!phone ? (
                      <MasterTableList
                        records={filtered}
                        windowKey={viewKey}
                        label={list.label}
                        sort={sort}
                        onSortChange={setSort}
                        canManage={canManage}
                        detailsById={detailsById}
                        startForm={startForm}
                        history={history}
                        footer={revealEnd}
                      />
                    ) : (
                      <MasterCardList
                        records={filtered}
                        windowKey={viewKey}
                        canManage={canManage}
                        detailsById={detailsById}
                        startForm={startForm}
                        history={history}
                      />
                    )}
                    {phone && revealEnd}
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
