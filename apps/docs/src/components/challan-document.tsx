"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Printer, SlidersHorizontal } from "lucide-react";
import { fmtDay } from "@kataria-syntex/shared/format";
import {
  isSharedDeliveryChallan,
  type SharedChallan,
} from "@kataria-syntex/shared/shared-documents";
import { ChallanDetails } from "@/components/challan-details";
import { CopyButton } from "@/components/document/copy-button";
import {
  useCopyLink,
  useScrolledPast,
  useWideLayout,
} from "@/components/document/hooks";
import { enter, motionTiming } from "@/components/document/motion";
import { OptionGroup, OptionsSheet } from "@/components/document/options-sheet";
import {
  PaperPreview,
  type PaperHandle,
} from "@/components/document/paper-preview";
import { ZoomControl } from "@/components/document/zoom-control";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { copy as siteCopy } from "@/content/copy";
import { documentCopy as text } from "@/content/document-copy";
import {
  a4FitScale,
  DELIVERY_SHEET,
  sharedChallanHtml,
  type PaperSize,
} from "@/lib/challan-html";
import {
  fitScale,
  readPaperPreference,
  writePaperPreference,
  type Zoom,
} from "@/lib/document-view";

type Rows = "summary" | "perBatch";
type PhoneView = "details" | "printed";

const rowOptions: { id: Rows; label: string }[] = [
  { id: "summary", label: siteCopy.viewer.summary },
  { id: "perBatch", label: siteCopy.viewer.perBatch },
];

const paperOptions: { id: PaperSize; label: string }[] = [
  { id: "a5", label: text.paper.a5 },
  { id: "a4", label: text.paper.a4 },
];

const viewOptions: { id: PhoneView; label: string }[] = [
  { id: "details", label: siteCopy.viewer.details },
  { id: "printed", label: siteCopy.viewer.printed },
];

/** Widest column the fitted sheet may fill: the page container less its gutters. */
function columnWidth(): number {
  const root = getComputedStyle(document.documentElement);
  const page = Number.parseFloat(root.getPropertyValue("--container-page"));
  const gutter = Number.parseFloat(root.getPropertyValue("--gutter"));
  return (page || 880) - 2 * (Number.isFinite(gutter) ? gutter : 24);
}

/**
 * The challan page. Wide shows the title with Copy link and Print, a sticky
 * document toolbar (rows, paper size, zoom) and the paper; the phone shows a
 * title, a sticky Details / Printed copy switch with Document options, and a
 * sticky action bar.
 *
 * The paper renders in a sandboxed frame from the shared print layout, so a
 * link holder sees what staff print. The frame stays mounted in every state,
 * so Print always prints the chosen paper size and never the site around it.
 */
