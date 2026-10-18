/**
 * The one page-title system: eyebrow + clamp title + optional description,
 * with one optional right-aligned action (the entry screens' `Add new`).
 */
import type { ReactNode } from "react";

export function PageHeader({
  eyebrow,
  title,
  description,
  action,
}: {
  eyebrow: string;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <p className="page-eyebrow">{eyebrow}</p>
        <h1 className="page-title mt-1.5">{title}</h1>
        {description && (
          <p className="page-desc mt-2 max-w-[48ch]">{description}</p>
        )}
      </div>
      {action && (
        <div className="flex flex-wrap items-center gap-2 sm:shrink-0 sm:pb-1">
          {action}
        </div>
      )}
    </div>
  );
}
