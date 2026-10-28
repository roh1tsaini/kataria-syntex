import { useCallback, useEffect, useRef, useState } from "react";

import { ArrowRight, History, RotateCcw } from "lucide-react";
import {
  fmtDay,
  fmtKg,
  fmtRelative,
  type HistoryKind,
  type HistoryPayload,
  type HistoryVersion,
  type RawEntry,
  type RawSnapshot,
} from "@kataria-syntex/shared";
import {
  friendlyError,
  toastError,
  toastSuccess,
} from "@kataria-syntex/app-core";

import { fetchHistory, restoreVersion } from "@/lib/business-api";
import { LoadingButton } from "@/ui/components/loading-button";
import { DialogIconButton } from "@/ui/components/icon-button";
import { Skeleton } from "@/ui/components/motion";
import { Badge } from "@/ui/components/ui/badge";
import { Button } from "@/ui/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/ui/components/ui/dialog";

/**
 * The History view: one card per version, newest first — version, who, when,
 * and what changed (old → new). Restore lives on each older card; a restore is
 * itself a new change, so the chain stays complete.
 */

const KIND_LABEL: Record<HistoryKind, string> = {
  create: "Created",
  edit: "Edited",
  delete: "Deleted",
  restore: "Restored",
};

const KIND_BADGE: Record<
  HistoryKind,
  { variant: "outline" | "destructive" | "secondary"; className?: string }
> = {
  create: {
    variant: "outline",
    className: "border-transparent bg-success-soft text-success",
  },
  edit: { variant: "outline" },
  delete: { variant: "destructive" },
  restore: {
    variant: "outline",
    className: "border-transparent bg-accent text-accent-foreground",
  },
};

const NO_VALUE = "—";

const FIELDS: { key: keyof RawSnapshot; label: string }[] = [
  { key: "date", label: "Date" },
  { key: "supplierId", label: "Supplier" },
  { key: "ownerId", label: "Owner" },
  { key: "lotNo", label: "Lot" },
  { key: "netKg", label: "Net" },
  { key: "grossKg", label: "Gross" },
  { key: "denier", label: "Denier" },
  { key: "challanNo", label: "Challan" },
];

function ownerName(id: string, payload: HistoryPayload): string {
  return payload.companyNames[id] ?? payload.partyNames[id] ?? NO_VALUE;
}

function fieldValue(
  key: keyof RawSnapshot,
  data: RawSnapshot,
  payload: HistoryPayload,
): string {
  switch (key) {
    case "date":
      return fmtDay(data.date);
    case "supplierId":
      return payload.partyNames[data.supplierId] ?? NO_VALUE;
    case "ownerId":
      return ownerName(data.ownerId, payload);
    case "lotNo":
      return data.lotNo ?? NO_VALUE;
    case "netKg":
      return `${fmtKg(data.netKg)} kg`;
    case "grossKg":
      return data.grossKg === null ? NO_VALUE : `${fmtKg(data.grossKg)} kg`;
    case "denier":
      return data.denier ?? NO_VALUE;
    case "challanNo":
      return data.challanNo ?? NO_VALUE;
  }
}

