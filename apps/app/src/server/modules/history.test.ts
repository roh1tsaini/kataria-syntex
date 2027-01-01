import { afterEach, describe, expect, setSystemTime, test } from "bun:test";
import { deleteChallanType, saveChallanType } from "./challan-types";
import { challanTypeHistory } from "./challan-history";
import { NO_ACCESS } from "@kataria-syntex/shared/access";
import { masterInputSchema } from "@kataria-syntex/shared/masters";
import { fixtureAuth } from "../db/auth-fixture";
import { reference, testFirm } from "../db/firm-fixture";
import { historyDatabase, type FixtureRow } from "../db/history-fixture";
import type { Actor } from "../auth/session";
import {
  createColorRecipe,
  deleteColorRecipe,
  restoreColorRecipe,
  updateColorRecipe,
} from "./color-recipes";
import {
  historyChanges,
  historyRowChanges,
  HistoryCursorError,
  listHistory,
  purgeExpiredHistory,
  recordHistory,
} from "./history";
import {
  assignJobWorkLot,
  createBulkJobWorkReturns,
  createJobWorkReturn,
  deleteJobWorkReturn,
  removeJobWorkRejects,
  reopenJobWorkLot,
  saveJobWorkRecord,
  updateJobWorkReturn,
} from "./job-work-flow";
import { deleteMaster, restoreMaster, saveMaster } from "./masters";
import { changeOperationDeletion, saveChallan } from "./operation-records";
import {
  changeOrderStatus,
  deleteOrder,
  restoreOrder,
  updateOrder,
} from "./orders-actions";

const ravi: Actor = {
  ...fixtureAuth("user-ravi"),
  name: "Ravi",
  role: "staff",
  access: NO_ACCESS,
};
const by = { actorId: "user-ravi", actorName: "Ravi" };

const recent = () => new Date(Date.now() - 86_400_000).toISOString();
const stamp = "2026-11-01T00:00:00.000Z";

/** Answers by the first matching pattern; a list answers call by call. */
function answers(
  table: [RegExp, FixtureRow[] | Error | FixtureRow[][]][],
): (query: string) => FixtureRow[] | Error {
  const calls = new Map<RegExp, number>();
  return (query) => {
    const found = table.find(([pattern]) => pattern.test(query));
    if (!found) return [];
    const [pattern, reply] = found;
    if (reply instanceof Error || !Array.isArray(reply[0]))
      return reply as FixtureRow[] | Error;
    const series = reply as FixtureRow[][];
    const call = calls.get(pattern) ?? 0;
    calls.set(pattern, call + 1);
    return series[Math.min(call, series.length - 1)] ?? [];
  };
}

const lastStatement = (queries: string[]) => queries.at(-1);

afterEach(() => setSystemTime());

describe("field comparison", () => {
  test("reports only what changed, with blanks as null", () => {
    expect(
      historyChanges(
        { Name: "A", Notes: "", Same: "x" },
        { Name: "B", Notes: null, Same: "x", Extra: "new" },
      ),
    ).toEqual([
      { field: "Name", before: "A", after: "B" },
      { field: "Extra", before: null, after: "new" },
    ]);
  });

  test("matches rows by id, so one removal does not change every row", () => {
    type Row = { id: string; cones: string };
    const changes = historyRowChanges<Row>(
      [
        { id: "a", cones: "1" },
        { id: "b", cones: "2" },
        { id: "c", cones: "3" },
      ],
      [
        { id: "a", cones: "1" },
        { id: "c", cones: "4" },
      ],
      {
        id: (row) => row.id,
        name: (_row, index) => `Row ${index + 1}`,
        fields: (row) => ({ cones: row.cones }),
        summary: (row) => `${row.cones} cones`,
      },
    );
    expect(changes).toEqual([
      { field: "Row 2, cones", before: "3", after: "4" },
      { field: "Row 2", before: "2 cones", after: null },
    ]);
  });
});

