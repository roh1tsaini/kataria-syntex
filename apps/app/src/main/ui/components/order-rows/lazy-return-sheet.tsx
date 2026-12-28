import { lazy, Suspense, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { listJobWorkLots } from "@kataria-syntex/app-core/job-work-flow";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/ui/components/ui/dialog";
import { Button } from "@/ui/components/ui/button";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { Skeleton } from "@/ui/components/motion";

const LazyRealReturnSheet = lazy(() =>
  import("../job-lots/return-sheet").then((mod) => ({
    default: mod.ReturnSheet,
  })),
);

function FallbackReturnDialog({
  onClose,
  message,
  error,
}: {
  onClose: () => void;
  message: string;
  error?: string | null;
}) {
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent className="ui-compact-dialog">
        <DialogHeader>
          <DialogTitle>Mark returned</DialogTitle>
          <DialogDescription>{message}</DialogDescription>
        </DialogHeader>
        {error && <ScreenNotice tone="error">{error}</ScreenNotice>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
          <Button nativeButton={false} render={<Link to="/job-work" />}>
            Open Job Work
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Finds all currently open (not yet returned) lot IDs linked to the given
 * order line IDs. Shared by one-tap Mark returned and the counting sheet host.
 */
export async function findOpenLotIdsForLines(
  companyId: string,
  orderLineIds: readonly string[],
  signal?: AbortSignal,
): Promise<string[]> {
  if (orderLineIds.length === 0) return [];
  const results = await Promise.all(
    orderLineIds.map((lineId) =>
      listJobWorkLots(
        {
          company: companyId,
          orderLine: lineId,
          state: "out",
          unassigned: false,
        },
        undefined,
        signal,
      ),
    ),
  );
  return [
    ...new Set(
      results.flatMap((page) =>
        page.lots
          .filter((lot) => lot.state !== "returned")
          .map((lot) => lot.id),
      ),
    ),
  ];
}

/**
 * Loads open lots for the selected order rows and opens the shared ReturnSheet
 * from Job Work in place.
 */
export function OrderReturnSheetHost({
  companyId,
  orderLineIds,
  onClose,
  onReturned,
}: {
  companyId: string;
  orderLineIds: readonly string[];
  onClose: () => void;
  onReturned?: () => void;
}) {
  const [lotIds, setLotIds] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let live = true;
    const load = async () => {
      try {
        const unique = await findOpenLotIdsForLines(
          companyId,
          orderLineIds,
          controller.signal,
        );
        if (!live) return;
        setLotIds(unique);
      } catch (cause) {
        if (!live || controller.signal.aborted) return;
        setError(friendlyError(cause, "Could not load open lots."));
        setLotIds([]);
      }
    };
    void load();
    return () => {
      live = false;
      controller.abort();
    };
  }, [companyId, orderLineIds]);

  if (error) {
    return (
      <FallbackReturnDialog
        onClose={onClose}
        message="Open Job Work to see and return these lots."
        error={error}
      />
    );
  }

  if (lotIds === null) {
    return (
      <Dialog
        open
        onOpenChange={(next) => {
          if (!next) onClose();
        }}
      >
        <DialogContent className="ui-compact-dialog">
          <DialogHeader>
            <DialogTitle>Mark returned</DialogTitle>
            <DialogDescription>Finding open lots…</DialogDescription>
          </DialogHeader>
          <Skeleton className="h-10 w-full rounded-(--radius-control)" />
        </DialogContent>
      </Dialog>
    );
  }

  if (lotIds.length === 0) {
    return (
      <FallbackReturnDialog
        onClose={onClose}
        message="No open lots were found for the selected rows. Check Job Work if they were already returned."
      />
    );
  }

  return (
    <Suspense
      fallback={
        <Dialog
          open
          onOpenChange={(next) => {
            if (!next) onClose();
          }}
        >
          <DialogContent className="ui-compact-dialog">
            <DialogHeader>
              <DialogTitle>Mark returned</DialogTitle>
              <DialogDescription>Opening return sheet…</DialogDescription>
            </DialogHeader>
            <Skeleton className="h-10 w-full rounded-(--radius-control)" />
          </DialogContent>
        </Dialog>
      }
    >
      <LazyRealReturnSheet
        companyId={companyId}
        lotIds={lotIds}
        onClose={onClose}
        onReturned={onReturned}
      />
    </Suspense>
  );
}
