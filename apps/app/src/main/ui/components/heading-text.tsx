/** Wide spaces mark the split, so a name that holds a plain slash stays whole. */
const SLASH = "\u2002/\u2002";

/**
 * The title of something new or opened: what it is, a slash, then its number or
 * name, such as `New challan / JW-1` (design.md, Headings).
 */
export const slashTitle = (what: string, which?: string | null): string =>
  which ? `${what}${SLASH}${which}` : what;

/** Paints a title with its slash and what follows it in quieter ink. */
export function HeadingText({ text }: { text: string }) {
  const at = text.indexOf(SLASH);
  if (at < 0) return text;
  return (
    <>
      {text.slice(0, at)}
      <span className="heading-which">{text.slice(at)}</span>
    </>
  );
}
