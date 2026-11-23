"use client";

import * as React from "react";
import { cn } from "@/ui/lib/utils";

function Label({ className, ...props }: React.ComponentProps<"label">) {
  return (
    // eslint-disable-next-line jsx-a11y/label-has-associated-control -- The label wraps a control or receives its htmlFor from the caller.
    <label
      data-slot="label"
      className={cn(
        "flex min-w-0 flex-wrap items-center gap-2 text-(length:--text-body) leading-snug font-medium wrap-anywhere select-none group-data-[disabled=true]:pointer-events-none group-data-[disabled=true]:opacity-45 peer-disabled:cursor-not-allowed peer-disabled:opacity-45",
        className,
      )}
      {...props}
    />
  );
}

export { Label };
