import { useMemo } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { PencilLine, Trash } from "lucide-react";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import {
  sortColorRecipes,
  type ColorRecipeRecord,
} from "@kataria-syntex/shared/color-recipes";
import { fmtDateTime } from "@kataria-syntex/app-core/format-date";
import { fmtKg } from "@kataria-syntex/shared/format";
import {
  TARE_APPLIES_TO_LABELS,
  type MasterRecord,
  type PartyLocation,
} from "@kataria-syntex/shared/masters";
import { formatPhone } from "@kataria-syntex/shared/phone";
import { colorRecipesQueryOptions } from "@/lib/color-recipes-api";
import { registerAccountKey } from "@/lib/query";
import { useAccess } from "@/ui/hooks/use-access";
import { TextBar } from "./motion";
import {
  RecordFacts,
  RecordSection,
  RecordTable,
  type RecordColumn,
  type RecordFact,
} from "./record-view";
import { ScreenNotice } from "./screen-notice";
import { Button } from "./ui/button";
import { WorkPage } from "./work-page";
import { YarnSwatch } from "./yarn-swatch";
import "@/ui/styles/masters.css";

const ADDRESS_COLUMNS: readonly RecordColumn<PartyLocation>[] = [
  {
    key: "address",
    label: "Address",
    srOnlyLabel: true,
    phone: "lead",
    cell: (row) => (
      <span className="font-normal whitespace-pre-line">{row.address}</span>
    ),
  },
];

function recipeColumns(
  kind: "color" | "quality",
): readonly RecordColumn<ColorRecipeRecord>[] {
  const isColor = kind === "color";
  return [
    {
      key: "name",
      label: isColor ? "Denier" : "Color",
      phone: "lead",
      className: "whitespace-nowrap",
      cell: (row) => (
        <Link
          to={`/color-recipes?task=view:${encodeURIComponent(row.id)}`}
          className="record-link"
        >
          {isColor ? row.denier : row.colorName}
        </Link>
      ),
    },
    {
      key: "shade",
      label: "Shade",
      phone: "tail",
      className: "master-recipe-shade-col",
      cell: (row) =>
        row.swatchHex ? (
          <YarnSwatch
            hex={row.swatchHex}
            rowHeight={4}
            className="master-recipe-swatch"
          />
        ) : (
          ""
        ),
    },
    {
      key: "note",
      label: "Note",
      phone: "meta",
      cell: (row) => row.note,
    },
  ];
}

const COLOR_RECIPE_COLUMNS = recipeColumns("color");
const QUALITY_RECIPE_COLUMNS = recipeColumns("quality");

const SKELETON_ROWS = [{ id: "row-1" }, { id: "row-2" }] as const;

function recipeSkeletonColumns(
  kind: "color" | "quality",
): readonly RecordColumn<{ id: string }>[] {
  return [
    {
      key: "name",
      label: kind === "color" ? "Denier" : "Color",
      phone: "lead",
      cell: () => <TextBar className="w-20" />,
    },
    {
      key: "shade",
      label: "Shade",
      phone: "tail",
      className: "master-recipe-shade-col",
      cell: () => <span className="master-recipe-swatch-bar" />,
    },
    {
      key: "note",
      label: "Note",
      phone: "meta",
      cell: () => <TextBar className="w-40" />,
    },
  ];
}

const COLOR_RECIPE_SKELETON_COLUMNS = recipeSkeletonColumns("color");
const QUALITY_RECIPE_SKELETON_COLUMNS = recipeSkeletonColumns("quality");

/** Loading table matching the Color / Denier recipes columns. */
export function MasterRecipesSkeletonTable({
  kind,
}: {
  kind: "color" | "quality";
}) {
  return (
    <div role="status" aria-label="Loading color recipes…">
      <div aria-hidden>
        <RecordTable
          label="Color recipes"
          columns={
            kind === "color"
              ? COLOR_RECIPE_SKELETON_COLUMNS
              : QUALITY_RECIPE_SKELETON_COLUMNS
          }
          rows={SKELETON_ROWS}
          rowKey={(row) => row.id}
        />
      </div>
    </div>
  );
}

