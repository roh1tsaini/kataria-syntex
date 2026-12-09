"use client";

import {
  Component,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { RotateCcw } from "lucide-react";
import {
  SHARED_LINK_CODE_PATTERN,
  type SharedChallan,
} from "@kataria-syntex/shared/shared-documents";
import { ChallanDocument } from "@/components/challan-document";
import { ChallanSkeleton } from "@/components/challan-skeleton";
import { StatePanel } from "@/components/state-panel";
import { Button } from "@/components/ui/button";
import { copy as text } from "@/content/copy";
import { fetchChallan } from "@/lib/fetch-challan";

type View =
  | { name: "landing" }
  | { name: "loading" }
  | { name: "ready"; challan: SharedChallan }
  | { name: "unavailable" }
  | { name: "failed"; code: string };

type Fragment =
  { kind: "empty" } | { kind: "invalid" } | { kind: "code"; code: string };

/** The code sits after `#`, so the browser never sends it to the server. */
function readFragment(): Fragment {
  const code = window.location.hash.slice(1);
  if (!code) return { kind: "empty" };
  return SHARED_LINK_CODE_PATTERN.test(code)
    ? { kind: "code", code }
    : { kind: "invalid" };
}

type TransitionDocument = Document & {
  startViewTransition?: (update: () => void) => {
    ready: Promise<void>;
    finished: Promise<void>;
  };
};

/**
 * Swaps the visible state. Where the browser supports view transitions the
 * old state fades out while the new one rises in (globals.css `docs-stage`);
 * elsewhere the new state runs the `docs-enter` animation. Reduced motion and
 * a hidden tab swap at once.
 */
function useStateSwap(setView: (next: View) => void) {
  return useCallback(
    (next: View) => {
      const doc = document as TransitionDocument;
      const still =
        window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
        document.visibilityState !== "visible";
      if (still || typeof doc.startViewTransition !== "function") {
        setView(next);
        return;
      }
      const transition = doc.startViewTransition(() =>
        flushSync(() => setView(next)),
      );
      // A newer swap skips this one; the state still lands, so the skipped
      // animation is not an error.
      transition.ready.catch(() => undefined);
      transition.finished.catch(() => undefined);
    },
    [setView],
  );
}

/**
 * A document that throws while rendering shows the load-failed panel with its
 * Try again reload, instead of blanking the page. A new challan (the parent
 * keys this boundary by challan number and date) starts clean.
 */
class ChallanBoundary extends Component<
  { onRetry: () => void; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  render(): ReactNode {
    if (this.state.failed) {
      return (
        <StatePanel heading={text.failed.heading} body={text.failed.body}>
          <Button
            variant="secondary"
            onClick={() => {
              this.setState({ failed: false });
              this.props.onRetry();
            }}
          >
            <RotateCcw aria-hidden="true" />
            {text.failed.action}
          </Button>
        </StatePanel>
      );
    }
    return this.props.children;
  }
}

/**
 * Reads the link fragment, asks the Worker for that one challan and renders
 * the matching state. The fragment stays in the address bar so a refresh
 * opens the same document.
 */
export function ChallanViewer() {
  const [view, setView] = useState<View>({ name: "landing" });
  const swap = useStateSwap(setView);
  // Only the newest request may change the view: a quick second link or a
  // retry must not be overwritten by an older, slower answer.
  const request = useRef(0);

  const load = useCallback(
    async (code: string) => {
      const id = ++request.current;
      swap({ name: "loading" });
      try {
        const result = await fetchChallan(code);
        if (id !== request.current) return;
        swap(
          result.status === "ready"
            ? { name: "ready", challan: result.challan }
            : { name: "unavailable" },
        );
      } catch {
        if (id !== request.current) return;
        swap({ name: "failed", code });
      }
    },
    [swap],
  );

  useEffect(() => {
    const open = () => {
      const fragment = readFragment();
      if (fragment.kind === "code") {
        void load(fragment.code);
        return;
      }
      request.current += 1;
      swap(
        fragment.kind === "empty"
          ? { name: "landing" }
          : { name: "unavailable" },
      );
    };
    open();
    window.addEventListener("hashchange", open);
    return () => window.removeEventListener("hashchange", open);
  }, [load, swap]);

  return (
    <>
      <p role="status" className="sr-only">
        {view.name === "loading" ? text.loading.status : null}
        {view.name === "ready" ? text.viewer.ready : null}
        {view.name === "unavailable" ? text.unavailable.status : null}
        {view.name === "failed" ? text.failed.status : null}
      </p>

      {/* The key restarts the enter animation whenever the state changes. */}
      <div className="docs-stage">
        <div key={view.name} className="docs-enter">
          {view.name === "landing" ? (
            <StatePanel
              heading={text.landing.heading}
              body={text.landing.body}
            />
          ) : null}

          {view.name === "loading" ? <ChallanSkeleton /> : null}

          {view.name === "ready" ? (
            <ChallanBoundary
              key={`${view.challan.number}-${view.challan.date}`}
              onRetry={() => {
                const fragment = readFragment();
                if (fragment.kind === "code") void load(fragment.code);
              }}
            >
              <ChallanDocument challan={view.challan} />
            </ChallanBoundary>
          ) : null}

          {view.name === "unavailable" ? (
            <StatePanel
              heading={text.unavailable.heading}
              body={text.unavailable.body}
            />
          ) : null}

          {view.name === "failed" ? (
            <StatePanel heading={text.failed.heading} body={text.failed.body}>
              <Button variant="secondary" onClick={() => void load(view.code)}>
                <RotateCcw aria-hidden="true" />
                {text.failed.action}
              </Button>
            </StatePanel>
          ) : null}
        </div>
      </div>
    </>
  );
}
