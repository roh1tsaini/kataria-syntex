import { useId, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { ExpandCollapse } from "@/ui/components/ui/motion-helpers";
import "@/ui/styles/job-work.css";

/**
 * An app-drawn disclosure: a full-width chevron row that expands its content
 * via the shared `ExpandCollapse` helper (height and opacity morph; instant
 * under reduced motion). Replaces native `<details>`.
 */
export function DisclosureRow({
  summary,
  children,
  openWhen = false,
}: {
  summary: ReactNode;
  children: ReactNode;
  openWhen?: boolean;
}) {
  const id = useId();
  const [open, setOpen] = useState(openWhen);
  const [wasOpenWhen, setWasOpenWhen] = useState(openWhen);
  if (openWhen !== wasOpenWhen) {
    setWasOpenWhen(openWhen);
    if (openWhen) setOpen(true);
  }

  return (
    <div className="disclosure-row">
      <button
        type="button"
        className="disclosure-row-trigger"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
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
