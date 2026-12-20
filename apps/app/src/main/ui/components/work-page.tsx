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

import { INVALID_CONTROL } from "@/ui/components/ui/row-sheet";
import { PageHeader } from "@/ui/components/page-header";
import { PageLayout } from "@/ui/components/page-layout";
import {
  useWorkPageRef,
  WorkPageElementRefContext,
} from "@/ui/lib/overlay-registry";
import { cn } from "@/ui/lib/utils";
import "./shell.css";

/** The shell's scroll container for the current presentation. */
export function nearestScrollContainer(
  node: Element | null,
): HTMLElement | null {
  return node?.closest<HTMLElement>(".shell-tab-pane, .shell-scroll") ?? null;
}

function assignRef(
  ref: Ref<HTMLHeadingElement>,
  value: HTMLHeadingElement | null,
) {
  if (typeof ref === "function") ref(value);
  else if (ref) ref.current = value;
}

/** Shared action group, placed by WorkPage without rendering two button sets. */
export function WorkPageActions({
  children,
  className,
  placement = "footer",
}: {
  children: ReactNode;
  className?: string;
  placement?: "header" | "footer";
}) {
  return (
    <div
      className={cn("work-page-actions", className)}
      data-slot="work-page-actions"
      data-placement={placement}
    >
      {children}
    </div>
  );
}

/**
 * A dedicated work page inside the shared shell (phone and wide). It is a
 * normal page, not a dialog: no portal, no scrim, no focus trap. A clearly
 * named Back action returns through the task; the page heading uses
 * `PageHeader`, focus starts on it, and actions sit beside the heading on wide
 * or at the end of the content on phone.
 *
 * Reusable contract for pages migrated in later batches (job work, masters,
 * staff, details):
 *
 * - Render instead of the parent register's visible content; keep the
 *   register mounted and hidden beneath it, or navigate to the page's
 *   route.
 * - `id` becomes `data-work-page` for tests and styling hooks.
 * - Pass `width="form"` for entry forms (one left-aligned column on wide),
 *   `width="compact"` (default) for focused details,
 *   `width="standard"` for comparison-heavy pages and
 *   `width="wide"` for dense multi-column entry tables.
 * - Keep the Back action single: never also render a header close button.
 * - Wire `onBack` to pop one layer of the page's task stack; while a save
 *   is pending or uncertain, disable it with `backDisabled` and hold
 *   `usePendingSaveGuard` so browser/Android Back, sidebar, tabs and the
 *   company switcher cannot discard the save.
 */
export function WorkPage({
  id,
  title,
  description,
  width = "compact",
  onBack,
  backDisabled,
  actions,
  actionsClassName,
  children,
  headingRef,
}: {
  id: string;
  title: string;
  description?: string;
  width?: "form" | "compact" | "standard" | "wide";
  onBack: () => void;
  backDisabled?: boolean;
  /** Page-level button controls only, not explanatory text. */
  actions?: ReactNode;
  actionsClassName?: string;
  children: ReactNode;
  /** Forwarded to the heading element; used by parents to restore focus. */
  headingRef?: Ref<HTMLHeadingElement>;
}) {
  const phone = useFormFactor();
  const wide = useWideLayout();
  useShellBackAction({ onBack, disabled: backDisabled, label: "Back" });
  const localRef = useRef<HTMLHeadingElement | null>(null);
  const rowMotionRef = useAddedRowMotion<HTMLDivElement>();
  const validationFrame = useRef<number | null>(null);

  const mergedRef = useCallback(
    (element: HTMLHeadingElement | null) => {
      localRef.current = element;
      if (headingRef) assignRef(headingRef, element);
    },
    [headingRef],
  );

  // The page itself is registered once for the shell's "is a page open?"
  // checks, which used to query and measure every work page on each tap.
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

  // A fresh page starts at its heading, like every route in the shell.
  useEffect(() => {
    nearestScrollContainer(localRef.current)?.scrollTo({
      top: 0,
      behavior: "instant",
    });
    localRef.current?.focus({ preventScroll: true });
    return () => {
      if (validationFrame.current !== null)
        cancelAnimationFrame(validationFrame.current);
    };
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
        onSubmitCapture={(event) => {
          const form = event.target;
          // Portal forms have their own validation and focus owner.
          if (
            !(form instanceof HTMLFormElement) ||
            !event.currentTarget.contains(form)
          )
            return;
          if (validationFrame.current !== null)
            cancelAnimationFrame(validationFrame.current);
          // Custom validation commits its inline errors after the submit handler.
          validationFrame.current = requestAnimationFrame(() => {
            validationFrame.current = null;
            const invalid = Array.from(
              form.querySelectorAll<HTMLElement>(INVALID_CONTROL),
            ).find(
              (field) =>
                field.getClientRects().length &&
                !field.matches(":disabled, [aria-disabled=true]"),
            );
            invalid?.focus({ preventScroll: true });
            invalid?.scrollIntoView({
              block: "center",
              inline: "nearest",
              behavior: "instant",
            });
          });
        }}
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
            description={description}
            titleRef={mergedRef}
            action={wide ? renderedActions : undefined}
          />
        </div>
        <div className="work-page-body">
          {children}
          {!wide && renderedActions}
        </div>
      </PageLayout>
    </WorkPageElementRefContext.Provider>
  );
}
