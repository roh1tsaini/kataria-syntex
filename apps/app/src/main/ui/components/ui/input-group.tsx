import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/ui/lib/cn";

import { Button } from "@/ui/components/ui/button";
import { Input } from "@/ui/components/ui/input";
import "./primitives.css";

function InputGroup({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="input-group"
      role="group"
      className={cn(
        "ui-input-group group/input-group relative flex h-(--control-h) w-full min-w-0 items-center rounded-(--radius-control) border border-input bg-clip-padding bg-card outline-none hover:border-(--input-hover) has-[>[data-align=block-end]]:h-auto has-[>[data-align=block-end]]:flex-col has-[>[data-align=block-start]]:h-auto has-[>[data-align=block-start]]:flex-col has-[>textarea]:h-auto has-[>[data-align=block-end]]:[&>input]:pt-2 has-[>[data-align=block-start]]:[&>input]:pb-2 has-[>[data-align=inline-end]]:[&>input]:pr-1.5 has-[>[data-align=inline-start]]:[&>input]:pl-1.5",
        className,
      )}
      {...props}
    />
  );
}

const inputGroupAddonVariants = cva(
  "flex h-auto shrink-0 cursor-text items-center justify-center gap-2 py-1 has-[button]:py-0.5 text-(length:--text-meta) font-medium whitespace-nowrap text-muted-foreground select-none group-data-[disabled=true]/input-group:opacity-45 **:data-[slot=kbd]:rounded-(--shape-sm) **:data-[slot=kbd]:bg-muted **:data-[slot=kbd]:px-1.5 [&>svg:not([class*='size-'])]:size-(--icon-size)",
  {
    variants: {
      align: {
        "inline-start": "order-first pl-2.5 has-[>kbd]:ml-[-0.15rem]",
        "inline-end": "order-last pr-2.5 has-[>kbd]:mr-[-0.15rem]",
        "block-start":
          "order-first w-full justify-start px-2.5 pt-2 group-has-[>input]/input-group:pt-2 [.border-b]:pb-2",
        "block-end":
          "order-last w-full justify-start px-2.5 pb-2 group-has-[>input]/input-group:pb-2 [.border-t]:pt-2",
      },
    },
    defaultVariants: {
      align: "inline-start",
    },
  },
);

function InputGroupAddon({
  className,
  align = "inline-start",
  ...props
}: React.ComponentProps<"div"> & VariantProps<typeof inputGroupAddonVariants>) {
  return (
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions -- Clicking the decoration only moves focus to the input, which already has a tab stop.
    <div
      role="group"
      data-slot="input-group-addon"
      data-align={align}
      className={cn(inputGroupAddonVariants({ align }), className)}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest("button")) {
          return;
        }
        e.currentTarget.parentElement?.querySelector("input")?.focus();
      }}
      {...props}
    />
  );
}

const inputGroupButtonVariants = cva(
  "ui-input-group-button flex self-center items-center gap-1.5 rounded-(--radius-group-button) py-0 text-(length:--text-control-sm) shadow-none",
  {
    variants: {
      size: {
        xs: "min-h-(--touch-min) gap-1 px-1.5 [&>svg:not([class*='size-'])]:size-(--icon-size-sm)",
        sm: "min-h-(--touch-min) gap-1.5 px-2 [&>svg:not([class*='size-'])]:size-(--icon-size-sm)",
        "icon-xs": "size-(--touch-min) min-h-0 p-0 has-[>svg]:p-0",
        "icon-sm": "size-(--touch-min) min-h-0 p-0 has-[>svg]:p-0",
      },
    },
    defaultVariants: {
      size: "xs",
    },
  },
);

function InputGroupButton({
  className,
  type = "button",
  variant = "ghost",
  size = "xs",
  ...props
}: Omit<React.ComponentProps<typeof Button>, "size" | "type"> &
  VariantProps<typeof inputGroupButtonVariants> & {
    type?: "button" | "submit" | "reset";
  }) {
  const resolvedSize = size ?? "xs";
  return (
    <Button
      type={type}
      size={resolvedSize}
      variant={variant}
      className={cn(
        inputGroupButtonVariants({ size: resolvedSize }),
        className,
      )}
      {...props}
    />
  );
}

function InputGroupInput({
  className,
  ...props
}: React.ComponentProps<"input">) {
  return (
    <Input
      data-slot="input-group-control"
      className={cn(
        "h-full flex-1 rounded-[inherit] border-0 bg-transparent shadow-none ring-0 focus-visible:outline-none focus-visible:ring-0 aria-invalid:ring-0",
        className,
      )}
      {...props}
    />
  );
}

export { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput };
