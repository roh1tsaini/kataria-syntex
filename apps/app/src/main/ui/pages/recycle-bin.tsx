import { useCallback, useEffect, useState } from "react";

import { Trash2 } from "lucide-react";
import { fmtDay, fmtRelative, type RecycleItem } from "@kataria-syntex/shared";
import {
  friendlyError,
  toastError,
  toastSuccess,
} from "@kataria-syntex/app-core";

import { listRecycleBin, restoreRecycleItem } from "@/lib/business-api";
import { Skeleton } from "@/ui/components/motion";
import { PageHeader } from "@/ui/components/page-header";
import { RecycleItemRowSkeleton } from "@/ui/components/page-skeletons";
import { Button } from "@/ui/components/ui/button";
import { Card } from "@/ui/components/ui/card";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/ui/components/ui/empty";

/**
 * Deleted records stay here for 30 days (spec.md "History and recycle bin").
 * Restore is the only action — nothing is purged by hand; the purge runs
 * inside the list call itself, so this page never needs a timer.
 */
export function RecycleBinPage() {
  const [items, setItems] = useState<RecycleItem[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const res = await listRecycleBin();
      setItems(res.items);
    } catch (err) {
      setLoadError(friendlyError(err, "Could not load the Recycle bin."));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, reloadTick]);

  const onRestore = async (item: RecycleItem) => {
    setRestoringId(item.id);
    try {
      await restoreRecycleItem(item.id);
      toastSuccess("Restored.");
      setReloadTick((t) => t + 1);
    } catch (err) {
      toastError("Could not restore", friendlyError(err));
    } finally {
      setRestoringId(null);
    }
  };

  return (
    <>
      <PageHeader
        title="Recycle bin"
        description="Deleted records stay here for 30 days, then they are purged with their versions."
      />

      <div className="mt-6 flex flex-col gap-4">
        {loadError && (
          <div
            role="alert"
            className="flex flex-wrap items-center gap-3 rounded-lg border border-destructive/20 bg-destructive/8 px-4 py-3 text-sm text-destructive"
          >
            {loadError}
            <Button
              variant="outline"
              onClick={() => setReloadTick((t) => t + 1)}
            >
              Try again
            </Button>
          </div>
        )}

        {!(loadError && items === null) && (
          <Card className="gap-0 overflow-hidden py-0">
            {items === null ? (
              <>
                <div className="flex h-14 items-center justify-between border-b border-border px-5">
                  <Skeleton className="h-4 w-32" />
                  <Skeleton className="h-3 w-24" />
                </div>
                <div>
                  {Array.from({ length: 3 }).map((_, i) => (
                    <RecycleItemRowSkeleton key={i} />
                  ))}
                </div>
              </>
            ) : (
              <>
                <div className="flex min-h-14 flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3 sm:px-5">
                  <div className="flex items-center gap-2 text-[13px] font-semibold">
                    Recently deleted
                    <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-accent px-1.5 text-[10.5px] font-semibold tabular-nums text-accent-foreground">
                      {items.length}
                    </span>
                  </div>
                  <div className="text-[11.5px] text-muted-foreground">
                    Newest deleted first
                  </div>
                </div>

                {items.length === 0 ? (
                  <Empty className="px-4 py-12">
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <Trash2 aria-hidden />
                      </EmptyMedia>
                      <EmptyTitle>The bin is empty</EmptyTitle>
                      <EmptyDescription>
                        Deleted records stay here 30 days before they are
                        purged.
                      </EmptyDescription>
                    </EmptyHeader>
                  </Empty>
                ) : (
                  items.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center gap-3 border-b border-border/65 px-4 py-3.5 last:border-b-0 sm:px-5"
                    >
                      <span className="content-icon-tile size-9 rounded-lg">
                        <Trash2 className="size-[18px]" aria-hidden />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[13px] font-semibold">
                          {item.title}
                        </div>
                        <div className="mt-0.5 truncate text-xs text-muted-foreground">
                          {item.description}
                        </div>
                        <div className="mt-0.5 text-[11.5px] text-muted-foreground">
                          Deleted{" "}
                          {fmtRelative(item.deletedAt, {
                            freshLabel: "just now",
                          })}{" "}
                          · purges {fmtDay(item.purgeAt)}
                        </div>
                      </div>
                      <Button
                        variant="outline"
                        className="shrink-0"
                        loading={restoringId === item.id}
                        onClick={() => void onRestore(item)}
                      >
                        Restore
                      </Button>
                    </div>
                  ))
                )}
              </>
            )}
          </Card>
        )}
      </div>
    </>
  );
}
