import { PencilLine, Trash } from "lucide-react";
import type { ColorRecipeRecord } from "@kataria-syntex/shared/color-recipes";
import { Button } from "./ui/button";
import { WorkPage } from "./work-page";
import { YarnSwatch } from "./yarn-swatch";
import "@/ui/styles/color-recipes.css";

export function ColorRecipeDetailsPage({
  record,
  canEdit,
  canDelete,
  onBack,
  onEdit,
  onDelete,
}: {
  record: ColorRecipeRecord;
  canEdit: boolean;
  canDelete: boolean;
  onBack: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  return (
    <WorkPage
      id="color-recipe-details"
      width="compact"
      view
      title={record.colorName}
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
      <div
        className="record-card color-recipe-detail"
        data-has-swatch={record.swatchHex ? "true" : "false"}
      >
        {record.swatchHex && (
          <YarnSwatch
            hex={record.swatchHex}
            rowHeight={8}
            className="color-recipe-detail-swatch"
          />
        )}
        <dl className="record-facts color-recipe-detail-facts">
          <div>
            <dt>Denier</dt>
            <dd>{record.denier}</dd>
          </div>
          {record.note && (
            <div data-wide>
              <dt>Note</dt>
              <dd>{record.note}</dd>
            </div>
          )}
        </dl>
      </div>
    </WorkPage>
  );
}
