import { useMemo, useRef, useState } from "react";
import { registerDataCache } from "@kataria-syntex/app-core/data-caches";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { financialYearLabel } from "@kataria-syntex/shared/print-format";
import type { PackingRecord } from "@kataria-syntex/shared/packing-challan";
import { printPackingStickers } from "@/lib/operation-print";
import { partyOptionsForRole } from "@/lib/party-options";
import { useMasters } from "@/store/masters";
import { LoadingButton } from "./loading-button";
import { ScreenNotice } from "./screen-notice";
import { Button } from "./ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import { PickerField, type PickerOption } from "./ui/picker";
import { SheetTopBar } from "./ui/sheet-top-bar";
import { useFormFactor } from "@/ui/hooks/use-form-factor";

/** The party last printed on stickers, per company, for this app session. */
const lastParty = new Map<string, string | null>();
registerDataCache(() => lastParty.clear());

/**
 * Print carton stickers for one packing entry: one label per packed box, six
 * to an A4 sheet. Staff choose the party whose name goes on the labels; a
 * party marked "name will not go on documents" prints a blank line instead.
 */
export function StickerPrintDialog({
  record,
  onClose,
}: {
  record: PackingRecord;
  onClose: () => void;
}) {
  const phone = useFormFactor();
  const titleRef = useRef<HTMLHeadingElement>(null);
  const parties = useMasters((state) => state.parties);
  const [partyId, setPartyId] = useState<string | null>(
    record.customerId ?? lastParty.get(record.companyId) ?? null,
  );
  const [printing, setPrinting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const boxes = record.boxes.filter((box) => !box.isReject).length;
  const options = useMemo<PickerOption[]>(
    () => partyOptionsForRole(parties, "customer"),
    [parties],
  );
  const financialYear = record.financialYear || financialYearLabel(record.date);
  const summary = `${boxes} ${boxes === 1 ? "sticker" : "stickers"} · ${Math.ceil(boxes / 6)} A4 ${boxes > 6 ? "sheets" : "sheet"}${financialYear ? ` · ${financialYear}` : ""}`;

  const print = () => {
    if (printing) return;
    setPrinting(true);
    setError(null);
    lastParty.set(record.companyId, partyId);
    printPackingStickers(record, partyId)
      .then(onClose)
      .catch((failure: unknown) =>
        setError(friendlyError(failure, "Could not print the stickers.")),
      )
      .finally(() => setPrinting(false));
  };

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next && !printing) onClose();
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
            title="Print stickers"
            hint={summary}
            back={{ label: "Close", onClick: onClose, disabled: printing }}
            action={{
              label: "Print",
              onClick: print,
              loading: printing,
            }}
          />
        ) : (
          <DialogHeader>
            <DialogTitle>Print stickers</DialogTitle>
            <DialogDescription>{summary}</DialogDescription>
          </DialogHeader>
        )}
        {error && <ScreenNotice tone="error">{error}</ScreenNotice>}
        <PickerField
          label="Party on stickers"
          value={partyId}
          options={options}
          onChange={setPartyId}
          placeholder="No party name"
          description="Leave empty to print a blank line for the party."
          optional
          clearLabel="No party name"
        />
        {!phone && (
          <DialogFooter>
            <Button variant="outline" disabled={printing} onClick={onClose}>
              Cancel
            </Button>
            <LoadingButton loading={printing} onClick={print}>
              Print
            </LoadingButton>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
