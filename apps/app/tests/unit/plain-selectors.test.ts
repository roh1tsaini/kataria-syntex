import { expect, test } from "bun:test";
import { preprocessCSS, resolveConfig } from "vite";
import { plainSelectors } from "../../scripts/plain-selectors";

// The same visitor as the build, through the same Lightning CSS.
const config = await resolveConfig(
  {
    configFile: false,
    logLevel: "silent",
    css: {
      transformer: "lightningcss",
      lightningcss: { visitor: plainSelectors },
    },
  },
  "build",
);

/** The selector as the built stylesheet carries it, one line per choice. */
async function built(selector: string): Promise<string[]> {
  const file = `${import.meta.dirname}/selector.css`;
  const { code } = await preprocessCSS(`${selector}{color:red}`, file, config);
  return code
    .slice(0, code.indexOf("{"))
    .split(/,\s*(?![^(]*\))/)
    .map((part) => part.trim());
}

test.each([
  [".card :is(.title, .link)", [".card .title", ".card .link"]],
  [".a :is(button.x, a.x):hover", [".a button.x:hover", ".a a.x:hover"]],
  [
    ".a .row:is(.on, .off)::before",
    [".a .row.on:before", ".a .row.off:before"],
  ],
  [".a :is(.b, .c):is(.d, .e)", [".a .b.d", ".a .b.e", ".a .c.d", ".a .c.e"]],
  [".on:is(a, button)", ["a.on", "button.on"]],
  // An ancestor's list as well: a page without either drops the rule at once.
  [":is(.a, .b):hover > .title", [".a:hover > .title", ".b:hover > .title"]],
])("%s is written out", async (source, expected) => {
  expect(await built(source)).toEqual(expected);
});

test.each([
  // The choices weigh differently, and the list gives all of them the most.
  ".card :is(div, .link)",
  ".card :is(.a.b, .c)",
  // Written out it would be 27 selectors, and its last part holds no list.
  ":is(.a, .b, .c) :is(.d, .e, .f) :is(.g, .h, .i) .x",
  // The minifier would put these two back in one list.
  ":is(.a, .b):has(.x) > .title",
  // One choice reaches outside the element.
  ".card :is(.a .b, .c .d)",
  // An unknown name is forgiven in a list and drops a plain rule.
  ".card :is(:open, .b)",
  // Two tags cannot stand in one element.
  ".card li:is(a, b)",
])("%s stays one rule", async (source) => {
  const selectors = await built(source);
  expect(selectors).toHaveLength(1);
  expect(selectors[0]).toContain(":is(");
});
