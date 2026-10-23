import type { To } from "react-router-dom";
import type { LucideIcon } from "lucide-react";

import { NavLink } from "react-router-dom";
import { cn } from "@/ui/lib/cn";

/**
 * The one nav tile (design.md Section 1 unification law): Home and the
 * drawer grid render the same tile — same height, padding, ring, glyph,
 * active fill — through this single component.
 */
export function NavTile({
  to,
  state,
  icon: Icon,
  label,
  end,
}: {
  to: To;
  state?: unknown;
  icon: LucideIcon;
  label: string;
  end?: boolean;
}) {
  return (
    <NavLink
      to={to}
      end={end}
      state={state}
      className={({ isActive }) =>
        cn(
          "flex min-h-24 flex-col items-center justify-center gap-2 rounded-4xl bg-card p-4 text-center text-sm ring-1 ring-foreground/10 transition-colors [@media(hover:hover)]:hover:bg-muted active:bg-muted",
          isActive
            ? "bg-accent font-medium text-accent-foreground ring-primary/30"
            : "text-foreground",
        )
      }
    >
      <Icon className="size-5 shrink-0" aria-hidden />
      <span className="font-medium">{label}</span>
    </NavLink>
  );
}