function SnapshotSummary({
  data,
  payload,
}: {
  data: RawSnapshot;
  payload: HistoryPayload;
}) {
  const rows = [
    { label: "Supplier", value: fieldValue("supplierId", data, payload) },
    { label: "Owner", value: fieldValue("ownerId", data, payload) },
    { label: "Lot", value: fieldValue("lotNo", data, payload) },
    { label: "Net", value: fieldValue("netKg", data, payload) },
  ];
  return (
    <dl className="history-snapshot">
      {rows.map((row) => (
        <div key={row.label} className="min-w-0">
          <dt className="text-muted-foreground">{row.label}</dt>
          <dd className="mt-0.5 truncate font-medium text-foreground">
            {row.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function VersionCard({
  version,
  previous,
  payload,
  isCurrent,
  restoring,
  mutationPending,
  onRestore,
}: {
  version: HistoryVersion;
  previous: HistoryVersion | null;
  payload: HistoryPayload;
  isCurrent: boolean;
  /** This version is the one in flight. */
  restoring: boolean;
  /** Any restore in this list is in flight. */
  mutationPending: boolean;
  onRestore: () => void;
}) {
  const changes =
    version.kind === "create" || !previous
      ? []
      : FIELDS.flatMap((field) => {
          const from = fieldValue(field.key, previous.data, payload);
          const to = fieldValue(field.key, version.data, payload);
          return from === to ? [] : [{ label: field.label, from, to }];
        });

  const badgeConfig = KIND_BADGE[version.kind];

  return (
    <li className="history-version">
      <div className="flex flex-wrap items-center gap-2 px-3.5 pt-3.5">
        <span className="text-sm font-semibold text-foreground">
          Version {version.version}
        </span>
        <Badge variant={badgeConfig.variant} className={badgeConfig.className}>
          {KIND_LABEL[version.kind]}
        </Badge>
        {isCurrent && (
          <Badge
            variant="outline"
            className="border-transparent bg-accent text-accent-foreground"
          >
            Current
          </Badge>
        )}
        <span className="ml-auto text-xs text-muted-foreground">
          {fmtRelative(version.at, { freshLabel: "just now" })}
        </span>
      </div>
      <p className="px-3.5 pt-1 text-xs text-muted-foreground">
        {version.byName}
      </p>

      <div className="px-3.5 pb-3.5">
        {version.kind === "create" ? (
          <SnapshotSummary data={version.data} payload={payload} />
        ) : changes.length === 0 ? (
          <p className="mt-2 text-xs text-muted-foreground">
            No field changes.
          </p>
        ) : (
          <ul className="mt-2 flex flex-col gap-1.5">
            {changes.map((change) => (
              <li
                key={change.label}
                className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs"
              >
                <span className="w-16 shrink-0 text-muted-foreground">
                  {change.label}
                </span>
                <span className="text-muted-foreground line-through">
                  {change.from}
                </span>
                <span className="sr-only">changed to</span>
                <ArrowRight
                  className="size-3 self-center text-muted-foreground"
                  aria-hidden
                />
                <span className="font-medium tabular-nums text-foreground">
                  {change.to}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {!isCurrent && (
        <div className="flex justify-end border-t border-border px-3.5 py-2.5">
          <LoadingButton
            variant="outline"
            size="sm"
            onClick={onRestore}
            disabled={mutationPending}
            loading={restoring}
            aria-label={`Restore version ${version.version}`}
            className="h-11 md:h-8"
          >
            <RotateCcw className="size-3.5" aria-hidden />
            Restore
          </LoadingButton>
        </div>
      )}
    </li>
  );
}

export function HistoryDialog({
  entry,
  open,
  onOpenChange,
  onRestored,
}: {
  /** The live record whose versions are shown; null = closed. */
  entry: RawEntry | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Runs after a restore lands, so the page refetches its list. */
  onRestored: () => void;
}) {
  const [payload, setPayload] = useState<HistoryPayload | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [restoring, setRestoring] = useState<number | null>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const requestSequence = useRef(0);

  const load = useCallback(async (id: string) => {
    const sequence = ++requestSequence.current;
    setLoadError(null);
    try {
      const response = await fetchHistory(id);
      if (sequence === requestSequence.current) setPayload(response);
    } catch (err) {
      if (sequence === requestSequence.current)
        setLoadError(friendlyError(err, "Could not load history."));
    }
  }, []);

  useEffect(() => {
    if (!open || !entry) return;
    setPayload(null);
    void load(entry.id);
    return () => {
      ++requestSequence.current;
    };
  }, [open, entry, load]);

  const onRestore = async (version: number) => {
    if (!entry) return;
    setRestoring(version);
    try {
      await restoreVersion(entry.id, version);
      toastSuccess("Restored.");
      onRestored();
      await load(entry.id);
    } catch (err) {
      toastError("Could not restore version", friendlyError(err));
    } finally {
      setRestoring(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        presentation="form"
        className="gap-0 overflow-hidden p-0"
        initialFocus={titleRef}
      >
        <DialogIconButton className="top-[calc(var(--safe-area-inset-top)+0.75rem)] right-4 md:top-5 md:right-5" />
        <DialogHeader className="shrink-0 border-b border-border px-4 pt-[calc(1rem+var(--safe-area-inset-top))] pr-16 pb-3.5 md:px-5 md:pt-5 md:pb-4">
          <DialogTitle ref={titleRef} tabIndex={-1} className="outline-none">
            Entry history
          </DialogTitle>
          {entry && (
            <DialogDescription>
              <span className="font-medium text-foreground">
                {entry.supplierName}
              </span>
              {` · ${entry.lotNo ? `Lot ${entry.lotNo}` : "No lot"} · ${fmtKg(entry.netKg)} kg`}
            </DialogDescription>
          )}
        </DialogHeader>

        <div className="min-h-0 flex-1 overflow-y-auto p-4 pb-[calc(1rem+var(--safe-area-inset-bottom))] md:p-5">
          {loadError ? (
            <div
              role="alert"
              className="flex flex-wrap items-center gap-3 rounded-(--radius-overlay-inner) border border-destructive/30 bg-destructive-soft px-4 py-3 text-sm text-destructive"
            >
              {loadError}
              <Button
                variant="outline"
                size="sm"
                className="ml-auto"
                onClick={() => {
                  if (entry) void load(entry.id);
                }}
              >
                Try again
              </Button>
            </div>
          ) : payload === null ? (
            <div
              role="status"
              aria-live="polite"
              className="flex flex-col gap-3"
            >
              <span className="sr-only">Loading history</span>
              {Array.from({ length: 3 }, (_, index) => (
                <div
                  key={index}
                  aria-hidden
                  className="rounded-xl border border-border p-3.5"
                >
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
          ) : payload.versions.length === 0 ? (
            <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border p-8 text-center">
              <History className="size-5 text-muted-foreground" aria-hidden />
              <p className="text-sm font-medium text-foreground">
                No versions recorded
              </p>
              <p className="text-xs text-muted-foreground">
                This entry has no saved changes yet.
              </p>
            </div>
          ) : (
            <ol className="flex flex-col gap-3">
              {payload.versions.map((version, index) => (
                <VersionCard
                  key={version.version}
                  version={version}
                  previous={payload.versions[index + 1] ?? null}
                  payload={payload}
                  isCurrent={index === 0}
                  restoring={restoring === version.version}
                  mutationPending={restoring !== null}
                  onRestore={() => void onRestore(version.version)}
                />
              ))}
            </ol>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
