/**
 * One-tap return, shared by Home, Job Work and Orders.
 *
 * `useMarkReturned(companyId).markReturned(lotIds)` saves immediately as
 * returned (not counted) and shows a toast with Undo and Add count. Choosing
 * "Add count" edits that exact created return instead of adding a second one.
 */
import { useCallback, useState } from "react";
import {
  createBulkJobWorkReturn,
  deleteJobWorkReturn,
} from "@kataria-syntex/app-core/job-work-flow";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { fmtInt } from "@kataria-syntex/shared/format";
import { invalidateFlowQueries } from "@/lib/job-work-flow-queries";
import { useAccess } from "@/ui/hooks/use-access";
import { LazyReturnSheet } from "@/ui/components/order-board/lazy-return-sheet";
import { toast } from "@/ui/components/toast";
import { todayIso } from "@/ui/lib/date-iso";
import { lotLabel } from "./job-work-format";

type MarkReturnedOptions = {
  /** Friendly label for the toast (for example "Lot 104"). */
  label?: string;
  /** Called after the one-tap return succeeds. */
  onReturned?: () => void;
};

/** The notice's Undo: removes the returns just made. */
export function undoReturns(
  companyId: string,
  returnIds: readonly string[],
  done: string,
) {
  return {
    label: "Undo",
    onClick: () => {
      void Promise.all(
        returnIds.map((id) => deleteJobWorkReturn(companyId, id)),
      )
        .then(() => toast.success(done))
        .catch((error: unknown) =>
          toast.error("Could not undo the return", {
            description: friendlyError(error),
          }),
        )
        // Some may have gone through even when one failed.
        .finally(() => void invalidateFlowQueries(companyId));
    },
  };
}

/**
 * Shared one-tap return hook for Job Work and Orders.
 * Marks lots returned immediately as not counted, shows a toast with Undo and
 * Add count, and edits the created return when Add count is used.
 */
export function useMarkReturned(companyId: string) {
  const [isPending, setIsPending] = useState(false);
  // Undo removes the return, so it needs the delete access.
  const canUndo = useAccess("job_work").remove;
  const [editTarget, setEditTarget] = useState<{
    lotIds: readonly string[];
    returnId: string | null;
  } | null>(null);

  const markReturned = useCallback(
    async (
      lotIds: readonly string[],
      options?: MarkReturnedOptions,
    ): Promise<boolean> => {
      const uniqueIds = [...new Set(lotIds.filter(Boolean))];
      if (!companyId || !uniqueIds.length || isPending) return false;
      setIsPending(true);
      try {
        const result = await createBulkJobWorkReturn(companyId, {
          lotIds: uniqueIds,
          date: todayIso(),
        });
        void invalidateFlowQueries(companyId);

        const created = result.returnIds;
        const single = uniqueIds.length === 1;
        const firstLot = result.lots[0];
        const toastTitle = options?.label
          ? `${options.label} returned`
          : single && firstLot
            ? `${lotLabel(firstLot.lotNo)} returned`
            : `${fmtInt(uniqueIds.length)} lots returned`;

        toast.success(toastTitle, {
          action:
            canUndo && created.length
              ? undoReturns(
                  companyId,
                  created,
                  single && firstLot
                    ? `${lotLabel(firstLot.lotNo)} return undone`
                    : "Return undone",
                )
              : undefined,
          secondaryAction: {
            label: "Add count",
            onClick: () => {
              setEditTarget({
                lotIds: uniqueIds,
                returnId: single ? (created[0] ?? null) : null,
              });
            },
          },
        });
        options?.onReturned?.();
        return true;
      } catch (error) {
        toast.error("Could not mark returned", {
          description: friendlyError(error),
        });
        return false;
      } finally {
        setIsPending(false);
      }
    },
    [companyId, isPending, canUndo],
  );

  // Render once in the host, so Add count can open it.
  const sheet = editTarget ? (
    <LazyReturnSheet
      companyId={companyId}
      lotIds={editTarget.lotIds}
      editReturnId={editTarget.returnId}
      onClose={() => setEditTarget(null)}
    />
  ) : null;

  return { markReturned, isPending, sheet };
}