describe("recordHistory", () => {
  const entry = {
    area: "masters" as const,
    entityId: "id",
    title: "Color Maroon",
  };

  test("writes one insert and skips an edit that changed nothing", async () => {
    const fixture = historyDatabase("user-ravi");
    await fixture.db.transaction(async (tx) => {
      await recordHistory(tx, { id: "user-ravi", name: "Ravi" }, [
        { ...entry, action: "edited", changes: [] },
        { ...entry, action: "added" },
        { ...entry, action: "deleted" },
      ]);
    });
    expect(
      fixture.queries.filter((query) => query.startsWith("insert")),
    ).toHaveLength(1);
    expect(fixture.history.map((row) => row.action)).toEqual([
      "added",
      "deleted",
    ]);
  });

  test("writes nothing at all for an unchanged edit", async () => {
    const fixture = historyDatabase("user-ravi");
    await fixture.db.transaction(async (tx) => {
      await recordHistory(tx, { id: "user-ravi", name: "Ravi" }, [
        { ...entry, action: "edited" },
      ]);
    });
    expect(fixture.queries).toEqual(["BEGIN", "COMMIT"]);
  });

  test("keeps 40 changes, counts the rest and cuts long values", async () => {
    const fixture = historyDatabase("user-ravi");
    await fixture.db.transaction(async (tx) => {
      await recordHistory(tx, { id: "telegram:7", name: "Asha (Telegram)" }, [
        {
          ...entry,
          action: "edited",
          changes: Array.from({ length: 52 }, (_, index) => ({
            field: `Field ${index}`,
            before: null,
            after: "x".repeat(500),
          })),
        },
      ]);
    });
    const [saved] = fixture.history;
    expect(saved?.actorId).toBe("telegram:7");
    expect(saved?.changes).toHaveLength(41);
    expect(saved?.changes[0]?.after).toHaveLength(120);
    expect(saved?.changes[40]).toEqual({
      field: "More changes",
      before: null,
      after: "12 more",
    });
  });
});

