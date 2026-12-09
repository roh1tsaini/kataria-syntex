"use client";

import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type Ref,
} from "react";
import { cn } from "@kataria-syntex/shared/cn";
import { documentCopy } from "@/content/document-copy";
import { A4_HALF_MM, type PaperSize, type SheetSpec } from "@/lib/challan-html";
import { MM, sheetPixels } from "@/lib/document-view";
import { motionTiming, play } from "./motion";

export type PaperHandle = {
  /** Prints the frame: the chosen paper size, both copies, no site chrome. */
  print: () => void;
};

type PaperPreviewProps = {
  ref?: Ref<PaperHandle>;
  html: string;
  paper: PaperSize;
  sheetSpec?: SheetSpec;
  /** Screen scale of the sheet; 0 until the scroll area has been measured. */
  scale: number;
  /** Animate the next size change: true only for a change the viewer made. */
  animate: boolean;
  /** Phone Details: kept laid out off screen so printing still works. */
  offscreen: boolean;
  label: string;
  onAvailableWidth: (width: number) => void;
  onPrintBlocked: () => void;
  /** A4 only: the first copy's content height at full size, in millimetres. */
  onCopyHeight?: (naturalMm: number) => void;
};

/**
 * The paper: the shared print layout in a sandboxed, script-free frame, drawn
 * at the chosen paper size and zoom. The frame is the print source, so it stays
 * mounted in every state and a print never includes the site around it.
 *
 * Zoom changes the sheet box and a transform together, so text stays sharp and
 * a wider-than-screen sheet scrolls sideways inside its own area while the page
 * keeps scrolling up and down.
 */
