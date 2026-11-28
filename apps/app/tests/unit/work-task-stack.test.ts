import { describe, expect, test } from "bun:test";
import {
  parseWorkTaskStack,
  serializeWorkTaskStack,
  withWorkTaskStack,
  WORK_TASK_PARAM,
  type WorkTaskLayer,
} from "@/ui/lib/work-task-stack";

const NEW_RECEIPT: WorkTaskLayer = { kind: "receipt", mode: "new" };
const EDIT_RECEIPT: WorkTaskLayer = {
  kind: "receipt",
  mode: "edit",
  id: "receipt-1",
};
const STOCK: WorkTaskLayer = { kind: "stock", id: "stock-2" };
const HISTORY: WorkTaskLayer = { kind: "history", id: "history-3" };
const RECEIPT_DETAIL: WorkTaskLayer = { kind: "receipt-detail", id: "stock-2" };

describe("parseWorkTaskStack", () => {
  test("missing or empty parameter means no layers", () => {
    expect(parseWorkTaskStack(null)).toEqual([]);
    expect(parseWorkTaskStack("")).toEqual([]);
    expect(parseWorkTaskStack(",,")).toEqual([]);
  });

  test("parses each layer kind in order", () => {
    expect(parseWorkTaskStack("receipt.new")).toEqual([NEW_RECEIPT]);
    expect(parseWorkTaskStack("receipt.abc-123")).toEqual([
      { kind: "receipt", mode: "edit", id: "abc-123" },
    ]);
    expect(parseWorkTaskStack("receipt.new,stock.s-1")).toEqual([
      NEW_RECEIPT,
      { kind: "stock", id: "s-1" },
    ]);
    expect(parseWorkTaskStack("history.h-1")).toEqual([
      { kind: "history", id: "h-1" },
    ]);
    expect(parseWorkTaskStack("receipt-detail.abc-123")).toEqual([
      { kind: "receipt-detail", id: "abc-123" },
    ]);
    // The detail page stays under the edit form it opens.
    expect(
      parseWorkTaskStack("receipt-detail.abc-123,receipt.abc-123"),
    ).toEqual([
      { kind: "receipt-detail", id: "abc-123" },
      { kind: "receipt", mode: "edit", id: "abc-123" },
    ]);
    expect(parseWorkTaskStack("receipt.new,stock.s-1,history.h-1")).toEqual([
      NEW_RECEIPT,
      { kind: "stock", id: "s-1" },
      { kind: "history", id: "h-1" },
    ]);
  });

  test("uuid-shaped ids and dots survive; whitespace is trimmed", () => {
    const id = "9d3f7c1e-6a2f-4c51-9b20-1a2b3c4d5e6f";
    expect(parseWorkTaskStack(` receipt.${id} , stock.${id} `)).toEqual([
      { kind: "receipt", mode: "edit", id },
      { kind: "stock", id },
    ]);
    expect(parseWorkTaskStack("stock.v1-2-3_local-id")).toEqual([
      { kind: "stock", id: "v1-2-3_local-id" },
    ]);
  });

  test("drops malformed tokens without rejecting the stack", () => {
    expect(parseWorkTaskStack("bogus")).toEqual([]);
    expect(parseWorkTaskStack("receipt.")).toEqual([]);
    expect(parseWorkTaskStack("receipt.bad id!")).toEqual([]);
    expect(parseWorkTaskStack("receipt.new,junk,stock.s-1")).toEqual([
      NEW_RECEIPT,
      { kind: "stock", id: "s-1" },
    ]);
    expect(parseWorkTaskStack("unknownkind.abc")).toEqual([]);
    expect(parseWorkTaskStack("stock.a_b")).toEqual([
      { kind: "stock", id: "a_b" },
    ]);
    expect(parseWorkTaskStack("stock.")).toEqual([]);
  });

  test("caps the stack at four layers", () => {
    const many = [
      "receipt.new",
      "stock.s-1",
      "history.h-1",
      "stock.s-2",
      "history.h-2",
    ].join(",");
    expect(parseWorkTaskStack(many)).toHaveLength(4);
  });
});

describe("serializeWorkTaskStack", () => {
  test("round trips with parseWorkTaskStack", () => {
    const stack = [NEW_RECEIPT, STOCK, HISTORY];
    expect(parseWorkTaskStack(serializeWorkTaskStack(stack))).toEqual(stack);
    expect(serializeWorkTaskStack([EDIT_RECEIPT])).toBe("receipt.receipt-1");
    expect(serializeWorkTaskStack([NEW_RECEIPT])).toBe("receipt.new");
    expect(serializeWorkTaskStack([RECEIPT_DETAIL])).toBe(
      "receipt-detail.stock-2",
    );
    const send: WorkTaskLayer = { kind: "send", id: "receipt-1" };
    const check: WorkTaskLayer = { kind: "check", id: "receipt-2" };
    expect(serializeWorkTaskStack([send, check])).toBe(
      "send.receipt-1,check.receipt-2",
    );
    expect(parseWorkTaskStack("send.receipt-1,check.receipt-2")).toEqual([
      send,
      check,
    ]);
  });
});

describe("withWorkTaskStack", () => {
  test("sets, replaces and deletes the task parameter", () => {
    const base = new URLSearchParams("entry=e-1&foo=bar");
    const withLayer = withWorkTaskStack(base, [NEW_RECEIPT]);
    expect(withLayer.get(WORK_TASK_PARAM)).toBe("receipt.new");
    expect(withLayer.get("foo")).toBe("bar");
    expect(base.get(WORK_TASK_PARAM)).toBeNull();

    const replaced = withWorkTaskStack(withLayer, [NEW_RECEIPT, STOCK]);
    expect(replaced.get(WORK_TASK_PARAM)).toBe("receipt.new,stock.stock-2");

    const cleared = withWorkTaskStack(replaced, []);
    expect(cleared.get(WORK_TASK_PARAM)).toBeNull();
    expect(cleared.get("foo")).toBe("bar");
  });

  test("preserves unrelated parameters when clearing", () => {
    const base = new URLSearchParams(
      `entry=e-1&${WORK_TASK_PARAM}=receipt.new`,
    );
    const cleared = withWorkTaskStack(base, []);
    expect(cleared.get("entry")).toBe("e-1");
    expect(cleared.get(WORK_TASK_PARAM)).toBeNull();
  });
});
