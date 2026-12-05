import type { ReactNode } from "react";
import { fmtKg } from "@kataria-syntex/shared/format";

/**
 * A fact the record never recorded reads muted, so a fallback such as No lot
 * never looks like a value somebody entered.
 */
export function MutedValue({ children }: { children: ReactNode }) {
  return <span className="text-muted-foreground">{children}</span>;
}

/** A weight keeps its figure at full strength and its unit one step quieter. */
export function KgValue({ kg }: { kg: number }) {
  return (
    <>
      {fmtKg(kg)} <span className="receipt-weight-unit">kg</span>
    </>
  );
}
