import type { ReactNode } from "react";

/** A printed number in three parts: only the digits can be changed. */
export type NumberParts = { head: string; digits: string; tail: string };

/** The number that follows a title: `New challan / DC1-3`, `Edit DC1-2`. */
export type TitleNumber = {
  text: string;
  /** The record already has it, so it reads as its name. A number that is only
   *  next in line is quiet, after a slash. */
  saved?: boolean;
  /** Where the digits can be changed. */
  parts?: NumberParts;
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

/** The whole title in words. */
export const headingWords = (title: string, number?: TitleNumber): string =>
  number ? `${title} ${number.text}` : title;

/**
 * What a screen reader hears where the title alone does not tell two open
 * records apart: `Kataria Syntex, Companies` over `Masters / Companies`.
 */
export function headingLabel(title: string, name?: string): string | undefined {
  if (!name || title.includes(name)) return undefined;
  return name.toLowerCase().includes(title.toLowerCase())
    ? name
    : `${name}, ${title}`;
}

/**
 * The quiet place before a title on a PC: `Masters /`. Only the
 * next number of something new has a slash too (design.md, Density and type).
 */
export function HeadingPlace({ place }: { place?: string }) {
  if (!place) return null;
  return (
    <p className="heading-place">
      <span className="heading-place-name">{place}</span>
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

/** A title and its number, which are cut apart, so the number stays whole. */
export function HeadingText({
  title,
  number,
}: {
  title: string;
  number?: TitleNumber;
}) {
  return (
    <>
      <span className="heading-title">{title}</span>
      {number && (
        <span
          className="heading-number"
          data-quiet={!number.saved || undefined}
        >
          {" "}
          {!number.saved && (
            <span className="heading-slash" aria-hidden>
              /{" "}
            </span>
          )}
          {number.edit?.control ??
            (number.parts ? (
              <span className="number-title">
                <BoxedNumber parts={number.parts} />
              </span>
            ) : (
              number.text
            ))}
        </span>
      )}
    </>
  );
}
