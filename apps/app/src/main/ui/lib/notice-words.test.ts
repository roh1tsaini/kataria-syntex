import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { noticeWords } from "./notice-words";

describe("noticeWords", () => {
  test("a message of two sentences becomes a heading and a detail", () => {
    expect(
      noticeWords("This order changed. Reload it before saving your changes."),
    ).toEqual({
      title: "This order changed",
      description: "Reload it before saving your changes.",
    });
  });

  test("a heading never ends in a full stop and names stay whole", () => {
    expect(noticeWords("Choose a party.")).toEqual({ title: "Choose a party" });
    expect(noticeWords("Saving…")).toEqual({ title: "Saving…" });
    expect(noticeWords("M. Shah Textiles Pvt. Ltd added").title).toBe(
      "M. Shah Textiles Pvt. Ltd added",
    );
    expect(noticeWords("1.250 kg saved").title).toBe("1.250 kg saved");
  });

  test("nothing is said twice", () => {
    expect(noticeWords("Could not save", "Could not save.")).toEqual({
      title: "Could not save",
    });
    expect(
      noticeWords("Could not print", "Something went wrong. Try again."),
    ).toEqual({ title: "Could not print", description: "Try again." });
  });
});

const MAIN = join(import.meta.dir, "../..");
const CALL =
  /\b(?:toast\s*\.\s*(?:success|error|warning|info|update|loading)|toast(?:Success|Error|Update))\(\s*(["`])((?:(?!\1)[^\\]|\\.)*)\1/g;
const DETAIL = /\bdescription:\s*"([^"]+)"/;

/** Every notification heading written in the app, with where it stands. */
const headings = readdirSync(MAIN, { recursive: true, encoding: "utf8" })
  .filter((path) => /\.tsx?$/.test(path) && !path.includes(".test."))
  .flatMap((path) => {
    const source = readFileSync(join(MAIN, path), "utf8");
    return [...source.matchAll(CALL)].map((match) => ({
      path,
      heading: match[2] ?? "",
      detail: DETAIL.exec(
        source.slice(match.index, match.index + match[0].length + 60),
      )?.[1],
    }));
  });

/** What a notification heading in the app's own code may not do (design.md
 *  Section 3.3, Words). */
const RULES: [string, (heading: string, detail?: string) => boolean][] = [
  ["ends in a full stop or holds a second sentence", (h) => /\.(\s|$)/.test(h)],
  // A name or a number filled in counts as eight characters.
  [
    "is longer than 44 characters",
    (h) => h.replace(/\$\{[^}]*\}/g, "********").length > 44,
  ],
  ["starts without a capital", (h) => /^[a-z]/.test(h)],
  [
    "is vague or not everyday English",
    (h) =>
      /something went wrong|\bundid\b|\brevoke|\bfailed\b|successfully|\binvalid\b/i.test(
        h,
      ),
  ],
  ["says Recycle bin with an article", (h) => /the Recycle bin/.test(h)],
  [
    "has a detail that repeats it",
    (h, d) => d !== undefined && d.toLowerCase().startsWith(h.toLowerCase()),
  ],
];

describe("notification headings in the app", () => {
  test("the scan sees them", () => {
    expect(headings.length).toBeGreaterThan(50);
  });
  for (const [name, broken] of RULES) {
    test(`none ${name}`, () => {
      expect(
        headings
          .filter(({ heading, detail }) => broken(heading, detail))
          .map(({ path, heading }) => `${path}: ${heading}`),
      ).toEqual([]);
    });
  }
});
