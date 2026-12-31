import { HeadingText } from "@/ui/components/heading-text";
import type { ReactNode, Ref } from "react";
import { usePageHeading } from "@/ui/components/page-heading";
import "./shell-frame.css";

export function PageHeader({
  title,
  description,
  action,
  titleRef,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
  titleRef?: Ref<HTMLHeadingElement>;
}) {
  const headingRef = usePageHeading(title, titleRef);
  return (
    <div className="page-header">
      <div className="page-header-main">
        <h1
          ref={headingRef}
          tabIndex={titleRef ? -1 : undefined}
          className="page-title"
        >
          <HeadingText text={title} />
        </h1>
        {action && <div className="page-header-action">{action}</div>}
      </div>
      {description && <p className="page-description">{description}</p>}
    </div>
  );
}
