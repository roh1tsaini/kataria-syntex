/**
 * The mock reply headers for one recorded operation: the demo API sends them
 * back in the casing the app writes them, so a test can assert on the values.
 */
export function operationHeaders(headers: Record<string, string>) {
  const next: Record<string, string> = { "Content-Type": "application/json" };
  const id = headers["x-operation-id"];
  const createdAt = headers["x-operation-created-at"];
  if (id !== undefined) next["X-Operation-Id"] = id;
  if (createdAt !== undefined) next["X-Operation-Created-At"] = createdAt;
  return next;
}
