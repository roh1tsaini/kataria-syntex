import { useState, type ComponentProps, type ReactNode, type Ref } from "react";
import { warmPdfViewer } from "@/lib/pdf/load-pdf-engine";
import { warmLater } from "@/lib/warm-code";
import { PdfActions } from "@/ui/components/pdf-actions";
import { PdfViewer } from "@/ui/components/pdf-viewer";
import { WorkPage } from "@/ui/components/work-page";
import { useWideLayout } from "@/ui/hooks/use-form-factor";
import "./pdf-page.css";

// A list that can open a PDF loads this page while it is idle, and the reader
// behind it follows here, so the first PDF opens without a wait.
warmLater(warmPdfViewer);

type ViewerProps = Omit<ComponentProps<typeof PdfViewer>, "className">;
type ActionProps = Omit<ComponentProps<typeof PdfActions>, "file">;

/**
 * A record shown as its PDF, in the app's record view: a large window on a PC
 * that expands to a page, and the whole screen on a phone. The paper fills it.
 */
export function PdfPage({
  id,
  title,
  within,
  onBack,
  headingRef,
  more,
  primary,
  danger,
  switcher,
  overlays,
  children,
  onPrint,
  onShare,
  shareTargets,
  busy,
  ...viewer
}: ViewerProps &
  ActionProps & {
    /** `data-work-page`, as on every work page. */
    id: string;
    title: string;
    within?: string;
    onBack: () => void;
    headingRef?: Ref<HTMLHeadingElement>;
    /** The record's `MoreMenu`, before Print and Share. */
    more?: ReactNode;
    /** The main button, such as Edit, after them. */
    primary?: ReactNode;
    /** Delete. On a phone it ends the details, as on every record. */
    danger?: ReactNode;
    /** A small two-way switch over the paper, such as Challan and Details. */
    switcher?: ReactNode;
    /** Popups opened from what this page shows. */
    overlays?: ReactNode;
    /** Shown in place of the paper, such as the Details side of the switch. */
    children?: ReactNode;
  }) {
  const wide = useWideLayout();
  return (
    <WorkPage
      view
      frame="paper"
      id={id}
      title={title}
      within={within}
      onBack={onBack}
      headingRef={headingRef}
      danger={wide ? danger : undefined}
      actions={
        <>
          {more}
          <PdfActions
            file={viewer.file}
            onPrint={onPrint}
            onShare={onShare}
            shareTargets={shareTargets}
            busy={busy}
          />
          {primary}
        </>
      }
    >
      <PdfPageBody switcher={switcher} {...viewer}>
        {children && (
          <>
            {children}
            {!wide && danger && (
              <div className="record-danger-page">{danger}</div>
            )}
          </>
        )}
      </PdfPageBody>
      {overlays}
    </WorkPage>
  );
}

/** What stands between the title and the buttons. */
function PdfPageBody({
  switcher,
  children,
  ...viewer
}: ViewerProps & { switcher?: ReactNode; children?: ReactNode }) {
  // The paper stays as it was, zoom and place, while the details cover it.
  const [seen, setSeen] = useState(!children);
  if (!children && !seen) setSeen(true);
  return (
    <div className="pdf-page" data-pane={children ? "details" : "paper"}>
      {switcher && <div className="pdf-page-switch">{switcher}</div>}
      <div className="pdf-page-pane">
        {seen && (
          <div className="pdf-page-paper" inert={Boolean(children)}>
            <PdfViewer {...viewer} />
          </div>
        )}
        {children && <div className="pdf-page-details">{children}</div>}
      </div>
    </div>
  );
}
