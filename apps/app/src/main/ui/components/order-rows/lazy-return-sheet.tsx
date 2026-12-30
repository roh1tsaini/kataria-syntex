import { Suspense, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { listJobWorkLots } from "@kataria-syntex/app-core/job-work-flow";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { fmtInt } from "@kataria-syntex/shared/format";
import type { JobWorkLotStateRecord } from "@kataria-syntex/shared/job-work-flow";
import { lazyRoute } from "@/lib/lazy-route";
import { warmLater } from "@/lib/warm-code";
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
import { ReturnSheetBodySkeleton } from "@/ui/components/work-layer-skeleton";

const LazyRealReturnSheet = lazyRoute(() =>
  import("../job-lots/return-sheet").then((mod) => ({
    default: mod.ReturnSheet,
  })),
);
warmLater(LazyRealReturnSheet.preload);

function ReturnSheetFrameSkeleton({
  title = "Return with count",
  count = 1,
  multi = false,
  onClose,
}: {
  title?: string;
  count?: number;
  multi?: boolean;
  onClose: () => void;
}) {
  return (
    <Dialog
      handoff="loading"
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent presentation="form" className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <div className="jw-return-body min-h-0 flex-1 overflow-y-auto">
          <ReturnSheetBodySkeleton count={count} multi={multi} />
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" disabled>
            {multi ? `Mark ${fmtInt(count)} returned` : "Mark returned"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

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
      handoff="window"
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent presentation="form" className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Return with count</DialogTitle>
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
 * Finds all currently open (not yet returned) lots linked to the given order
 * line IDs, keeping the full lot records so the return sheet skips a refetch.
 */
export async function findOpenLotsForLines(
  companyId: string,
  orderLineIds: readonly string[],
  signal?: AbortSignal,
): Promise<JobWorkLotStateRecord[]> {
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
  const byId = new Map<string, JobWorkLotStateRecord>();
  for (const page of results) {
    for (const lot of page.lots) {
      if (lot.state !== "returned" && !byId.has(lot.id)) {
        byId.set(lot.id, lot);
      }
    }
  }
  return [...byId.values()];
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
  const lots = await findOpenLotsForLines(companyId, orderLineIds, signal);
  return lots.map((lot) => lot.id);
}

/**
 * Loads open lots for the selected order rows and opens the shared ReturnSheet
 * from Job Work in place, reusing those loaded records.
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
  const [lots, setLots] = useState<JobWorkLotStateRecord[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let live = true;
    const load = async () => {
      try {
        const unique = await findOpenLotsForLines(
          companyId,
          orderLineIds,
          controller.signal,
        );
        if (!live) return;
        setLots(unique);
      } catch (cause) {
        if (!live || controller.signal.aborted) return;
        setError(friendlyError(cause, "Could not load open lots."));
        setLots([]);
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

  if (lots === null) {
    return (
      <ReturnSheetFrameSkeleton
        title="Return with count"
        count={orderLineIds.length}
        multi={orderLineIds.length > 1}
        onClose={onClose}
      />
    );
  }

  if (lots.length === 0) {
    return (
      <FallbackReturnDialog
        onClose={onClose}
        message="No open lots were found for the selected rows. Check Job Work if they were already returned."
      />
    );
  }

  const lotIds = lots.map((lot) => lot.id);
  const multi = lots.length > 1;
  return (
    <Suspense
      fallback={
        <ReturnSheetFrameSkeleton
          title={
            multi ? `Return ${fmtInt(lots.length)} lots` : "Return with count"
          }
          count={lots.length}
          multi={multi}
          onClose={onClose}
        />
      }
    >
      <LazyRealReturnSheet
        companyId={companyId}
        lotIds={lotIds}
        initialLots={lots}
        onClose={onClose}
        onReturned={onReturned}
      />
    </Suspense>
  );
}
