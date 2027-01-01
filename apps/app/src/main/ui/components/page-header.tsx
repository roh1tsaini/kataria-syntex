import {
  headingLabel,
  HeadingPlace,
  HeadingText,
  headingWords,
  type TitleNumber,
} from "@/ui/components/heading-text";
import { useWideLayout } from "@/ui/hooks/use-form-factor";
import type { ReactNode, Ref } from "react";
import { usePageHeading } from "@/ui/components/page-heading";
import "./shell-frame.css";

export function PageHeader({
  title,
  number,
  name,
  place,
  description,
  action,
  titleRef,
}: {
  title: string;
  number?: TitleNumber;
  /** The record's name, where the title does not hold it. */
  name?: string;
  /** The page this one was opened from. */
  place?: string;
  description?: string;
  action?: ReactNode;
  titleRef?: Ref<HTMLHeadingElement>;
}) {
  const headingRef = usePageHeading(title, titleRef, place, number);
  const wide = useWideLayout();
  return (
    <div className="page-header">
      <div className="page-header-main">
        <div className="page-title-line">
          <HeadingPlace place={place} />
          <h1
            ref={headingRef}
            tabIndex={titleRef ? -1 : undefined}
            className="page-title"
            // The control inside has its own name, and the title keeps its words.
            aria-label={
              headingLabel(title, name) ??
              (number?.edit ? headingWords(title, number) : undefined)
            }
          >
            <HeadingText
              title={title}
              // A phone shows the number, and changes it, in the floating header.
              number={wide || !number ? number : { text: number.text }}
            />
          </h1>
        </div>
        {action && <div className="page-header-action">{action}</div>}
      </div>
      {description && <p className="page-description">{description}</p>}
    </div>
  );
}
