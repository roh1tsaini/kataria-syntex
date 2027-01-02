/**
 * Assign color and/or order to a job work lot (e.g. yarn sent in advance
 * without an order or without a color).
 */
import { useId, useMemo, useRef, useState } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { assignJobWorkLot } from "@kataria-syntex/app-core/job-work-flow";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { fmtInt } from "@kataria-syntex/shared/format";
import type { JobWorkLotStateRecord } from "@kataria-syntex/shared/job-work-flow";
import {
  invalidateFlowQueries,
  orderRowsQuery,
} from "@/lib/job-work-flow-queries";
import { colorPickerOptions } from "@/lib/master-options";
import { registerAccountKey } from "@/lib/query";
import { masterListQuery } from "@/lib/masters-api";
import { LoadingButton } from "@/ui/components/loading-button";
import { toast } from "@/ui/components/toast";
import { Button } from "@/ui/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/ui/components/ui/dialog";
import { Field, FieldLabel } from "@/ui/components/ui/field";
import { Input } from "@/ui/components/ui/input";
import { PickerField, type PickerOption } from "@/ui/components/ui/picker";
import { isSnapshotDirty } from "@/ui/lib/form-dirty";
import { notifyFormErrors } from "@/ui/lib/form-errors";
import { useDebouncedValue } from "@/ui/hooks/use-debounced-value";
import { useDiscardGuard } from "@/ui/hooks/use-discard-guard";
import { useEnterToNext } from "@/ui/hooks/use-enter-to-next";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
import { lotColorText, lotLabel, parseOptionalWhole } from "./job-work-format";
import "./job-lots.css";

