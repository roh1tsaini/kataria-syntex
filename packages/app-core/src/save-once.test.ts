import { expect, test } from "bun:test";
import type { StockOperationReference } from "@kataria-syntex/shared/stock-operation-core";
import { ApiError } from "./api";
import { createSaveOnce } from "./save-once";

test("a repeated save keeps its reference until an answer arrives", async () => {
  const saveOnce = createSaveOnce();
  const sent: string[] = [];
  const answer = (error?: ApiError) => (reference: StockOperationReference) => {
    sent.push(reference.id);
    return error ? Promise.reject(error) : Promise.resolve("saved");
  };
  const lost = new ApiError(0, "network_error");
  await expect(saveOnce(answer(lost))).rejects.toBe(lost);
  const refused = new ApiError(409, "operation_conflict");
  await expect(saveOnce(answer(refused))).rejects.toBe(refused);
  expect(await saveOnce(answer())).toBe("saved");
  const expired = new ApiError(409, "operation_expired");
  await expect(saveOnce(answer(expired))).rejects.toBe(expired);
  await saveOnce(answer());

  expect(new Set(sent.slice(0, 3)).size).toBe(1);
  expect(new Set(sent.slice(2)).size).toBe(3);
});
