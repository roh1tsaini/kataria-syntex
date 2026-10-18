import type { z } from "zod";

/** Parses a JSON body against a zod schema; null means the caller returns 400. */
export async function readJson<S extends z.ZodType>(
  req: { json(): Promise<unknown> },
  schema: S,
): Promise<z.infer<S> | null> {
  const parsed = schema.safeParse(await req.json().catch(() => null));
  return parsed.success ? parsed.data : null;
}
