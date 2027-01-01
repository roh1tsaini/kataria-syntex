import type { StockOperationReference } from "@kataria-syntex/shared/stock-operation-core";
import { ApiError } from "./api";
import { randomId } from "./id";

export function newSaveReference(): StockOperationReference {
  return { id: randomId(), createdAt: new Date().toISOString() };
}

/**
 * Sends one form's save under one reference until an answer arrives. Pressing
 * Save again after a lost answer repeats that save, and the server answers it
 * with what it already stored instead of storing it twice.
 */
export function createSaveOnce() {
  let reference: StockOperationReference | null = null;
  return async <T>(
    send: (reference: StockOperationReference) => Promise<T>,
  ): Promise<T> => {
    reference ??= newSaveReference();
    try {
      const saved = await send(reference);
      reference = null;
      return saved;
    } catch (error) {
      // An expired reference proves the earlier save never landed.
      if (error instanceof ApiError && error.code === "operation_expired")
        reference = null;
      throw error;
    }
  };
}
