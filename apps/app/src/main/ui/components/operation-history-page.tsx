import { useCallback, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { RotateCcwClock } from "lucide-react";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import {
  readOperationHistory,
  restoreOperationVersionEntry,
} from "@kataria-syntex/app-core/operation-registers";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { toastError, toastUpdate } from "@kataria-syntex/app-core/toast";
import { canWork } from "@kataria-syntex/shared/work-role-core";
import {
  challanRecordSchema,
  packingRecordSchema,
} from "@kataria-syntex/shared/packing-challan";
import {
  operationPermissions,
  type OperationKind,
} from "@kataria-syntex/shared/packing-challan-core";
import type { HistoryKind } from "@kataria-syntex/shared/business";
import { invalidateOperations } from "@/lib/operation-queries";
import { registerAccountKey } from "@/lib/query";
import { useConfirm } from "@/ui/components/confirm-dialog";
import { Skeleton } from "@/ui/components/motion";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/ui/components/ui/empty";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
import { challanFields, packingFields, type DiffField } from "./history-diff";
import { HistoryVersionCard } from "./history-version-card";
import { ScreenNotice } from "./screen-notice";
import { Button } from "./ui/button";
import { WorkPage } from "./work-page";

function versionFields(
  kind: OperationKind,
  value: unknown,
): DiffField[] | null {
  if (value === null || value === undefined) return null;
  if (kind === "packing") {
    const parsed = packingRecordSchema.safeParse(value);
    return parsed.success ? packingFields(parsed.data) : null;
  }
  const parsed = challanRecordSchema.safeParse(value);
  return parsed.success ? challanFields(parsed.data) : null;
}

function recordDescription(
  kind: OperationKind,
  value: unknown,
): string | undefined {
  if (value === null || value === undefined) return undefined;
  if (kind === "packing") {
    const parsed = packingRecordSchema.safeParse(value);
    if (!parsed.success) return undefined;
    return [
      parsed.data.lotNo ? `Lot ${parsed.data.lotNo}` : "Packing entry",
      parsed.data.colorLabel || null,
      parsed.data.denier || null,
    ]
      .filter(Boolean)
      .join(" · ");
  }
  const parsed = challanRecordSchema.safeParse(value);
  if (!parsed.success) return undefined;
  return `${parsed.data.challanNo} · ${parsed.data.partyName}`;
}

function asHistoryKind(kind: string): HistoryKind {
  return kind === "create" || kind === "delete" || kind === "restore"
    ? kind
    : "edit";
}

export function OperationHistoryPage({
  kind,
  company,
  id,
  onBack,
}: {
  kind: OperationKind;
  company: string;
  id: string;
  onBack: () => void;
}) {
  const user = useAuth((state) => state.user);
  const account = registerAccountKey(user);
  const canRestore =
    canWork(user, operationPermissions[kind]) &&
    canWork(user, "history.restore");
  const { confirm, dialog } = useConfirm();
  const [restoring, setRestoring] = useState<number | null>(null);
  const restorePending = useRef(false);
  usePendingSaveGuard(restoring !== null);

  const query = useQuery({
    queryKey: ["operations", account, company, kind, id, "history"],
    enabled: Boolean(account && company),
    queryFn: ({ signal }) => readOperationHistory(kind, company, id, signal),
  });
  const refetchHistory = query.refetch;

  const restore = useCallback(
    async (version: number) => {
      if (!canRestore || restorePending.current) return;
      restorePending.current = true;
      const approved = await confirm({
        title: `Restore version ${version}?`,
        description:
          "These saved details will become a new change and adjust linked stock if available.",
        confirmLabel: "Restore version",
      });
      if (!approved) {
        restorePending.current = false;
        return;
      }
      setRestoring(version);
      try {
        await restoreOperationVersionEntry(kind, company, id, version);
        toastUpdate("Version restored");
        await invalidateOperations(company);
        await refetchHistory();
      } catch (error) {
        toastError("Could not restore version", friendlyError(error));
      } finally {
        setRestoring(null);
        restorePending.current = false;
      }
    },
    [canRestore, confirm, kind, company, id, refetchHistory],
  );

  // Extract each version's diff fields once per loaded history, so a parent
  // re-render (for example the restoring flag) does not re-parse every
  // version on every card.
  const cards = useMemo(() => {
    const versions = query.data?.versions;
    if (!versions) return [];
    const extracted: {
      version: number;
      kind: HistoryKind;
      at: string;
      byName: string;
      isCurrent: boolean;
      before: DiffField[] | null | undefined;
      after: DiffField[];
    }[] = [];
    versions.forEach((version, index) => {
      const after = versionFields(kind, version.data);
      if (!after) return;
      extracted.push({
        version: version.version,
        kind: asHistoryKind(version.kind),
        at: version.at,
        byName: version.byName,
        isCurrent: index === 0,
        before:
          version.before === undefined
            ? undefined
            : versionFields(kind, version.before),
        after,
      });
    });
    return extracted;
  }, [query.data, kind]);

  const latestVersion = query.data?.versions[0];
  const description = latestVersion
    ? recordDescription(kind, latestVersion.data)
    : undefined;

  return (
    <WorkPage
      id="operation-history"
      width="form"
      title="Change history"
      description={description}
      onBack={() => {
        if (!restorePending.current) onBack();
      }}
      backDisabled={restoring !== null}
    >
      <div className="history-page-body">
        <p className="mb-3 text-(length:--text-meta) text-muted-foreground">
          Saved changes are kept for 30 days.
        </p>
        {query.isError ? (
          <ScreenNotice
            tone="error"
            action={
              <Button
                variant="outline"
                size="sm"
                onClick={() => void query.refetch()}
              >
                Try again
              </Button>
            }
          >
            {friendlyError(query.error, "Could not load history.")}
          </ScreenNotice>
        ) : query.isPending ? (
          <div role="status" aria-live="polite" className="flex flex-col gap-3">
            <span className="sr-only">Loading history…</span>
            {Array.from({ length: 3 }, (_, index) => (
              <div key={index} aria-hidden className="history-version">
                <div className="flex items-center gap-2">
                  <Skeleton className="h-4 w-24" />
                  <Skeleton className="h-5 w-16 rounded-full" />
                  <Skeleton className="ml-auto h-3 w-16" />
                </div>
                <Skeleton className="mt-2 h-3 w-28" />
                <Skeleton className="mt-3 h-12 w-full" />
              </div>
            ))}
          </div>
        ) : query.data.versions.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <RotateCcwClock aria-hidden />
              </EmptyMedia>
              <EmptyTitle>No saved changes yet</EmptyTitle>
              <EmptyDescription>
                Changes to this record appear here as they are saved.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <ol className="flex flex-col gap-3">
            {cards.map((card) => (
              <HistoryVersionCard
                key={card.version}
                version={card.version}
                kind={card.kind}
                at={card.at}
                byName={card.byName}
                isCurrent={card.isCurrent}
                before={card.before}
                after={card.after}
                restoring={restoring === card.version}
                mutationPending={restoring !== null}
                canRestore={canRestore}
                onRestore={restore}
              />
            ))}
          </ol>
        )}
      </div>
      {dialog}
    </WorkPage>
  );
}
