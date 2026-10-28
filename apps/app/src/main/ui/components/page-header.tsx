import type { ReactNode, Ref } from "react";
import { cn } from "@/ui/lib/cn";
import "./shell.css";

export function PageHeader({
  title,
  description,
  action,
  eyebrow,
  meta,
  className,
  titleRef,
  showPhoneTitle = false,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
  eyebrow?: string;
  meta?: ReactNode;
  className?: string;
  titleRef?: Ref<HTMLHeadingElement>;
  showPhoneTitle?: boolean;
}) {
  return (
    <div
      className={cn(
        "page-header",
        !showPhoneTitle && "page-header-phone-title-hidden",
        className,
      )}
    >
      <div className="page-header-copy">
        {eyebrow && <p className="page-eyebrow">{eyebrow}</p>}
        <h1
          ref={titleRef}
          tabIndex={titleRef ? -1 : undefined}
          className="page-title"
        >
          {title}
        </h1>
        {description && <p className="page-description">{description}</p>}
        {meta && <div className="page-header-meta">{meta}</div>}
      </div>
      {action && <div className="page-header-action">{action}</div>}
    </div>
  );
}
