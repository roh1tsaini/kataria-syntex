import type { ReactNode } from "react";

/** A printed number in three parts: only the digits can be changed. */
export type NumberParts = { head: string; digits: string; tail: string };

/** A title whose number can be changed where it stands. */
export type TitleNumber = {
  /** Which side of the slash it is on. */
  part: "head" | "which";
  parts: NumberParts;
  /** Left out by a loading frame, which draws the box and offers nothing. */
  edit?: {
    /** Screen reader name of the control. */
    label: string;
    disabled: boolean;
    open: () => void;
    /** The number as a PC's title holds it: a button, or its open field. */
    control: ReactNode;
  };
};

/** Wide spaces mark the split, so a name that holds a plain slash stays whole. */
export const SLASH = "\u2002/\u2002";

/**
 * The title of something new or opened: its number or name, a slash, then what
 * follows, such as `ORD-2 / Shah Textiles` or `Shah Textiles / Edit`
 * (design.md, Headings). The pages above it come from `headingPath`.
 */
export const slashTitle = (what: string, which?: string | null): string =>
  which ? `${what}${SLASH}${which}` : what;

/** What a title names first: `ORD-2` in `ORD-2 / Shah Textiles`. */
export const titleHead = (title: string): string => title.split(SLASH, 1)[0];

/** The quiet levels before a title on a PC: `Masters / Companies /`. */
export function HeadingPath({ path }: { path?: string }) {
  if (!path) return null;
  return (
    <p className="heading-path">
      <span className="heading-path-levels">{path}</span>
      <span aria-hidden>/</span>
    </p>
  );
}

/** A printed number with its digits apart, so they can be changed. */
export function BoxedNumber({
  parts,
  children,
}: {
  parts: NumberParts;
  /** What stands in place of the digits. */
  children?: ReactNode;
}) {
  return (
    <>
      {parts.head}
      <span className="number-box">{children ?? parts.digits}</span>
      {parts.tail}
    </>
  );
}

/** `HeadingText` for a title whose number can be changed. */
export function NumberHeading({
  title,
  number,
}: {
  title: string;
  number: TitleNumber;
}) {
  const [head = "", which = ""] = title.split(SLASH);
  const control = number.edit?.control ?? (
    <span className="number-title">
      <BoxedNumber parts={number.parts} />
    </span>
  );
  return (
    <>
      <span className="heading-name">
        {number.part === "head" ? control : head}
      </span>
      {which && (
        <span className="heading-which">
          {SLASH}
          {number.part === "head" ? which : control}
        </span>
      )}
    </>
  );
}

/** Paints a title with its slash and what follows it in quieter ink. */
export function HeadingText({ text }: { text: string }) {
  const at = text.indexOf(SLASH);
  if (at < 0) return text;
  return (
    <>
      <span className="heading-name">{text.slice(0, at)}</span>
      <span className="heading-which">{text.slice(at)}</span>
    </>
  );
}
