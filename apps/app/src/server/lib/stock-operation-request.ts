import type { StockOperationReference } from "@kataria-syntex/shared/stock-operation-core";
import { stockOperationReferenceSchema } from "@kataria-syntex/shared/stock-operation";
import { OperationError } from "./stock-operation";

/** New stock actions require a caller-owned reference before any business SQL. */
export function readStockOperationReference(
  headers: Headers,
): StockOperationReference {
  const id = headers.get("x-operation-id");
  const createdAt = headers.get("x-operation-created-at");
  const parsed = stockOperationReferenceSchema.safeParse({ id, createdAt });
  if (!parsed.success) throw new OperationError("operation_invalid");
  return parsed.data;
}
