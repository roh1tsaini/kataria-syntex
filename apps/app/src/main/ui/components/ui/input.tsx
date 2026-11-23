import * as React from "react";
import { Input as InputPrimitive } from "@base-ui/react/input";
import { cn } from "@/ui/lib/utils";
import "./primitives.css";

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <InputPrimitive
      type={type}
      data-slot="input"
      className={cn(
        "ui-input h-(--control-h) w-full min-w-0 rounded-(--radius-control) border border-input bg-card px-(--control-px) py-1 shadow-(--shadow-control) text-base text-foreground outline-none file:inline-flex file:h-6 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground hover:border-(--input-hover) disabled:pointer-events-none disabled:bg-muted disabled:opacity-45 disabled:shadow-none aria-invalid:border-destructive md:text-sm",
        className,
      )}
      {...props}
    />
  );
}

export { Input };
