import { HeadingPath, HeadingText } from "@/ui/components/heading-text";
import type { ReactNode, Ref } from "react";
import { usePageHeading } from "@/ui/components/page-heading";
import "./shell-frame.css";

export function PageHeader({
  title,
  path,
  description,
  action,
  titleRef,
}: {
  title: string;
  /** The levels above this page, for one opened from another. */
  path?: string;
  description?: string;
  action?: ReactNode;
  titleRef?: Ref<HTMLHeadingElement>;
}) {
  const headingRef = usePageHeading(title, titleRef, path);
  return (
    <div className="page-header">
      <div className="page-header-main">
        <div className="page-title-line">
          <HeadingPath path={path} />
          <h1
            ref={headingRef}
            tabIndex={titleRef ? -1 : undefined}
            className="page-title"
          >
            <HeadingText text={title} />
          </h1>
        </div>
        {action && <div className="page-header-action">{action}</div>}
      </div>
      {description && <p className="page-description">{description}</p>}
    </div>
  );
}
