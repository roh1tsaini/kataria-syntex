import { useId, useMemo, useState, type ReactNode } from "react";
import { ChevronDown, Info } from "lucide-react";
import { fmtKg } from "@kataria-syntex/shared/format";
import {
  TARE_APPLIES_TO_LABELS,
  type TareItemSnapshot,
} from "@kataria-syntex/shared/packing-challan";
import type { ChallanTareBreakdown } from "@kataria-syntex/shared/packing-challan-core";
import { Button } from "@/ui/components/ui/button";
import { Checkbox } from "@/ui/components/ui/checkbox";
import { Dialog, DialogContent } from "@/ui/components/ui/dialog";
import { Field, FieldLabel } from "@/ui/components/ui/field";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/ui/components/ui/popover";
import { SheetTopBar } from "@/ui/components/ui/sheet-top-bar";
import { useFormFactor } from "@/ui/hooks/use-form-factor";

/** The shared header tare strip: one multi-select for tare items, used by
 *  Packing boxes, Challan rows and Job Work Receive rows. */
export function TareHeaderStrip({
  options,
  selected,
  onChangeItems,
  disabled = false,
}: {
  options: readonly TareItemSnapshot[];
  selected: readonly TareItemSnapshot[];
  onChangeItems: (next: TareItemSnapshot[]) => void;
  disabled?: boolean;
}) {
  const phone = useFormFactor();
  const [open, setOpen] = useState(false);
  const itemsLabelId = useId();
  const summaryId = useId();
  const rows = useMemo(() => {
    const list = [...options];
    for (const item of selected) {
      if (!list.some((option) => option.id === item.id)) list.push(item);
    }
    return list;
  }, [options, selected]);
  const summary =
    selected.length === 0
      ? "None"
      : selected.length === 1
        ? (selected[0]?.label ?? "1 item")
        : `${selected.length} items`;
  const toggle = (item: TareItemSnapshot) => {
    const picked = selected.some((entry) => entry.id === item.id);
    onChangeItems(
      picked
        ? selected.filter((entry) => entry.id !== item.id)
        : [...selected, item],
    );
  };
  const trigger = (
    <Button
      type="button"
      variant="outline"
      className="tare-items-trigger"
      disabled={disabled}
      aria-labelledby={`${itemsLabelId} ${summaryId}`}
      aria-haspopup={phone ? "dialog" : undefined}
      aria-expanded={phone ? open : undefined}
      onClick={phone ? () => setOpen(true) : undefined}
    >
      <span id={summaryId}>{summary}</span>
      <ChevronDown aria-hidden />
    </Button>
  );
  const list =
    rows.length === 0 ? (
      <p className="draft-pick-hint">No tare items.</p>
    ) : (
      <ul className="draft-pick-list">
        {rows.map((item) => (
          <li key={item.id}>
            <label className="draft-pick-row">
              <Checkbox
                checked={selected.some((entry) => entry.id === item.id)}
                disabled={disabled}
                onChange={() => toggle(item)}
              />
              <span className="draft-pick-text">
                <span className="draft-pick-name">
                  {`${item.label} · ${fmtKg(item.weightKg)} kg · ${TARE_APPLIES_TO_LABELS[item.appliesTo]}`}
                </span>
              </span>
            </label>
          </li>
        ))}
      </ul>
    );
  const clearButton =
    selected.length > 0 ? (
      <div className="draft-pick-actions">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          onClick={() => onChangeItems([])}
        >
          Clear
        </Button>
      </div>
    ) : null;

  return (
    <div className="tare-header-strip">
      <Field>
        <FieldLabel id={itemsLabelId}>Tare items</FieldLabel>
        {phone ? (
          <>
            {trigger}
            <Dialog open={open} onOpenChange={setOpen}>
              <DialogContent
                presentation="form"
                showCloseButton={false}
                className="row-sheet"
              >
                <SheetTopBar
                  title="Tare items"
                  back={{ label: "Close", onClick: () => setOpen(false) }}
                  action={{ label: "Done", onClick: () => setOpen(false) }}
                />
                <div className="row-sheet-body">
                  <div className="row-sheet-fields ring-room">
                    {list}
                    {clearButton}
                  </div>
                </div>
              </DialogContent>
            </Dialog>
          </>
        ) : (
          <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger render={trigger} />
            <PopoverContent
              align="start"
              collisionPadding={12}
              className="draft-pick-popover"
            >
              <PopoverTitle className="sr-only">Tare items</PopoverTitle>
              {list}
              {clearButton}
            </PopoverContent>
          </Popover>
        )}
      </Field>
    </div>
  );
}

