import * as React from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { TriangleAlert } from "lucide-react";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/ui/components/ui/empty";
import { Button } from "@/ui/components/ui/button";
import "./error-boundary.css";

type Props = { children: React.ReactNode; resetOn?: string };
type State = { error: Error | null };

export class ErrorBoundary extends React.Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: unknown): State {
    return {
      error: error instanceof Error ? error : new Error(String(error)),
    };
  }

  componentDidCatch(error: unknown, info: unknown) {
    // A production console keeps one short line: the crash screen already
    // shows the message, so the full error and React's component stack stay a
    // development diagnostic.
    if (!import.meta.env.DEV) {
      const name = error instanceof Error ? error.name : "UnknownError";
      const message = error instanceof Error ? error.message : String(error);
      console.error("unhandled_error", name, message);
      return;
    }
    console.error("unhandled_error", error, info);
  }

  componentDidUpdate(previous: Props) {
    if (this.state.error && previous.resetOn !== this.props.resetOn) {
      this.setState({ error: null });
    }
  }

  private reset = () => this.setState({ error: null });

  render() {
    if (this.state.error) {
      return <ErrorFallback error={this.state.error} onReset={this.reset} />;
    }
    return this.props.children;
  }
}

/** A failed lazy chunk only recovers with a fresh page load. */
function isStaleBundle(error: Error) {
  return /dynamically imported module|Importing a module script failed|Loading chunk/i.test(
    error.message,
  );
}

function ErrorFallback({
  error,
  onReset,
}: {
  error: Error;
  onReset: () => void;
}) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const stale = isStaleBundle(error);
  const atHome = pathname === "/";
  const titleRef = React.useRef<HTMLHeadingElement>(null);
  // The crashed view is gone, so focus lands on the rescue heading and a
  // screen reader hears what happened.
  React.useEffect(() => {
    titleRef.current?.focus();
  }, []);

  return (
    <div className="error-fallback" role="alert">
      <Empty>
        <EmptyMedia variant="icon">
          <TriangleAlert aria-hidden />
        </EmptyMedia>
        <EmptyHeader>
          <EmptyTitle
            ref={titleRef}
            tabIndex={-1}
            level={1}
            className="text-(length:--text-page) tracking-(--tracking-page)"
          >
            {stale ? "App needs a reload" : "This page could not open"}
          </EmptyTitle>
          <EmptyDescription>
            {stale
              ? "A newer version of the app is ready. Reload to continue."
              : "Saved records are safe. Anything you typed here that was not saved has to be entered again."}
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent className="error-fallback-actions">
          {stale ? (
            <Button size="lg" onClick={() => window.location.reload()}>
              Reload app
            </Button>
          ) : (
            <Button size="lg" onClick={onReset}>
              Try again
            </Button>
          )}
          {!atHome && (
            <Button
              size="lg"
              variant="outline"
              onClick={() => {
                onReset();
                navigate("/");
              }}
            >
              Go home
            </Button>
          )}
        </EmptyContent>
        {error.message && (
          <details className="error-fallback-details">
            <summary>Error details</summary>
            <code>{error.message}</code>
          </details>
        )}
      </Empty>
    </div>
  );
}