describe("History of masters", () => {
  const color = {
    id: "color-1",
    name: "Maroon",
    created_at: stamp,
    updated_at: stamp,
  };
  const colorInput = (name: string) =>
    masterInputSchema.parse({ kind: "color", name });

  test("records an added color without a field list", async () => {
    const fixture = historyDatabase("user-ravi");
    await saveMaster(fixture.db, colorInput("Maroon"), ravi);
    expect(fixture.history).toEqual([
      expect.objectContaining({
        ...by,
        area: "masters",
        action: "added",
        title: "Color Maroon",
        companyId: null,
        changes: [],
      }),
    ]);
  });

  const colorEdit = () =>
    historyDatabase(
      "user-ravi",
      answers([
        [/^select `id` from `colors`/, [{ id: "color-1" }]],
        [/^select `id`, `name`, .* from `colors`/, [color]],
      ]),
    );

  test("records only the changed name, and nothing for no change", async () => {
    const edited = colorEdit();
    await saveMaster(edited.db, colorInput("Rust"), ravi, "color-1");
    expect(edited.history[0]).toMatchObject({
      action: "edited",
      title: "Color Rust",
      changes: [{ field: "Name", before: "Maroon", after: "Rust" }],
    });
    const same = colorEdit();
    await saveMaster(same.db, colorInput("  Maroon "), ravi, "color-1");
    expect(same.history).toEqual([]);
    expect(lastStatement(same.queries)).toBe("COMMIT");
  });

  test("records party addresses by their row", async () => {
    const party = {
      id: "party-1",
      name: "Ramesh Textiles",
      gstin: "",
      mobile: "",
    };
    const fixture = historyDatabase(
      "user-ravi",
      answers([
        [/^select `id` from `parties`/, [{ id: "party-1" }]],
        [/^select `id`, `name`, .* from `parties`/, [party]],
        [
          /from `locations`/,
          [
            { id: "a", party_id: "party-1", address: "Plot 1", position: 0 },
            { id: "b", party_id: "party-1", address: "Plot 2", position: 1 },
          ],
        ],
      ]),
    );
    await saveMaster(
      fixture.db,
      masterInputSchema.parse({
        kind: "party",
        name: "Ramesh Textiles",
        mobile: "9876543210",
        locations: [{ id: "a", address: "Plot 9" }],
      }),
      ravi,
      "party-1",
    );
    expect(fixture.history[0]).toMatchObject({
      title: "Party Ramesh Textiles",
      changes: [
        { field: "Phone", before: null, after: "+91 98765 43210" },
        { field: "Address 1", before: "Plot 1", after: "Plot 9" },
        { field: "Address 2", before: "Plot 2", after: null },
      ],
    });
  });

  test("records a firm under its own firm", async () => {
    const fixture = historyDatabase("user-ravi");
    const firm = await saveMaster(
      fixture.db,
      masterInputSchema.parse({ kind: "company", name: "Kataria Syntex" }),
      ravi,
    );
    expect(fixture.history[0]).toMatchObject({
      title: "Company Kataria Syntex",
      companyId: firm.id,
    });
  });

  test("records delete and restore with the right title", async () => {
    const deleted = historyDatabase(
      "user-ravi",
      answers([[/from `qualities`.*for update$/, [{ id: "q", name: "75D" }]]]),
    );
    await deleteMaster(deleted.db, ravi, "quality", "q");
    expect(deleted.history[0]).toMatchObject({
      action: "deleted",
      title: "Denier 75D",
      changes: [],
    });

    const restored = historyDatabase(
      "user-ravi",
      answers([
        [
          /^select `id`, `name`, `deleted_at` from `qualities`/,
          [{ id: "q", name: "75D", deleted_at: recent() }],
        ],
        [
          /^select `id`, `name`, .* from `qualities`/,
          [{ id: "q", name: "75D" }],
        ],
      ]),
    );
    await restoreMaster(restored.db, ravi, "quality", "q");
    expect(restored.history[0]).toMatchObject({
      action: "restored",
      title: "Denier 75D",
    });
  });

  test("a failed write leaves no entry", async () => {
    const fixture = historyDatabase(
      "user-ravi",
      answers([[/^insert into `change_history`/, new Error("disk full")]]),
    );
    await expect(
      saveMaster(fixture.db, colorInput("Maroon"), ravi),
    ).rejects.toThrow();
    expect(fixture.history).toEqual([]);
    expect(lastStatement(fixture.queries)).toBe("ROLLBACK");
  });
});

