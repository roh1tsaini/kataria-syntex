import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Fullscreen, Minus, Plus } from "lucide-react";
import type { PrintPaper } from "@kataria-syntex/shared/print-paper";
import { loadPdfEngine } from "@/lib/pdf/load-pdf-engine";
import type { OpenPdf } from "@/lib/pdf/pdf-engine";
import type { PdfFile, PdfRegion } from "@/lib/pdf/pdf-file";
import { paperSize, type PdfSize } from "@/lib/pdf/pdf-layout";
import { Button } from "@/ui/components/ui/button";
import { LoadErrorNotice } from "@/ui/components/ui/load-error-notice";
import { useTooltip } from "@/ui/components/ui/tooltip";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { usePdfView } from "@/ui/hooks/use-pdf-view";
import { cn } from "@/ui/lib/cn";
import { free, PdfSheet } from "./pdf-sheet";
import "./pdf-viewer.css";

/** An open PDF with the pictures drawn from it. */
type Opened = {
  bytes: Uint8Array<ArrayBuffer>;
  fileName: string;
  document: OpenPdf;
  pages: readonly PdfSize[];
  pictures: Map<number, HTMLCanvasElement>;
};

/**
 * The PDF opened last, and how many viewers show it. Expanding a window to a
 * page builds a new viewer for the same bytes: it takes this one over, pictures
 * included, so the paper never goes blank on the way.
 */
let recent: { opened: Opened; viewers: number; timer: number } | null = null;
/** How long a PDF without a viewer waits for the next one. */
const KEEP_MS = 1000;

function close(opened: Opened) {
  if (recent?.opened === opened) {
    window.clearTimeout(recent.timer);
    recent = null;
  }
  opened.document.close();
  for (const picture of opened.pictures.values()) free(picture);
  opened.pictures.clear();
}

/** A viewer shows `opened`. The undo closes it, at once or after a moment. */
function show(opened: Opened, leaving: () => boolean) {
  if (recent?.opened !== opened) {
    if (recent && recent.viewers === 0) close(recent.opened);
    recent = { opened, viewers: 0, timer: 0 };
  }
  const mine = recent;
  window.clearTimeout(mine.timer);
  mine.viewers += 1;
  return () => {
    mine.viewers -= 1;
    if (mine.viewers > 0) return;
    if (leaving() && recent === mine)
      mine.timer = window.setTimeout(() => close(opened), KEEP_MS);
    else close(opened);
  };
}

/**
 * The app's one PDF viewer: scrolling paper with its zoom controls. It opens the
 * bytes it is given and knows nothing about what they print. Print and Share
 * are `PdfActions`, in the page's own action bar.
 */