export function PaperPreview({
  ref,
  html,
  paper,
  sheetSpec,
  scale,
  animate,
  offscreen,
  label,
  onAvailableWidth,
  onPrintBlocked,
  onCopyHeight,
}: PaperPreviewProps) {
  const sheet = sheetPixels(paper, sheetSpec);
  const [contentHeight, setContentHeight] = useState(sheet.pageContent);
  const area = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const frameObserver = useRef<ResizeObserver | null>(null);
  const loadedHtml = useRef<string | null>(null);
  const pendingPrint = useRef(false);
  const currentHtml = useRef(html);
  const center = useRef(0.5);
  const steering = useRef(false);

  useLayoutEffect(() => {
    currentHtml.current = html;
  }, [html]);

  /** The sheet keeps at least one full page, so a short challan still reads as a page. */
  const height = Math.max(sheet.pageContent, contentHeight) + sheet.padding * 2;

  const printFrame = useCallback(() => {
    const view = frame.current?.contentWindow;
    if (view) {
      try {
        view.focus();
        view.print();
        return;
      } catch {
        // A blocked frame falls through to the print window below.
      }
    }
    const popup = window.open("", "_blank");
    if (!popup) {
      onPrintBlocked();
      return;
    }
    try {
      popup.document.open();
      popup.document.write(currentHtml.current);
      popup.document.close();
      popup.focus();
      popup.print();
    } catch {
      onPrintBlocked();
    }
  }, [onPrintBlocked]);

  /** A layout or size changed a moment ago: print once the new frame has loaded. */
  const print = useCallback(() => {
    if (loadedHtml.current !== currentHtml.current) {
      pendingPrint.current = true;
      return;
    }
    printFrame();
  }, [printFrame]);

  useImperativeHandle(ref, () => ({ print }), [print]);

  /**
   * Ctrl or Cmd + P prints the challan itself, not the page around it. Browser
   * zoom shortcuts are left alone.
   */
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (
        (event.ctrlKey || event.metaKey) &&
        !event.altKey &&
        !event.shiftKey &&
        event.key.toLowerCase() === "p"
      ) {
        event.preventDefault();
        print();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [print]);

  /** The frame grows to its one screen copy; printing keeps both. */
  const onLoad = () => {
    const doc = frame.current?.contentDocument;
    const view = doc?.defaultView;
    if (!doc || !view) return;
    const first = loadedHtml.current === null;
    loadedHtml.current = currentHtml.current;
    // Body height, not the document's: the document is never shorter than the
    // frame, so it could grow but never shrink back for a shorter layout.
    const read = () => {
      setContentHeight(Math.ceil(doc.body.getBoundingClientRect().height));
      // From the copy's top to its last block's bottom at natural size, so
      // the parent can work out the scale that fits half an A4 sheet. The
      // fit zoom is lifted for this one synchronous measure and restored
      // before the frame paints, instead of reading it back computed.
      const copy = doc.querySelector(".copy");
      const last = copy?.lastElementChild;
      if (paper === "a4" && copy && last && onCopyHeight) {
        const parts = Array.from(
          copy.querySelectorAll<HTMLElement>(":scope > *"),
        );
        const saved = parts.map((part) => part.style.getPropertyValue("zoom"));
        parts.forEach((part) => {
          part.style.setProperty("zoom", "1");
        });
        try {
          const tall =
            last.getBoundingClientRect().bottom -
            copy.getBoundingClientRect().top;
          onCopyHeight(tall / MM);
        } finally {
          parts.forEach((part, index) => {
            const previous = saved[index];
            if (previous) part.style.setProperty("zoom", previous);
            else part.style.removeProperty("zoom");
          });
        }
      }
    };
    read();
    frameObserver.current?.disconnect();
    const observer = new view.ResizeObserver(read);
    observer.observe(doc.body);
    frameObserver.current = observer;
    if (!first) {
      const { enter, ease } = motionTiming();
      void play(frame.current, [{ opacity: 0.35 }, { opacity: 1 }], {
        duration: enter,
        easing: ease,
      });
    }
    if (pendingPrint.current) {
      pendingPrint.current = false;
      printFrame();
    }
  };

  useEffect(() => () => frameObserver.current?.disconnect(), []);

  /** Only width changes matter for fit width; height follows the content. */
  useEffect(() => {
    const box = area.current;
    if (!box) return;
    let measured = 0;
    const observer = new ResizeObserver(([entry]) => {
      const width = entry?.contentRect.width ?? 0;
      if (!width || Math.abs(width - measured) < 1) return;
      measured = width;
      onAvailableWidth(width);
    });
    observer.observe(box);
    return () => observer.disconnect();
  }, [onAvailableWidth]);

  /** Remember where the reader is looking across the sheet, for zoom changes. */
  const onScroll = () => {
    const box = area.current;
    if (!box || steering.current || box.scrollWidth <= box.clientWidth) return;
    center.current = (box.scrollLeft + box.clientWidth / 2) / box.scrollWidth;
  };

  /**
   * Keep the same part of the sheet in the middle while a zoom grows or
   * shrinks it, following the size transition frame by frame.
   */
  useLayoutEffect(() => {
    const box = area.current;
    if (!box || scale <= 0) return;
    steering.current = true;
    const until = performance.now() + (animate ? motionTiming().enter + 60 : 0);
    let frameId = 0;
    const steer = () => {
      box.scrollLeft = center.current * box.scrollWidth - box.clientWidth / 2;
      if (performance.now() < until) frameId = requestAnimationFrame(steer);
      else steering.current = false;
    };
    steer();
    return () => {
      cancelAnimationFrame(frameId);
      steering.current = false;
    };
  }, [scale, animate]);

  /** Same timing as every other enter motion; reduced motion zeroes it in CSS. */
  const transition = animate
    ? "width var(--duration-enter) var(--ease-out), height var(--duration-enter) var(--ease-out), transform var(--duration-enter) var(--ease-out)"
    : undefined;

  /** A4 on screen: the original fills the top half; say what prints below it. */
  const halfPx = A4_HALF_MM * MM;
  const showDuplicateHint =
    !sheetSpec && paper === "a4" && contentHeight <= halfPx + 2 * MM;

  return (
    <div
      aria-hidden={offscreen || undefined}
      inert={offscreen || undefined}
      className={cn(
        offscreen &&
          "pointer-events-none fixed top-0 -left-[10000px] w-screen print:static print:w-auto",
      )}
    >
      <div
        ref={area}
        onScroll={onScroll}
        className="docs-paper-area w-full overflow-x-auto overscroll-x-contain px-gutter pt-1 pb-10 print:overflow-visible print:p-0"
      >
        <div
          className="relative mx-auto overflow-hidden bg-paper shadow-paper print:!h-auto print:!w-auto print:shadow-none"
          style={{
            width: sheet.width * scale,
            height: height * scale,
            transition,
          }}
        >
          <div
            className="relative bg-paper print:![transform:none]"
            style={{
              width: sheet.width,
              padding: sheet.padding,
              transform: `scale(${scale})`,
              transformOrigin: "top left",
              transition,
            }}
          >
            <iframe
              ref={frame}
              title={label}
              srcDoc={html}
              onLoad={onLoad}
              sandbox="allow-same-origin allow-modals"
              className="block w-full border-0"
              style={{ height: contentHeight }}
            />
            {showDuplicateHint ? (
              <div
                aria-hidden="true"
                className="absolute grid place-items-center text-[13px] text-paper-hint"
                style={{
                  left: sheet.padding,
                  right: sheet.padding,
                  top: sheet.padding + halfPx,
                  height: sheet.pageContent - halfPx,
                }}
              >
                {documentCopy.paper.duplicateHere}
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
