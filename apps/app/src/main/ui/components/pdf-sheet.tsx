import {
  memo,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import type { OpenPdf } from "@/lib/pdf/pdf-engine";
import type { PdfParts, PdfRegion } from "@/lib/pdf/pdf-file";
import { pictureSize, PX_PER_POINT, type PdfBox } from "@/lib/pdf/pdf-layout";
import { Skeleton } from "@/ui/components/motion";

/** Picture pixels one page may take: 64 MB on a PC, 48 MB on a phone. */
const MOST_PIXELS = { wide: 16_000_000, phone: 12_000_000 };
/** A page waiting just outside the view needs no more than a plain one. */
const MOST_PIXELS_WAITING = 6_000_000;
/** Words are laid once the reader stays on a page, never while pages fly by. */
const WORDS_AFTER_MS = 200;

/**
 * One sheet of paper. It is white from the first frame, takes its picture once
 * it is drawn, and keeps the old picture, scaled, until the next is complete.
 */
export const PdfSheet = memo(function PdfSheet({
  index,
  count,
  box,
  zoom,
  density,
  shown,
  phone,
  document,
  picture,
  focus,
  parts,
  hold,
  onDrawn,
  onGone,
  onFailed,
}: {
  index: number;
  count: number;
  box: PdfBox;
  zoom: number;
  density: number;
  /** In view now, not only next to it. */
  shown: boolean;
  phone: boolean;
  /** Null while the PDF is on its way: the sheet waits blank. */
  document: OpenPdf | null;
  /** A picture drawn moments ago for the same bytes. */
  picture?: HTMLCanvasElement;
  focus?: PdfRegion;
  parts?: PdfParts;
  hold: (index: number, node: HTMLElement | null) => void;
  onDrawn: (index: number, picture: HTMLCanvasElement) => void;
  onGone: (index: number, picture: HTMLCanvasElement) => void;
  onFailed: (document: OpenPdf) => void;
}) {
  const [drawn, setDrawn] = useState(picture !== undefined);
  const pictureRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const shownRef = useRef(shown);
  const [words, setWords] = useState("");
  const [seen, setSeen] = useState(shown);
  if (shown && !seen) setSeen(true);
  const current = useRef<{
    canvas: HTMLCanvasElement;
    document: OpenPdf | null;
  } | null>(null);

  useLayoutEffect(() => {
    shownRef.current = shown;
  }, [shown]);

  useLayoutEffect(() => {
    if (picture && !current.current) {
      current.current = { canvas: picture, document: null };
      pictureRef.current?.replaceChildren(picture);
    }
  }, [picture]);

  const most = Math.min(
    phone ? MOST_PIXELS.phone : MOST_PIXELS.wide,
    shown ? Infinity : MOST_PIXELS_WAITING,
  );
  const { width, height } = pictureSize(box, density, most);

  useEffect(() => {
    if (!document) return;
    const now = current.current;
    // Leaving the view asks for a smaller picture: the sharp one may stay.
    if (
      now?.document === document &&
      (now.canvas.width === width ||
        (now.canvas.width > width && !shownRef.current))
    )
      return;
    const work = document.draw(
      index,
      { width, height },
      () => shownRef.current,
    );
    work.done.then(
      (canvas) => {
        if (!canvas) return;
        const old = current.current?.canvas;
        current.current = { canvas, document };
        pictureRef.current?.replaceChildren(canvas);
        if (old) free(old);
        setDrawn(true);
        onDrawn(index, canvas);
      },
      () => onFailed(document),
    );
    return work.cancel;
  }, [document, index, width, height, onDrawn, onFailed]);

  useEffect(
    () => () => {
      const last = current.current;
      current.current = null;
      if (last) onGone(index, last.canvas);
    },
    [index, onGone],
  );
  useEffect(
    () => (document ? () => document.release(index) : undefined),
    [document, index],
  );

  // A PC selects the words on the paper. A phone pans and pinches it, so there
  // the words are for screen readers only.
  useEffect(() => {
    if (!document || !drawn || !seen) return;
    let wanted = true;
    let cancel: (() => void) | undefined;
    const layer = window.document.createElement("div");
    layer.className = "pdf-text";
    const timer = window.setTimeout(() => {
      const container = textRef.current;
      if (container) {
        const work = document.layText(index, layer);
        cancel = work.cancel;
        void work.done.then((laid) => laid && container.append(layer));
      } else
        document.words(index).then(
          (text) => wanted && setWords(text),
          () => undefined,
        );
    }, WORDS_AFTER_MS);
    return () => {
      wanted = false;
      window.clearTimeout(timer);
      cancel?.();
      layer.remove();
    };
  }, [document, drawn, seen, index, phone]);

  return (
    <div
      ref={(node) => {
        hold(index, node);
        return () => hold(index, null);
      }}
      className="pdf-sheet"
      role="group"
      aria-label={`Page ${index + 1} of ${count}`}
      style={{
        left: box.left,
        top: box.top,
        width: box.width,
        height: box.height,
      }}
    >
      {!drawn && <SheetSkeleton focus={focus} parts={parts} />}
      <div ref={pictureRef} className="pdf-picture" aria-hidden />
      {phone ? (
        <p className="sr-only">{words}</p>
      ) : (
        <div
          ref={textRef}
          style={
            { "--total-scale-factor": zoom * PX_PER_POINT } as CSSProperties
          }
        />
      )}
    </div>
  );
});

/** Gives a picture's memory back at once instead of at the next clean-up. */
export function free(canvas: HTMLCanvasElement) {
  canvas.remove();
  canvas.width = canvas.height = 0;
}

/** Waiting bars for one sheet, or for each part or copy a sheet holds. */
function SheetSkeleton({
  focus,
  parts,
}: {
  focus?: PdfRegion;
  parts?: PdfParts;
}) {
  const across =
    parts?.across ?? (focus ? Math.max(1, Math.round(1 / focus.width)) : 1);
  return (
    <div
      className="pdf-sheet-skeleton"
      style={{ gridTemplateColumns: `repeat(${across}, minmax(0, 1fr))` }}
      aria-hidden
    >
      {Array.from({ length: across * (parts?.down ?? 1) }, (_, copy) => (
        <div key={copy} className="pdf-sheet-skeleton-copy">
          <Skeleton className="h-[5%] w-1/2 self-center" />
          <Skeleton className="h-[2.5%] w-3/4 self-center" />
          <div className="pdf-sheet-skeleton-pair">
            <Skeleton className="h-full w-2/5" />
            <Skeleton className="h-full w-1/4" />
          </div>
          <Skeleton className="w-full flex-1" />
          <div className="pdf-sheet-skeleton-pair">
            <Skeleton className="h-full w-1/3" />
            <Skeleton className="h-full w-1/5" />
          </div>
        </div>
      ))}
    </div>
  );
}
