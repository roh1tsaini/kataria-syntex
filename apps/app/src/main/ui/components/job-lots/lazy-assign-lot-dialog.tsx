import { Suspense, type ComponentProps } from "react";
import { Check } from "lucide-react";
import { lazyRoute } from "@/lib/lazy-route";
import { FieldSkeleton } from "@/ui/components/field-skeleton";
import { Button } from "@/ui/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/ui/components/ui/dialog";
import { LazySheetBoundary } from "@/ui/components/ui/lazy-overlay-error";
import { lotColorText, lotLabel } from "./job-work-format";
import "./job-lots.css";

const AssignLotDialog = lazyRoute(() =>
  import("./assign-lot-dialog").then((module) => ({
    default: module.AssignLotDialog,
  })),
);

type Props = ComponentProps<typeof AssignLotDialog>;

/** The dialog with its fields still empty, while its code loads. */
function AssignLotFrame({ lot, onClose }: Pick<Props, "lot" | "onClose">) {
  const { allocations } = lot;
  return (
    <Dialog
      handoff="loading"
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent presentation="form" className="max-w-md">
        <DialogHeader>
          <DialogTitle>Update {lotLabel(lot.lotNo)}</DialogTitle>
          <DialogDescription>
            {lot.denier} · {lotColorText(lot.colorLabel)} · {lot.jobWorkerName}
          </DialogDescription>
        </DialogHeader>
        <div className="jw-return-body min-h-0 flex-1 overflow-y-auto">
          <FieldSkeleton label="Color" />
          {allocations.length <= 1 && <FieldSkeleton label="Order" />}
          {allocations.map((share) => (
            <FieldSkeleton key={share.orderId} label="Cones for this order" />
          ))}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" disabled>
            <Check aria-hidden />
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Assign color or order to a lot, from its own code: its frame first. */
function LazyAssignLotDialogView(props: Props) {
  const { lot, onClose } = props;
  return (
    <LazySheetBoundary
      title={`Update ${lotLabel(lot.lotNo)}`}
      onClose={onClose}
    >
      <Suspense fallback={<AssignLotFrame lot={lot} onClose={onClose} />}>
        <AssignLotDialog {...props} />
      </Suspense>
    </LazySheetBoundary>
  );
}

export const LazyAssignLotDialog = Object.assign(LazyAssignLotDialogView, {
  preload: AssignLotDialog.preload,
});
