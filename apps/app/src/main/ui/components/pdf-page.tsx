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
  useHeadingRoom,
  type SwitchPlace,
} from "@/ui/components/pdf-page-parts";
import { PdfViewer } from "@/ui/components/pdf-viewer";
import { Button } from "@/ui/components/ui/button";
import { WorkPage } from "@/ui/components/work-page";
import { useWideLayout } from "@/ui/hooks/use-form-factor";
import "./pdf-page.css";

// A list that can open a PDF loads this page while it is idle, and the reader
// behind it follows here, so the first PDF opens without a wait.
warmLater(warmPdfViewer);

/** One PDF of the page, with what its viewer shows while it is made. */
export type PagePaper = Omit<ComponentProps<typeof PdfViewer>, "className"> & {
  id: string;
};
type ActionProps = Omit<
  ComponentProps<typeof PdfActions>,
  "file" | "crowded" | "inRow"
>;

/**
 * A record shown as its PDF: a whole page, like New challan. The paper takes
 * the work area under the heading, up to its edges. A record with more than one
 * PDF shows one of them, and each keeps its own zoom and place.
 */
export function PdfPage({
  id,
  papers,
  showing,
  title,
  onBack,
  headingRef,
  menu,
  primary,
  remove,
  switcher,
  overlays,
  children,
  onPrint,
  places,
  onShare,
  shareTargets,
  busy,
}: ActionProps & {
  /** `data-work-page`, as on every work page. */
  id: string;
  papers: readonly PagePaper[];
  /** The paper on screen, which Print and Share take. */
  showing: string;
  title: string;
  onBack: () => void;
  headingRef?: Ref<HTMLHeadingElement>;
  /** The record's own rows behind the three dots. */
  menu: { label: string; items: readonly MoreMenuItem[] };
  /** The main button, such as Edit, last in the row. */
  primary?: ReactNode;
  /** Delete: the menu's last row on a PC, and the end of the details on a
   *  phone, as on every record. Waits while `onClick` is missing. */
  remove?: { label: string; onClick?: () => void };
  /** What to show, such as Challan and Details. */
  switcher?: (place: SwitchPlace) => ReactNode;
  /** Popups opened from what this page shows. */
  overlays?: ReactNode;
  /** Shown in place of the paper, such as the Details side of the switch. */
  children?: ReactNode;
}) {
  const wide = useWideLayout();
  const pageRef = useRef<HTMLDivElement>(null);
  const { inRow, switchPlace } = useHeadingRoom(pageRef);
  useEscapeBack(pageRef, onBack);
  const actions = {
    file: papers.find((paper) => paper.id === showing)?.file ?? null,
    inRow,
    onPrint,
    places,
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
      onBack={onBack}
      headingRef={headingRef}
      actions={
        <>
          {wide && switcher?.(switchPlace)}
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
        switcher={wide ? undefined : switcher?.(switchPlace)}
        papers={papers}
        showing={showing}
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
  papers,
  showing,
  switcher,
  children,
}: {
  papers: readonly PagePaper[];
  showing: string;
  pageRef: Ref<HTMLDivElement>;
  switcher?: ReactNode;
  children?: ReactNode;
}) {
  // A paper opens the first time it is shown, and stays as it was, zoom and
  // place, while another one or the details stand in front of it.
  const now = children ? null : showing;
  const [seen, setSeen] = useState<readonly string[]>([]);
  if (now !== null && !seen.includes(now)) setSeen([...seen, now]);
  return (
    <div
      ref={pageRef}
      className="pdf-page"
      data-pane={children ? "details" : "paper"}
    >
      <PaperEdges />
      {switcher && <div className="pdf-page-switch">{switcher}</div>}
      <div className="pdf-page-pane">
        {papers
          .filter(({ id }) => seen.includes(id))
          .map(({ id, ...viewer }) => (
            <div key={id} className="pdf-page-paper" inert={id !== now}>
              <PdfViewer {...viewer} />
            </div>
          ))}
        {children && <div className="pdf-page-details">{children}</div>}
      </div>
    </div>
  );
}
