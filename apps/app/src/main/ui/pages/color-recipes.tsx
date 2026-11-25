import { useMemo, useRef } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Calculator, FlaskConical, Info, Plus, Trash2 } from "lucide-react";
import type { MasterRecord } from "@kataria-syntex/shared";
import { useAuth } from "@kataria-syntex/app-core";
import { registerAccountKey } from "@/lib/query";
import { masterListQuery } from "@/lib/register-queries";
import { useMasters } from "@/store/masters";
import {
  useDraftWorkspaces,
  type ColorRecipeDraft,
} from "@/store/draft-workspaces";
import { ColorRecipeForm } from "@/ui/components/color-recipe-form";
import { MetricStrip } from "@/ui/components/metric-strip";
import { PageHeader } from "@/ui/components/page-header";
import { PageLayout } from "@/ui/components/page-layout";
import {
  RegisterActions,
  RegisterBar,
  RegisterCard,
  RegisterCardActions,
  RegisterCardFacts,
  RegisterCardHeader,
  RegisterTable,
  type RegisterAction,
} from "@/ui/components/register-card";
import { RegisterRowsSkeleton } from "@/ui/components/register-loading";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { toast } from "@/ui/components/toast";
import { Badge } from "@/ui/components/ui/badge";
import { Button } from "@/ui/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/ui/components/ui/empty";
import { WorkPage } from "@/ui/components/work-page";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { DelayedSkeleton } from "@/ui/hooks/use-loading-delay";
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
  | { kind: "edit"; id: string }
  | { kind: "color"; colorId: string; recipeId?: string };

const recipeLayers = createWorkLayers<RecipeLayer>(
  (part) => {
    if (part === "new") return { kind: "new" };
    const edit = /^edit:(.+)$/.exec(part);
    if (edit && isWorkLayerId(edit[1])) return { kind: "edit", id: edit[1] };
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
    if (layer.kind === "edit") return `edit:${layer.id}`;
    return layer.recipeId
      ? `color:${layer.colorId}:${layer.recipeId}`
      : `color:${layer.colorId}`;
  },
);

