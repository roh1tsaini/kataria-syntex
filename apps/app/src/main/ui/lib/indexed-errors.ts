/**
 * Drops the errors of row `index` under `prefix` (such as `lines` or
 * `recipes.0.items`) and moves later rows' errors up one place, so each
 * remaining message stays with the row it describes.
 */
export function removeIndexedErrors<T>(
  errors: Readonly<Record<string, T>>,
  prefix: string,
  index: number,
): Record<string, T> {
  const head = `${prefix}.`;
  const next: Record<string, T> = {};
  for (const [key, message] of Object.entries(errors)) {
    const match = key.startsWith(head)
      ? /^(\d+)(\..*)?$/.exec(key.slice(head.length))
      : null;
    if (!match) {
      next[key] = message;
      continue;
    }
    const at = Number(match[1]);
    if (at === index) continue;
    next[at > index ? `${head}${at - 1}${match[2] ?? ""}` : key] = message;
  }
  return next;
}
