import type { ReactNode } from "react";

/**
 * A fact the record never recorded reads muted, so a fallback such as No lot
 * never looks like a value somebody entered.
 */
export function MutedValue({ children }: { children: ReactNode }) {
  return <span className="text-muted-foreground">{children}</span>;
}