/** Opens the row's tare breakdown on hover (PC) or tap (phone). With no
 *  children it renders a compact info trigger beside an input. */
export function TareBreakdownTrigger({
  breakdown,
  children,
  onResetFormula,
  label = "Tare breakdown",
}: {
  breakdown: ChallanTareBreakdown;
  children?: ReactNode;
  onResetFormula?: () => void;
  label?: string;
}) {
  const phone = useFormFactor();
  const [open, setOpen] = useState(false);
  const meaningful =
    breakdown.mode === "packed" ||
    (breakdown.mode === "direct" &&
      (breakdown.lessKg > 0 || breakdown.formulaLessKg > 0)) ||
    (breakdown.mode === "formula" &&
      (breakdown.items.length > 0 || breakdown.baseTareKg > 0));
  if (!meaningful) return <>{children}</>;
  const showReset =
    breakdown.mode === "direct" &&
    Boolean(onResetFormula) &&
    breakdown.formulaLessKg > 0;
  const trigger =
    children !== undefined ? (
      <PopoverTrigger
        openOnHover={!phone}
        delay={150}
        closeDelay={100}
        render={<button type="button" className="tare-breakdown-anchor" />}
      >
        {children}
      </PopoverTrigger>
    ) : (
      <PopoverTrigger
        openOnHover={!phone}
        delay={150}
        closeDelay={100}
        aria-label={label}
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            shape="circle"
            className="tare-breakdown-btn"
          />
        }
      >
        <Info aria-hidden />
      </PopoverTrigger>
    );
  return (
    <Popover open={open} onOpenChange={setOpen}>
      {trigger}
      <PopoverContent
        align="start"
        collisionPadding={12}
        className="tare-breakdown-popover"
      >
        <PopoverTitle className="sr-only">{label}</PopoverTitle>
        {breakdown.mode === "formula" && (
          <>
            {breakdown.items.map((item) => (
              <p key={item.id} className="tare-breakdown-line">
                {item.appliesTo === "cone"
                  ? `${item.label} (${fmtKg(item.weightKg)} kg) x ${breakdown.cones} = ${fmtKg(item.totalKg)} kg`
                  : `${item.label} (${fmtKg(item.weightKg)} kg, per row)`}
              </p>
            ))}
            {breakdown.baseTareKg > 0 && (
              <p className="tare-breakdown-line">
                {`Base tare (${fmtKg(breakdown.baseTareKg)} kg)`}
              </p>
            )}
            <hr className="tare-breakdown-divider" />
            <p className="tare-breakdown-total">
              {`Total = ${fmtKg(breakdown.lessKg)} kg`}
            </p>
          </>
        )}
        {breakdown.mode === "direct" && (
          <>
            <p className="tare-breakdown-line">
              {`Entered directly: ${fmtKg(breakdown.lessKg)} kg`}
            </p>
            {showReset && onResetFormula && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="tare-breakdown-action"
                onClick={() => {
                  setOpen(false);
                  onResetFormula();
                }}
              >
                Use formula
              </Button>
            )}
          </>
        )}
        {breakdown.mode === "packed" && (
          <p className="tare-breakdown-line">
            {`From packed box: ${fmtKg(breakdown.lessKg)} kg`}
          </p>
        )}
      </PopoverContent>
    </Popover>
  );
}
