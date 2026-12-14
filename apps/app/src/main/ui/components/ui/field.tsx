import { cn } from "@/ui/lib/cn";

import { Label } from "@/ui/components/ui/label";
import "./primitives.css";

function Field({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="field"
      className={cn(
        "group/field flex w-full min-w-0 flex-col gap-(--space-stack) data-[invalid=true]:text-destructive *:w-full [&>.sr-only]:w-auto",
        className,
      )}
      {...props}
    />
  );
}

function FieldLabel({
  className,
  required = false,
  ...props
}: React.ComponentProps<typeof Label> & {
  /** Adds the quiet required mark beside the label text. */
  required?: boolean;
}) {
  return (
    <Label
      data-slot="field-label"
      data-required={required ? "true" : undefined}
      className={cn(
        "group/field-label peer/field-label flex w-fit gap-2 leading-snug group-data-[disabled=true]/field:opacity-45 has-data-checked:border-primary has-data-checked:bg-accent has-[>[data-slot=field]]:rounded-(--radius-control) has-[>[data-slot=field]]:border has-[>[data-slot=field]]:not-has-[:disabled,[data-disabled]]:hover:bg-muted has-[>[data-slot=field]]:has-[:focus-visible]:border-ring *:data-[slot=field]:p-4",
        "has-[>[data-slot=field]]:w-full has-[>[data-slot=field]]:flex-col",
        className,
      )}
      {...props}
    />
  );
}

function FieldDescription({ className, ...props }: React.ComponentProps<"p">) {
  return (
    <p
      data-slot="field-description"
      className={cn(
        "text-left text-(length:--text-meta) leading-normal font-normal wrap-anywhere text-muted-foreground [[data-variant=legend]+&]:-mt-1.5",
        "last:mt-0",
        "[&>a]:underline [&>a]:underline-offset-4 [&>a]:hover:text-primary",
        className,
      )}
      {...props}
    />
  );
}

function FieldError({
  className,
  children,
  ...props
}: React.ComponentProps<"div">) {
  if (!children) {
    return null;
  }

  return (
    <div
      // Polite, not assertive: a form with several problems reports each one
      // in turn instead of every message cutting off the last.
      role="status"
      data-slot="field-error"
      className={cn(
        "text-(length:--text-meta) leading-normal font-medium wrap-anywhere text-destructive",
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}

export { Field, FieldLabel, FieldDescription, FieldError };