export function PdfViewer({
  file,
  loading = false,
  error = null,
  onRetry,
  paper = "a5-landscape",
  phoneFocus,
  className,
}: {
  /** Null while it is being made, or when that failed. */
  file: PdfFile | null;
  loading?: boolean;
  /** What went wrong before there was a file, in one short line. */
  error?: string | null;
  onRetry?: () => void;
  /** The sheet to hold a place for until `file` names its own. */
  paper?: PrintPaper;
  phoneFocus?: PdfRegion;
  className?: string;
}) {
  const phone = useFormFactor();
  const bytes = file?.bytes ?? null;
  const fileName = file?.fileName ?? "";

  const [opened, setOpened] = useState<Opened | null>(() =>
    recent && recent.opened.bytes === bytes ? recent.opened : null,
  );
  const [failed, setFailed] = useState<Uint8Array | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [trying, setTrying] = useState(false);

  useEffect(() => {
    if (!bytes || opened?.bytes === bytes) return;
    let wanted = true;
    loadPdfEngine()
      .then(({ openPdf }) => openPdf(bytes))
      .then(
        (document) => {
          if (!wanted) {
            document.close();
            return;
          }
          setTrying(false);
          setFailed(null);
          setOpened({
            bytes,
            fileName,
            document,
            pages: Array.from(
              { length: document.pageCount },
              () => document.firstSize,
            ),
            pictures: new Map(),
          });
        },
        () => {
          if (!wanted) return;
          setTrying(false);
          setFailed(bytes);
        },
      );
    return () => {
      wanted = false;
    };
  }, [bytes, fileName, opened, attempt]);

  // An open PDF is closed when another takes its place, and a moment after the
  // viewer itself goes.
  const leaving = useRef(false);
  useLayoutEffect(() => {
    leaving.current = false;
    return () => {
      leaving.current = true;
    };
  }, []);
  useEffect(() => {
    if (!opened) return;
    return show(opened, () => leaving.current);
  }, [opened]);

  // New bytes for the same file keep the old paper in place until they are
  // ready; another file starts from a blank sheet.
  const document =
    file && (opened?.bytes === bytes || opened?.fileName === fileName)
      ? opened
      : null;

  const [measured, setMeasured] = useState<{
    of: Opened;
    pages: readonly PdfSize[];
  } | null>(null);
  useEffect(() => {
    if (!opened || opened.pages.length < 2) return;
    let wanted = true;
    opened.document.sizes().then(
      (pages) => {
        const same = pages.every(
          (page) =>
            page.width === opened.document.firstSize.width &&
            page.height === opened.document.firstSize.height,
        );
        if (wanted && !same) setMeasured({ of: opened, pages });
      },
      () => undefined,
    );
    return () => {
      wanted = false;
    };
  }, [opened]);

  const sheet = file?.paper ?? paper;
  const blank = useMemo(() => [paperSize(sheet)], [sheet]);
  const pages = !document
    ? blank
    : measured?.of === document
      ? measured.pages
      : document.pages;

  const region = file ? file.phoneFocus : phoneFocus;
  const { left, top, width, height } = region ?? WHOLE_PAGE;
  const focus = useMemo(
    () => (phone ? { left, top, width, height } : undefined),
    [phone, left, top, width, height],
  );

  const rootRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const controlsRef = useRef<HTMLDivElement>(null);
  const percentRef = useRef<HTMLSpanElement>(null);
  const view = usePdfView({
    pages,
    focus,
    phone,
    rootRef,
    scrollerRef,
    controlsRef,
    percentRef,
  });

  const { reset } = view;
  const showing = useRef(fileName);
  useLayoutEffect(() => {
    if (showing.current && fileName && showing.current !== fileName) reset();
    showing.current = fileName;
  }, [fileName, reset]);

  const pictures = document?.pictures;
  const onDrawn = useCallback(
    (index: number, picture: HTMLCanvasElement) => {
      pictures?.set(index, picture);
    },
    [pictures],
  );
  const onGone = useCallback((_index: number, picture: HTMLCanvasElement) => {
    // A viewer that goes leaves its pictures to the next one.
    if (!leaving.current) free(picture);
  }, []);
  const onFailed = useCallback(
    (broken: OpenPdf) => {
      if (opened?.document === broken) setFailed(opened.bytes);
    },
    [opened],
  );

  const message =
    error ?? (failed && failed === bytes ? "Could not open this PDF." : null);
  const first = Math.max(0, view.range.first - 1);
  const last = Math.min(pages.length - 1, view.range.last + 1);

  return (
    <div
      ref={rootRef}
      className={cn("pdf-viewer", className)}
      aria-busy={(!message && !document) || undefined}
    >
      <div
        ref={scrollerRef}
        className="pdf-scroller"
        role="region"
        aria-label={file?.title ?? "PDF"}
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a scrolling area must take the arrow and zoom keys
        tabIndex={0}
      >
        {!message && view.layout && (
          <div
            className="pdf-paper"
            style={{ width: view.layout.width, height: view.layout.height }}
          >
            {view.layout.boxes.slice(first, last + 1).map((box, offset) => {
              const index = first + offset;
              return (
                <PdfSheet
                  key={index}
                  index={index}
                  count={pages.length}
                  box={box}
                  zoom={view.zoom}
                  density={view.density}
                  shown={index >= view.range.first && index <= view.range.last}
                  phone={phone}
                  document={document?.document ?? null}
                  picture={document?.pictures.get(index)}
                  focus={region}
                  hold={view.holdSheet}
                  onDrawn={onDrawn}
                  onGone={onGone}
                  onFailed={onFailed}
                />
              );
            })}
          </div>
        )}
      </div>
      {message && (
        <div className="pdf-error">
          <LoadErrorNotice
            message={message}
            busy={loading || trying}
            onRetry={() => {
              if (!error) {
                setTrying(true);
                setAttempt((value) => value + 1);
              }
              onRetry?.();
            }}
          />
        </div>
      )}
      {!message && !document && (
        <span className="sr-only" role="status">
          Loading…
        </span>
      )}
      <div ref={controlsRef} className="pdf-controls" hidden={message !== null}>
        {pages.length > 1 && (
          <p className="pdf-count">
            <span className="sr-only">Page </span>
            {view.range.current + 1} of {pages.length}
          </p>
        )}
        <div className="pdf-zoom" role="group" aria-label="Zoom">
          <ZoomButton
            label="Zoom out"
            disabled={!view.canZoomOut}
            onClick={() => view.step(-1)}
          >
            <Minus aria-hidden />
          </ZoomButton>
          <PercentButton
            percentRef={percentRef}
            onClick={() => view.fit("width")}
          />
          <ZoomButton
            label="Zoom in"
            disabled={!view.canZoomIn}
            onClick={() => view.step(1)}
          >
            <Plus aria-hidden />
          </ZoomButton>
          <span className="pdf-zoom-line" aria-hidden />
          <ZoomButton label="Fit page" onClick={() => view.fit("page")}>
            <Fullscreen aria-hidden />
          </ZoomButton>
        </div>
      </div>
    </div>
  );
}

const WHOLE_PAGE: PdfRegion = { left: 0, top: 0, width: 1, height: 1 };

function ZoomButton({
  label,
  disabled = false,
  onClick,
  children,
}: {
  label: string;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  const tooltip = useTooltip(label);
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      shape="control"
      aria-label={label}
      disabled={disabled}
      // Reaching the last step keeps the keyboard where it is.
      focusableWhenDisabled
      onClick={onClick}
      {...tooltip}
    >
      {children}
    </Button>
  );
}

/** The zoom now. Pressing it goes back to the view the PDF opened in. */
function PercentButton({
  percentRef,
  onClick,
}: {
  percentRef: React.RefObject<HTMLSpanElement | null>;
  onClick: () => void;
}) {
  const tooltip = useTooltip("Fit width");
  return (
    <Button
      type="button"
      variant="ghost"
      shape="control"
      className="pdf-percent"
      onClick={onClick}
      {...tooltip}
    >
      <span ref={percentRef} />
      <span className="sr-only">Fit width</span>
    </Button>
  );
}
