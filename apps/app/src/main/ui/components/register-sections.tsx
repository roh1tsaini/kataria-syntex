import { ChipCount } from "@/ui/components/register-chrome";
import { useSectionChipsScroll } from "@/ui/hooks/use-section-chips-scroll";

/** The chip that stands for the whole register, always first. */
const REGISTER_ALL_SECTION = "all";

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
 * A register's section chips: `All` first, then each section of the rows with
 * its count. Picking a chip filters the register; `All` clears it.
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
  const stripRef = useSectionChipsScroll(value);
  if (sections.length === 0) return null;
  return (
    <div
      ref={stripRef}
      className="section-chips register-section-chips"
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
        <ChipCount value={allCount} />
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
          <ChipCount value={section.count} />
        </button>
      ))}
    </div>
  );
}
