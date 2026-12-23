import { describe, expect, test } from "bun:test";
import { workTabEditorKeys, workTabEditorsConflict } from "./work-tab-editor";

describe("work tab editor identity", () => {
  test("claims each editable record layer and ignores read-only layers", () => {
    expect(workTabEditorKeys("/challans")).toEqual([]);
    expect(workTabEditorKeys("/challans?task=new")).toEqual([]);
    expect(workTabEditorKeys("/challans?task=view:dc-1")).toEqual([]);
    expect(workTabEditorKeys("/challans?task=history:dc-1")).toEqual([]);
    expect(workTabEditorKeys("/challans?task=edit:dc-1")).toEqual([
      "/challans:edit:dc-1",
    ]);
    expect(workTabEditorKeys("/challans?task=draft:dr-1")).toEqual([
      "/challans:draft:dr-1",
    ]);
    expect(workTabEditorKeys("/orders?task=edit:ord-1")).toEqual([
      "/orders:edit:ord-1",
    ]);
    expect(workTabEditorKeys("/masters?task=form:party-1")).toEqual([
      "/masters:form:party-1",
    ]);
    expect(workTabEditorKeys("/masters?task=form")).toEqual([]);
  });

  test("shares series settings across both registers", () => {
    expect(workTabEditorKeys("/challans?task=series")).toEqual([
      "series-settings",
    ]);
    expect(workTabEditorKeys("/job-work?task=series")).toEqual([
      "series-settings",
    ]);
    expect(
      workTabEditorsConflict("/challans?task=series", "/job-work?task=series"),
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
