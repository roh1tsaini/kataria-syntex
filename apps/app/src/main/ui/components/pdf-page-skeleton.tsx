import { useRef, type ComponentProps, type ReactNode } from "react";
import type { PdfShareTarget } from "@kataria-syntex/app-core/adapter";
import { PdfActions } from "@/ui/components/pdf-actions";
import {
  PaperEdges,
  useEscapeBack,
  useHeadingActions,
} from "@/ui/components/pdf-page-parts";
import { PdfViewer } from "@/ui/components/pdf-viewer";
import { WorkLayerFrame } from "@/ui/components/work-layer-skeleton";
import { useWideLayout } from "@/ui/hooks/use-form-factor";
import "./pdf-page.css";

const nothing = () => undefined;

/**
 * `PdfPage` while its code or its record loads: the same heading, buttons
 * and blank sheet, in the same places. Pass the slots as they will be, disabled.
 */
export function PdfPageSkeleton({
  title,
  within,
  onBack,
  paper,
  phoneFocus,
  shareTargets,
  more,
  primary,
  switcher,
}: Pick<ComponentProps<typeof PdfViewer>, "paper" | "phoneFocus"> & {
  title?: string;
  within?: string;
  onBack: () => void;
  shareTargets: readonly PdfShareTarget[];
  more?: ReactNode;
  primary?: ReactNode;
  switcher?: ReactNode;
}) {
  const wide = useWideLayout();
  const pageRef = useRef<HTMLDivElement>(null);
  const inRow = useHeadingActions(pageRef);
  useEscapeBack(pageRef, onBack);
  return (
    <WorkLayerFrame
      frame="paper"
      width="wide"
      title={title}
      within={within}
      onBack={onBack}
      actions={
        <>
          {wide && switcher}
          {more}
          <PdfActions
            file={null}
            crowded={Boolean(primary)}
            inRow={inRow}
            onPrint={nothing}
            onShare={nothing}
            shareTargets={shareTargets}
          />
          {primary}
        </>
      }
    >
      <div ref={pageRef} className="pdf-page" data-pane="paper">
        <PaperEdges />
        {!wide && switcher && <div className="pdf-page-switch">{switcher}</div>}
        <div className="pdf-page-pane">
          <div className="pdf-page-paper">
            <PdfViewer
              file={null}
              loading
              paper={paper}
              phoneFocus={phoneFocus}
            />
          </div>
        </div>
      </div>
    </WorkLayerFrame>
  );
}
