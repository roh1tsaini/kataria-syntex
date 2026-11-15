import {
  useCallback,
  useEffect,
  useRef,
  type ReactNode,
  type Ref,
} from "react";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/ui/components/ui/button";
import { PageHeader } from "@/ui/components/page-header";
import { PageLayout } from "@/ui/components/page-layout";
import { cn } from "@/ui/lib/cn";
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

/**
 * A dedicated work page inside the shared shell (phone and wide). It is a
 * normal page, not a dialog: no portal, no scrim, no focus trap. A clearly
 * named Back action returns through the task; the page heading uses
 * `PageHeader`, focus starts on it, and the actions sit at the end of the
 * content.
 *
 * Reusable contract for pages migrated in later batches (job work, masters,
 * staff, details):
 *
 * - Render instead of the parent register's visible content; keep the
 *   register mounted and hidden (see `raw-material.tsx` for the pattern) or
 *   navigate to the page's route.
 * - `id` becomes `data-work-page` for tests and styling hooks.
 * - Pass `width="compact"` (default) for focused forms and
 *   `width="standard"` for comparison-heavy pages.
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
  backLabel = "Back",
  backDisabled,
  children,
  actions,
  headingRef,
  className,
}: {
  id: string;
  title: string;
  description?: string;
  width?: "compact" | "standard";
  onBack: () => void;
  backLabel?: string;
  backDisabled?: boolean;
  children: ReactNode;
  /** Optional right-side content beside the heading. Rare; keep forms free of header actions. */
  actions?: ReactNode;
  /** Forwarded to the heading element; used by parents to restore focus. */
  headingRef?: Ref<HTMLHeadingElement>;
  className?: string;
}) {
  const localRef = useRef<HTMLHeadingElement | null>(null);

  const mergedRef = useCallback(
    (element: HTMLHeadingElement | null) => {
      localRef.current = element;
      if (headingRef) assignRef(headingRef, element);
    },
    [headingRef],
  );

  // A fresh page starts at its heading, like every route in the shell.
  useEffect(() => {
    nearestScrollContainer(localRef.current)?.scrollTo({
      top: 0,
      behavior: "instant",
    });
    localRef.current?.focus({ preventScroll: true });
  }, []);

  return (
    <PageLayout
      width={width}
      className={cn("work-page", className)}
      data-work-page={id}
    >
      <div className="work-page-topline">
        <Button
          variant="ghost"
          className="work-page-back"
          onClick={onBack}
          disabled={backDisabled}
        >
          <ArrowLeft aria-hidden />
          {backLabel}
        </Button>
      </div>
      <PageHeader
        title={title}
        description={description}
        titleRef={mergedRef}
        action={actions}
      />
      <div className="work-page-body">{children}</div>
    </PageLayout>
  );
}
