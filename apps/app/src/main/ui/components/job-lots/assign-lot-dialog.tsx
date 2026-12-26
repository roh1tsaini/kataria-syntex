/**
 * Assign color and/or order row to a job work lot (e.g. yarn sent in advance
 * without an order or without a color).
 */
import { useMemo, useState } from "react";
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
import { masterListQuery } from "@/lib/register-queries";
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
import { useDebouncedValue } from "@/ui/hooks/use-debounced-value";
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
  const [selectedOrderLineId, setSelectedOrderLineId] = useState<string | null>(
    lot.allocations[0]?.orderLineId ?? null,
  );
  const [conesText, setConesText] = useState(
    lot.allocations[0]?.cones !== null &&
      lot.allocations[0]?.cones !== undefined
      ? String(lot.allocations[0].cones)
      : lot.sentCones !== null
        ? String(lot.sentCones)
        : "",
  );
  const [orderSearch, setOrderSearch] = useState("");
  const debouncedOrderSearch = useDebouncedValue(orderSearch);
  const [saving, setSaving] = useState(false);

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
      if (!opts.some((opt) => opt.id === existing.orderLineId)) {
        opts.unshift({
          id: existing.orderLineId,
          name: `${existing.partyName || "Order"} · ${existing.orderNo}`,
        });
      }
    }
    return opts;
  }, [orderRows, lot.allocations]);

  const handleSave = async () => {
    if (saving) return;
    const cones = parseOptionalWhole(conesText);
    if (cones !== null && (Number.isNaN(cones) || cones < 0)) {
      toast.error("Enter a whole number of cones.");
      return;
    }

    let nextAllocations:
      | { orderId: string; orderLineId: string; cones: number | null }[]
      | undefined;

    if (selectedOrderLineId === null) {
      nextAllocations = [];
    } else {
      const picked = rowById.get(selectedOrderLineId);
      const existing = lot.allocations.find(
        (alloc) => alloc.orderLineId === selectedOrderLineId,
      );
      const orderId = picked?.orderId ?? existing?.orderId;
      if (orderId) {
        nextAllocations = [
          {
            orderId,
            orderLineId: selectedOrderLineId,
            cones,
          },
        ];
      }
    }

    setSaving(true);
    try {
      const result = await assignJobWorkLot(companyId, lot.id, {
        colorId,
        allocations: nextAllocations,
      });
      await invalidateFlowQueries(companyId);
      toast.success(`${lotLabel(lot.lotNo)} updated`);
      onAssigned?.(result.lot);
      onClose();
    } catch (error) {
      toast.error("Could not update lot", {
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
        if (!open && !saving) onClose();
      }}
    >
      <DialogContent presentation="form" className="max-w-md">
        <DialogHeader>
          <DialogTitle>Update {lotLabel(lot.lotNo)}</DialogTitle>
          <DialogDescription>
            {lot.denier} · {lotColorText(lot.colorLabel)} · {lot.jobWorkerName}
          </DialogDescription>
        </DialogHeader>

        <div className="jw-return-body min-h-0 flex-1 overflow-y-auto">
          <PickerField
            label="Color"
            value={colorId}
            options={colorOptions}
            placeholder="Choose color"
            optional
            clearLabel="No color"
            onChange={setColorId}
          />
          <PickerField
            label="Order row"
            value={selectedOrderLineId}
            options={orderRowOptions}
            placeholder="Choose order row"
            optional
            clearLabel="No order"
            onSearchChange={setOrderSearch}
            hasMore={Boolean(rowsQuery.hasNextPage)}
            loadingMore={rowsQuery.isFetchingNextPage}
            onLoadMore={() => void rowsQuery.fetchNextPage()}
            onChange={(lineId) => {
              setSelectedOrderLineId(lineId);
              if (lineId) {
                const picked = rowById.get(lineId);
                if (picked?.colorId && !colorId) setColorId(picked.colorId);
              }
            }}
          />
          {selectedOrderLineId && (
            <Field>
              <FieldLabel>Cones for this order</FieldLabel>
              <Input
                type="text"
                inputMode="numeric"
                value={conesText}
                disabled={saving}
                className="tabular-nums"
                onChange={(event) => setConesText(event.target.value)}
              />
            </Field>
          )}
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={saving}
            onClick={onClose}
          >
            Cancel
          </Button>
          <LoadingButton
            type="button"
            loading={saving}
            onClick={() => void handleSave()}
          >
            <Check aria-hidden />
            Save
          </LoadingButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
