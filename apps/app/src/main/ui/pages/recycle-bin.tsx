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
import { LeadTile } from "@/ui/components/lead-tile";
import { PageHeader } from "@/ui/components/page-header";
import { RecycleItemRowSkeleton } from "@/ui/components/page-skeletons";
import {
  RegisterBar,
  RegisterCard,
  RegisterFooter,
  RegisterFooterSkeleton,
} from "@/ui/components/register-card";
import { LoadingButton } from "@/ui/components/loading-button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/ui/components/ui/empty";

const RECORD_LABELS = { singular: "record", plural: "records" };

/**
 * Deleted records stay here for 30 days (spec.md "History and recycle bin").
 * Restore is the only action — nothing is purged by hand; the purge runs
 * inside the list call itself, so this page never needs a timer.
 */
export function RecycleBinPage() {
  const [items, setItems] = useState<RecycleItem[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const load = useCallback(async () => {
    try {
      const res = await listRecycleBin();
      setItems(res.items);
      setLoadError(null);
    } catch (err) {
      setLoadError(friendlyError(err, "Could not load the recycle bin."));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, reloadTick]);

  const retry = async () => {
    setRetrying(true);
    try {
      await load();
    } finally {
      setRetrying(false);
    }
  };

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
        description="Restore deleted entries within 30 days."
      />

      <div className="mt-6 flex flex-col gap-4">
        {loadError && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/20 bg-destructive/10 p-3 text-xs text-destructive"
          >
            <span>{loadError}</span>
            <LoadingButton
              variant="outline"
              size="xs"
              onClick={() => void retry()}
              loading={retrying}
            >
              Try again
            </LoadingButton>
          </div>
        )}

        {!(loadError && items === null) && (
          <RegisterCard>
            {items === null ? (
              <>
                <RegisterBar
                  title={
                    <span className="flex min-w-0 items-center gap-2">
                      <Skeleton className="h-4 w-32 rounded-md" />
                      <Skeleton className="h-5 w-5 rounded-full" />
                    </span>
                  }
                  note={<Skeleton className="h-3 w-24 rounded-md" />}
                />
                <div>
                  {Array.from({ length: 3 }).map((_, i) => (
                    <RecycleItemRowSkeleton key={i} />
                  ))}
                </div>
                <RegisterFooterSkeleton countOnly />
              </>
            ) : (
              <>
                <RegisterBar
                  title="Recently deleted"
                  count={items.length}
                  note="Newest deleted first"
                />

                {items.length === 0 ? (
                  <Empty className="m-4 w-auto">
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <Trash2 aria-hidden />
                      </EmptyMedia>
                      <EmptyTitle>No deleted records.</EmptyTitle>
                      <EmptyDescription>
                        Restored entries return to their company.
                      </EmptyDescription>
                    </EmptyHeader>
                  </Empty>
                ) : (
                  <>
                    {/* ≥md: the register table (design.md "Tables"). */}
                    <table className="hidden w-full border-collapse text-left md:table">
                      <thead>
                        <tr className="border-b border-border bg-muted/40">
                          <th
                            scope="col"
                            className="px-4 py-2 text-xs font-semibold tracking-tight text-muted-foreground"
                          >
                            Record
                          </th>
                          <th
                            scope="col"
                            className="px-4 py-2 text-xs font-semibold tracking-tight text-muted-foreground"
                          >
                            Deleted
                          </th>
                          <th
                            scope="col"
                            className="px-4 py-2 text-xs font-semibold tracking-tight text-muted-foreground"
                          >
                            Purges
                          </th>
                          <th
                            scope="col"
                            className="px-4 py-2 text-right text-xs font-semibold tracking-tight text-muted-foreground"
                          >
                            Actions
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {items.map((item) => (
                          <tr
                            key={item.id}
                            className="border-b border-border text-xs transition-colors last:border-b-0 hover:bg-muted/50"
                          >
                            <td className="w-full max-w-0 px-4 py-2.5 leading-tight">
                              <div className="truncate text-xs font-medium text-foreground">
                                {item.title}
                              </div>
                              <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
                                {item.description}
                              </div>
                            </td>
                            <td className="whitespace-nowrap px-4 py-2.5 tabular-nums text-muted-foreground">
                              {fmtRelative(item.deletedAt, {
                                freshLabel: "just now",
                              })}
                            </td>
                            <td className="whitespace-nowrap px-4 py-2.5 tabular-nums text-muted-foreground">
                              {fmtDay(item.purgeAt)}
                            </td>
                            <td className="whitespace-nowrap px-4 py-2.5 text-right">
                              <LoadingButton
                                variant="outline"
                                size="xs"
                                disabled={restoringId !== null}
                                loading={restoringId === item.id}
                                aria-label={`Restore ${item.title}`}
                                onClick={() => void onRestore(item)}
                              >
                                Restore
                              </LoadingButton>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>

                    {/* ≤md: the stacked row, tile + record + restore. */}
                    <div className="divide-y divide-border md:hidden">
                      {items.map((item) => (
                        <div
                          key={item.id}
                          className="flex items-center gap-3 p-3 text-xs"
                        >
                          <LeadTile>
                            <Trash2 aria-hidden />
                          </LeadTile>
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-xs font-medium text-foreground">
                              {item.title}
                            </div>
                            <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
                              {item.description}
                            </div>
                            <div className="mt-0.5 text-[11px] tabular-nums text-muted-foreground">
                              Deleted{" "}
                              {fmtRelative(item.deletedAt, {
                                freshLabel: "just now",
                              })}{" "}
                              · purges on {fmtDay(item.purgeAt)}
                            </div>
                          </div>
                          <LoadingButton
                            variant="outline"
                            size="xs"
                            className="shrink-0"
                            disabled={restoringId !== null}
                            loading={restoringId === item.id}
                            aria-label={`Restore ${item.title}`}
                            onClick={() => void onRestore(item)}
                          >
                            Restore
                          </LoadingButton>
                        </div>
                      ))}
                    </div>

                    <RegisterFooter
                      count={items.length}
                      labels={RECORD_LABELS}
                    />
                  </>
                )}
              </>
            )}
          </RegisterCard>
        )}
      </div>
    </>
  );
}
