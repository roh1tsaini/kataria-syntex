/**
 * The one wording step every notification passes through, so a message written
 * as plain sentences still reads as a heading and one line under it:
 * - the heading is the first sentence and carries no full stop;
 * - anything after it becomes the detail line;
 * - a detail that only says the heading again is left out.
 */

/** A full stop after a whole lowercase word, a number or a bracket ends a
 *  sentence. "Pvt. Ltd." and "M. Shah" inside a name do not. */
const SENTENCE_BREAK = /(?<=(?:\b[a-z]{3,}|\d|[)”"])[.!?]) +(?=[A-Z0-9“"])/;
/** Says nothing once a heading already names what failed. */
const VAGUE_FAILURE = /^Something went wrong\. +/;

const plain = (text: string) => text.toLowerCase().replace(/[\s.!?]+/g, " ");

export function noticeWords(
  title: string,
  description?: string,
): { title: string; description?: string } {
  const [first = "", ...rest] = title.trim().split(SENTENCE_BREAK);
  const heading = first.replace(/(?<!\.)\.$/, "");
  const detail = [
    ...rest,
    ...(description?.trim().replace(VAGUE_FAILURE, "").split(SENTENCE_BREAK) ??
      []),
  ].filter(
    (sentence, index, all) =>
      sentence &&
      plain(sentence).trim() !== plain(heading).trim() &&
      all.indexOf(sentence) === index,
  );
  return {
    title: heading,
    ...(detail.length ? { description: detail.join(" ") } : {}),
  };
}
