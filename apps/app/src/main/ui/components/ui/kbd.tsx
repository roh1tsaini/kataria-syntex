import * as React from "react";
import { cn } from "@/ui/lib/cn";

function Kbd({ className, ...props }: React.ComponentProps<"kbd">) {
  return <kbd data-slot="kbd" className={cn("ui-kbd", className)} {...props} />;
}

export { Kbd };
