/**
 * Party tags are stored as a JSON array of strings; parse defensively so a
 * hand-edited row can never crash a list route.
 */
export function parseTags(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((v): v is string => typeof v === "string")
      : [];
  } catch {
    return [];
  }
}

/** Adds a tag in place of a set (returns the same array when already tagged). */
export function withTag(tags: string[], tag: string): string[] {
  return tags.includes(tag) ? tags : [...tags, tag];
}
