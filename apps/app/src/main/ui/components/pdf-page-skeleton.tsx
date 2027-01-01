import type { ComponentProps, ReactNode } from "react";
import type { PdfShareTarget } from "@kataria-syntex/app-core/adapter";
import { PdfActions } from "@/ui/components/pdf-actions";
import { PdfViewer } from "@/ui/components/pdf-viewer";
import { WorkLayerFrame } from "@/ui/components/work-layer-skeleton";
import { useWideLayout } from "@/ui/hooks/use-form-factor";
import "./pdf-page.css";

const nothing = () => undefined;

/**
 * `PdfPage` while its code or its record loads: the same window, buttons and
 * blank sheet, in the same places. Pass the slots as they will be, disabled.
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
  danger,
  switcher,
}: Pick<ComponentProps<typeof PdfViewer>, "paper" | "phoneFocus"> & {
  title?: string;
  within?: string;
  onBack: () => void;
  shareTargets: readonly PdfShareTarget[];
  more?: ReactNode;
  primary?: ReactNode;
  danger?: ReactNode;
  switcher?: ReactNode;
}) {
  const wide = useWideLayout();
  return (
    <WorkLayerFrame
      view
      frame="paper"
      width="compact"
      title={title}
      within={within}
      onBack={onBack}
      danger={wide ? danger : undefined}
      actions={
        <>
          {more}
          <PdfActions
            file={null}
            onPrint={nothing}
            onShare={nothing}
            shareTargets={shareTargets}
          />
          {primary}
        </>
      }
    >
      <div className="pdf-page" data-pane="paper">
        {switcher && <div className="pdf-page-switch">{switcher}</div>}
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
