import * as React from "react";
import { Input as InputPrimitive } from "@base-ui/react/input";
import { cn } from "@/ui/lib/utils";
import "./primitives.css";

function Input({
  className,
  type,
  required,
  "aria-required": ariaRequired,
  ...props
}: React.ComponentProps<"input">) {
  return (
    <InputPrimitive
      type={type}
      data-slot="input"
      required={required}
      aria-required={ariaRequired ?? (required ? "true" : undefined)}
      className={cn(
        "ui-input h-(--control-h) w-full min-w-0 rounded-(--radius-control) border border-input bg-clip-padding bg-card px-(--control-px) py-1 text-(length:--text-body) text-foreground outline-none file:inline-flex file:h-6 file:border-0 file:bg-transparent file:text-(length:--text-body) file:font-medium file:text-foreground placeholder:text-muted-foreground hover:border-(--input-hover) disabled:pointer-events-none disabled:bg-muted disabled:opacity-45 aria-invalid:border-destructive",
        className,
      )}
      {...props}
    />
  );
}

export { Input };