export function AssignLotDialog({
  companyId,
  lot,
  onClose,
  onAssigned,
}: {
  companyId: string;
  lot: JobWorkLotStateRecord;
  onClose: () => void;
  onAssigned?: (updated: JobWorkLotStateRecord) => void;
}) {
  const account = useAuth((state) => registerAccountKey(state.user));
  const [colorId, setColorId] = useState<string | null>(lot.colorId);
  // A lot can hold the yarn of several orders. Each keeps its own cones here.
  const combined = lot.allocations.length > 1;
  const [shares, setShares] = useState<{ orderId: string; cones: string }[]>(
    () =>
      lot.allocations.map((share) => ({
        orderId: share.orderId,
        cones: String(share.cones ?? (combined ? null : lot.sentCones) ?? ""),
      })),
  );
  const [orderSearch, setOrderSearch] = useState("");
  const debouncedOrderSearch = useDebouncedValue(orderSearch);
  const [saving, setSaving] = useState(false);
  const fieldId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  useEnterToNext(formRef);
  usePendingSaveGuard(saving);
  const [untouched] = useState({ colorId, shares });
  const { requestBack, dialog } = useDiscardGuard(
    !saving && isSnapshotDirty(untouched, { colorId, shares }),
    onClose,
  );

  const colorsQuery = useQuery({
    ...masterListQuery(account, "color"),
    enabled: Boolean(account),
  });
  const colorOptions = useMemo<PickerOption[]>(() => {
    const opts = colorPickerOptions(colorsQuery.data?.records);
    if (
      lot.colorId &&
      lot.colorLabel &&
      !opts.some((opt) => opt.id === lot.colorId)
    ) {
      opts.unshift({ id: lot.colorId, name: lot.colorLabel });
    }
    return opts;
  }, [colorsQuery.data, lot.colorId, lot.colorLabel]);

  const rowsQuery = useInfiniteQuery({
    ...orderRowsQuery(account, {
      company: companyId,
      q: debouncedOrderSearch.trim() || undefined,
      sort: "date",
      direction: "desc",
    }),
    enabled: Boolean(account && companyId),
  });

  const orderRows = useMemo(
    () =>
      (rowsQuery.data?.pages.flatMap((page) => page.rows) ?? []).filter(
        (row) => row.stage !== "cancelled",
      ),
    [rowsQuery.data],
  );
  const rowById = useMemo(
    () => new Map(orderRows.map((row) => [row.id, row])),
    [orderRows],
  );

  const orderRowOptions = useMemo<PickerOption[]>(() => {
    const opts: PickerOption[] = orderRows.map((row) => {
      const colorPart = row.colorName ? ` · ${row.colorName}` : "";
      const targetPart =
        row.progress.orderedCones !== null
          ? ` (${fmtInt(row.progress.orderedCones)} cones)`
          : "";
      return {
        id: row.id,
        name: `${row.partyName} · ${row.orderNo} · ${row.denier}${colorPart}${targetPart}`,
        keywords: [row.partyName, row.orderNo, row.denier, row.colorName ?? ""],
      };
    });
    for (const existing of lot.allocations) {
      if (!opts.some((opt) => opt.id === existing.orderId)) {
        opts.unshift({
          id: existing.orderId,
          name: `${existing.partyName || "Order"} · ${existing.orderNo}`,
        });
      }
    }
    return opts;
  }, [orderRows, lot.allocations]);

  const handleSave = async () => {
    if (saving) return;
    const allocations = shares.map((share) => ({
      orderId: share.orderId,
      cones: parseOptionalWhole(share.cones),
    }));
    if (allocations.some((share) => Number.isNaN(share.cones))) {
      notifyFormErrors("Enter a whole number of cones.");
      return;
    }

    setSaving(true);
    try {
      const result = await assignJobWorkLot(companyId, lot.id, {
        colorId,
        allocations,
        lotUpdatedAt: lot.updatedAt,
      });
      void invalidateFlowQueries(companyId);
      toast.success(`${lotLabel(lot.lotNo)} updated`);
      onAssigned?.(result.lot);
      onClose();
    } catch (error) {
      void invalidateFlowQueries(companyId);
      toast.error("Could not update the lot", {
        description: friendlyError(error),
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) requestBack();
      }}
    >
      {dialog}
      <DialogContent presentation="form" className="max-w-md">
        <DialogHeader>
          <DialogTitle>Update {lotLabel(lot.lotNo)}</DialogTitle>
          <DialogDescription>
            {lot.denier} · {lotColorText(lot.colorLabel)} · {lot.jobWorkerName}
          </DialogDescription>
        </DialogHeader>

        <form
          ref={formRef}
          id={`${fieldId}-form`}
          noValidate
          className="jw-return-body min-h-0 flex-1 overflow-y-auto"
          onSubmit={(event) => {
            event.preventDefault();
            event.stopPropagation();
            void handleSave();
          }}
        >
          <PickerField
            label="Color"
            value={colorId}
            options={colorOptions}
            placeholder="Choose color"
            optional
            clearLabel="None"
            onChange={setColorId}
          />
          {!combined && (
            <PickerField
              label="Order"
              value={shares[0]?.orderId ?? null}
              options={orderRowOptions}
              placeholder="Choose order"
              optional
              clearLabel="No order"
              onSearchChange={setOrderSearch}
              hasMore={Boolean(rowsQuery.hasNextPage)}
              loadingMore={rowsQuery.isFetchingNextPage}
              onLoadMore={() => void rowsQuery.fetchNextPage()}
              onChange={(orderId) => {
                setShares((current) =>
                  orderId
                    ? [
                        {
                          orderId,
                          cones:
                            current[0]?.cones ?? String(lot.sentCones ?? ""),
                        },
                      ]
                    : [],
                );
                const picked = orderId ? rowById.get(orderId) : undefined;
                if (picked?.colorId && !colorId) setColorId(picked.colorId);
              }}
            />
          )}
          {shares.map((share, index) => (
            <Field key={index}>
              <FieldLabel htmlFor={`${fieldId}-${index}`}>
                {combined
                  ? `Cones for ${orderRowOptions.find((option) => option.id === share.orderId)?.name ?? "this order"}`
                  : "Cones for this order"}
              </FieldLabel>
              <Input
                id={`${fieldId}-${index}`}
                type="text"
                inputMode="numeric"
                enterKeyHint="next"
                maxLength={24}
                value={share.cones}
                disabled={saving}
                className="tabular-nums"
                onChange={(event) => {
                  const cones = event.target.value;
                  setShares((current) =>
                    current.map((entry, at) =>
                      at === index ? { ...entry, cones } : entry,
                    ),
                  );
                }}
              />
            </Field>
          ))}
        </form>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={saving}
            onClick={requestBack}
          >
            Cancel
          </Button>
          <LoadingButton
            type="submit"
            form={`${fieldId}-form`}
            loading={saving}
          >
            <Check aria-hidden />
            Save
          </LoadingButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
