import type { ReactNode } from "react";
import { cn } from "@/ui/lib/cn";

/** The bar that holds a work page's buttons. In its own file so a loading
 *  frame can draw it without the work page itself. */
export function WorkPageActions({
  children,
  className,
  placement = "footer",
}: {
  children: ReactNode;
  className?: string;
  placement?: "header" | "footer";
}) {
  return (
    <div
      className={cn("work-page-actions", className)}
      data-slot="work-page-actions"
      data-placement={placement}
    >
      {children}
    </div>
  );
}
