import * as React from "react";

/**
 * Keeps a lazy trigger usable when its chunk fails to load: the fallback
 * trigger returns instead of the page error screen, and the caller drops
 * back to its closed state so the next press retries the import (with a
 * fresh lazy component, keyed by the caller's attempt count).
 */
export class LazyLoadBoundary extends React.Component<
  {
    children: React.ReactNode;
    fallback: React.ReactNode;
    onError: () => void;
  },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidCatch() {
    this.props.onError();
  }

  render() {
    if (this.state.failed) return this.props.fallback;
    return this.props.children;
  }
}
