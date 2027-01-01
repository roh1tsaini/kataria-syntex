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
import { masterList } from "@kataria-syntex/shared/master-kinds";
import { formatPhone } from "@kataria-syntex/shared/phone";
import { colorRecipesQueryOptions } from "@/lib/color-recipes-api";
import { registerAccountKey } from "@/lib/query";
import { useAccess } from "@/ui/hooks/use-access";
import { MasterRecipesLoading } from "./record-loading";
import {
  RecordFacts,
  RecordName,
  RecordSection,
  RecordTable,
  type RecordColumn,
  type RecordFact,
} from "./record-view";
import { Button } from "./ui/button";
import { LoadErrorNotice } from "./ui/load-error-notice";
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

const RECIPE_COLUMNS = {
  color: recipeColumns("color"),
  quality: recipeColumns("quality"),
};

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
  return (
    <RecordSection title="Color recipes">
      {query.isError && !query.data ? (
        <LoadErrorNotice
          message={friendlyError(query.error, "Could not load color recipes.")}
          busy={query.isFetching}
          onRetry={() => void query.refetch()}
        />
      ) : !query.data ? (
        <MasterRecipesLoading kind={kind} />
      ) : (
        <RecordTable
          label="Color recipes"
          columns={RECIPE_COLUMNS[kind]}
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
    {
      label: "Added by",
      value: createdBy && `${createdBy}\n${fmtDateTime(createdAt)}`,
    },
    {
      label: "Last changed by",
      value:
        updatedBy &&
        updatedAt !== createdAt &&
        `${updatedBy}\n${fmtDateTime(updatedAt)}`,
    },
  ].filter((fact) => fact.value);
}

function masterFacts(record: MasterRecord): RecordFact[] {
  switch (record.kind) {
    case "company":
      return [
        { label: "Phone", value: record.phones.map(formatPhone).join("\n") },
        { label: "Email", value: record.email, long: true },
        { label: "Website", value: record.website, long: true },
        { label: "GST number", value: record.gstin },
        { label: "PAN number", value: record.pan },
        { label: "Address", value: record.address, wide: true },
      ];
    case "party":
      return [
        {
          label: "Phone",
          value: record.mobile && formatPhone(record.mobile),
        },
        { label: "GST number", value: record.gstin },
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
  const facts = masterFacts(record).filter((fact) => fact.value);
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
      title={masterList(record.kind).label}
      name={record.name}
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
      <RecordName>{record.name}</RecordName>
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
