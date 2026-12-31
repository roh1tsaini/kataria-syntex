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