export function ChallanDocument({ challan }: { challan: SharedChallan }) {
  const [rows, setRows] = useState<Rows>("summary");
  const [paper, setPaper] = useState<PaperSize>(readPaperPreference);
  const [zoom, setZoom] = useState<Zoom>("fit");
  const [available, setAvailable] = useState(0);
  const [animate, setAnimate] = useState(false);
  const [phoneView, setPhoneView] = useState<PhoneView>("details");
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [printBlocked, setPrintBlocked] = useState(false);
  const wide = useWideLayout();
  const { state: copyState, copyLink } = useCopyLink();
  const { target: titleRow, past: toolbarStuck } =
    useScrolledPast<HTMLDivElement>();
  const paperHandle = useRef<PaperHandle>(null);
  const animateTimer = useRef(0);
  const detailsPanel = useRef<HTMLDivElement>(null);
  const printedPanel = useRef<HTMLDivElement>(null);
  const stuckActions = useRef<HTMLDivElement>(null);
  const firstView = useRef(true);

  const isDelivery = isSharedDeliveryChallan(challan);
  const sheetSpec = isDelivery ? DELIVERY_SHEET : undefined;
  const [a4Scale, setA4Scale] = useState(1);
  const html = sharedChallanHtml(
    challan,
    rows === "perBatch",
    paper,
    paper === "a4" ? a4Scale : 1,
  );
  /** A4: draw a long copy slightly smaller so both copies share one sheet. */
  const onCopyHeight = useCallback((naturalMm: number) => {
    const next = a4FitScale(naturalMm);
    setA4Scale((current) => (Math.abs(current - next) < 0.01 ? current : next));
  }, []);
  const fit =
    available > 0
      ? fitScale(paper, Math.min(available, columnWidth()), sheetSpec)
      : 0;
  const scale = zoom === "fit" ? fit : zoom;

  /** Size changes the viewer asked for glide; window resizes follow at once. */
  const glide = useCallback(() => {
    setAnimate(true);
    window.clearTimeout(animateTimer.current);
    animateTimer.current = window.setTimeout(
      () => setAnimate(false),
      motionTiming().enter + 120,
    );
  }, []);
  useEffect(() => () => window.clearTimeout(animateTimer.current), []);

  const chooseRows = (next: Rows) => {
    glide();
    setRows(next);
  };
  const choosePaper = (next: PaperSize) => {
    glide();
    setPaper(next);
    writePaperPreference(next);
  };
  const chooseZoom = (next: Zoom) => {
    glide();
    setZoom(next);
  };

  /** Switching Details and Printed copy fades the arriving panel up. */
  useLayoutEffect(() => {
    if (firstView.current) {
      firstView.current = false;
      return;
    }
    void enter(
      phoneView === "details" ? detailsPanel.current : printedPanel.current,
    );
  }, [phoneView]);

  /** Compact Copy link and Print join the toolbar once the title scrolls away. */
  useLayoutEffect(() => {
    if (toolbarStuck) void enter(stuckActions.current, 0);
  }, [toolbarStuck]);

  const print = () => {
    setPrintBlocked(false);
    paperHandle.current?.print();
  };
  const onPrintBlocked = useCallback(() => setPrintBlocked(true), []);

  const notice = printBlocked
    ? siteCopy.viewer.printBlocked
    : copyState === "failed"
      ? siteCopy.viewer.copyFailed
      : null;
  const paperNote = isDelivery
    ? siteCopy.viewer.deliveryPrintNote
    : paper === "a4"
      ? text.paper.a4Note
      : text.paper.a5Note;
  const meta = isDelivery
    ? `${siteCopy.viewer.meta} ${challan.party.printName && challan.party.name ? challan.party.name : "—"} · ${fmtDay(challan.date)}${challan.financialYear ? ` · ${challan.financialYear}` : ""}`
    : `${siteCopy.viewer.meta} ${challan.workerName} · ${fmtDay(challan.date)}`;
  const heading = `${siteCopy.viewer.title} ${challan.number}`;

  /** Details hides the paper off screen: it stays laid out so printing works. */
  const paperOffscreen = !wide && phoneView === "details";

  return (
    <div>
      {/* Wide: title row with the two actions. */}
      <div className="hidden md:block print:hidden">
        <div
          ref={titleRow}
          className="mx-auto flex w-full max-w-page flex-wrap items-center justify-between gap-x-6 gap-y-3 px-gutter pt-8"
        >
          <div className="min-w-0">
            <h1 className="text-page font-semibold tracking-tight">
              {heading}
            </h1>
            <p className="mt-1 text-meta text-ink-soft tnum">{meta}</p>
          </div>
          <div className="flex items-center gap-2">
            <CopyButton state={copyState} onCopy={() => void copyLink()} />
            <Button onClick={print}>
              <Printer aria-hidden="true" />
              {siteCopy.viewer.print}
            </Button>
          </div>
        </div>
        {notice ? (
          <p
            role="status"
            className="mx-auto mt-2 w-full max-w-page px-gutter text-meta text-ink-soft"
          >
            {notice}
          </p>
        ) : null}
      </div>

      {/* Wide toolbar: a direct child of the document, so it stays stuck under
          the header for the whole length of the paper. */}
      <div className="sticky top-[calc(var(--header-h)+var(--safe-top)+10px)] z-20 mx-auto mt-5 hidden w-full max-w-page px-gutter md:block print:hidden">
        <div
          role="group"
          aria-label={text.options.title}
          className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-panel border border-line bg-surface/90 p-1.5 shadow-control backdrop-blur-md"
        >
          {!isDelivery ? (
            <>
              <Segmented
                size="sm"
                label={siteCopy.viewer.rowsLabel}
                value={rows}
                options={rowOptions}
                onChange={chooseRows}
                className="w-auto"
              />
              <span aria-hidden="true" className="h-5 w-px bg-line" />
              <Segmented
                size="sm"
                label={text.paper.label}
                value={paper}
                options={paperOptions}
                onChange={choosePaper}
                className="w-auto"
              />
            </>
          ) : (
            <span className="px-2 text-meta text-ink-soft">
              {challan.title}
            </span>
          )}
          <span className="flex-1" />
          <ZoomControl
            placement="toolbar"
            scale={scale}
            zoom={zoom}
            onZoom={chooseZoom}
          />
          <div
            ref={stuckActions}
            className={toolbarStuck ? "flex items-center gap-1" : "hidden"}
          >
            <span aria-hidden="true" className="mx-1 h-5 w-px bg-line" />
            <CopyButton
              state={copyState}
              onCopy={() => void copyLink()}
              variant="ghost"
              iconOnly
            />
            <Button
              size="icon"
              aria-label={siteCopy.viewer.print}
              title={siteCopy.viewer.print}
              onClick={print}
            >
              <Printer aria-hidden="true" />
            </Button>
          </div>
        </div>
      </div>

      {/* Phone: title, then the sticky view switch with Document options. */}
      <div className="px-gutter pt-5 md:hidden print:hidden">
        <h1 className="text-title font-semibold">{heading}</h1>
        <p className="mt-1 text-meta text-ink-soft tnum">{meta}</p>
      </div>
      <div className="sticky top-[calc(var(--header-h)+var(--safe-top))] z-20 mt-3 flex items-center gap-2 bg-bg/85 px-gutter py-2 backdrop-blur-md md:hidden print:hidden">
        <Segmented
          label={siteCopy.viewer.viewsLabel}
          value={phoneView}
          options={viewOptions}
          onChange={setPhoneView}
          className="flex-1"
        />
        <Button
          variant="secondary"
          size="icon"
          aria-label={text.options.open}
          aria-haspopup="dialog"
          aria-expanded={optionsOpen}
          onClick={() => setOptionsOpen(true)}
        >
          <SlidersHorizontal aria-hidden="true" />
        </Button>
      </div>
      {!wide && phoneView === "details" ? (
        <div ref={detailsPanel} className="mt-3 px-gutter print:hidden">
          <ChallanDetails challan={challan} />
        </div>
      ) : null}

      {/* The sheet, shared by both layouts so one frame serves screen and print. */}
      <div
        ref={printedPanel}
        className={paperOffscreen ? undefined : "mt-3 md:mt-5"}
      >
        <PaperPreview
          ref={paperHandle}
          html={html}
          paper={paper}
          sheetSpec={sheetSpec}
          scale={scale}
          animate={animate}
          offscreen={paperOffscreen}
          label={siteCopy.viewer.paperLabel}
          onAvailableWidth={setAvailable}
          onPrintBlocked={onPrintBlocked}
          onCopyHeight={onCopyHeight}
        />
        {paperOffscreen ? null : (
          <p className="mx-auto max-w-page px-gutter text-center text-caption text-ink-faint md:pb-12 print:hidden">
            {paperNote}
          </p>
        )}
      </div>

      {/* Phone action bar: sticky, safe-area aware, with the page ending above it. */}
      <div className="sticky bottom-0 z-20 mt-6 border-t border-line bg-surface/90 px-gutter pt-3 pb-[calc(12px+var(--safe-bottom))] backdrop-blur-md md:hidden print:hidden">
        {notice ? (
          <p role="status" className="pb-3 text-meta text-ink-soft">
            {notice}
          </p>
        ) : null}
        <div className="flex gap-2">
          <CopyButton
            state={copyState}
            onCopy={() => void copyLink()}
            className="flex-1"
          />
          <Button
            onClick={print}
            aria-label={siteCopy.viewer.print}
            className="flex-[1.4]"
          >
            <Printer aria-hidden="true" />
            <span>
              {text.actions.printShort}
              <span className="max-[359px]:hidden">
                {text.actions.printRest}
              </span>
            </span>
          </Button>
        </div>
      </div>

      {/* A phone surface: widening the window closes it, and its close resets the choice. */}
      <OptionsSheet
        open={optionsOpen && !wide}
        onClose={() => setOptionsOpen(false)}
      >
        {!isDelivery ? (
          <>
            <OptionGroup id="option-rows" label={text.rows.label}>
              <Segmented
                label={siteCopy.viewer.rowsLabel}
                value={rows}
                options={rowOptions}
                onChange={chooseRows}
              />
            </OptionGroup>
            <OptionGroup
              id="option-paper"
              label={text.paper.label}
              note={paperNote}
            >
              <Segmented
                label={text.paper.label}
                value={paper}
                options={paperOptions}
                onChange={choosePaper}
              />
            </OptionGroup>
          </>
        ) : null}
        <OptionGroup
          id="option-zoom"
          label={text.zoom.label}
          note={
            phoneView === "printed"
              ? text.zoom.phoneHint
              : text.zoom.printedOnly
          }
        >
          <ZoomControl
            placement="sheet"
            scale={scale}
            zoom={zoom}
            onZoom={chooseZoom}
          />
        </OptionGroup>
      </OptionsSheet>
    </div>
  );
}
