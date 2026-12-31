import {
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
} from "react";
import { useQuery } from "@tanstack/react-query";
import { Palette, PencilLine, Plus, SearchX, Trash } from "lucide-react";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import type { RegisterSort } from "@kataria-syntex/app-core/registers";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import {
  toastError,
  toastSuccess,
  toastUpdate,
} from "@kataria-syntex/app-core/toast";
import {
  colorRecipeLabel,
  sortColorRecipes,
  type ColorRecipeRecord,
} from "@kataria-syntex/shared/color-recipes";
import { foldSearch } from "@kataria-syntex/shared/format";
import {
  colorRecipesKey,
  colorRecipesQueryOptions,
  deleteColorRecipe,
} from "@/lib/color-recipes-api";
import { appQueryClient, registerAccountKey } from "@/lib/query";
import { useMasters } from "@/store/masters";
import { useConfirm } from "@/ui/components/confirm-dialog";
import { ColorRecipeDetailsPage } from "@/ui/components/color-recipe-details";
import { ColorRecipeFormPage } from "@/ui/components/color-recipe-form";
import {
  ColorRecipeViewControl,
  type ColorRecipeView,
} from "@/ui/components/color-recipe-view-control";
import { PageHeader } from "@/ui/components/page-header";
import { PageLayout } from "@/ui/components/page-layout";
import { PagePrimaryAction } from "@/ui/components/page-primary-action";
import {
  RegisterActions,
  type RegisterAction,
} from "@/ui/components/register-card";
import { RegisterCard } from "@/ui/components/register-chrome";
import {
  RegisterNoMatches,
  RegisterToolbar,
  useRegisterReveal,
  useRegisterRevealEnd,
  useRegisterWindow,
  type RegisterSortOption,
} from "@/ui/components/register-controls";
import { ColorRecipeGridSkeleton } from "@/ui/components/register-loading";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { Button } from "@/ui/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/ui/components/ui/empty";
import { WorkLayerStack } from "@/ui/components/work-layer-stack";
import { WorkPage } from "@/ui/components/work-page";
import {
  ColorRecipeDetailsSkeleton,
  ColorRecipeFormSkeleton,
} from "@/ui/components/work-layer-skeleton";
import { YarnSwatch } from "@/ui/components/yarn-swatch";
import { useAccess } from "@/ui/hooks/use-access";
import { useFormFactor, useWideLayout } from "@/ui/hooks/use-form-factor";
import { useLiveSearchParams } from "@/ui/hooks/use-live-search-params";
import { useRestartState } from "@/ui/hooks/use-restart-state";
import { RECIPE_NOUN } from "@/ui/lib/register-nouns";
import {
  createWorkLayers,
  isWorkLayerId,
  useWorkLayers,
  WORK_LAYER_PARAM,
} from "@/ui/lib/work-layers";
import "@/ui/styles/color-recipes.css";

type RecipeLayer = { kind: "new" } | { kind: "view" | "edit"; id: string };

const recipeLayers = createWorkLayers<RecipeLayer>(
  (part) => {
    if (part === "new") return { kind: "new" };
    const match = /^(view|edit):(.+)$/.exec(part);
    if (!match || !isWorkLayerId(match[2])) return null;
    return { kind: match[1] === "view" ? "view" : "edit", id: match[2] };
  },
  (layer) => (layer.kind === "new" ? "new" : `${layer.kind}:${layer.id}`),
);

const SORTS: RegisterSortOption<"name">[] = [
  { label: "Denier: A to Z", sort: { key: "name", direction: "asc" } },
  { label: "Denier: Z to A", sort: { key: "name", direction: "desc" } },
];

const DEFAULT_SORT: RegisterSort<"name"> = SORTS[0].sort;

const GRID_COLUMNS_QUERIES = [
  "(min-width: 768px)",
  "(min-width: 1280px)",
] as const;

let gridColumnsMedia: readonly [MediaQueryList, MediaQueryList] | null = null;

function gridColumnsLists() {
  gridColumnsMedia ??= [
    window.matchMedia(GRID_COLUMNS_QUERIES[0]),
    window.matchMedia(GRID_COLUMNS_QUERIES[1]),
  ];
  return gridColumnsMedia;
}

function subscribeGridColumns(onChange: () => void) {
  const [wide, extraWide] = gridColumnsLists();
  wide.addEventListener("change", onChange);
  extraWide.addEventListener("change", onChange);
  return () => {
    wide.removeEventListener("change", onChange);
    extraWide.removeEventListener("change", onChange);
  };
}

function gridColumnsSnapshot() {
  if (typeof window === "undefined") return 2;
  const [wide, extraWide] = gridColumnsLists();
  return extraWide.matches ? 5 : wide.matches ? 4 : 2;
}

