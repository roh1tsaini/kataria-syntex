import { ChipCount } from "@/ui/components/register-chrome";
import { useSectionChipsScroll } from "@/ui/hooks/use-section-chips-scroll";

export type SectionChip<Id extends string = string> = {
  id: Id;
  label: string;
  /** Left out until it is known: the pill keeps its place empty. */
  count?: number;
};

/**
 * The chips that split a list, first on the page. Without `onChange` they are
 * the loading frame's own, in the same place and size.
 */
export function SectionChips<Id extends string>({
  label,
  chips,
  value,
  onChange,
}: {
  label: string;
  chips: readonly SectionChip<Id>[];
  value: Id;
  onChange?: (id: Id) => void;
}) {
  const stripRef = useSectionChipsScroll(value);
  if (chips.length === 0) return null;
  return (
    <div
      ref={stripRef}
      className="section-chips register-section-chips"
      role={onChange ? "group" : undefined}
      aria-label={onChange ? label : undefined}
    >
      {chips.map((chip) =>
        onChange ? (
          <button
            key={chip.id}
            type="button"
            className="section-chip"
            aria-pressed={chip.id === value}
            onClick={() => {
              if (chip.id !== value) onChange(chip.id);
            }}
          >
            <span>{chip.label}</span>
            <ChipCount value={chip.count} />
          </button>
        ) : (
          <span
            key={chip.id}
            className="section-chip"
            aria-current={chip.id === value ? "page" : undefined}
          >
            <span>{chip.label}</span>
            <ChipCount value={chip.count} />
          </span>
        ),
      )}
    </div>
  );
}
