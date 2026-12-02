import { describe, expect, test } from "bun:test";
import { createOverlaySheet, OVERLAY_SHEET_PARAM } from "./work-layers";

type Sheet = { kind: "order_status"; id: string };

const sheets = createOverlaySheet<Sheet>(
  (part) => {
    const match = /^order_status:([A-Za-z0-9._-]{1,128})$/.exec(part);
    return match ? { kind: "order_status", id: match[1] } : null;
  },
  (sheet) => `${sheet.kind}:${sheet.id}`,
);

describe("createOverlaySheet", () => {
  test("parses the sheet parameter and rejects a malformed value", () => {
    expect(sheets.parse("order_status:ord-2")).toEqual({
      kind: "order_status",
      id: "ord-2",
    });
    expect(sheets.parse(null)).toBeNull();
    expect(sheets.parse("")).toBeNull();
    expect(sheets.parse("order_status:")).toBeNull();
    expect(sheets.parse("order_status:ord 2")).toBeNull();
    expect(sheets.parse("review:raw-1")).toBeNull();
  });

  test("serializes a sheet next to the layers and every other parameter", () => {
    const params = new URLSearchParams("task=check:raw-1&view=board");
    const next = sheets.withSheet(params, {
      kind: "order_status",
      id: "ord-2",
    });
    expect(next.get(OVERLAY_SHEET_PARAM)).toBe("order_status:ord-2");
    expect(next.get("task")).toBe("check:raw-1");
    expect(next.get("view")).toBe("board");
    // The caller's params object is never mutated in place.
    expect(params.has(OVERLAY_SHEET_PARAM)).toBe(false);
  });

  test("closing deletes only the sheet and keeps an open work layer", () => {
    const params = new URLSearchParams(
      "task=check:raw-1%2Creview:raw-2&sheet=order_status:ord-2&view=board",
    );
    const next = sheets.withSheet(params, null);
    expect(next.has(OVERLAY_SHEET_PARAM)).toBe(false);
    expect(next.get("task")).toBe("check:raw-1,review:raw-2");
    expect(next.get("view")).toBe("board");
  });

  test("opening keeps the task stack untouched", () => {
    const params = new URLSearchParams("task=check:raw-1,review:raw-2");
    const next = sheets.withSheet(params, {
      kind: "order_status",
      id: "ord-2",
    });
    expect(next.get("task")).toBe("check:raw-1,review:raw-2");
    expect(sheets.parse(next.get(OVERLAY_SHEET_PARAM))).toEqual({
      kind: "order_status",
      id: "ord-2",
    });
  });
});
