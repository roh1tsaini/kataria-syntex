import { BackButton } from "@/ui/components/icon-button";
import { useShellBackAction } from "@/ui/components/shell-back";
import { useAddedRowMotion } from "@/ui/hooks/use-added-row-motion";
import { useFormFactor, useWideLayout } from "@/ui/hooks/use-form-factor";
import {
  useCallback,
  useEffect,
  useRef,
  type ReactNode,
  type Ref,
} from "react";

import { useFocusInvalid } from "@/ui/hooks/use-focus-invalid";
import { nearestScrollContainer } from "@/ui/lib/scroll-container";
import {
  useWorkPresentation,
  type WorkPageWidth,
} from "@/ui/lib/work-layer-context";
import { useLayerHeading } from "@/ui/lib/heading-path";
import { WorkWindow } from "@/ui/components/work-window";
import { WorkPageActions } from "@/ui/components/work-page-actions";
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
  /** The level between the page and this layer, when the address has none. */
  within?: string;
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
export function WorkPage(props: WorkPageProps) {
  const presentation = useWorkPresentation(props.width ?? "compact");
  return presentation === "window" ? (
    <WorkWindow {...props} />
  ) : (
    <FullWorkPage {...props} />
  );
}

function FullWorkPage({
  id,
  title,
  within,
  description,
  width = "compact",
  onBack,
  backDisabled,
  actions,
  actionsClassName,
  danger,
  children,
  headingRef,
}: WorkPageProps) {
  const phone = useFormFactor();
  const path = useLayerHeading(title, within);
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

  // A fresh page starts at its heading, like every route in the shell, unless
  // the form already put the caret in the field the work starts at.
  useEffect(() => {
    const page = localRef.current?.closest("[data-work-page]");
    if (page?.contains(document.activeElement)) return;
    nearestScrollContainer(localRef.current)?.scrollTo({
      top: 0,
      behavior: "instant",
    });
    localRef.current?.focus({ preventScroll: true });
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
        onSubmitCapture={focusInvalid}
      >
        <div
          className="work-page-heading"
          data-work-page-actions={wide && renderedActions ? "true" : undefined}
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
            path={path}
            description={description}
            titleRef={mergedRef}
            action={wide ? renderedActions : undefined}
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