export function ColorRecipesPage() {
  const user = useAuth((state) => state.user);
  const account = registerAccountKey(user);
  const parties = useMasters((state) => state.parties);
  const drafts = useDraftWorkspaces((state) => state.recipeDrafts);
  const removeRecipeDraft = useDraftWorkspaces(
    (state) => state.removeRecipeDraft,
  );
  const phone = useFormFactor();
  const [params, setParams] = useSearchParams();
  const layers = useMemo(
    () => recipeLayers.parse(params.get(WORK_LAYER_PARAM)),
    [params],
  );
  const { appendLayer, closeLayers } = useWorkLayers(recipeLayers, setParams);
  const rootRef = useRef<HTMLDivElement>(null);
  useWorkLayerMemory(rootRef, layers.length);

  const colorsQuery = useQuery({
    ...masterListQuery(account, "color"),
    enabled: Boolean(account),
  });
  const colors = useMemo(
    () =>
      (colorsQuery.data?.records ?? [])
        .filter((record): record is ColorRecord => record.kind === "color")
        .sort((a, b) => a.name.localeCompare(b.name)),
    [colorsQuery.data],
  );
  const partyNames = useMemo(
    () => new Map(parties.map((party) => [party.id, party.name])),
    [parties],
  );

  const savedRecipeCount = useMemo(
    () => colors.reduce((total, color) => total + color.recipes.length, 0),
    [colors],
  );

  // The shade name opens the draft, so the row needs only Remove.
  const draftActionsFor = (row: ColorRecipeDraft): RegisterAction[] => [
    {
      label: "Remove",
      name: `Remove recipe draft ${row.shadeName}`,
      icon: Trash2,
      onSelect: () => {
        removeRecipeDraft(row.id);
        toast.info("Recipe draft removed", { description: row.shadeName });
      },
    },
  ];

  // Every saved recipe of a shade opens on its own.
  const colorActionsFor = (color: ColorRecord): RegisterAction[] =>
    color.recipes.length === 0
      ? [
          {
            label: "Draft recipe",
            name: `Draft a recipe for ${color.name}`,
            icon: Calculator,
            onSelect: () => appendLayer({ kind: "color", colorId: color.id }),
          },
        ]
      : color.recipes.map((recipe, index) => ({
          label:
            color.recipes.length === 1 ? "Open recipe" : `Recipe ${index + 1}`,
          name: `Open recipe ${index + 1} for ${color.name}${recipe.yarnName ? `, ${recipe.yarnName}` : ""}`,
          title: recipe.yarnName || undefined,
          icon: Calculator,
          onSelect: () =>
            appendLayer({
              kind: "color",
              colorId: color.id,
              recipeId: recipe.id,
            }),
        }));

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
            description="Shade recipes with dyes, chemicals and bath settings, scaled to any batch weight."
            action={
              <Button
                shape="capsule"
                className="page-primary-action"
                aria-label="New recipe"
                onClick={() => appendLayer({ kind: "new" })}
              >
                <Plus aria-hidden />
                <span>New recipe</span>
              </Button>
            }
          />

          <MetricStrip
            className="register-summary"
            label="Color recipe summary"
            metrics={[
              {
                label: "Saved colors",
                value:
                  colorsQuery.isPending || colorsQuery.isError
                    ? undefined
                    : colors.length.toLocaleString("en-IN"),
              },
              {
                label: "Recipes",
                value:
                  colorsQuery.isPending || colorsQuery.isError
                    ? undefined
                    : savedRecipeCount.toLocaleString("en-IN"),
              },
              {
                label: "Draft recipes",
                value: drafts.length.toLocaleString("en-IN"),
              },
            ]}
          />

          <div className="register-note" role="note">
            <Info aria-hidden />
            <p>
              Recipe drafts stay on this device until you close the app or sign
              out. Saved colors stay in the Color book in Masters.
            </p>
          </div>

          {drafts.length > 0 && (
            <section className="register-section">
              <RegisterBar title="Draft recipes" count={drafts.length} />
              <RegisterCard>
                {phone ? (
                  <ul className="receipt-cards">
                    {drafts.map((row) => (
                      <li key={row.id} className="receipt-card">
                        <RegisterCardHeader
                          quantity={
                            <div className="receipt-weight">
                              <span className="receipt-weight-value">
                                {row.totalGramsPerKg.toLocaleString("en-IN", {
                                  maximumFractionDigits: 3,
                                })}{" "}
                                g/kg
                              </span>
                              <p className="receipt-weight-stock">
                                {row.items.length}{" "}
                                {row.items.length === 1
                                  ? "ingredient"
                                  : "ingredients"}
                              </p>
                            </div>
                          }
                        >
                          <button
                            type="button"
                            className="receipt-title text-left"
                            onClick={() =>
                              appendLayer({ kind: "edit", id: row.id })
                            }
                          >
                            {row.shadeName}
                            {row.shadeCode && (
                              <>
                                {" · "}
                                <span className="font-mono tracking-(--tracking-code)">
                                  {row.shadeCode}
                                </span>
                              </>
                            )}
                          </button>
                        </RegisterCardHeader>
                        <RegisterCardFacts
                          facts={[
                            row.yarnName,
                            row.yarnType || null,
                            row.temperatureC ? `${row.temperatureC} °C` : null,
                            row.timeMinutes ? `${row.timeMinutes} min` : null,
                            row.targetBatchKg
                              ? `Batch ${row.targetBatchKg} kg`
                              : null,
                          ]}
                        />
                        <RegisterCardActions
                          status={
                            <div className="register-badges">
                              <Badge
                                variant="secondary"
                                className="status-badge"
                              >
                                Draft
                              </Badge>
                              {row.isDark && (
                                <Badge variant="info" className="status-badge">
                                  Dark
                                </Badge>
                              )}
                            </div>
                          }
                        >
                          <RegisterActions
                            record={row.shadeName}
                            actions={draftActionsFor(row)}
                            layout="card"
                          />
                        </RegisterCardActions>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <RegisterTable label="Draft recipes">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th scope="col">Shade</th>
                          <th scope="col">Yarn / Bath</th>
                          <th scope="col">Ingredients</th>
                          <th
                            scope="col"
                            className="numeric register-col-weight text-right"
                          >
                            Total g/kg
                          </th>
                          <th
                            scope="col"
                            className="register-col-actions text-right"
                          >
                            Actions
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {drafts.map((row) => (
                          <tr key={row.id}>
                            <td>
                              <div className="min-w-0">
                                <button
                                  type="button"
                                  className="record-link"
                                  onClick={() =>
                                    appendLayer({ kind: "edit", id: row.id })
                                  }
                                >
                                  {row.shadeName}
                                </button>
                                <div className="table-secondary">
                                  {[
                                    row.shadeCode || null,
                                    row.isDark ? "Dark color" : null,
                                  ]
                                    .filter(Boolean)
                                    .join(" · ") || "Session draft"}
                                </div>
                              </div>
                            </td>
                            <td>
                              <div>{row.yarnName}</div>
                              <div className="table-secondary">
                                {[
                                  row.yarnType || null,
                                  row.temperatureC
                                    ? `${row.temperatureC} °C`
                                    : null,
                                  row.timeMinutes
                                    ? `${row.timeMinutes} min`
                                    : null,
                                  row.liquorRatio || null,
                                ]
                                  .filter(Boolean)
                                  .join(" · ") || "Standard bath"}
                              </div>
                            </td>
                            <td className="tabular-nums">
                              {row.items.length}{" "}
                              {row.items.length === 1
                                ? "ingredient"
                                : "ingredients"}
                              {row.targetBatchKg && (
                                <div className="table-secondary">
                                  Target {row.targetBatchKg} kg
                                </div>
                              )}
                            </td>
                            <td className="text-right font-semibold tabular-nums text-foreground">
                              {row.totalGramsPerKg.toLocaleString("en-IN", {
                                maximumFractionDigits: 3,
                              })}{" "}
                              g/kg
                            </td>
                            <td className="register-col-actions">
                              <div className="register-row-actions">
                                <RegisterActions
                                  record={row.shadeName}
                                  actions={draftActionsFor(row)}
                                  layout="row"
                                />
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </RegisterTable>
                )}
              </RegisterCard>
            </section>
          )}

          <section className="register-section">
            <RegisterBar
              title="Color book shades"
              count={
                colorsQuery.isPending || colorsQuery.isError
                  ? undefined
                  : colors.length
              }
            />
            <RegisterCard>
              {colorsQuery.isError ? (
                <div className="m-3 md:m-4">
                  <ScreenNotice
                    tone="error"
                    action={
                      <Button
                        variant="outline"
                        onClick={() => void colorsQuery.refetch()}
                      >
                        Retry
                      </Button>
                    }
                  >
                    Could not load the Color book. Check the connection and try
                    again.
                  </ScreenNotice>
                </div>
              ) : colorsQuery.isPending ? (
                <DelayedSkeleton>
                  <RegisterRowsSkeleton
                    kind="masters"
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
                      Use New recipe to draft a shade recipe and scale it to a
                      batch, or add colors to the Color book in Masters.
                    </EmptyDescription>
                  </EmptyHeader>
                </Empty>
              ) : phone ? (
                <ul className="receipt-cards">
                  {colors.map((color) => {
                    const first = color.recipes[0];
                    const party = color.partyId
                      ? partyNames.get(color.partyId)
                      : null;
                    return (
                      <li key={color.id} className="receipt-card">
                        <RegisterCardHeader>
                          <button
                            type="button"
                            className="receipt-title text-left"
                            onClick={() =>
                              appendLayer({
                                kind: "color",
                                colorId: color.id,
                                recipeId: first?.id,
                              })
                            }
                          >
                            {color.name}
                            {color.code ? ` · ${color.code}` : ""}
                          </button>
                        </RegisterCardHeader>
                        <RegisterCardFacts
                          facts={[
                            party ?? "Shared shade",
                            color.recipes.length
                              ? `${color.recipes.length} ${color.recipes.length === 1 ? "recipe" : "recipes"}`
                              : "No recipe saved",
                            first ? first.yarnName : null,
                          ]}
                        />
                        <RegisterCardActions
                          status={
                            color.isDark ? (
                              <Badge variant="info" className="status-badge">
                                Dark
                              </Badge>
                            ) : undefined
                          }
                        >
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
              ) : (
                <RegisterTable label="Color book shades">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th scope="col">Color / Shade</th>
                        <th scope="col">Party</th>
                        <th scope="col">Saved recipes</th>
                        <th
                          scope="col"
                          className="register-col-actions text-right"
                        >
                          Actions
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {colors.map((color) => {
                        const first = color.recipes[0];
                        const party = color.partyId
                          ? partyNames.get(color.partyId)
                          : null;
                        return (
                          <tr key={color.id}>
                            <td>
                              <div className="min-w-0">
                                <button
                                  type="button"
                                  className="record-link"
                                  onClick={() =>
                                    appendLayer({
                                      kind: "color",
                                      colorId: color.id,
                                      recipeId: first?.id,
                                    })
                                  }
                                >
                                  {color.name}
                                </button>
                                <div className="table-secondary">
                                  {[
                                    color.code ? `Code ${color.code}` : null,
                                    color.isDark ? "Dark color" : null,
                                  ]
                                    .filter(Boolean)
                                    .join(" · ") || "Standard shade"}
                                </div>
                              </div>
                            </td>
                            <td className="text-muted-foreground">
                              {party ?? "Shared shade"}
                            </td>
                            <td>
                              {color.recipes.length > 0 ? (
                                <>
                                  <div className="tabular-nums">
                                    {color.recipes.length}{" "}
                                    {color.recipes.length === 1
                                      ? "recipe"
                                      : "recipes"}
                                  </div>
                                  {color.recipes.map((recipe, recipeIndex) => (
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
                                  ))}
                                </>
                              ) : (
                                <span className="text-muted-foreground">
                                  No recipe saved
                                </span>
                              )}
                            </td>
                            <td className="register-col-actions">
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
                      })}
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
        const existingDraft =
          layer.kind === "edit"
            ? (drafts.find((row) => row.id === layer.id) ?? null)
            : null;
        const seedColor =
          layer.kind === "color"
            ? (colors.find((row) => row.id === layer.colorId) ?? null)
            : null;
        return (
          <div
            key={`${layer.kind}-${layer.kind === "edit" ? layer.id : layer.kind === "color" ? layer.colorId : index}`}
            data-work-layer={index}
            hidden={!visible}
            inert={!visible}
            className="work-page-host"
          >
            {layer.kind === "edit" && !existingDraft ? (
              <WorkPage
                id="color-recipe-missing"
                width="compact"
                title="Recipe draft not found"
                onBack={back}
              >
                <ScreenNotice tone="info">
                  This draft is no longer on this device. Go back to Color
                  recipes to start a new one.
                </ScreenNotice>
              </WorkPage>
            ) : (
              <ColorRecipeForm
                initialDraft={existingDraft}
                seedColor={seedColor}
                seedRecipeId={
                  layer.kind === "color" ? (layer.recipeId ?? null) : null
                }
                onBack={back}
                onSaved={() => closeLayers(0)}
              />
            )}
          </div>
        );
      })}
    </>
  );
}