function useColorRecipeColumns() {
  return useSyncExternalStore(
    subscribeGridColumns,
    gridColumnsSnapshot,
    () => 2,
  );
}

type ColorRecipeGridRow = {
  id: string;
  records: ColorRecipeRecord[];
};

function groupRecipeRows(
  records: readonly ColorRecipeRecord[],
  columns: number,
  keyPrefix: string,
): ColorRecipeGridRow[] {
  const rows: ColorRecipeGridRow[] = [];
  for (let index = 0; index < records.length; index += columns) {
    const first = records[index];
    if (!first) break;
    rows.push({
      id: `${keyPrefix}${first.id}`,
      records: records.slice(index, index + columns),
    });
  }
  return rows;
}

function recipeRowEstimate(view: ColorRecipeView, columns: number) {
  if (view === "list") return 124;
  if (columns >= 5) return 340;
  if (columns === 4) return 320;
  return 250;
}

type ColorRecipeTileProps = {
  record: ColorRecipeRecord;
  onOpen: (record: ColorRecipeRecord) => void;
  actionsFor: (record: ColorRecipeRecord) => readonly RegisterAction[];
};

const ColorRecipeTile = memo(function ColorRecipeTile({
  record,
  onOpen,
  actionsFor,
}: ColorRecipeTileProps) {
  const label = colorRecipeLabel(record);
  const actions = actionsFor(record);
  return (
    <article className="color-recipe-tile" role="listitem">
      <div className="color-recipe-tile-swatch-frame">
        {record.swatchHex ? (
          <YarnSwatch
            hex={record.swatchHex}
            rowHeight={5}
            className="color-recipe-tile-swatch"
          />
        ) : (
          <span aria-hidden="true" className="color-recipe-tile-swatch-empty">
            No swatch
          </span>
        )}
      </div>
      <div className="color-recipe-tile-body">
        <div className="color-recipe-tile-head">
          <button
            type="button"
            className="color-recipe-tile-title"
            aria-label={label}
            onClick={() => onOpen(record)}
          >
            <span className="color-recipe-tile-denier">{record.denier}</span>
            <span className="color-recipe-tile-color">{record.colorName}</span>
          </button>
          {actions.length > 0 && (
            <div className="color-recipe-tile-actions">
              <RegisterActions record={label} actions={actions} />
            </div>
          )}
        </div>
        {record.note && <p className="color-recipe-tile-note">{record.note}</p>}
      </div>
    </article>
  );
});

const ColorRecipeGrid = memo(function ColorRecipeGrid({
  records,
  view,
  columns,
  windowKey,
  onOpen,
  actionsFor,
  footer,
}: {
  records: readonly ColorRecipeRecord[];
  view: ColorRecipeView;
  columns: number;
  windowKey: string;
  onOpen: (record: ColorRecipeRecord) => void;
  actionsFor: (record: ColorRecipeRecord) => readonly RegisterAction[];
  footer: ReactNode;
}) {
  const listRef = useRef<HTMLDivElement | null>(null);
  const rowColumns = view === "list" ? 1 : columns;
  const rows = useMemo(
    () => groupRecipeRows(records, rowColumns, `${view}:${rowColumns}:`),
    [records, rowColumns, view],
  );
  const gridWindow = useRegisterWindow(
    rows,
    listRef,
    recipeRowEstimate(view, columns),
    { enabled: true, anchorIsList: true, windowKey },
  );
  const items = gridWindow.getVirtualItems();
  const height = gridWindow.getTotalSize();
  return (
    <>
      <div
        ref={listRef}
        className="color-recipe-grid register-virtual-list"
        data-view={view}
        role="list"
        aria-label="Color recipes"
        style={{ height }}
      >
        {items.map((virtualRow) => {
          const row = rows[virtualRow.index];
          if (!row) return null;
          return (
            <div
              key={row.id}
              className="color-recipe-grid-row"
              role="none"
              data-index={virtualRow.index}
              data-last={
                virtualRow.index === rows.length - 1 ? "true" : undefined
              }
              ref={gridWindow.measureElement}
              style={
                {
                  transform: `translateY(${virtualRow.start}px)`,
                  "--color-recipe-columns": rowColumns,
                } as CSSProperties
              }
            >
              {row.records.map((record) => (
                <ColorRecipeTile
                  key={record.id}
                  record={record}
                  onOpen={onOpen}
                  actionsFor={actionsFor}
                />
              ))}
            </div>
          );
        })}
      </div>
      {footer}
    </>
  );
});