describe("History of color recipes", () => {
  const recipe = {
    id: "recipe-1",
    quality_id: "q1",
    color_id: "c1",
    note: "old note",
    swatch_hex: null,
    created_at: stamp,
    updated_at: stamp,
  };
  const save = {
    qualityId: "q1",
    colorId: "c1",
    note: "old note",
    swatchHex: null,
  };
  const masters: [RegExp, FixtureRow[]][] = [
    [
      /^select `qualities`\.`name`, `colors`\.`name` from `qualities` inner join/,
      [{ "qualities.name": "75D", "colors.name": "Red" }],
    ],
    [/from `qualities`/, [{ id: "q1", name: "75D" }]],
  ];
  const red: [RegExp, FixtureRow[]] = [
    /from `colors`/,
    [{ id: "c1", name: "Red" }],
  ];
  const current: [RegExp, FixtureRow[]] = [
    /^select `id`, .* from `color_recipes`.*for update$/,
    [recipe],
  ];
  const title = "Color recipe 75D, Red";

  test("records add, delete and restore by denier and color", async () => {
    const added = historyDatabase("user-ravi", answers([...masters, red]));
    await createColorRecipe(added.db, ravi, save);
    expect(added.history[0]).toMatchObject({
      ...by,
      area: "color_recipes",
      action: "added",
      title,
      changes: [],
    });

    const deleted = historyDatabase(
      "user-ravi",
      answers([
        [/^select `quality_id`, `color_id` from `color_recipes`/, [recipe]],
        ...masters,
      ]),
    );
    await deleteColorRecipe(deleted.db, ravi, "recipe-1");
    expect(deleted.history[0]).toMatchObject({ action: "deleted", title });

    const restored = historyDatabase(
      "user-ravi",
      answers([
        [current[0], [{ ...recipe, deleted_at: recent() }]],
        ...masters,
        red,
      ]),
    );
    await restoreColorRecipe(restored.db, ravi, "recipe-1");
    expect(restored.history[0]).toMatchObject({ action: "restored", title });
  });

  test("records only changed fields, by name", async () => {
    const noted = historyDatabase(
      "user-ravi",
      answers([current, ...masters, red]),
    );
    await updateColorRecipe(noted.db, ravi, "recipe-1", {
      ...save,
      note: "new note",
    });
    expect(noted.history[0]?.changes).toEqual([
      { field: "Note", before: "old note", after: "new note" },
    ]);

    const recolored = historyDatabase(
      "user-ravi",
      answers([
        current,
        ...masters,
        [/from `colors`/, [{ id: "c2", name: "Blue" }]],
      ]),
    );
    await updateColorRecipe(recolored.db, ravi, "recipe-1", {
      ...save,
      colorId: "c2",
    });
    expect(recolored.history[0]?.changes).toEqual([
      { field: "Color", before: "Red", after: "Blue" },
    ]);

    const same = historyDatabase(
      "user-ravi",
      answers([current, ...masters, red]),
    );
    await updateColorRecipe(same.db, ravi, "recipe-1", save);
    expect(same.history).toEqual([]);
  });
});

describe("History of orders", () => {
  test("records only what changed, by name, through an order's life", async () => {
    const { db, auth, order, logs } = testFirm();
    const [made] = await order({ targetCones: 10 });
    const id = made?.id ?? "";
    expect(logs()).toEqual([
      { area: "orders", action: "added", title: "Order ORD-1", changes: [] },
    ]);
    const input = {
      date: "2026-11-01",
      partyId: "party",
      deliveryLocationId: null,
      denier: "75D",
      colorId: null,
      jobWorkerId: null,
      targetKg: null,
      targetCones: 10,
      notes: null,
    };
    await updateOrder(db, auth, "firm", id, { ...input, revision: 1 });
    expect(logs()).toEqual([]);
    await updateOrder(db, auth, "firm", id, {
      ...input,
      partyId: "party-2",
      notes: "urgent",
      targetCones: 12,
      revision: 2,
    });
    expect(logs()).toMatchObject([
      {
        action: "edited",
        changes: [
          { field: "Party", before: "Ramesh Textiles", after: "Suresh Mills" },
          { field: "Target cones", before: "10", after: "12" },
          { field: "Notes", before: null, after: "urgent" },
        ],
      },
    ]);
    await changeOrderStatus(db, auth, "firm", id, {
      status: "completed",
      reason: null,
      revision: 3,
    });
    expect(logs()).toMatchObject([
      { changes: [{ field: "Status", before: "Open", after: "Completed" }] },
    ]);
    await deleteOrder(db, auth, "firm", id, 4);
    await restoreOrder(db, auth, "firm", id);
    expect(logs().map((row) => row.action)).toEqual(["deleted", "restored"]);
  });

  test("a save that fails after its entry leaves none", async () => {
    const { order, sqlite, logs } = testFirm();
    sqlite.exec(
      "create trigger lost before insert on stock_operations begin select raise(abort, 'connection lost'); end",
    );
    await expect(order()).rejects.toThrow();
    expect(logs()).toEqual([]);
  });
});

