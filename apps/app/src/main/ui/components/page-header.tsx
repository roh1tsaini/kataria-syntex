import type { ReactNode } from "react";
import { cn } from "@/ui/lib/cn";
import "./shell.css";

export function PageHeader({
  title,
  description,
  action,
  eyebrow,
  meta,
  className,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
  eyebrow?: string;
  meta?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("page-header", className)}>
      <div className="page-header-copy">
        {eyebrow && <p className="page-eyebrow">{eyebrow}</p>}
        <h1 className="page-title">{title}</h1>
        {description && <p className="page-description">{description}</p>}
        {meta && <div className="page-header-meta">{meta}</div>}
      </div>
      {action && <div className="page-header-action">{action}</div>}
    </div>
  );
}