export function ColorRecipesPage() {
  const user = useAuth((state) => state.user);
  const access = useAccess("color_recipes");
  const account = registerAccountKey(user);
  const columns = useColorRecipeColumns();
  const phone = useFormFactor();
  const [view, setView] = useRestartState<ColorRecipeView>(
    "/color-recipes:view",
    "list",
  );
  const [search, setSearch] = useRestartState("/color-recipes:search", "");
  const [sort, setSort] = useRestartState<RegisterSort<"name">>(
    "/color-recipes:sort",
    DEFAULT_SORT,
  );
  const deferredSearch = useDeferredValue(search);

  useEffect(() => {
    if (!account) return;
    void useMasters
      .getState()
      .load()
      .catch(() => undefined);
  }, [account]);

  const recipesQuery = useQuery({
    ...colorRecipesQueryOptions(account),
    enabled: account !== null,
  });
  const items = useMemo(() => recipesQuery.data ?? [], [recipesQuery.data]);

  const haystacks = useMemo(
    () =>
      new Map(
        items.map(
          (record) =>
            [
              record.id,
              foldSearch(`${record.denier} ${record.colorName} ${record.note}`),
            ] as const,
        ),
      ),
    [items],
  );

  const filtered = useMemo(() => {
    const words = foldSearch(deferredSearch.trim())
      .split(/\s+/)
      .filter(Boolean);
    const list = items.filter((record) => {
      if (!words.length) return true;
      const haystack = haystacks.get(record.id) ?? "";
      return words.every((word) => haystack.includes(word));
    });
    return sortColorRecipes(list, sort.direction);
  }, [items, deferredSearch, haystacks, sort]);

  const viewKey = useMemo(
    () => JSON.stringify([account, deferredSearch, sort]),
    [account, deferredSearch, sort],
  );
  const reveal = useRegisterReveal(filtered, viewKey, "cards");
  const revealEnd = useRegisterRevealEnd(reveal);
  const gridKey = `${viewKey}|${view}|${columns}`;

  const [params, setParams] = useLiveSearchParams();
  const layers = useMemo(
    () => recipeLayers.parse(params.get(WORK_LAYER_PARAM)),
    [params],
  );
  const { appendLayer, closeLayers } = useWorkLayers(recipeLayers, setParams);

  const openView = useCallback(
    (record: ColorRecipeRecord) => {
      appendLayer({ kind: "view", id: record.id });
    },
    [appendLayer],
  );
  const openEdit = useCallback(
    (record: ColorRecipeRecord) => {
      appendLayer({ kind: "edit", id: record.id });
    },
    [appendLayer],
  );
  const { confirm, dialog: confirmDialog } = useConfirm();
  const deleteRecipe = useCallback(
    (record: ColorRecipeRecord, closeAfter = false) => {
      void confirm({
        title: "Delete this recipe?",
        description: "It moves to the Recycle bin.",
        confirmLabel: "Delete",
        destructive: true,
        onConfirm: async () => {
          try {
            await deleteColorRecipe(record.id);
            const current = registerAccountKey(useAuth.getState().user);
            if (closeAfter) closeLayers(0);
            if (current === account) {
              appQueryClient.setQueryData<ColorRecipeRecord[]>(
                colorRecipesKey(account),
                (existing) =>
                  existing === undefined
                    ? existing
                    : existing.filter((row) => row.id !== record.id),
              );
            }
            await appQueryClient.invalidateQueries({
              queryKey: ["recycle-bin"],
            });
            toastSuccess("Moved to the Recycle bin");
          } catch (error) {
            toastError("Could not delete the recipe", friendlyError(error));
            throw error;
          }
        },
      });
    },
    [account, closeLayers, confirm],
  );
  const actionsFor = useCallback(
    (record: ColorRecipeRecord): RegisterAction[] => {
      const actions: RegisterAction[] = [];
      if (access.edit)
        actions.push({
          label: "Edit",
          name: `Edit ${colorRecipeLabel(record)}`,
          icon: PencilLine,
          onSelect: () => openEdit(record),
        });
      if (access.remove)
        actions.push({
          label: "Delete",
          name: `Delete ${colorRecipeLabel(record)}`,
          icon: Trash,
          destructive: true,
          onSelect: () => deleteRecipe(record),
        });
      return actions;
    },
    [access.edit, access.remove, deleteRecipe, openEdit],
  );

  const handleSaved = useCallback(
    (item: ColorRecipeRecord, editing: boolean, index: number) => {
      const current = registerAccountKey(useAuth.getState().user);
      if (current === account) {
        appQueryClient.setQueryData<ColorRecipeRecord[]>(
          colorRecipesKey(account),
          (existing) => {
            if (existing === undefined) return existing;
            return editing
              ? existing.map((row) => (row.id === item.id ? item : row))
              : [...existing, item];
          },
        );
      }
      closeLayers(index);
      if (editing) toastUpdate("Color recipe saved");
      else toastSuccess("Color recipe added");
    },
    [account, closeLayers],
  );

  const loading = recipesQuery.isPending;
  const failed = recipesQuery.isError;
  const wide = useWideLayout();
  const addAction = access.edit ? (
    <PagePrimaryAction
      onClick={() => appendLayer({ kind: "new" })}
      icon={<Plus aria-hidden />}
      label="Add recipe"
    />
  ) : undefined;

  return (
    <>
      <WorkLayerStack
        layers={layers.map((layer, index) => {
          const back = () => closeLayers(index);
          const record =
            layer.kind === "new"
              ? null
              : (items.find((item) => item.id === layer.id) ?? null);
          const key =
            layer.kind === "new" ? "new" : `${layer.kind}:${layer.id}`;
          return {
            key,
            content:
              layer.kind === "new" ? (
                <ColorRecipeFormPage
                  record={null}
                  account={account}
                  onBack={back}
                  onSaved={(item, editing) => handleSaved(item, editing, index)}
                />
              ) : !record ? (
                !recipesQuery.data && !recipesQuery.isError ? (
                  layer.kind === "edit" ? (
                    <ColorRecipeFormSkeleton editing onBack={back} />
                  ) : (
                    <ColorRecipeDetailsSkeleton onBack={back} />
                  )
                ) : (
                  <WorkPage
                    id="color-recipe-missing"
                    width="compact"
                    title="Color recipe"
                    onBack={back}
                  >
                    <Empty>
                      <EmptyHeader>
                        <EmptyMedia variant="icon">
                          {recipesQuery.isError ? (
                            <SearchX aria-hidden />
                          ) : (
                            <Palette aria-hidden />
                          )}
                        </EmptyMedia>
                        <EmptyTitle>
                          {recipesQuery.isError
                            ? "Could not load this color recipe"
                            : "Color recipe not found"}
                        </EmptyTitle>
                      </EmptyHeader>
                      <EmptyContent>
                        <Button variant="outline" onClick={back}>
                          Back to color recipes
                        </Button>
                      </EmptyContent>
                    </Empty>
                  </WorkPage>
                )
              ) : layer.kind === "view" ? (
                <ColorRecipeDetailsPage
                  record={record}
                  canEdit={access.edit}
                  canDelete={access.remove}
                  onBack={back}
                  onEdit={() => openEdit(record)}
                  onDelete={() => deleteRecipe(record, true)}
                />
              ) : (
                <ColorRecipeFormPage
                  record={record}
                  account={account}
                  onBack={back}
                  onSaved={(item, editing) => handleSaved(item, editing, index)}
                />
              ),
          };
        })}
      >
        <PageLayout>
          <PageHeader
            title="Color recipes"
            action={wide ? undefined : addAction}
          />

          <section className="register-section">
            <RegisterToolbar
              srOnlyTitle
              title="Color recipes"
              loading={loading && !failed}
              error={failed}
              count={failed || loading ? undefined : filtered.length}
              total={failed || loading ? undefined : items.length}
              search={search}
              onSearchChange={setSearch}
              searchLabel="Search color recipes"
              placeholder="Search denier, color or note"
              sort={sort}
              sortOptions={SORTS}
              onSortChange={setSort}
              filters={[]}
              onClearFilters={() => undefined}
              onClearAll={() => setSearch("")}
              viewControl={
                <ColorRecipeViewControl value={view} onChange={setView} />
              }
              actions={wide ? addAction : undefined}
              noun={RECIPE_NOUN}
              figures={
                phone ? (
                  <div className="color-recipe-view-bar">
                    <ColorRecipeViewControl value={view} onChange={setView} />
                  </div>
                ) : undefined
              }
            />

            <RegisterCard>
              {failed ? (
                <div className="m-3 md:m-4">
                  <ScreenNotice
                    tone="error"
                    action={
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => void recipesQuery.refetch()}
                      >
                        Try again
                      </Button>
                    }
                  >
                    Could not load saved color recipes. Check the connection and
                    try again.
                  </ScreenNotice>
                </div>
              ) : loading ? (
                <ColorRecipeGridSkeleton
                  view={view}
                  showActions={access.edit || access.remove}
                  label="Loading color recipes…"
                />
              ) : items.length === 0 ? (
                <Empty className="register-empty">
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <Palette aria-hidden />
                    </EmptyMedia>
                    <EmptyTitle>No color recipes yet</EmptyTitle>
                  </EmptyHeader>
                </Empty>
              ) : filtered.length === 0 ? (
                <RegisterNoMatches onClear={() => setSearch("")} />
              ) : (
                <ColorRecipeGrid
                  records={reveal.rows}
                  view={view}
                  columns={columns}
                  windowKey={gridKey}
                  onOpen={openView}
                  actionsFor={actionsFor}
                  footer={revealEnd}
                />
              )}
            </RegisterCard>
          </section>
        </PageLayout>
      </WorkLayerStack>
      {confirmDialog}
    </>
  );
}