describe("History of job work", () => {
  test("records a send, its edit, its returns and its lot, by name", async () => {
    const { db, auth, lot, send, jobWorkInput, logs } = testFirm();
    const title = "Job Work Challan JW-1";
    const first = lot(10);
    const second = lot(5, { boxNo: "2" });
    const sent = await send(first, second);
    const [own = "", other = ""] = sent.lots.map((row) => row.id);
    expect(logs()).toEqual([
      {
        area: "job_work",
        action: "added",
        title: "Job Work JW-1",
        changes: [],
      },
    ]);
    const edit = (cones: string, remarks: string, revision: number) =>
      saveJobWorkRecord(
        db,
        auth,
        jobWorkInput(
          [
            {
              ...first,
              id: own,
              lotNo: "1",
              boxes: first.boxes.map((box) => ({ ...box, boxNo: "1", cones })),
            },
            { ...second, id: other, lotNo: "2" },
          ],
          { remarks },
          revision,
        ),
        sent.id,
        reference(),
      );
    await edit("12", "rush", 1);
    expect(logs()[0]?.changes).toEqual([
      { field: "Remarks", before: null, after: "rush" },
      { field: "Lot 1, box 1, cones", before: "10", after: "12" },
    ]);

    const back = {
      date: "2026-11-05",
      cones: 5,
      kg: 5,
      rejectedCones: 3,
      rejectedKg: 0,
      note: "",
    };
    const made = await createJobWorkReturn(
      db,
      auth,
      "firm",
      own,
      {
        ...back,
        rest: "pending",
      },
      reference(),
    );
    await updateJobWorkReturn(db, auth, "firm", made.return.id, back);
    await updateJobWorkReturn(db, auth, "firm", made.return.id, {
      ...back,
      cones: 8,
    });
    await removeJobWorkRejects(
      db,
      auth,
      "firm",
      own,
      { cones: 2 },
      reference(),
    );
    await assignJobWorkLot(db, auth, "firm", own, { colorId: "red" });
    await reopenJobWorkLot(db, auth, "firm", own);
    await deleteJobWorkReturn(db, auth, "firm", made.return.id);
    await createBulkJobWorkReturns(db, auth, "firm", {
      lotIds: [other],
      date: "2026-11-05",
    });
    await reopenJobWorkLot(db, auth, "firm", other);
    expect(
      logs().map((row) => [row.action, row.title, ...row.changes]),
    ).toEqual([
      ["added", `Return on ${title}, Lot 1`],
      [
        "edited",
        `Return on ${title}, Lot 1`,
        { field: "Cones", before: "5", after: "8" },
      ],
      [
        "edited",
        `${title}, Lot 1`,
        { field: "Rejects removed", before: "0", after: "2" },
      ],
      [
        "edited",
        `${title}, Lot 1`,
        { field: "Lot 1, color", before: null, after: "Red" },
      ],
      ["deleted", `Return on ${title}, Lot 1`],
      ["added", `Return on ${title}, Lot 2`],
      [
        "edited",
        `${title}, Lot 2`,
        { field: "Lot status", before: "Returned", after: "Out" },
      ],
    ]);
  });

  test("a send without a challan is known by its lot, deleted and restored too", async () => {
    const { db, auth, lot, jobWorkInput, logs } = testFirm();
    const { id } = await saveJobWorkRecord(
      db,
      auth,
      jobWorkInput([lot(5)], { makeChallan: false, typeId: null }),
      null,
      reference(),
    );
    await changeOperationDeletion(db, auth, "job_work", "firm", id, 1);
    await changeOperationDeletion(db, auth, "job_work", "firm", id, null);
    expect(logs().map((row) => [row.action, row.title])).toEqual([
      ["added", "Job Work lot 1"],
      ["deleted", "Job Work lot 1"],
      ["restored", "Job Work lot 1"],
    ]);
  });
});

