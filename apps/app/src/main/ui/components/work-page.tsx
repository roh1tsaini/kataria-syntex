import { BackButton, ViewSizeButton } from "@/ui/components/icon-button";
import { useShellBackAction } from "@/ui/components/shell-back";
import { useAddedRowMotion } from "@/ui/hooks/use-added-row-motion";
import { useFormFactor, useWideLayout } from "@/ui/hooks/use-form-factor";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react";

import { useFocusInvalid } from "@/ui/hooks/use-focus-invalid";
import { nearestScrollContainer } from "@/ui/lib/scroll-container";
import {
  useWorkPresentation,
  type WorkPageWidth,
} from "@/ui/lib/work-layer-context";
import { morphViewSize } from "@/ui/lib/view-size-morph";
import { useLayerHeading } from "@/ui/lib/layer-heading";
import { WorkWindow } from "@/ui/components/work-window";
import { WorkPageActions } from "@/ui/components/work-page-actions";
import type { TitleNumber } from "@/ui/components/heading-text";
import { PageHeader } from "@/ui/components/page-header";
import { PageLayout } from "@/ui/components/page-layout";
import {
  useWorkPageRef,
  WorkPageElementRefContext,
} from "@/ui/lib/overlay-registry";
import "./record-view.css";
import "./shell.css";

function assignRef(
  ref: Ref<HTMLHeadingElement>,
  value: HTMLHeadingElement | null,
) {
  if (typeof ref === "function") ref(value);
  else if (ref) ref.current = value;
}

type WorkPageProps = {
  id: string;
  title: string;
  /** The number after the title. Only a full page can change it. */
  number?: TitleNumber;
  /** The record's own name, where the title does not hold it: the work tab and
   *  a screen reader say it, and `RecordName` shows it. */
  name?: string;
  description?: string;
  width?: WorkPageWidth;
  onBack: () => void;
  backDisabled?: boolean;
  /** Page-level button controls only, not explanatory text. */
  actions?: ReactNode;
  actionsClassName?: string;
  /** Delete, Block: apart from the other actions, and never beside them. */
  danger?: ReactNode;
  children: ReactNode;
  /** Forwarded to the heading element; used by parents to restore focus. */
  headingRef?: Ref<HTMLHeadingElement>;
  /** A saved record to read. On a PC its window can be expanded to a full page
   *  and collapsed again; forms, settings and errors leave this out. */
  view?: boolean;
  /** `paper` is a record shown as its PDF: a whole page whose content fills the
   *  work area and scrolls by itself (`pdf-page.css`). */
  frame?: WorkFrame;
};

export type WorkFrame = "paper";

/** The size a record view has now, and how to change it. */
export type ViewSize = {
  toggle: () => void;
  /** It has just changed size, so it is already on screen. */
  changed: boolean;
};

/**
 * One task opened from a page: a record, a form, a small list of settings.
 *
 * On a PC a short task (`width` of `form` or `compact`, the default) is a
 * window over the page it came from, and entry work with a table (`standard`
 * or `wide`) takes the whole page. A phone always uses the whole screen.
 *
 * - Render it as a layer of `WorkLayerStack`, which keeps the page underneath
 *   mounted and in view.
 * - `id` becomes `data-work-page` for tests and styling hooks.
 * - Keep the Back action single: never also render a close button.
 * - Wire `onBack` to pop one layer of the page's task stack; while a save
 *   is pending or uncertain, disable it with `backDisabled` and hold
 *   `usePendingSaveGuard` so browser/Android Back, sidebar, tabs and the
 *   company switcher cannot discard the save.
 */
export function WorkPage({ view = false, ...props }: WorkPageProps) {
  const wide = useWideLayout();
  const [expanded, setExpanded] = useState(false);
  const [changed, setChanged] = useState(false);
  const presentation = useWorkPresentation(props.width ?? "compact", expanded);
  const size: ViewSize | undefined =
    view && wide
      ? {
          changed,
          toggle: () =>
            morphViewSize(() => {
              setChanged(true);
              setExpanded((current) => !current);
            }),
        }
      : undefined;
  const { frame: _frame, ...windowProps } = props;
  return presentation === "window" ? (
    <WorkWindow {...windowProps} size={size} />
  ) : (
    <FullWorkPage
      {...props}
      width={size ? "standard" : props.width}
      size={size}
    />
  );
}

