import { useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import {
  listChallanSeriesSettings,
  saveChallanSeriesSettings,
} from "@kataria-syntex/app-core/operation-registers";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import {
  JOB_WORK_SERIES,
  type ChallanSeriesSetting,
} from "@kataria-syntex/shared/packing-challan-core";
import { invalidateOperations } from "@/lib/operation-queries";
import { registerAccountKey } from "@/lib/query";
import { LoadingButton } from "./loading-button";
import { Skeleton } from "./motion";
import { ScreenNotice } from "./screen-notice";
import { toast } from "./toast";
import { Button } from "./ui/button";
import { Checkbox } from "./ui/checkbox";
import { todayIso } from "./ui/date-field";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import { SheetTopBar } from "./ui/sheet-top-bar";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { DelayedSkeleton } from "@/ui/hooks/use-loading-delay";

/** The job-work series offered beside the challan series even before the
 *  server has issued them, so their annual reset is configurable too. */
const JOB_WORK_SERIES_ROWS = [
  { series: JOB_WORK_SERIES.send, label: "Job work send" },
  { series: JOB_WORK_SERIES.receive, label: "Job work receive" },
] as const;
const JOB_WORK_SERIES_CODES: readonly string[] = JOB_WORK_SERIES_ROWS.map(
  (row) => row.series,
);

/**
 * Per-company challan series settings: allows enabling 1 April financial-year
 * numbering resets per series while keeping continuous numbering as default.
 */
export function ChallanSeriesDialog({
  companyId,
  onClose,
}: {
  companyId: string;
  onClose: () => void;
}) {
  const phone = useFormFactor();
  const titleRef = useRef<HTMLHeadingElement>(null);
  const account = useAuth((state) => registerAccountKey(state.user));
  const today = useMemo(() => todayIso(), []);
  const settingsQuery = useQuery({
    queryKey: [
      "operations",
      account,
      companyId,
      "challan",
      "series-settings",
      today,
    ],
    enabled: Boolean(account && companyId),
    queryFn: ({ signal }) =>
      listChallanSeriesSettings(companyId, today, signal),
  });
  const [overrides, setOverrides] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const rows = useMemo<ChallanSeriesSetting[]>(() => {
    const settings = [...(settingsQuery.data?.settings ?? [])];
    // Job work keeps its own JW1 and JWR series; offer them here even when
    // the server has not issued them yet, so their annual reset is
    // configurable beside the challan series.
    for (const jobWork of JOB_WORK_SERIES_ROWS) {
      if (!settings.some((row) => row.series === jobWork.series)) {
        settings.push({
          series: jobWork.series,
          challanType: "custom",
          label: jobWork.label,
          resetOnFinancialYear: false,
          financialYear: settings[0]?.financialYear ?? "",
          nextNumber: `${jobWork.series}-1`,
        });
      }
    }
    return settings;
  }, [settingsQuery.data]);
  const resetValue = (series: string, current: boolean) =>
    series in overrides ? overrides[series] : current;

  const save = async () => {
    if (saving || !rows.length) return;
    // Send only series staff actually changed, so saving one toggle never
    // overwrites a concurrent edit to another series.
    const changed = rows
      .filter(
        (row) =>
          resetValue(row.series, row.resetOnFinancialYear) !==
          row.resetOnFinancialYear,
      )
      .map((row) => ({
        series: row.series,
        resetOnFinancialYear: resetValue(row.series, row.resetOnFinancialYear),
      }));
    if (!changed.length) {
      toast.info("No changes to save");
      onClose();
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      await saveChallanSeriesSettings({
        companyId,
        settings: changed,
      });
      await invalidateOperations(companyId);
      toast.success("Series settings saved");
      onClose();
    } catch (error) {
      setSaveError(
        friendlyError(error, "Could not save challan series settings."),
      );
    } finally {
      setSaving(false);
    }
  };

  const description =
    "Continuous numbering is the default. Financial year is always stored and printed beside every challan number.";

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next && !saving) onClose();
      }}
    >
      <DialogContent
        presentation="form"
        className="ui-compact-dialog"
        showCloseButton={!phone}
        initialFocus={phone ? titleRef : undefined}
      >
        {phone ? (
          <SheetTopBar
            titleRef={titleRef}
            title="Challan series settings"
            hint={rows[0]?.financialYear}
            back={{ label: "Cancel", onClick: onClose, disabled: saving }}
            action={{
              label: "Save settings",
              onClick: () => void save(),
              loading: saving,
              disabled: settingsQuery.isPending || rows.length === 0,
            }}
          />
        ) : (
          <DialogHeader>
            <DialogTitle>Challan series settings</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
        )}
        {phone && (
          <p className="text-(length:--text-body) text-muted-foreground">
            {description}
          </p>
        )}
        {settingsQuery.isError && (
          <ScreenNotice
            tone="error"
            action={
              <Button
                size="sm"
                variant="outline"
                disabled={settingsQuery.isFetching}
                onClick={() => void settingsQuery.refetch()}
              >
                Try again
              </Button>
            }
          >
            Could not load series settings. Check your connection.
          </ScreenNotice>
        )}
        {saveError && <ScreenNotice tone="error">{saveError}</ScreenNotice>}
        {settingsQuery.isPending ? (
          <DelayedSkeleton>
            <div
              role="status"
              aria-label="Loading series…"
              className="flex flex-col gap-(--space-2-5)"
            >
              {Array.from({ length: 3 }, (_, row) => (
                <div
                  key={row}
                  aria-hidden
                  className="flex items-start justify-between gap-(--space-3) rounded-(--radius-overlay-inner) border border-border bg-card p-(--surface-padding)"
                >
                  <div className="min-w-0 flex-1 space-y-2">
                    <Skeleton className="h-4 w-40 max-w-full" />
                    <Skeleton className="h-3 w-56 max-w-full" />
                  </div>
                  <Skeleton className="size-5 rounded-(--shape-sm)" />
                </div>
              ))}
            </div>
          </DelayedSkeleton>
        ) : (
          <div className="flex flex-col gap-(--space-2-5)">
            {rows.map((row) => {
              const checked = resetValue(row.series, row.resetOnFinancialYear);
              return (
                <label
                  key={row.series}
                  className="flex cursor-pointer items-start justify-between gap-(--space-3) rounded-(--radius-overlay-inner) border border-border bg-card p-(--surface-padding) transition-colors duration-(--duration-fast) ease-(--ease-out) hover:bg-(--surface-hover)"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {JOB_WORK_SERIES_CODES.includes(row.series) ? (
                        <span className="text-(length:--text-body) font-semibold text-foreground">
                          {row.label} ({row.series})
                        </span>
                      ) : (
                        <>
                          <span className="text-(length:--text-body) font-semibold text-foreground tabular-nums">
                            {row.series}
                          </span>
                          <span className="text-(length:--text-body) text-foreground">
                            {row.label}
                          </span>
                        </>
                      )}
                    </div>
                    <p className="mt-0.5 text-(length:--text-meta) text-muted-foreground">
                      {checked
                        ? `Resets to 1 on 1 April (${row.financialYear})`
                        : `Continuous numbering · Next: ${row.nextNumber} (${row.financialYear})`}
                    </p>
                  </div>
                  <Checkbox
                    checked={checked}
                    disabled={saving}
                    aria-label={`Reset ${row.series} every 1 April`}
                    onChange={(event) =>
                      setOverrides((current) => ({
                        ...current,
                        [row.series]: event.target.checked,
                      }))
                    }
                  />
                </label>
              );
            })}
          </div>
        )}
        {!phone && (
          <DialogFooter>
            <Button variant="outline" disabled={saving} onClick={onClose}>
              Cancel
            </Button>
            <LoadingButton
              loading={saving}
              disabled={settingsQuery.isPending || rows.length === 0}
              onClick={() => void save()}
            >
              Save settings
            </LoadingButton>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
