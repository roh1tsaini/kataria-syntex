/**
 * Telegram HTML. Only these functions build Markup, and they escape every value
 * put into it: names and device labels are attacker controlled, and must never
 * add formatting, links or extra lines.
 */
declare const markupBrand: unique symbol;
export type Markup = Readonly<{ html: string; [markupBrand]: true }>;

/** Control characters, line separators and text-direction overrides. */
const UNSAFE =
  /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]+/g;

const trusted = (html: string) => ({ html }) as Markup;

function escaped(value: string | number | Markup): string {
  if (typeof value === "object") return value.html;
  return String(value)
    .replace(UNSAFE, " ")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/** Template text is trusted; every inserted value is escaped unless it is Markup. */
export function tg(
  strings: TemplateStringsArray,
  ...values: readonly (string | number | Markup)[]
): Markup {
  return trusted(
    strings.reduce(
      (html, part, index) =>
        html + part + (index < values.length ? escaped(values[index]) : ""),
      "",
    ),
  );
}

export function tgJoin(
  parts: readonly (Markup | null | false | undefined)[],
  separator = "\n",
): Markup {
  return trusted(
    parts.flatMap((part) => (part ? [part.html] : [])).join(separator),
  );
}

/** Mentions a Telegram user safely in HTML (for selective group questions). */
export function tgMention(actorId: string, name: string): Markup {
  if (!/^\d{1,16}$/.test(actorId)) return tg`${name}`;
  return trusted(`<a href="tg://user?id=${actorId}">${escaped(name)}</a>`);
}

/**
 * Splits a long message between lines, where no tag is ever open: every tag
 * in this app opens and closes on one line.
 */
export function tgChunks(message: Markup, size: number): Markup[] {
  const chunks: string[] = [];
  let current = "";
  for (const line of message.html.split("\n")) {
    const next = current ? `${current}\n${line}` : line;
    if (current && next.length > size) {
      chunks.push(current);
      current = line;
    } else current = next;
  }
  if (current) chunks.push(current);
  return chunks.map(trusted);
}
