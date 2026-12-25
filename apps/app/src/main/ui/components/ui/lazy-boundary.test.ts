import { describe, expect, test } from "bun:test";
import { LazyLoadBoundary } from "./lazy-boundary";

describe("LazyLoadBoundary", () => {
  test("renders children until an error is caught", () => {
    const boundary = new LazyLoadBoundary({
      children: "child",
      fallback: "fallback",
    });
    expect(boundary.render()).toBe("child");
    boundary.state = LazyLoadBoundary.getDerivedStateFromError();
    expect(boundary.state.failed).toBe(true);
    expect(boundary.render()).toBe("fallback");
  });

  test("reports a caught error through onError", () => {
    let calls = 0;
    const boundary = new LazyLoadBoundary({
      children: "child",
      fallback: "fallback",
      onError: () => {
        calls += 1;
      },
    });
    boundary.componentDidCatch();
    expect(calls).toBe(1);
  });

  test("a changed resetKey clears the failed state so the next render retries", () => {
    const boundary = new LazyLoadBoundary({
      children: "child",
      fallback: "fallback",
      resetKey: 0,
    });
    boundary.state = { failed: true };
    let next: unknown = null;
    boundary.setState = ((state: unknown) => {
      next = state;
    }) as typeof boundary.setState;
    boundary.componentDidUpdate({ resetKey: 0 });
    expect(next).toBeNull();
    (boundary as unknown as { props: Record<string, unknown> }).props = {
      ...boundary.props,
      resetKey: 1,
    };
    boundary.componentDidUpdate({ resetKey: 0 });
    expect(next).toEqual({ failed: false });
  });
});
