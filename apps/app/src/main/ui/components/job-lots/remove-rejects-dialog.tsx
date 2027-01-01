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
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
import { notifyFormErrors } from "@/ui/lib/form-errors";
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
  const [invalid, setInvalid] = useState(false);
  const [saving, setSaving] = useState(false);
  usePendingSaveGuard(saving);
  const [saveOnce] = useState(createSaveOnce);
  const inputId = useId();

  const handleRemove = async () => {
    if (saving) return;
    const count = parseOptionalWhole(conesText);
    if (!count || count > item.availableCones) {
      setInvalid(true);
      notifyFormErrors(
        count && count > item.availableCones
          ? `Only ${fmtInt(item.availableCones)} rejected ${item.availableCones === 1 ? "cone" : "cones"} left.`
          : "Enter a whole number of cones above zero.",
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
        <form
          id={`${inputId}-form`}
          noValidate
          className="jw-return-body"
          onSubmit={(event) => {
            event.preventDefault();
            event.stopPropagation();
            void handleRemove();
          }}
        >
          <Field data-invalid={invalid || undefined}>
            <FieldLabel htmlFor={inputId} required>
              Cones sold or thrown away
            </FieldLabel>
            <Input
              id={inputId}
              type="text"
              inputMode="numeric"
              enterKeyHint="done"
              maxLength={24}
              required
              aria-invalid={invalid || undefined}
              value={conesText}
              disabled={saving}
              className="tabular-nums"
              onChange={(event) => {
                setConesText(event.target.value);
                setInvalid(false);
              }}
            />
          </Field>
        </form>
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
            type="submit"
            form={`${inputId}-form`}
            variant="destructive-solid"
            loading={saving}
          >
            <Trash aria-hidden />
            Remove
          </LoadingButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
