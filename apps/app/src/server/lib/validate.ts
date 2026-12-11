import type { z } from "zod";

/** A plain JSON object, never an array or null. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Parses a JSON body against a zod schema; null means the caller returns 400. */
export async function readJson<S extends z.ZodType>(
  req: { json(): Promise<unknown> },
  schema: S,
): Promise<z.infer<S> | null> {
  const parsed = schema.safeParse(await req.json().catch(() => null));
  return parsed.success ? parsed.data : null;
}
