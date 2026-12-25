/**
 * Field-shaped choice trigger classes, shared by the select, pickers and the
 * register sort trigger. Kept in its own module so the boot skeleton can wear
 * the trigger's shape without importing the select overlay family.
 */
export const SELECT_TRIGGER_CLASS =
  "ui-select-trigger flex items-center justify-between gap-2 rounded-(--radius-control) border border-input bg-clip-padding bg-card px-(--control-px) py-1 text-(length:--text-body) text-foreground outline-none select-none hover:border-(--input-hover) hover:bg-(--surface-hover) disabled:pointer-events-none disabled:bg-muted disabled:opacity-45 aria-invalid:border-destructive data-placeholder:text-muted-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0";
