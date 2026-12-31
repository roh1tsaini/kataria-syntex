import { describe, expect, test } from "bun:test";
import { workTabEditorKeys, workTabEditorsConflict } from "./work-tab-editor";

describe("work tab editor identity", () => {
  test("claims each editable record layer and ignores read-only layers", () => {
    expect(workTabEditorKeys("/challans")).toEqual([]);
    expect(workTabEditorKeys("/challans?task=new")).toEqual([]);
    expect(workTabEditorKeys("/challans?task=view:dc-1")).toEqual([]);
    expect(workTabEditorKeys("/orders?task=view:ord-1")).toEqual([]);
    expect(workTabEditorKeys("/challans?task=edit:dc-1")).toEqual([
      "/challans:edit:dc-1",
    ]);
    expect(workTabEditorKeys("/challans?task=draft:dr-1")).toEqual([
      "/challans:draft:dr-1",
    ]);
    expect(workTabEditorKeys("/orders?task=edit:ord-1")).toEqual([
      "/orders:edit:ord-1",
    ]);
    expect(workTabEditorKeys("/masters?task=edit:party-1")).toEqual([
      "/masters:edit:party-1",
    ]);
    expect(workTabEditorKeys("/masters?task=new")).toEqual([]);
    expect(workTabEditorKeys("/masters?task=view:party-1")).toEqual([]);
    expect(workTabEditorKeys("/color-recipes?task=edit:r-1")).toEqual([
      "/color-recipes:edit:r-1",
    ]);
    expect(workTabEditorKeys("/color-recipes?task=view:r-1")).toEqual([]);
  });

  test("knows a job work record is one editor on both pages", () => {
    expect(workTabEditorKeys("/challans?task=types,type-edit:t1")).toEqual([
      "/challans:type-edit:t1",
    ]);
    expect(workTabEditorKeys("/challans?task=types,type:t1")).toEqual([]);
    expect(workTabEditorKeys("/challans?task=types")).toEqual([]);
    expect(
      workTabEditorsConflict(
        "/challans?task=job:r1,job-edit:r1",
        "/job-work?task=edit:r1",
      ),
    ).toBe(true);
  });

  test("detects a shared editor but keeps different records and blank forms", () => {
    expect(
      workTabEditorsConflict(
        "/challans?task=edit:dc-1",
        "/challans?task=view:dc-1,edit:dc-1",
      ),
    ).toBe(true);
    expect(
      workTabEditorsConflict(
        "/challans?task=edit:dc-1",
        "/challans?task=edit:dc-2",
      ),
    ).toBe(false);
    expect(
      workTabEditorsConflict("/challans?task=edit:dc-1", "/challans?task=new"),
    ).toBe(false);
    expect(
      workTabEditorsConflict(
        "/challans?task=edit:dc-1",
        "/orders?task=edit:dc-1",
      ),
    ).toBe(false);
  });

  test("uses only the three layers a tab can hold", () => {
    expect(workTabEditorKeys("/challans?task=view:a,b,c,edit:late")).toEqual(
      [],
    );
    expect(workTabEditorKeys("/challans?task=view:a,view:b,edit:dc-1")).toEqual(
      ["/challans:edit:dc-1"],
    );
  });
});
