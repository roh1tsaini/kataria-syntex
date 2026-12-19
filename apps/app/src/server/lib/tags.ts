/**
 * Stored JSON string arrays (such as company phone lists) are parsed
 * defensively so a hand-edited row can never crash a list route.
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
