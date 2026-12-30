/**
 * Tare on every challan form: the bar of tare items above the boxes, and the
 * working behind one box's total tare.
 */
import {
  cloneElement,
  useId,
  useState,
  type ComponentProps,
  type ReactElement,
  type ReactNode,
} from "react";
import { Plus } from "lucide-react";
import { randomId } from "@kataria-syntex/app-core/id";
import {
  TARE_APPLIES_TO,
  TARE_APPLIES_TO_LABELS,
  type TareAppliesTo,
  type TareBreakdown,
} from "@kataria-syntex/shared/challan-core";
import { fmtInt, fmtKg } from "@kataria-syntex/shared/format";
import type { TareItemSnapshot } from "@kataria-syntex/shared/tare-item";
import { parseWeightField } from "@/ui/lib/weight-field";
import { Button } from "@/ui/components/ui/button";
import { Checkbox } from "@/ui/components/ui/checkbox";
import { Dialog, DialogContent } from "@/ui/components/ui/dialog";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/ui/components/ui/popover";
import { SheetTopBar } from "@/ui/components/ui/sheet-top-bar";
import {
  SlidingChoiceGroup,
  SlidingChoiceIndicator,
} from "@/ui/components/ui/sliding-choice";
import { UnitSuffixInput } from "@/ui/components/suffix-input";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import "@/ui/styles/draft-forms.css";
import "./tare-controls.css";

const PER: Readonly<Record<TareAppliesTo, string>> = {
  cone: "per cone",
  row: "per row",
};

const perText = (item: Pick<TareItemSnapshot, "weightKg" | "appliesTo">) =>
  `${fmtKg(item.weightKg)} kg ${PER[item.appliesTo]}`;

/** "Paper cone 0.050 kg per cone", for reading a saved challan. */
export const tareItemText = (item: TareItemSnapshot) =>
  `${item.label} ${perText(item)}`;

/** One box as the tare bar names it. */
export type TareRow = {
  key: string;
  label: string;
  skipTareIds: readonly string[];
};

/** "Box 12, 150D": its own number, or the one it will get on saving. */
export function boxLabel(
  boxNo: string,
  preview: string | undefined,
  denier: string,
): string {
  const no = boxNo.trim() || preview;
  return [no ? `Box ${no}` : "Box", denier.trim()].filter(Boolean).join(", ");
}

/** A row's left-out items after one is ticked or unticked. */
export function withTareSkipped(
  skipTareIds: readonly string[],
  itemId: string,
  skip: boolean,
): string[] {
  const others = skipTareIds.filter((id) => id !== itemId);
  return skip ? [...others, itemId] : others;
}

