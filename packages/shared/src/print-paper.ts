/**
 * Paper a printed document is laid out for. Every shell passes it to its
 * print dialog so stickers and reports open on A4 and challans on A5.
 */
export const PRINT_PAPERS = [
  "a5-portrait",
  "a5-landscape",
  "a4-portrait",
  "a4-landscape",
] as const;

export type PrintPaper = (typeof PRINT_PAPERS)[number];

export function isPrintPaper(value: unknown): value is PrintPaper {
  return (
    typeof value === "string" &&
    (PRINT_PAPERS as readonly string[]).includes(value)
  );
}