function MasterRecipesSection({
  kind,
  masterId,
}: {
  kind: "color" | "quality";
  masterId: string;
}) {
  const user = useAuth((state) => state.user);
  const account = registerAccountKey(user);
  const query = useQuery({
    ...colorRecipesQueryOptions(account),
    enabled: account !== null,
  });
  const recipes = useMemo(() => {
    const items = query.data ?? [];
    const matched = items.filter((row) =>
      kind === "color" ? row.colorId === masterId : row.qualityId === masterId,
    );
    return sortColorRecipes(matched, "asc");
  }, [kind, masterId, query.data]);
  const columns =
    kind === "color" ? COLOR_RECIPE_COLUMNS : QUALITY_RECIPE_COLUMNS;

  return (
    <RecordSection title="Color recipes">
      {query.isError && !query.data ? (
        <ScreenNotice
          tone="error"
          action={
            <Button
              variant="outline"
              size="sm"
              onClick={() => void query.refetch()}
            >
              Try again
            </Button>
          }
        >
          {friendlyError(query.error, "Could not load color recipes.")}
        </ScreenNotice>
      ) : !query.data ? (
        <MasterRecipesSkeletonTable kind={kind} />
      ) : (
        <RecordTable
          label="Color recipes"
          columns={columns}
          rows={recipes}
          rowKey={(row) => row.id}
          empty="No color recipes yet."
        />
      )}
    </RecordSection>
  );
}

/** Who added and last changed a record. An AI's changes name its connection. */
function activityFacts({ activity }: MasterRecord): RecordFact[] {
  if (!activity) return [];
  const { createdBy, createdAt, updatedBy, updatedAt } = activity;
  return [
    ...(createdBy
      ? [
          {
            label: "Added by",
            value: `${createdBy}\n${fmtDateTime(createdAt)}`,
          },
        ]
      : []),
    ...(updatedBy && updatedAt !== createdAt
      ? [
          {
            label: "Last changed by",
            value: `${updatedBy}\n${fmtDateTime(updatedAt)}`,
          },
        ]
      : []),
  ];
}

function masterFacts(record: MasterRecord): RecordFact[] {
  switch (record.kind) {
    case "company":
      return [
        ...(record.phones.length > 0
          ? [
              {
                label: "Phone",
                value: record.phones.map(formatPhone).join("\n"),
              },
            ]
          : []),
        ...(record.email
          ? [{ label: "Email", value: record.email, long: true }]
          : []),
        ...(record.website
          ? [{ label: "Website", value: record.website, long: true }]
          : []),
        ...(record.gstin ? [{ label: "GST number", value: record.gstin }] : []),
        ...(record.pan ? [{ label: "PAN number", value: record.pan }] : []),
        ...(record.address
          ? [{ label: "Address", value: record.address, wide: true }]
          : []),
      ];
    case "party":
      return [
        ...(record.mobile
          ? [{ label: "Phone", value: formatPhone(record.mobile) }]
          : []),
        ...(record.gstin ? [{ label: "GST number", value: record.gstin }] : []),
      ];
    case "tare_item":
      return [
        { label: "Weight (kg)", value: fmtKg(record.weightKg ?? 0) },
        {
          label: "Applies to",
          value: TARE_APPLIES_TO_LABELS[record.appliesTo],
        },
      ];
    case "color":
    case "quality":
      return [];
  }
}

export function MasterDetailsPage({
  record,
  canEdit,
  canDelete,
  onBack,
  onEdit,
  onDelete,
}: {
  record: MasterRecord;
  canEdit: boolean;
  canDelete: boolean;
  onBack: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const canViewRecipes = useAccess("color_recipes").view;
  const facts = masterFacts(record);
  const activity = activityFacts(record);
  const showAddresses = record.kind === "party" && record.locations.length > 0;
  const showRecipes =
    (record.kind === "color" || record.kind === "quality") && canViewRecipes;
  const emptyBody = facts.length === 0 && !showAddresses && !showRecipes;

  return (
    <WorkPage
      id="master-details"
      width="compact"
      view
      title={record.name}
      onBack={onBack}
      actions={
        canEdit ? (
          <Button onClick={onEdit}>
            <PencilLine aria-hidden />
            Edit
          </Button>
        ) : undefined
      }
      danger={
        canDelete ? (
          <Button variant="destructive-outline" onClick={onDelete}>
            <Trash aria-hidden />
            Delete
          </Button>
        ) : undefined
      }
    >
      <RecordFacts facts={facts} />
      {showAddresses && (
        <RecordSection title="Addresses">
          <RecordTable
            label="Addresses"
            columns={ADDRESS_COLUMNS}
            rows={record.locations}
            rowKey={(row) => row.id}
          />
        </RecordSection>
      )}
      {showRecipes && (
        <MasterRecipesSection kind={record.kind} masterId={record.id} />
      )}
      {emptyBody && <p className="record-empty">No details saved yet.</p>}
      {activity.length > 0 && (
        <RecordSection title="Activity">
          <RecordFacts facts={activity} />
        </RecordSection>
      )}
    </WorkPage>
  );
}
