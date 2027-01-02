/**
 * Builds a value on its first use and keeps it. For the `Intl` formatters: the
 * first one a page builds loads the browser's locale data, and at module scope
 * the first paint waited for that on a screen with no figure on it.
 */
export function once<T>(build: () => T): () => T {
  let value: { built: T } | null = null;
  return () => (value ??= { built: build() }).built;
}