describe("History of challans", () => {
  test("records a challan with the orders it finishes and reopens", async () => {
    const { db, auth, order, challanInput, deliver, logs } = testFirm();
    const orderId = (await order())[0]?.id ?? "";
    logs();
    const rows = [{ orderId }];
    const { id } = await deliver(
      challanInput(rows, {}, { finishOrderIds: [orderId] }),
    );
    const finished = (before: string, after: string) => ({
      area: "orders",
      action: "edited",
      title: "Order ORD-1",
      changes: [{ field: "Status", before, after }],
    });
    const title = "Delivery DC-1";
    expect(logs()).toEqual([
      { area: "challans", action: "added", title, changes: [] },
      finished("Open", "Completed"),
    ]);
    const edit = (row: object, revision: number) =>
      saveChallan(
        db,
        auth,
        challanInput(
          [{ ...rows[0], lotNo: "1", boxNo: "1", ...row }],
          {},
          { revision, finishOrderIds: [orderId] },
        ),
        id,
        reference(),
      );
    await edit({}, 1);
    expect(logs()).toEqual([]);
    await edit({ cones: "12" }, 2);
    expect(logs()).toMatchObject([
      { changes: [{ field: "Row 1, cones", before: "10", after: "12" }] },
    ]);
    await changeOperationDeletion(db, auth, "challan", "firm", id, 3);
    expect(logs()).toEqual([
      { area: "challans", action: "deleted", title, changes: [] },
      finished("Completed", "Open"),
    ]);
    await changeOperationDeletion(db, auth, "challan", "firm", id, null);
    expect(logs()).toMatchObject([{ action: "restored", title }]);
  });

  const firm: [RegExp, FixtureRow[]] = [/from `companies`/, [{ id: "firm" }]];
  const storedType: FixtureRow = {
    id: "dc1",
    company_id: "firm",
    name: "Delivery Challan",
    challan_type: "delivery",
    prefix: "KS/",
    suffix: "",
    terms: null,
    reset_on_financial_year: 0,
    created_at: stamp,
    updated_at: stamp,
  };
  const type = {
    companyId: "firm",
    name: "Delivery Challan",
    challanType: "delivery" as const,
    prefix: "KS/",
    suffix: "",
    terms: "",
    resetOnFinancialYear: false,
  };
  const withTypes = (printed: string[] = []) =>
    historyDatabase(
      "user-ravi",
      answers([
        firm,
        [/from `challan_types`/, [storedType]],
        [/from `operation_sequences`/, [{ next_number: 5 }]],
        [
          /from `operation_records`/,
          printed.map((challanNo) => ({ "": challanNo, date: "2026-11-03" })),
        ],
      ]),
    );

  test("records an added, a changed and a deleted challan type", async () => {
    const added = withTypes();
    await saveChallanType(added.db, ravi, { ...type, name: "Gate pass" }, null);
    expect(added.history).toEqual([
      expect.objectContaining({
        area: "challans",
        action: "added",
        title: "Gate pass challan type",
        companyId: "firm",
      }),
    ]);
    const changed = withTypes();
    await saveChallanType(changed.db, ravi, { ...type, prefix: "G/" }, "dc1");
    expect(changed.history).toEqual([
      expect.objectContaining({
        action: "edited",
        changes: [{ field: "Prefix", before: "KS/", after: "G/" }],
      }),
    ]);
    const same = withTypes();
    await saveChallanType(same.db, ravi, type, "dc1");
    expect(same.history).toEqual([]);
    const deleted = withTypes();
    await deleteChallanType(deleted.db, ravi, "firm", "dc1");
    expect(deleted.history).toEqual([
      expect.objectContaining({
        action: "deleted",
        title: "Delivery Challan challan type",
      }),
    ]);
  });

  test("records challan type kind under the Type field label", () => {
    const entry = challanTypeHistory(
      "edited",
      "firm",
      { ...type, id: "dc1", challanType: "delivery" },
      { ...type, id: "dc1", challanType: "custom" },
    );
    expect(entry.changes).toEqual([
      { field: "Type", before: "Print only", after: "Delivery" },
    ]);
  });

  test("refuses a repeated type name", async () => {
    await expect(
      saveChallanType(
        withTypes().db,
        ravi,
        { ...type, name: "delivery challan" },
        null,
      ),
    ).rejects.toMatchObject({ code: "challan_type_taken" });
  });
});

