import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { lazyRoute } from "./lazy-route";

const label = ({ label }: { label: string }) =>
  createElement("span", null, label);

describe("lazyRoute", () => {
  test("renders synchronously once its loader has been preloaded", async () => {
    const Route = lazyRoute(() => Promise.resolve({ default: label }));
    await Route.preload();
    expect(renderToStaticMarkup(createElement(Route, { label: "ready" }))).toBe(
      "<span>ready</span>",
    );
  });

  test("shares a preload across instances of the same loader", async () => {
    const load = () => Promise.resolve({ default: label });
    const warmup = lazyRoute(load);
    const render = lazyRoute(load);
    await warmup.preload();
    expect(
      renderToStaticMarkup(createElement(render, { label: "shared" })),
    ).toBe("<span>shared</span>");
  });

  test("suspends before its loader resolves", () => {
    const Route = lazyRoute(
      () => new Promise<{ default: typeof label }>(() => {}),
    );
    let thrown: unknown;
    try {
      renderToStaticMarkup(createElement(Route, { label: "pending" }));
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(Error);
    expect((thrown as Error).message).toContain("suspended");
  });
});
