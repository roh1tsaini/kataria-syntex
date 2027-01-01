/**
 * Removes rejected cones from the re-dye list (for example sold as scrap or
 * thrown away). Shows an Undo toast that puts them back.
 */
import { useId, useState } from "react";
import { Trash } from "lucide-react";
import { removeJobWorkRejects } from "@kataria-syntex/app-core/job-work-flow";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import {
  createSaveOnce,
  newSaveReference,
} from "@kataria-syntex/app-core/save-once";
import { fmtInt } from "@kataria-syntex/shared/format";
import type { JobWorkRejectItem } from "@kataria-syntex/shared/job-work-flow";
import { invalidateFlowQueries } from "@/lib/job-work-flow-queries";
import { LoadingButton } from "@/ui/components/loading-button";
import { toast } from "@/ui/components/toast";
import { Button } from "@/ui/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/ui/components/ui/dialog";
import { Field, FieldLabel } from "@/ui/components/ui/field";
import { Input } from "@/ui/components/ui/input";
import { lotColorText, lotLabel, parseOptionalWhole } from "./job-work-format";
import "./job-lots.css";

export function RemoveRejectsDialog({
  companyId,
  item,
  onClose,
}: {
  companyId: string;
  item: JobWorkRejectItem;
  onClose: () => void;
}) {
  const [conesText, setConesText] = useState(String(item.availableCones));
  const [saving, setSaving] = useState(false);
  const [saveOnce] = useState(createSaveOnce);
  const inputId = useId();

  const handleRemove = async () => {
    if (saving) return;
    const count = parseOptionalWhole(conesText);
    if (count === null || Number.isNaN(count) || count <= 0) {
      toast.error("Enter a whole number of cones above zero");
      return;
    }
    if (count > item.availableCones) {
      toast.error(
        `Only ${fmtInt(item.availableCones)} rejected ${item.availableCones === 1 ? "cone" : "cones"} left`,
      );
      return;
    }
    setSaving(true);
    try {
      await saveOnce((reference) =>
        removeJobWorkRejects(
          companyId,
          item.lotId,
          { cones: count },
          reference,
        ),
      );
      void invalidateFlowQueries(companyId);
      const lotText = lotLabel(item.lotNo);
      toast.success(
        `${fmtInt(count)} rejected ${count === 1 ? "cone" : "cones"} removed`,
        {
          description: `${lotText} · ${lotColorText(item.colorLabel)}`,
          action: {
            label: "Undo",
            onClick: () => {
              void removeJobWorkRejects(
                companyId,
                item.lotId,
                { cones: -count },
                newSaveReference(),
              )
                .then(async () => {
                  void invalidateFlowQueries(companyId);
                  toast.success(
                    `${fmtInt(count)} rejected ${count === 1 ? "cone" : "cones"} put back`,
                  );
                })
                .catch((error: unknown) => {
                  toast.error("Could not put them back", {
                    description: friendlyError(error),
                  });
                });
            },
          },
        },
      );
      onClose();
    } catch (error) {
      void invalidateFlowQueries(companyId);
      toast.error("Could not remove the rejected cones", {
        description: friendlyError(error),
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      <DialogContent presentation="form" className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Remove rejected cones</DialogTitle>
          <DialogDescription>
            {lotLabel(item.lotNo)} · {lotColorText(item.colorLabel)} ·{" "}
            {fmtInt(item.availableCones)} available
          </DialogDescription>
        </DialogHeader>
        <div className="jw-return-body">
          <Field>
            <FieldLabel htmlFor={inputId} required>
              Cones sold or thrown away
            </FieldLabel>
            <Input
              id={inputId}
              type="text"
              inputMode="numeric"
              value={conesText}
              disabled={saving}
              className="tabular-nums"
              onChange={(event) => setConesText(event.target.value)}
            />
          </Field>
        </div>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={saving}
            onClick={onClose}
          >
            Cancel
          </Button>
          <LoadingButton
            type="button"
            variant="destructive-solid"
            loading={saving}
            onClick={() => void handleRemove()}
          >
            <Trash aria-hidden />
            Remove
          </LoadingButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
