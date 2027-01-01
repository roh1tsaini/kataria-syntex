import { stockOperationReferenceSchema } from "@kataria-syntex/shared/stock-operation";
import { RegisterError } from "../../src/server/modules/operation-register-rules.ts";

const DAY = 86_400_000;

/** Dev mode's save receipts: a repeated save answers what the first one did. */
export function createDevSaves() {
  const saves = new Map<
    string,
    { request: string; scope: string; createdAt: string; result: unknown }
  >();
  const readReference = (id: unknown, createdAt: unknown) => {
    const parsed = stockOperationReferenceSchema.safeParse({ id, createdAt });
    if (!parsed.success) throw new RegisterError("invalid_request", 400);
    return parsed.data;
  };
  return {
    once<T>(headers: Headers, scope: string, input: unknown, work: () => T): T {
      const { id, createdAt } = readReference(
        headers.get("x-operation-id"),
        headers.get("x-operation-created-at"),
      );
      const request = JSON.stringify([scope, createdAt, input]);
      const earlier = saves.get(id);
      if (earlier) {
        if (earlier.request !== request)
          throw new RegisterError("operation_conflict");
        return earlier.result as T;
      }
      const time = Date.parse(createdAt);
      const now = Date.now();
      if (time < now - DAY || time > now + 60_000)
        throw new RegisterError("operation_expired");
      const result = work();
      saves.set(id, { request, scope, createdAt, result });
      return result;
    },
    find: (id: string) => saves.get(id),
    /** What became of a save whose answer was lost. */
    lookup(scope: string, id: string, createdAt: string | undefined) {
      const reference = readReference(id, createdAt);
      const found = saves.get(id);
      if (found?.scope === scope && found.createdAt === createdAt)
        return { status: "committed", result: found.result };
      return {
        status:
          !found && Date.now() - Date.parse(reference.createdAt) > DAY
            ? "not_saved"
            : "unknown",
      };
    },
  };
}
