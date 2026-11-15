import * as React from "react";

import { cn } from "@/ui/lib/utils";
import "./primitives.css";

function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "min-h-[calc(var(--control-h)*2)] w-full min-w-0 resize-y rounded-(--radius-control) border border-input bg-card px-3 py-2 text-base leading-normal text-foreground outline-none placeholder:text-muted-foreground hover:border-ring/50 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20 disabled:pointer-events-none disabled:bg-muted disabled:opacity-45 aria-invalid:border-destructive aria-invalid:ring-2 aria-invalid:ring-destructive/20 md:text-sm",
        className,
      )}
      {...props}
    />
  );
}

export { Textarea };
