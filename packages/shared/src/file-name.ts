/** File name stem after sanitizing, in characters. */
export const MAX_FILE_STEM_CHARS = 80;

const RESERVED_WINDOWS_NAMES =
  /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\..*)?$/i;

/** A file name stem that is safe on Windows, macOS, Linux and Android.
 *  Characters a file system forbids become "-", whitespace collapses, trailing
 *  dots and spaces go, and reserved device names get a leading underscore. */
export function safeFileStem(raw: string): string {
  let stem = raw
    .normalize("NFC")
    // Control characters and the characters Windows forbids in file names.
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[.\s]+/, "")
    .replace(/[.\s]+$/, "");
  if (stem.length > MAX_FILE_STEM_CHARS)
    stem = stem.slice(0, MAX_FILE_STEM_CHARS).replace(/[.\s]+$/, "");
  if (stem === "" || /^-+$/.test(stem)) stem = "Document";
  if (RESERVED_WINDOWS_NAMES.test(stem)) stem = `_${stem}`;
  return stem;
}
