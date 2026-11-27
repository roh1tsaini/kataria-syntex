import { useId, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { ExpandCollapse } from "@/ui/components/ui/motion-helpers";
import { cn } from "@/ui/lib/cn";
import "@/ui/styles/job-work.css";

/**
 * An app-drawn disclosure: a full-width chevron row that expands its content
 * via the shared `ExpandCollapse` helper (height and opacity morph; instant
 * under reduced motion). Replaces native `<details>`.
 */
export function DisclosureRow({
  summary,
  children,
  defaultOpen = false,
  openWhen = false,
  open: controlledOpen,
  onOpenChange,
  className,
}: {
  summary: ReactNode;
  children: ReactNode;
  defaultOpen?: boolean;
  openWhen?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  className?: string;
}) {
  const id = useId();
  const [uncontrolledOpen, setUncontrolledOpen] = useState(
    defaultOpen || openWhen,
  );
  const [wasOpenWhen, setWasOpenWhen] = useState(openWhen);
  if (openWhen !== wasOpenWhen) {
    setWasOpenWhen(openWhen);
    if (openWhen) setUncontrolledOpen(true);
  }
  const open = controlledOpen ?? uncontrolledOpen;
  const toggleOpen = () => {
    const next = !open;
    if (controlledOpen === undefined) setUncontrolledOpen(next);
    onOpenChange?.(next);
  };

  return (
    <div className={cn("disclosure-row", className)}>
      <button
        type="button"
        className="disclosure-row-trigger"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={toggleOpen}
      >
        <span className="disclosure-row-summary">{summary}</span>
        <ChevronDown
          className="disclosure-row-chevron"
          data-open={open || undefined}
          aria-hidden
        />
      </button>
      <ExpandCollapse open={open} id={id} unmountWhenClosed>
        <div className="disclosure-row-inner">{children}</div>
      </ExpandCollapse>
    </div>
  );
}

/**
 * Groups consecutive `DisclosureRow` items so they stack without inheriting
 * the surrounding form's section gap and keep symmetric hairlines.
 */
export function DisclosureGroup({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return <div className={cn("disclosure-group", className)}>{children}</div>;
}
