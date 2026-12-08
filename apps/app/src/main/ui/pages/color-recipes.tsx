import { useLiveSearchParams } from "@/ui/hooks/use-live-search-params";
import {
  lazy,
  Suspense,
  useDeferredValue,
  useMemo,
  useRef,
  useState,
} from "react";
import { useQuery } from "@tanstack/react-query";
import { Calculator, FlaskConical, RotateCcwClock, Plus } from "lucide-react";
import { canWork } from "@kataria-syntex/shared/work-role-core";
import {
  colorDisplayName,
  colorSpellings,
} from "@kataria-syntex/shared/master-normalize";
import type { MasterRecord } from "@kataria-syntex/shared/masters";
import type { RegisterSort } from "@kataria-syntex/app-core/registers";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { appQueryClient, registerAccountKey } from "@/lib/query";
import { masterListQuery } from "@/lib/register-queries";
import { useMasters } from "@/store/masters";
import { ColorRecipeForm } from "@/ui/components/color-recipe-form";
import { foldSearch, fmtInt } from "@kataria-syntex/shared/format";
const MasterHistoryPage = lazy(() =>
  import("@/ui/components/master-history").then((module) => ({
    default: module.MasterHistoryPage,
  })),
);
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
import {
  RegisterFilterField,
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
import { RegisterRowsSkeleton } from "@/ui/components/register-loading";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { Badge } from "@/ui/components/ui/badge";
import { Button } from "@/ui/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/ui/components/ui/empty";
import { WorkLayerSkeleton } from "@/ui/components/work-layer-skeleton";
import { WorkPage } from "@/ui/components/work-page";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { DelayedSkeleton } from "@/ui/hooks/use-loading-delay";
import { useRowFocusRecovery } from "@/ui/hooks/use-row-focus-recovery";
import {
  WORK_LAYER_PARAM,
  createWorkLayers,
  isWorkLayerId,
  useWorkLayerMemory,
  useWorkLayers,
} from "@/ui/lib/work-layers";

type ColorRecord = Extract<MasterRecord, { kind: "color" }>;

type RecipeLayer =
  | { kind: "new" }
  | { kind: "history"; id: string }
  | { kind: "color"; colorId: string; recipeId?: string };

const recipeLayers = createWorkLayers<RecipeLayer>(
  (part) => {
    if (part === "new") return { kind: "new" };
    const edit = /^history:(.+)$/.exec(part);
    if (edit && isWorkLayerId(edit[1])) return { kind: "history", id: edit[1] };
    const seeded = /^color:([^:]+)(?::([^:]+))?$/.exec(part);
    if (
      seeded &&
      isWorkLayerId(seeded[1]) &&
      (!seeded[2] || isWorkLayerId(seeded[2]))
    ) {
      return { kind: "color", colorId: seeded[1], recipeId: seeded[2] };
    }
    return null;
  },
  (layer) => {
    if (layer.kind === "new") return "new";
    if (layer.kind === "history") return `history:${layer.id}`;
    return layer.recipeId
      ? `color:${layer.colorId}:${layer.recipeId}`
      : `color:${layer.colorId}`;
  },
);

type RecipeSortKey = "name" | "recipes";

type RecipeFilters = {
  recipeState: "" | "saved" | "none";
  tone: "" | "dark" | "standard";
};

const EMPTY_FILTERS: RecipeFilters = {
  recipeState: "",
  tone: "",
};

const DEFAULT_SORT: RegisterSort<RecipeSortKey> = {
  key: "name",
  direction: "asc",
};

const SORT_OPTIONS: RegisterSortOption<RecipeSortKey>[] = [
  { label: "Name: A to Z", sort: DEFAULT_SORT },
  { label: "Name: Z to A", sort: { key: "name", direction: "desc" } },
  { label: "Most recipes", sort: { key: "recipes", direction: "desc" } },
  { label: "Fewest recipes", sort: { key: "recipes", direction: "asc" } },
];

/** Module scope so the filter sheet's option list keeps one identity: it
 *  re-maps every row whenever the array changes. */
const RECIPE_STATE_OPTIONS: readonly {
  value: RecipeFilters["recipeState"];
  label: string;
}[] = [
  { value: "", label: "All shades" },
  { value: "saved", label: "Has saved recipes" },
  { value: "none", label: "Needs recipe" },
];

const TONE_OPTIONS: readonly {
  value: RecipeFilters["tone"];
  label: string;
}[] = [
  { value: "", label: "All tones" },
  { value: "dark", label: "Dark shades" },
  { value: "standard", label: "Standard shades" },
];

const nameOrder = new Intl.Collator("en-IN", {
  numeric: true,
  sensitivity: "base",
});

export function ColorRecipesPage() {
  const user = useAuth((state) => state.user);
  const account = registerAccountKey(user);
  const parties = useMasters((state) => state.parties);
  const canSave = canWork(user, "masters.manage");
  const phone = useFormFactor();
  const [params, setParams] = useLiveSearchParams();
  const layers = useMemo(
    () => recipeLayers.parse(params.get(WORK_LAYER_PARAM)),
    [params],
  );
  const { appendLayer, closeLayers } = useWorkLayers(recipeLayers, setParams);
  const rootRef = useRef<HTMLDivElement>(null);
  const suppressLayerFocusRef = useRef<() => boolean>(() => false);
  useWorkLayerMemory(rootRef, layers.length, () =>
    suppressLayerFocusRef.current(),
  );

  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<RecipeFilters>(EMPTY_FILTERS);
  const [sort, setSort] = useState<RegisterSort<RecipeSortKey>>(DEFAULT_SORT);
  const deferredSearch = useDeferredValue(search);

  const colorsQuery = useQuery({
    ...masterListQuery(account, "color"),
    enabled: Boolean(account),
  });
  const colors = useMemo(
    () =>
      (colorsQuery.data?.records ?? []).filter(
        (record): record is ColorRecord => record.kind === "color",
      ),
    [colorsQuery.data],
  );
  const partyNames = useMemo(
    () => new Map(parties.map((party) => [party.id, party.name])),
    [parties],
  );

  // One folded haystack per shade, rebuilt only when the book changes, so a
  // keystroke never re-joins and re-folds every row.
  const haystacks = useMemo(
    () =>
      new Map(
        colors.map((color) => {
          const party = color.partyId ? partyNames.get(color.partyId) : "";
          const haystack = foldSearch(
            [
              color.name,
              color.code,
              ...colorSpellings(color),
              party,
              ...color.recipes.flatMap((recipe) => [
                recipe.yarnName,
                recipe.yarnType,
                recipe.steps,
                ...recipe.items.map((item) => item.name),
              ]),
            ]
              .filter(Boolean)
              .join(" "),
          );
          return [color.id, haystack] as const;
        }),
      ),
    [colors, partyNames],
  );

  const filtered = useMemo(() => {
    const words = foldSearch(deferredSearch.trim())
      .split(/\s+/)
      .filter(Boolean);
    const list = colors.filter((color) => {
      if (filters.recipeState === "saved" && color.recipes.length === 0)
        return false;
      if (filters.recipeState === "none" && color.recipes.length > 0)
        return false;
      if (filters.tone === "dark" && !color.isDark) return false;
      if (filters.tone === "standard" && color.isDark) return false;
      if (!words.length) return true;
      const haystack = haystacks.get(color.id) ?? "";
      return words.every((word) => haystack.includes(word));
    });
    const direction = sort.direction === "asc" ? 1 : -1;
    return [...list].sort((a, b) => {
      if (sort.key === "recipes") {
        const diff = a.recipes.length - b.recipes.length;
        if (diff !== 0) return diff * direction;
      }
      return (
        nameOrder.compare(a.name, b.name) *
        (sort.key === "name" ? direction : 1)
      );
    });
  }, [colors, deferredSearch, filters, haystacks, sort]);

  const savedRecipeCount = useMemo(
    () => colors.reduce((total, color) => total + color.recipes.length, 0),
    [colors],
  );
  // The same shades the Needs recipe filter picks.
  const missingRecipeCount = useMemo(
    () => colors.filter((color) => color.recipes.length === 0).length,
    [colors],
  );

  const activeFilters = [
    ...(filters.recipeState
      ? [
          {
            key: "recipeState",
            label:
              filters.recipeState === "saved"
                ? "Has saved recipes"
                : "Needs recipe",
            onRemove: () =>
              setFilters((current) => ({ ...current, recipeState: "" })),
          },
        ]
      : []),
    ...(filters.tone
      ? [
          {
            key: "tone",
            label: filters.tone === "dark" ? "Dark shades" : "Standard shades",
            onRemove: () => setFilters((current) => ({ ...current, tone: "" })),
          },
        ]
      : []),
  ];

  const clearAll = () => {
    setSearch("");
    setFilters(EMPTY_FILTERS);
  };

  const viewKey = JSON.stringify([account, filters, deferredSearch, sort]);
  const presentation = phone ? "cards" : "table";
  const reveal = useRegisterReveal(filtered, viewKey, presentation);
  const registerSectionRef = useRef<HTMLElement>(null);
  const { recoverRowFocus, hasPendingRowFocus } = useRowFocusRecovery(
    reveal.rows,
    registerSectionRef,
    { paused: layers.length > 0 },
  );
  suppressLayerFocusRef.current = hasPendingRowFocus;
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

  const colorActionsFor = (color: ColorRecord): RegisterAction[] => [
    ...color.recipes.map((recipe, index) => ({
      label: color.recipes.length === 1 ? "Open recipe" : `Recipe ${index + 1}`,
      name: `Open recipe ${index + 1} for ${color.name}`,
      title: recipe.yarnName,
      icon: Calculator,
      onSelect: () =>
        appendLayer({ kind: "color", colorId: color.id, recipeId: recipe.id }),
    })),
    ...(canSave
      ? [
          {
            label: "Add recipe",
            name: `Add a recipe for ${color.name}`,
            icon: Plus,
            onSelect: () => appendLayer({ kind: "color", colorId: color.id }),
          },
        ]
      : []),
    {
      label: "History",
      name: `History for ${color.name}`,
      icon: RotateCcwClock,
      onSelect: () => appendLayer({ kind: "history", id: color.id }),
    },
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
            title="Color recipes"
            action={
              canSave && (
                <PagePrimaryAction
                  onClick={() => appendLayer({ kind: "new" })}
                  icon={<Plus aria-hidden />}
                  label="New recipe"
                />
              )
            }
          />

          <MetricStrip
            className="register-summary"
            label="Color recipe summary"
            metrics={[
              {
                label: "Saved colors",
                singular: "Saved color",
                value:
                  colorsQuery.isPending || colorsQuery.isError
                    ? undefined
                    : fmtInt(colors.length),
              },
              {
                label: "Recipes",
                singular: "Recipe",
                value:
                  colorsQuery.isPending || colorsQuery.isError
                    ? undefined
                    : fmtInt(savedRecipeCount),
              },
              {
                label: "Needs recipe",
                value:
                  colorsQuery.isPending || colorsQuery.isError
                    ? undefined
                    : fmtInt(missingRecipeCount),
              },
            ]}
          />

          <section ref={registerSectionRef} className="register-section">
            <RegisterToolbar
              title="Color book shades"
              loading={colorsQuery.isPending}
              count={
                colorsQuery.isPending || colorsQuery.isError
                  ? undefined
                  : filtered.length
              }
              total={
                colorsQuery.isPending || colorsQuery.isError
                  ? undefined
                  : colors.length
              }
              search={search}
              onSearchChange={setSearch}
              searchLabel="Search color recipes"
              placeholder="Search shades"
              sort={sort}
              sortOptions={SORT_OPTIONS}
              onSortChange={setSort}
              filters={activeFilters}
              onClearFilters={() => setFilters(EMPTY_FILTERS)}
              onClearAll={clearAll}
            >
              <RegisterFilterField
                label="Recipes"
                value={filters.recipeState}
                options={RECIPE_STATE_OPTIONS}
                onChange={(value) =>
                  setFilters((current) => ({
                    ...current,
                    recipeState:
                      value === "saved" || value === "none" ? value : "",
                  }))
                }
              />
              <RegisterFilterField
                label="Shade tone"
                value={filters.tone}
                options={TONE_OPTIONS}
                onChange={(value) =>
                  setFilters((current) => ({
                    ...current,
                    tone: value === "dark" || value === "standard" ? value : "",
                  }))
                }
              />
            </RegisterToolbar>

            <RegisterCard>
              {colorsQuery.isError ? (
                <div className="m-3 md:m-4">
                  <ScreenNotice
                    tone="error"
                    action={
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => void colorsQuery.refetch()}
                      >
                        Try again
                      </Button>
                    }
                  >
                    Could not load the Color book. Check the connection and try
                    again.
                  </ScreenNotice>
                </div>
              ) : colorsQuery.isPending ? (
                <DelayedSkeleton
                  reserve={
                    <div className="register-loading-reserve" aria-hidden />
                  }
                >
                  <RegisterRowsSkeleton
                    kind="colorRecipes"
                    rows={3}
                    label="Loading Color book shades"
                  />
                </DelayedSkeleton>
              ) : colors.length === 0 ? (
                <Empty className="m-3 border-0 md:m-4">
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <FlaskConical aria-hidden />
                    </EmptyMedia>
                    <EmptyTitle>No saved shades yet</EmptyTitle>
                    <EmptyDescription>
                      Saved shade recipes appear here, ready to scale to a
                      batch. Colors come from the Color book in Masters.
                    </EmptyDescription>
                  </EmptyHeader>
                </Empty>
              ) : filtered.length === 0 ? (
                <RegisterNoMatches onClear={clearAll} />
              ) : phone ? (
                <>
                  <ul
                    className="receipt-cards register-virtual-list"
                    style={{ height: cardsWindow.getTotalSize() }}
                  >
                    {cardsItems.map((virtualRow) => {
                      const color = reveal.rows[virtualRow.index];
                      const first = color.recipes[0];
                      const party = color.partyId
                        ? partyNames.get(color.partyId)
                        : null;
                      return (
                        <li
                          key={color.id}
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
                          <RegisterCardHeader>
                            <div className="flex min-w-0 flex-wrap items-center gap-(--space-inline)">
                              <button
                                type="button"
                                className="receipt-title min-w-0 text-left"
                                onClick={() =>
                                  appendLayer({
                                    kind: "color",
                                    colorId: color.id,
                                    recipeId: first?.id,
                                  })
                                }
                              >
                                {colorDisplayName(color)}
                              </button>
                              {color.isDark && (
                                <Badge
                                  variant="info"
                                  className="status-badge shade-tone-badge"
                                >
                                  Dark
                                </Badge>
                              )}
                            </div>
                          </RegisterCardHeader>
                          <RegisterCardFacts
                            facts={[
                              party ?? "Shared shade",
                              color.recipes.length
                                ? `${color.recipes.length} ${color.recipes.length === 1 ? "recipe" : "recipes"}`
                                : "No recipe yet",
                              first ? first.yarnName : null,
                            ]}
                          />
                          <RegisterCardActions>
                            <RegisterActions
                              record={color.name}
                              actions={colorActionsFor(color)}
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
                  label="Color book shades"
                  criteriaKey={viewKey}
                  footer={revealEnd}
                >
                  <table className="data-table">
                    <thead>
                      <tr>
                        <SortableHeading
                          column="name"
                          sort={sort}
                          onSortChange={setSort}
                        >
                          Color / shade
                        </SortableHeading>
                        <th scope="col">Party</th>
                        <SortableHeading
                          column="recipes"
                          sort={sort}
                          onSortChange={setSort}
                        >
                          Saved recipes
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
                        colSpan={4}
                        renderRow={(virtualRow) => {
                          const color = reveal.rows[virtualRow.index];
                          const first = color.recipes[0];
                          const party = color.partyId
                            ? partyNames.get(color.partyId)
                            : null;
                          return (
                            <tr
                              key={color.id}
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
                                <div className="flex min-w-0 flex-wrap items-center gap-(--space-inline)">
                                  <button
                                    type="button"
                                    className="record-link min-w-0"
                                    onClick={() =>
                                      appendLayer({
                                        kind: "color",
                                        colorId: color.id,
                                        recipeId: first?.id,
                                      })
                                    }
                                  >
                                    {colorDisplayName(color)}
                                  </button>
                                  {color.isDark && (
                                    <Badge
                                      variant="info"
                                      className="status-badge shade-tone-badge"
                                    >
                                      Dark
                                    </Badge>
                                  )}
                                </div>
                              </td>
                              <td className="text-foreground">
                                {party ?? "Shared shade"}
                              </td>
                              <td>
                                {color.recipes.length > 0 ? (
                                  <>
                                    <div className="tabular-nums text-foreground">
                                      {color.recipes.length}{" "}
                                      {color.recipes.length === 1
                                        ? "recipe"
                                        : "recipes"}
                                    </div>
                                    {color.recipes.map(
                                      (recipe, recipeIndex) => (
                                        <div
                                          key={recipe.id}
                                          className="table-secondary"
                                        >
                                          {color.recipes.length > 1 &&
                                            `Recipe ${recipeIndex + 1}: `}
                                          {recipe.yarnName || "Yarn not set"} ·{" "}
                                          {recipe.items.length}{" "}
                                          {recipe.items.length === 1
                                            ? "ingredient"
                                            : "ingredients"}
                                        </div>
                                      ),
                                    )}
                                  </>
                                ) : (
                                  <span className="text-muted-foreground">
                                    No recipe yet
                                  </span>
                                )}
                              </td>
                              <td
                                className="register-col-actions"
                                data-actions=""
                              >
                                <div className="register-row-actions">
                                  <RegisterActions
                                    record={color.name}
                                    actions={colorActionsFor(color)}
                                    layout="row"
                                  />
                                </div>
                              </td>
                            </tr>
                          );
                        }}
                      />
                      <RegisterVirtualSpacer height={tableBottom} colSpan={4} />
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
        const seedColor =
          layer.kind === "new"
            ? null
            : (colors.find(
                (row) =>
                  row.id ===
                  (layer.kind === "color" ? layer.colorId : layer.id),
              ) ?? null);
        const missingRecipe =
          layer.kind === "color" &&
          Boolean(seedColor) &&
          Boolean(layer.recipeId) &&
          !seedColor?.recipes.some((recipe) => recipe.id === layer.recipeId);
        return (
          <div
            key={`${layer.kind}-${layer.kind === "history" ? layer.id : layer.kind === "color" ? `${layer.colorId}:${layer.recipeId ?? "new"}` : index}`}
            data-work-layer={index}
            hidden={!visible}
            inert={!visible}
            className="work-page-host"
          >
            {layer.kind !== "new" && colorsQuery.isPending ? (
              <WorkLayerSkeleton
                width="form"
                hasDescription={layer.kind === "history"}
                title={layer.kind === "history" ? "Change history" : undefined}
                actionLabel={
                  layer.kind === "color" && canSave ? "Save recipe" : undefined
                }
                onBack={back}
              />
            ) : layer.kind !== "new" &&
              !colorsQuery.data &&
              colorsQuery.isError ? (
              <WorkPage
                id="color-recipe-missing"
                width="compact"
                title="Recipe unavailable"
                onBack={back}
              >
                <ScreenNotice
                  tone="error"
                  action={
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => void colorsQuery.refetch()}
                    >
                      Try again
                    </Button>
                  }
                >
                  Could not load this recipe from the Color book. Check your
                  connection and try again.
                </ScreenNotice>
              </WorkPage>
            ) : layer.kind !== "new" && (!seedColor || missingRecipe) ? (
              <WorkPage
                id="color-recipe-missing"
                width="compact"
                title="Recipe unavailable"
                onBack={back}
              >
                <ScreenNotice tone="info">
                  That color or saved recipe is no longer available in the Color
                  book.
                </ScreenNotice>
              </WorkPage>
            ) : layer.kind === "history" && seedColor ? (
              <Suspense
                fallback={
                  <WorkLayerSkeleton
                    width="form"
                    hasDescription
                    title="Change history"
                    onBack={back}
                  />
                }
              >
                <MasterHistoryPage
                  record={seedColor}
                  onBack={back}
                  onRestored={() => {
                    void Promise.all([
                      appQueryClient.invalidateQueries({
                        queryKey: ["master-list", account, "color"],
                      }),
                      appQueryClient.invalidateQueries({
                        queryKey: ["master-register", account, "color"],
                      }),
                      appQueryClient.invalidateQueries({
                        queryKey: ["master-detail", account, "color"],
                      }),
                    ]).catch(() => undefined);
                  }}
                />
              </Suspense>
            ) : (
              <ColorRecipeForm
                seedColor={seedColor}
                seedRecipeId={
                  layer.kind === "color" ? (layer.recipeId ?? null) : null
                }
                onBack={back}
                onSaved={() => closeLayers(0)}
                onDeleted={() => {
                  if (
                    seedColor &&
                    filters.recipeState === "saved" &&
                    seedColor.recipes.length <= 1
                  ) {
                    recoverRowFocus(seedColor.id);
                  }
                  closeLayers(0);
                }}
              />
            )}
          </div>
        );
      })}
    </>
  );
}
