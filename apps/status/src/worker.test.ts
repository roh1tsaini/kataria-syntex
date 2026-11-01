import { expect, test } from "bun:test";
import { probe, type ProbeFetch } from "./worker";

test("readiness uses authorization and never follows redirects", async () => {
  let seen: RequestInit | undefined;
  const fake: ProbeFetch = async (_input, init) => {
    seen = init;
    return new Response(null, {
      status: 302,
      headers: { location: "https://other.example/" },
    });
  };
  expect(await probe("https://app.example", true, "secret", fake)).toBe(false);
  expect(seen?.redirect).toBe("manual");
  expect(new Headers(seen?.headers).get("authorization")).toBe("Bearer secret");
});
test("frontend checks do not send a token", async () => {
  const fake: ProbeFetch = async (_input, init) => {
    expect(new Headers(init?.headers).has("authorization")).toBe(false);
    return new Response("ok");
  };
  expect(await probe("https://app.example", false, "secret", fake)).toBe(true);
});
test("readiness requires a bounded valid response", async () => {
  const valid: ProbeFetch = async () =>
    Response.json({ ready: true, checkedAt: new Date().toISOString() });
  const huge: ProbeFetch = async () => new Response("x".repeat(2049));
  expect(await probe("https://app.example", true, "secret", valid)).toBe(true);
  expect(await probe("https://app.example", true, "secret", huge)).toBe(false);
  expect(await probe("http://app.example", true, "secret", valid)).toBe(false);
});
