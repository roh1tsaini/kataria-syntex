import {
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
  type Ref,
} from "react";
import { Trash } from "lucide-react";
import { warmPdfViewer } from "@/lib/pdf/load-pdf-engine";
import { warmLater } from "@/lib/warm-code";
import { MoreMenu, type MoreMenuItem } from "@/ui/components/more-menu";
import { PdfActions, pdfMenuItems } from "@/ui/components/pdf-actions";
import {
  PaperEdges,
  useEscapeBack,
  useHeadingActions,
} from "@/ui/components/pdf-page-parts";
import { PdfViewer } from "@/ui/components/pdf-viewer";
import { Button } from "@/ui/components/ui/button";
import { WorkPage } from "@/ui/components/work-page";
import { useWideLayout } from "@/ui/hooks/use-form-factor";
import "./pdf-page.css";

// A list that can open a PDF loads this page while it is idle, and the reader
// behind it follows here, so the first PDF opens without a wait.
warmLater(warmPdfViewer);

type ViewerProps = Omit<ComponentProps<typeof PdfViewer>, "className">;
type ActionProps = Omit<
  ComponentProps<typeof PdfActions>,
  "file" | "crowded" | "inRow"
>;

/**
 * A record shown as its PDF: a whole page, like New challan. The paper takes
 * the work area under the heading, up to its edges.
 */
export function PdfPage({
  id,
  title,
  within,
  onBack,
  headingRef,
  menu,
  primary,
  remove,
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
    /** The record's own rows behind the three dots. */
    menu: { label: string; items: readonly MoreMenuItem[] };
    /** The main button, such as Edit, last in the row. */
    primary?: ReactNode;
    /** Delete: the menu's last row on a PC, and the end of the details on a
     *  phone, as on every record. Waits while `onClick` is missing. */
    remove?: { label: string; onClick?: () => void };
    /** A small two-way switch, such as Challan and Details: in the heading row
     *  on a PC, over the paper on a phone. */
    switcher?: ReactNode;
    /** Popups opened from what this page shows. */
    overlays?: ReactNode;
    /** Shown in place of the paper, such as the Details side of the switch. */
    children?: ReactNode;
  }) {
  const wide = useWideLayout();
  const pageRef = useRef<HTMLDivElement>(null);
  const inRow = useHeadingActions(pageRef);
  useEscapeBack(pageRef, onBack);
  const actions = {
    file: viewer.file,
    inRow,
    onPrint,
    onShare,
    shareTargets,
    busy,
  };
  return (
    <WorkPage
      frame="paper"
      width="wide"
      id={id}
      title={title}
      within={within}
      onBack={onBack}
      headingRef={headingRef}
      actions={
        <>
          {wide && switcher}
          <MoreMenu
            label={menu.label}
            items={[
              ...pdfMenuItems(actions),
              ...menu.items,
              ...(wide && remove
                ? [
                    {
                      id: "delete",
                      label: remove.label,
                      icon: Trash,
                      destructive: true,
                      disabled: !remove.onClick,
                      onSelect: () => remove.onClick?.(),
                    },
                  ]
                : []),
            ]}
          />
          <PdfActions {...actions} crowded={Boolean(primary)} />
          {primary}
        </>
      }
    >
      <PdfPageBody
        pageRef={pageRef}
        switcher={wide ? undefined : switcher}
        {...viewer}
      >
        {children && (
          <>
            {children}
            {!wide && remove && (
              <div className="record-danger-page">
                <Button
                  variant="destructive-outline"
                  disabled={!remove.onClick}
                  onClick={remove.onClick}
                >
                  <Trash aria-hidden />
                  {remove.label}
                </Button>
              </div>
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
  pageRef,
  switcher,
  children,
  ...viewer
}: ViewerProps & {
  pageRef: Ref<HTMLDivElement>;
  switcher?: ReactNode;
  children?: ReactNode;
}) {
  // The paper stays as it was, zoom and place, while the details cover it.
  const [seen, setSeen] = useState(!children);
  if (!children && !seen) setSeen(true);
  return (
    <div
      ref={pageRef}
      className="pdf-page"
      data-pane={children ? "details" : "paper"}
    >
      <PaperEdges />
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
