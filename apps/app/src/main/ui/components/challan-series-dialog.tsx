import { useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  friendlyError,
  listChallanSeriesSettings,
  saveChallanSeriesSettings,
  useAuth,
} from "@kataria-syntex/app-core";
import { invalidateOperations } from "@/lib/operation-queries";
import { registerAccountKey } from "@/lib/query";
import { LoadingButton } from "./loading-button";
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

  const rows = settingsQuery.data?.settings ?? [];
  const resetValue = (series: string, current: boolean) =>
    series in overrides ? overrides[series] : current;

  const save = async () => {
    if (saving || !rows.length) return;
    setSaving(true);
    setSaveError(null);
    try {
      await saveChallanSeriesSettings({
        companyId,
        settings: rows.map((row) => ({
          series: row.series,
          resetOnFinancialYear: resetValue(
            row.series,
            row.resetOnFinancialYear,
          ),
        })),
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
            back={{ label: "Close", onClick: onClose, disabled: saving }}
            action={{
              label: "Save",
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
          <p className="text-sm text-muted-foreground">{description}</p>
        )}
        {settingsQuery.isError && (
          <ScreenNotice tone="error">
            Could not load series settings. Check your connection and try again.
          </ScreenNotice>
        )}
        {saveError && <ScreenNotice tone="error">{saveError}</ScreenNotice>}
        {settingsQuery.isPending ? (
          <p className="text-sm text-muted-foreground">Loading series…</p>
        ) : (
          <div className="flex flex-col gap-2.5">
            {rows.map((row) => {
              const checked = resetValue(row.series, row.resetOnFinancialYear);
              return (
                <label
                  key={row.series}
                  className="flex cursor-pointer items-start justify-between gap-3 rounded-lg border border-border bg-card p-3 transition-colors hover:bg-accent/30"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-semibold text-foreground">
                        {row.series}
                      </span>
                      <span className="text-sm text-foreground">
                        {row.label}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-muted-foreground">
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
