/**
 * Writes `:is(.card, .tile) :is(.title, .link)` as the plain selectors it stands
 * for, in the built stylesheets.
 *
 * A browser files every rule under the last class, tag or attribute it names,
 * and drops it at once when the page has no ancestor of the kind it asks for. A
 * list of several choices answers neither question, so such a rule is tried on
 * every element of the page. The two forms match the same elements with the same
 * weight; only the cost differs.
 * Used by the build as a Lightning CSS visitor (vite.config.ts).
 */
import type { CSSOptions } from "vite";

type LightningCss = NonNullable<CSSOptions["lightningcss"]>;
type Visitor = Exclude<
  NonNullable<LightningCss["visitor"]>,
  (...args: never[]) => unknown
>;
type Selector = Parameters<NonNullable<Visitor["Selector"]>>[0];
type Part = Selector[number];
type Weight = readonly [ids: number, classes: number, tags: number];

/**
 * Pseudo-classes every supported engine knows. An unknown one is forgiven inside
 * `:is()` and drops the whole rule outside it, so a list with any other stays.
 */
const KNOWN_PSEUDO_CLASSES: ReadonlySet<string> = new Set([
  "active",
  "checked",
  "disabled",
  "empty",
  "enabled",
  "first-child",
  "focus",
  "focus-visible",
  "focus-within",
  "hover",
  "last-child",
  "only-child",
  "read-only",
]);

const compare = (a: Weight, b: Weight) =>
  a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

const isTag = (part: Part | undefined) =>
  part?.type === "type" || part?.type === "universal";

/** A selector's specificity, or null when it holds a part this does not know. */
function weigh(selector: readonly Part[]): Weight | null {
  let total: Weight = [0, 0, 0];
  const add = (more: Weight) => {
    total = [total[0] + more[0], total[1] + more[1], total[2] + more[2]];
  };
  for (const part of selector) {
    if (part.type === "id") add([1, 0, 0]);
    else if (part.type === "class" || part.type === "attribute") add([0, 1, 0]);
    else if (part.type === "type") add([0, 0, 1]);
    else if (part.type === "universal" || part.type === "combinator") continue;
    else if (part.type !== "pseudo-class") return null;
    else if (KNOWN_PSEUDO_CLASSES.has(part.kind)) add([0, 1, 0]);
    else if (part.kind === "where") continue;
    else if (part.kind === "not" || part.kind === "is") {
      let heaviest: Weight = [0, 0, 0];
      for (const inner of part.selectors) {
        const weight = weigh(inner);
        if (!weight) return null;
        if (compare(weight, heaviest) > 0) heaviest = weight;
      }
      add(heaviest);
    } else return null;
  }
  return total;
}

/** Past this many selectors a rule costs more to read than it saves. */
const MOST_SELECTORS = 16;

/** Where the compound that holds `index` starts. */
function compoundStart(selector: Selector, index: number): number {
  let start = index;
  while (start > 0 && selector[start - 1]?.type !== "combinator") start -= 1;
  return start;
}

/** Where the last compound starts; a pseudo-element belongs to the one before. */
function subjectStart(selector: Selector): number {
  let start = compoundStart(selector, selector.length);
  for (;;) {
    const joint = selector[start - 1];
    if (joint?.type !== "combinator" || joint.value !== "pseudo-element")
      return start;
    start = compoundStart(selector, start - 1);
  }
}

/** The selectors that stand for this one from `from` on; itself when none do. */
function expand(selector: Selector, from: number): Selector[] {
  for (let index = from; index < selector.length; index += 1) {
    const part = selector[index];
    if (part?.type !== "pseudo-class" || part.kind !== "is") continue;
    const choices = part.selectors;
    if (choices.length < 2) continue;
    // `:is()` weighs as much as its heaviest choice, so they must weigh alike.
    const weights = choices.map(weigh);
    const first = weights[0];
    if (!first || weights.some((weight) => !weight || compare(weight, first)))
      continue;
    if (choices.some((choice) => choice.some((p) => p.type === "combinator")))
      continue;
    const start = compoundStart(selector, index);
    const before = selector.slice(start, index);
    // A compound names one tag at most, and names it first.
    if (before.some(isTag) && choices.some((choice) => isTag(choice[0])))
      continue;
    return choices.flatMap((choice) =>
      expand(
        [
          ...selector.slice(0, start),
          ...(isTag(choice[0])
            ? [...choice, ...before]
            : [...before, ...choice]),
          ...selector.slice(index + 1),
        ],
        start,
      ),
    );
  }
  return [selector];
}

/** Whether a `:has()` stands anywhere in it. */
const searches = (selector: Selector): boolean =>
  selector.some(
    (part) =>
      part.type === "pseudo-class" &&
      (part.kind === "has" ||
        ((part.kind === "is" || part.kind === "not") &&
          part.selectors.some(searches))),
  );

/** Every list written out, or only the last one where that would be too many. */
function expandLists(selector: Selector): Selector[] {
  // The minifier puts several selectors with `:has()` back in one `:is()`, for
  // browsers that do not know it, so writing them out would change nothing.
  if (searches(selector)) return [selector];
  const all = expand(selector, 0);
  return all.length <= MOST_SELECTORS
    ? all
    : expand(selector, subjectStart(selector));
}

export const plainSelectors: Visitor = {
  Selector(selector) {
    const selectors = expandLists(selector);
    return selectors.length > 1 ? selectors : undefined;
  },
};