/** Opens beside its button on a PC and as the bottom island on a phone. */
function TarePanel({
  title,
  trigger,
  open,
  onOpenChange,
  children,
}: {
  title: string;
  trigger: ReactElement<ComponentProps<typeof Button>>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  const phone = useFormFactor();
  if (!phone)
    return (
      <Popover open={open} onOpenChange={onOpenChange}>
        <PopoverTrigger render={trigger} />
        <PopoverContent
          align="start"
          collisionPadding={12}
          className="tare-panel"
        >
          <PopoverTitle>{title}</PopoverTitle>
          {children}
        </PopoverContent>
      </Popover>
    );
  return (
    <>
      {cloneElement(trigger, {
        "aria-haspopup": "dialog",
        "aria-expanded": open,
        onClick: () => onOpenChange(true),
      })}
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent
          presentation="form"
          showCloseButton={false}
          className="row-sheet"
        >
          <SheetTopBar
            title={title}
            back={{ label: "Close", onClick: () => onOpenChange(false) }}
            action={{ label: "Done", onClick: () => onOpenChange(false) }}
          />
          <div className="row-sheet-body">
            <div className="row-sheet-fields ring-room">{children}</div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** A weight typed for this challan alone. */
function OneTimeWeight({ onAdd }: { onAdd: (item: TareItemSnapshot) => void }) {
  const id = useId();
  const [weight, setWeight] = useState("");
  const [appliesTo, setAppliesTo] = useState<TareAppliesTo>("cone");
  const [invalid, setInvalid] = useState(false);
  const add = () => {
    const weightKg = parseWeightField(weight);
    if (weightKg === null || weightKg <= 0) {
      setInvalid(true);
      return;
    }
    onAdd({
      id: randomId(),
      label: "One-time weight",
      weightKg,
      appliesTo,
      oneTime: true,
    });
    setWeight("");
  };
  return (
    <section className="tare-once" aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`} className="tare-once-title">
        One-time weight
      </h3>
      <div className="tare-once-row">
        <UnitSuffixInput
          aria-label="One-time weight"
          suffix="kg"
          inputMode="decimal"
          placeholder="0"
          value={weight}
          aria-invalid={invalid || undefined}
          onChange={(next) => {
            setWeight(next);
            setInvalid(false);
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            event.stopPropagation();
            add();
          }}
        />
        <SlidingChoiceGroup
          role="group"
          aria-label="Deduct"
          className="segmented-choice tare-once-choice"
        >
          {TARE_APPLIES_TO.map((option) => (
            <Button
              key={option}
              type="button"
              variant="ghost"
              size="sm"
              aria-pressed={appliesTo === option}
              data-choice-item=""
              onClick={() => setAppliesTo(option)}
            >
              <SlidingChoiceIndicator active={appliesTo === option} />
              {TARE_APPLIES_TO_LABELS[option]}
            </Button>
          ))}
        </SlidingChoiceGroup>
        <Button type="button" variant="outline" onClick={add}>
          Add
        </Button>
      </div>
      {invalid && (
        <p className="tare-once-error" role="alert">
          Enter a weight above zero, with up to 3 decimals.
        </p>
      )}
    </section>
  );
}

function AddTare({
  options,
  items,
  disabled,
  onChangeItems,
}: {
  options: readonly TareItemSnapshot[];
  items: readonly TareItemSnapshot[];
  disabled: boolean;
  onChangeItems: (next: TareItemSnapshot[]) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <TarePanel
      title="Add tare"
      open={open}
      onOpenChange={setOpen}
      trigger={
        <Button type="button" variant="outline" size="sm" disabled={disabled}>
          <Plus aria-hidden />
          Add tare
        </Button>
      }
    >
      {options.length > 0 ? (
        <ul className="draft-pick-list" aria-label="Tare items">
          {options.map((option) => {
            const chosen = items.some((item) => item.id === option.id);
            return (
              <li key={option.id}>
                <label className="draft-pick-row">
                  <Checkbox
                    checked={chosen}
                    onChange={() =>
                      onChangeItems(
                        chosen
                          ? items.filter((item) => item.id !== option.id)
                          : [...items, option],
                      )
                    }
                  />
                  <span className="draft-pick-text">
                    <span className="draft-pick-name">{option.label}</span>
                    <span className="draft-pick-hint">{perText(option)}</span>
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="draft-pick-hint">
          Tare items you use often can be saved in Masters.
        </p>
      )}
      <OneTimeWeight
        onAdd={(item) => {
          onChangeItems([...items, item]);
          setOpen(false);
        }}
      />
    </TarePanel>
  );
}

function TareTag({
  item,
  rows,
  rowsName,
  disabled,
  onSkip,
  onRemove,
}: {
  item: TareItemSnapshot;
  rows: readonly TareRow[];
  rowsName: string;
  disabled: boolean;
  onSkip: (keys: readonly string[], skip: boolean) => void;
  onRemove: () => void;
}) {
  const [open, setOpen] = useState(false);
  const applied = rows.filter((row) => !row.skipTareIds.includes(item.id));
  const some = applied.length < rows.length;
  return (
    <TarePanel
      title={item.label}
      open={open}
      onOpenChange={setOpen}
      trigger={
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="tare-tag"
          disabled={disabled}
        >
          <span className="tare-tag-name">{item.label}</span>
          <span className="tare-tag-weight">
            {perText(item)}
            {some &&
              `, ${fmtInt(applied.length)} of ${fmtInt(rows.length)} ${rowsName}`}
          </span>
        </Button>
      }
    >
      <p className="draft-pick-hint">Deduct {perText(item)} from:</p>
      <ul
        className="draft-pick-list"
        aria-label={`Deduct from these ${rowsName}`}
      >
        {rows.length > 1 && (
          <li>
            <label className="tare-row-pick tare-row-pick-all">
              <Checkbox
                checked={!some}
                onChange={() =>
                  onSkip(
                    rows.map((row) => row.key),
                    !some,
                  )
                }
              />
              All {rowsName}
            </label>
          </li>
        )}
        {rows.map((row) => {
          const skipped = row.skipTareIds.includes(item.id);
          return (
            <li key={row.key}>
              <label className="tare-row-pick">
                <Checkbox
                  checked={!skipped}
                  onChange={() => onSkip([row.key], !skipped)}
                />
                {row.label}
              </label>
            </li>
          );
        })}
      </ul>
      <Button
        type="button"
        variant="destructive-outline"
        size="sm"
        className="tare-remove"
        onClick={() => {
          setOpen(false);
          onRemove();
        }}
      >
        Remove from challan
      </Button>
    </TarePanel>
  );
}

/** What this challan deducts, as tags. A tag says when it skips some boxes. */
export function TareBar({
  options,
  items,
  rows,
  rowsName = "boxes",
  disabled = false,
  onChangeItems,
  onSkip,
}: {
  options: readonly TareItemSnapshot[];
  items: readonly TareItemSnapshot[];
  rows: readonly TareRow[];
  /** What a row is called here. */
  rowsName?: string;
  disabled?: boolean;
  onChangeItems: (next: TareItemSnapshot[]) => void;
  /** Leaves one item out of these boxes, or puts it back. */
  onSkip: (itemId: string, rowKeys: readonly string[], skip: boolean) => void;
}) {
  return (
    <div className="tare-bar" role="group" aria-label="Tare items">
      {items.map((item) => (
        <TareTag
          key={item.id}
          item={item}
          rows={rows}
          rowsName={rowsName}
          disabled={disabled}
          onSkip={(keys, skip) => onSkip(item.id, keys, skip)}
          onRemove={() =>
            onChangeItems(items.filter((entry) => entry.id !== item.id))
          }
        />
      ))}
      <AddTare
        options={options}
        items={items}
        disabled={disabled}
        onChangeItems={onChangeItems}
      />
    </div>
  );
}

/**
 * A box's total tare. Hover on a PC or a tap opens the working, from gross down
 * to net. With `onSkip` each item can be left out of this box right there.
 */
export function TareWorking({
  breakdown,
  weighed = true,
  label = "Tare working",
  onSkip,
}: {
  breakdown: TareBreakdown;
  /** Without a gross weight there is no net to work out. */
  weighed?: boolean;
  label?: string;
  onSkip?: (itemId: string, skip: boolean) => void;
}) {
  const phone = useFormFactor();
  const [open, setOpen] = useState(false);
  const total = fmtKg(breakdown.lessKg);
  if (!breakdown.items.length && breakdown.packingTareKg === 0)
    return <>{total}</>;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        openOnHover={!phone}
        delay={150}
        closeDelay={100}
        render={
          <button
            type="button"
            className="tare-working-anchor"
            aria-label={`${label}, ${total} kg`}
          />
        }
      >
        {total}
      </PopoverTrigger>
      <PopoverContent
        align="end"
        collisionPadding={12}
        className="tare-working"
      >
        <PopoverTitle className="sr-only">{label}</PopoverTitle>
        <dl className="tare-working-list">
          {weighed && (
            <div>
              <dt>Gross</dt>
              <dd>{fmtKg(breakdown.grossKg)}</dd>
            </div>
          )}
          <div>
            <dt>Packing tare</dt>
            <dd>{fmtKg(breakdown.packingTareKg)}</dd>
          </div>
          {breakdown.items.map((item) => {
            const working = item.skipped
              ? "· left out"
              : item.appliesTo === "row"
                ? null
                : breakdown.cones > 0
                  ? `${fmtInt(breakdown.cones)} × ${fmtKg(item.weightKg)}`
                  : "no cones yet";
            const name = (
              <span>
                {item.label}
                {working && (
                  <span className="tare-working-sum"> {working}</span>
                )}
              </span>
            );
            return (
              <div key={item.id} data-skipped={item.skipped || undefined}>
                <dt>
                  {onSkip ? (
                    <label className="tare-working-pick">
                      <Checkbox
                        checked={!item.skipped}
                        onChange={() => onSkip(item.id, !item.skipped)}
                      />
                      {name}
                    </label>
                  ) : (
                    name
                  )}
                </dt>
                <dd>{fmtKg(item.totalKg)}</dd>
              </div>
            );
          })}
          <div className="tare-working-total">
            <dt>Total tare</dt>
            <dd>{total}</dd>
          </div>
          {weighed && (
            <div className="tare-working-net">
              <dt>Net</dt>
              <dd>{fmtKg(breakdown.netKg)} kg</dd>
            </div>
          )}
        </dl>
      </PopoverContent>
    </Popover>
  );
}

/** "3.000 (packing 1.000 + items 2.000)": the split shows when there is one. */
export function totalTareText({
  packingTareKg,
  itemsKg,
}: {
  packingTareKg: number;
  itemsKg: number;
}): string {
  const total = fmtKg(packingTareKg + itemsKg);
  return packingTareKg > 0 && itemsKg > 0
    ? `${total} (packing ${fmtKg(packingTareKg)} + items ${fmtKg(itemsKg)})`
    : total;
}

/** The whole challan in one line: what it weighed, what came off, what is left. */
export function weightTotalsLine(totals: {
  boxes: number;
  cones: number;
  grossKg: number;
  packingTareKg: number;
  itemsKg: number;
  netKg: number;
}): string {
  const count = [
    `${fmtInt(totals.boxes)} ${totals.boxes === 1 ? "box" : "boxes"}`,
    ...(totals.cones > 0
      ? [`${fmtInt(totals.cones)} ${totals.cones === 1 ? "cone" : "cones"}`]
      : []),
  ].join(", ");
  const { packingTareKg, itemsKg } = totals;
  if (packingTareKg + itemsKg === 0)
    return `${count} · ${fmtKg(totals.netKg)} kg`;
  return `${count} · Gross ${fmtKg(totals.grossKg)} · Tare ${totalTareText(totals)} · Net ${fmtKg(totals.netKg)} kg`;
}
