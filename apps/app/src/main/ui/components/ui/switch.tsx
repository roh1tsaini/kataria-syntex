import type { ComponentProps } from "react";
import { cn } from "@/ui/lib/cn";
import "./switch.css";

/** The one on/off control. Name it with `aria-label` or `aria-labelledby`. */
export function Switch({
  checked,
  onCheckedChange,
  className,
  ...props
}: Omit<
  ComponentProps<"button">,
  "type" | "role" | "aria-checked" | "onClick" | "children"
> & {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      className={cn("ui-switch", className)}
      onClick={() => onCheckedChange(!checked)}
      {...props}
    >
      <span className="ui-switch-thumb" aria-hidden="true" />
    </button>
  );
}
