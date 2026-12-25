import { fmtInt } from "@kataria-syntex/shared/format";

import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { useSectionChipsScroll } from "@/ui/hooks/use-section-chips-scroll";

/** The chip that stands for the whole register, always first. */
export const REGISTER_ALL_SECTION = "all";

export type RegisterSection = {
  id: string;
  label: string;
  /**
   * The section's figure. A true server count where the register read returns
   * one, otherwise the count among the rows loaded so far, so a chip never
   * shows a made-up number.
   */
  count?: number;
};

/**
 * The phone register's one view control: `All` first, then each section of the
 * rows with its count. Wide layouts keep the List/Board switch instead, so this
 * renders only on phone. Picking a chip filters the register; `All` clears it.
 */
export function RegisterSectionChips({
  label,
  sections,
  value,
  onChange,
  allCount,
}: {
  /** What the row switches between, read by screen readers. */
  label: string;
  sections: readonly RegisterSection[];
  value: string;
  onChange: (value: string) => void;
  allCount?: number;
}) {
  const phone = useFormFactor();
  const stripRef = useSectionChipsScroll(value);
  if (!phone || sections.length === 0) return null;
  const hasCounts =
    allCount !== undefined ||
    sections.some((section) => section.count !== undefined);
  return (
    <div
      ref={stripRef}
      className="section-chips register-section-chips"
      data-has-counts={hasCounts ? "true" : undefined}
      role="group"
      aria-label={label}
    >
      <button
        type="button"
        className="section-chip"
        aria-pressed={value === REGISTER_ALL_SECTION}
        onClick={() => onChange(REGISTER_ALL_SECTION)}
      >
        <span>All</span>
        {allCount !== undefined && (
          <span className="section-chip-count">{fmtInt(allCount)}</span>
        )}
      </button>
      {sections.map((section) => (
        <button
          key={section.id}
          type="button"
          className="section-chip"
          aria-pressed={value === section.id}
          onClick={() => onChange(section.id)}
        >
          <span>{section.label}</span>
          {section.count !== undefined && (
            <span className="section-chip-count">{fmtInt(section.count)}</span>
          )}
        </button>
      ))}
    </div>
  );
}
