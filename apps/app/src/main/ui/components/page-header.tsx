import {
  HeadingPath,
  HeadingText,
  NumberHeading,
  type TitleNumber,
} from "@/ui/components/heading-text";
import { useWideLayout } from "@/ui/hooks/use-form-factor";
import type { ReactNode, Ref } from "react";
import { usePageHeading } from "@/ui/components/page-heading";
import "./shell-frame.css";

export function PageHeader({
  title,
  titleNumber,
  path,
  description,
  action,
  titleRef,
}: {
  title: string;
  titleNumber?: TitleNumber;
  /** The levels above this page, for one opened from another. */
  path?: string;
  description?: string;
  action?: ReactNode;
  titleRef?: Ref<HTMLHeadingElement>;
}) {
  const headingRef = usePageHeading(title, titleRef, path, titleNumber);
  // A phone shows the title, and changes it, in the floating header.
  const boxed = useWideLayout() ? titleNumber : undefined;
  return (
    <div className="page-header">
      <div className="page-header-main">
        <div className="page-title-line">
          <HeadingPath path={path} />
          <h1
            ref={headingRef}
            tabIndex={titleRef ? -1 : undefined}
            className="page-title"
            // The control inside has its own name, and the title keeps its words.
            data-boxed={boxed ? "true" : undefined}
            aria-label={boxed ? title : undefined}
          >
            {boxed ? (
              <NumberHeading title={title} number={boxed} />
            ) : (
              <HeadingText text={title} />
            )}
          </h1>
        </div>
        {action && <div className="page-header-action">{action}</div>}
      </div>
      {description && <p className="page-description">{description}</p>}
    </div>
  );
}
