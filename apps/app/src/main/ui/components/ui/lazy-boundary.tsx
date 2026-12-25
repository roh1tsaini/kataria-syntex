import * as React from "react";

/**
 * Keeps a lazy trigger usable when its chunk fails to load: the fallback
 * returns instead of the page error screen. Callers that want to reset
 * their own state on failure (so the next press retries the import with a
 * fresh lazy component) pass `onError`; callers whose fallback carries its
 * own dismiss action omit it so the fallback stays visible until the user
 * acts on it. A fallback with a retry action bumps `resetKey` to clear the
 * failed state and retry the import.
 */
export class LazyLoadBoundary extends React.Component<
  {
    children: React.ReactNode;
    fallback: React.ReactNode;
    onError?: () => void;
    resetKey?: unknown;
  },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidCatch() {
    this.props.onError?.();
  }

  componentDidUpdate(previous: { resetKey?: unknown }) {
    if (this.state.failed && previous.resetKey !== this.props.resetKey) {
      this.setState({ failed: false });
    }
  }

  render() {
    if (this.state.failed) return this.props.fallback;
    return this.props.children;
  }
}
