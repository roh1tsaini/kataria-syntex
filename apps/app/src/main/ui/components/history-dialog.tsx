import { useCallback, useEffect, useRef, useState } from "react";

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
import { Badge } from "@/ui/components/ui/badge";
import { Button } from "@/ui/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/ui/components/ui/dialog";
import { Skeleton } from "@/ui/components/motion";

/**
 * The History view (design.md): one row per version, newest first — version,
 * who, when, and what changed (old → new). Restore lives on each row; a
 * restore is itself a new change, so the chain stays complete.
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
    className: "border-transparent bg-success/10 text-success",
  },
  edit: { variant: "outline" },
  delete: { variant: "destructive" },
  restore: { variant: "secondary" },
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

function VersionRow({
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
    <div className="flex min-h-10 flex-col gap-2 rounded-xl border border-border p-4 touch-44">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold">Version {version.version}</span>
        <Badge variant={badgeConfig.variant} className={badgeConfig.className}>
          {KIND_LABEL[version.kind]}
        </Badge>
        {isCurrent && (
          <Badge variant="outline" className="text-muted-foreground">
            Current
          </Badge>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        {version.byName} · {fmtRelative(version.at)}
      </p>
      {version.kind === "create" ? (
        <p className="text-xs text-muted-foreground">
          {payload.partyNames[version.data.supplierId] ?? NO_VALUE} ·{" "}
          {fmtKg(version.data.netKg)} kg
        </p>
      ) : changes.length === 0 ? (
        <p className="text-xs text-muted-foreground">No field changes.</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {changes.map((change) => (
            <li key={change.label} className="text-xs">
              <span className="text-muted-foreground">{change.label}</span>{" "}
              <span className="text-muted-foreground line-through">
                {change.from}
              </span>{" "}
              <span aria-hidden>→</span>{" "}
              <span className="font-medium tabular-nums">{change.to}</span>
            </li>
          ))}
        </ul>
      )}
      {!isCurrent && (
        <div className="flex justify-end pt-0.5">
          <LoadingButton
            variant="outline"
            size="sm"
            onClick={onRestore}
            disabled={mutationPending}
            loading={restoring}
            aria-label={`Restore version ${version.version}`}
            className="touch-44"
          >
            Restore
          </LoadingButton>
        </div>
      )}
    </div>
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
        className="flex h-dvh max-h-dvh flex-col gap-4 pt-[calc(var(--card-pad)+var(--safe-area-inset-top))]"
        initialFocus={titleRef}
      >
        <DialogIconButton />
        <DialogHeader className="shrink-0 pr-16">
          <DialogTitle ref={titleRef} tabIndex={-1} className="outline-none">
            History
          </DialogTitle>
          {entry && (
            <DialogDescription>
              {entry.supplierName} ·{" "}
              {entry.lotNo ? `Lot ${entry.lotNo}` : "No lot"} ·{" "}
              {fmtKg(entry.netKg)} kg
            </DialogDescription>
          )}
        </DialogHeader>
        <div className="ring-room min-h-0 flex-1 overflow-y-auto">
          {loadError ? (
            <div
              role="alert"
              className="flex flex-wrap items-center gap-3 rounded-2xl border border-destructive/20 bg-destructive/10 px-4 py-3 text-sm text-destructive"
            >
              {loadError}
              <Button
                variant="outline"
                className="touch-44"
                onClick={() => {
                  if (entry) void load(entry.id);
                }}
              >
                Try again
              </Button>
            </div>
          ) : payload === null ? (
            <div className="flex flex-col gap-4 py-1">
              {Array.from({ length: 3 }).map((_, i) => (
                <div
                  key={i}
                  className="flex h-10 items-center gap-3 rounded-xl border border-border px-4 touch-44"
                >
                  <Skeleton className="h-4 w-32" />
                  <Skeleton className="h-3 w-48" />
                </div>
              ))}
            </div>
          ) : (
            <div className="flex flex-col gap-4 py-1">
              {payload.versions.map((version, index) => (
                <VersionRow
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
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
