import { describe, expect, test } from "bun:test";
import { readStockOperationReference } from "./stock-operation-request";

const id = "b146e1e0-d7cb-4ee4-bd2c-139d5826a7b4";
const createdAt = "2026-11-07T10:00:00.000Z";

describe("stock action operation references", () => {
  test("requires a reference by default", () => {
    expect(() => readStockOperationReference(new Headers())).toThrow(
      "operation_invalid",
    );
    expect(
      readStockOperationReference(new Headers(), { required: false }),
    ).toBeNull();
  });

  test("keeps the caller's exact reference for a retry", () => {
    const headers = new Headers({
      "X-Operation-Id": id,
      "X-Operation-Created-At": createdAt,
    });
    expect(readStockOperationReference(headers)).toEqual({ id, createdAt });
  });

  const invalidReferences: Record<string, string>[] = [
    { "x-operation-id": id },
    { "x-operation-created-at": createdAt },
    { "x-operation-id": id.toUpperCase(), "x-operation-created-at": createdAt },
    { "x-operation-id": id, "x-operation-created-at": "2026-11-07T10:00:00Z" },
    { "x-operation-id": id, "x-operation-created-at": "not-a-date" },
  ];
  test.each(invalidReferences)(
    "rejects partial or noncanonical references: %j",
    (values) => {
      const headers = new Headers(values);
      expect(() => readStockOperationReference(headers)).toThrow(
        "operation_invalid",
      );
      expect(() =>
        readStockOperationReference(headers, { required: false }),
      ).toThrow("operation_invalid");
    },
  );
});