describe("reading History", () => {
  const now = new Date("2026-12-28T12:00:00.000Z");
  const row = (index: number): FixtureRow => ({
    id: `entry-${String(index).padStart(2, "0")}`,
    at: "2026-12-27T10:00:00.000Z",
    actor_name: "Ravi",
    area: "orders",
    action: "edited",
    title: "Order ORD-12",
    name: "Kataria Syntex",
    changes: '[{"field":"Notes","before":null,"after":"x"}]',
  });

  test("returns a page newest first with a cursor that resumes", async () => {
    setSystemTime(now);
    const first = historyDatabase("user-ravi", () =>
      Array.from({ length: 51 }, (_, index) => row(index)),
    );
    const page = await listHistory(first.db, {});
    expect(page.items).toHaveLength(50);
    expect(page.items[0]).toEqual({
      id: "entry-00",
      at: "2026-12-27T10:00:00.000Z",
      actorName: "Ravi",
      area: "orders",
      action: "edited",
      title: "Order ORD-12",
      companyName: "Kataria Syntex",
      changes: [{ field: "Notes", before: null, after: "x" }],
    });
    expect(first.queries[0]).toContain(
      "order by `change_history`.`at` desc, `change_history`.`id` desc",
    );
    expect(first.queries[0]).toContain("limit 51");

    const next = historyDatabase("user-ravi", () => []);
    expect(
      await listHistory(next.db, { cursor: page.nextCursor ?? "" }),
    ).toEqual({ items: [], nextCursor: null });
    expect(next.queries[0]).toContain("'entry-49'");
    expect(next.queries[0]).toContain("'2026-12-27T10:00:00.000Z'");
  });

  test("never returns entries older than 30 days", async () => {
    setSystemTime(now);
    const fixture = historyDatabase("user-ravi", () => []);
    await listHistory(fixture.db, {
      area: "orders",
      action: "edited",
      company: "firm",
      q: "Ravi ord",
    });
    const [query] = fixture.queries;
    expect(query).toContain("`change_history`.`at` >= '2026-11-28T12:00:00");
    for (const part of ["'orders'", "'edited'", "'firm'", "'ravi'", "'ord'"])
      expect(query).toContain(part);
  });

  test("reads a day as midnight to midnight in India", async () => {
    setSystemTime(now);
    const fixture = historyDatabase("user-ravi", () => []);
    await listHistory(fixture.db, {
      first: "2026-12-20",
      last: "2026-12-21",
    });
    const [query] = fixture.queries;
    // 18:30:00Z on the 19th starts the 20th; 18:30:00Z on the 21st is the 22nd.
    expect(query).toContain(
      "`change_history`.`at` >= '2026-12-19T18:30:00.000Z'",
    );
    expect(query).toContain(
      "`change_history`.`at` <= '2026-12-21T18:29:59.999Z'",
    );
  });

  test("refuses a cursor it did not write", async () => {
    const fixture = historyDatabase("user-ravi");
    await expect(
      listHistory(fixture.db, { cursor: "nonsense" }),
    ).rejects.toBeInstanceOf(HistoryCursorError);
    expect(fixture.queries).toEqual([]);
  });

  test("removes entries past 30 days in bounded batches", async () => {
    const statements: string[] = [];
    const fixture = historyDatabase("user-ravi", (query) => {
      statements.push(query);
      return [];
    });
    await purgeExpiredHistory(fixture.db, now);
    expect(statements).toEqual([
      expect.stringContaining(
        "delete from `change_history` where `change_history`.`at` < '2026-11-28T12:00:00",
      ),
    ]);
    expect(statements[0]).toContain("limit 500");
  });
});