function FullWorkPage({
  id,
  title,
  number,
  name,
  description,
  width = "compact",
  onBack,
  backDisabled,
  actions,
  actionsClassName,
  danger,
  children,
  headingRef,
  size,
  frame,
}: Omit<WorkPageProps, "view"> & { size?: ViewSize }) {
  const phone = useFormFactor();
  const place = useLayerHeading(title, name ?? title);
  const wide = useWideLayout();
  useShellBackAction({ onBack, disabled: backDisabled, label: "Back" });
  const localRef = useRef<HTMLHeadingElement | null>(null);
  const rowMotionRef = useAddedRowMotion<HTMLDivElement>();
  const focusInvalid = useFocusInvalid();

  const mergedRef = useCallback(
    (element: HTMLHeadingElement | null) => {
      localRef.current = element;
      if (headingRef) assignRef(headingRef, element);
    },
    [headingRef],
  );

  // Registered once for the shell's open-work-page checks, avoiding DOM
  // queries per tap.
  const registerPage = useWorkPageRef();
  const elementRef = useRef<HTMLElement | null>(null);
  const pageRef = useCallback(
    (element: HTMLDivElement | null) => {
      rowMotionRef.current = element;
      elementRef.current = element;
      registerPage(element);
    },
    [registerPage, rowMotionRef],
  );

  const sizeRef = useRef<HTMLButtonElement>(null);
  // A fresh page starts at its heading, like every route in the shell, unless
  // the form already put the caret in the field the work starts at.
  useEffect(() => {
    const page = localRef.current?.closest("[data-work-page]");
    if (page?.contains(document.activeElement)) return;
    nearestScrollContainer(localRef.current)?.scrollTo({
      top: 0,
      behavior: "instant",
    });
    // One that was a window a moment ago keeps the focus on the same button.
    (sizeRef.current ?? localRef.current)?.focus({ preventScroll: true });
  }, []);

  const renderedActions = actions ? (
    <WorkPageActions
      className={actionsClassName}
      placement={wide ? "header" : "footer"}
    >
      {actions}
    </WorkPageActions>
  ) : null;

  return (
    <WorkPageElementRefContext.Provider value={elementRef}>
      <PageLayout
        ref={pageRef}
        width={width}
        className="work-page"
        data-work-page={id}
        data-view-size={size ? "page" : undefined}
        data-work-frame={frame}
        onSubmitCapture={focusInvalid}
      >
        <div
          className="work-page-heading"
          data-work-page-actions={
            wide && (renderedActions || size) ? "true" : undefined
          }
        >
          {!phone && (
            // `settings-back-wide` also hides this row by CSS below 768px: while
            // a save is pending the JS form factor stays frozen, so a resize to
            // phone would otherwise show this wide Back beside the shell's.
            <div className="work-page-topline settings-back-wide">
              <BackButton
                label="Back"
                className="work-page-back"
                onClick={onBack}
                disabled={backDisabled}
              />
            </div>
          )}
          <PageHeader
            title={title}
            number={number}
            name={name}
            place={place}
            description={description}
            titleRef={mergedRef}
            action={
              wide && (renderedActions || size) ? (
                <>
                  {renderedActions}
                  {size && (
                    <ViewSizeButton
                      ref={sizeRef}
                      expanded
                      onClick={size.toggle}
                    />
                  )}
                </>
              ) : undefined
            }
          />
        </div>
        <div className="work-page-body">
          {children}
          {danger && <div className="record-danger-page">{danger}</div>}
          {!wide && renderedActions}
        </div>
      </PageLayout>
    </WorkPageElementRefContext.Provider>
  );
}
