import { afterEach, describe, expect, setSystemTime, test } from "bun:test";
import { deleteChallanType, saveChallanType } from "./challan-types";
import { challanTypeHistory } from "./challan-history";
import { NO_ACCESS } from "@kataria-syntex/shared/access";
import {
  challanRecordSchema,
  challanSaveSchema,
} from "@kataria-syntex/shared/challan";
import { jobWorkRecordSchema } from "@kataria-syntex/shared/job-work-flow";
import { masterInputSchema } from "@kataria-syntex/shared/masters";
import { fixtureAuth } from "../db/auth-fixture";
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
import {
  changeOperationDeletion,
  saveOperationRecord,
} from "./operation-records";
import {
  changeOrderStatus,
  createOrder,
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
const operation = () => ({
  id: "b146e1e0-d7cb-4ee4-bd2c-139d5826a7b4",
  createdAt: new Date().toISOString(),
});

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
        { field: "Mobile", before: null, after: "+91 98765 43210" },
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
  const order: FixtureRow = {
    id: "order-1",
    company_id: "firm",
    number: 12,
    date: "2026-11-01",
    party_id: "p1",
    status: "open",
    revision: 1,
    created_by: "user-ravi",
    created_at: stamp,
    updated_at: stamp,
  };
  const line: FixtureRow = {
    id: "line-1",
    order_id: "order-1",
    position: 0,
    denier: "75D",
    target_cones: 10,
    status: "open",
    created_at: stamp,
    updated_at: stamp,
  };
  const parties = [
    { id: "p1", name: "Ramesh Textiles" },
    { id: "p2", name: "Suresh Mills" },
  ];
  const newLine = {
    denier: "75D",
    colorId: null,
    jobWorkerId: null,
    targetKg: null,
    targetCones: 10,
  };
  const keptLine = { id: "line-1", ...newLine };
  const input = {
    date: "2026-11-01",
    dueDate: null,
    partyId: "p1",
    deliveryLocationId: null,
    notes: null,
    lines: [keptLine],
  };
  const reads = (after: Partial<FixtureRow>, afterLine = line) =>
    answers([
      [
        /^select .* from `orders`/,
        [[order], [{ ...order, ...after }]] as FixtureRow[][],
      ],
      [
        /^select .* from `order_lines` left join/,
        [[line], [afterLine]] as FixtureRow[][],
      ],
      [/^select `id`, `position`|^select `id`, `order_id`/, [[line]]],
      [
        /^select `id`, .* from `order_lines` where/,
        [{ ...line }] as FixtureRow[],
      ],
      [/^select `id`, `name` from `parties` where `parties`\.`id` in/, parties],
      [/from `parties`.*for update$/, [{ id: "p1" }]],
      [/from `qualities`/, [{ name: "75D" }]],
    ]);
  const title = "Order ORD-12";

  test("records changed fields with names, rows by number", async () => {
    const fixture = historyDatabase(
      "user-ravi",
      reads(
        { party_id: "p2", notes: "urgent", revision: 2 },
        { ...line, target_cones: 12 },
      ),
    );
    await updateOrder(fixture.db, ravi, "firm", "order-1", {
      ...input,
      partyId: "p2",
      notes: "urgent",
      lines: [{ ...keptLine, targetCones: 12 }],
      revision: 1,
    });
    expect(fixture.history).toEqual([
      expect.objectContaining({
        ...by,
        area: "orders",
        action: "edited",
        title,
        companyId: "firm",
        changes: [
          { field: "Party", before: "Ramesh Textiles", after: "Suresh Mills" },
          { field: "Notes", before: null, after: "urgent" },
          { field: "Row 1, target cones", before: "10", after: "12" },
        ],
      }),
    ]);
  });

  test("records nothing for an edit that changes nothing", async () => {
    const fixture = historyDatabase("user-ravi", reads({ revision: 2 }));
    await updateOrder(fixture.db, ravi, "firm", "order-1", {
      ...input,
      revision: 1,
    });
    expect(fixture.history).toEqual([]);
    expect(lastStatement(fixture.queries)).toBe("COMMIT");
  });

  test("records a finished row and the order status it moved", async () => {
    const fixture = historyDatabase(
      "user-ravi",
      answers([
        [
          /^select .* from `orders`/,
          [[order], [{ ...order, status: "completed" }]] as FixtureRow[][],
        ],
        [
          /^select .* from `order_lines` left join/,
          [{ ...line, status: "completed" }],
        ],
        [/^select .* from `order_lines` where/, [line]],
        [/from `parties`/, parties],
      ]),
    );
    await changeOrderStatus(fixture.db, ravi, "firm", "order-1", {
      target: "order",
      status: "completed",
      reason: null,
      revision: 1,
    });
    expect(fixture.history[0]).toMatchObject({
      action: "edited",
      title,
      changes: [
        { field: "Status", before: "Open", after: "Completed" },
        { field: "Row 1, status", before: "Open", after: "Finished" },
      ],
    });
  });

  test("records delete and restore", async () => {
    const deleted = historyDatabase("user-ravi", reads({}));
    await deleteOrder(deleted.db, ravi, "firm", "order-1", 1);
    expect(deleted.history[0]).toMatchObject({
      action: "deleted",
      title,
      changes: [],
    });

    const restored = historyDatabase(
      "user-ravi",
      answers([[/from `orders`/, [{ ...order, deleted_at: recent() }]]]),
    );
    await restoreOrder(restored.db, ravi, "firm", "order-1");
    expect(restored.history[0]).toMatchObject({ action: "restored", title });
  });

  const create = (failing?: RegExp) => {
    let id = "";
    let receipt: FixtureRow | undefined;
    const fixture = historyDatabase("user-ravi", (query) => {
      if (failing?.test(query)) return new Error("connection lost");
      if (query.startsWith("insert into `orders`"))
        id = /[0-9a-f]{8}-[0-9a-f-]{27,}/.exec(query)?.[0] ?? "";
      if (/from `stock_operations`/.test(query))
        return receipt ? [receipt] : [];
      if (query.startsWith("update `stock_operations`"))
        receipt = {
          created_at: request.createdAt,
          scope: "order_create",
          request_hash: hash(fixture.queries),
          state: "committed",
          result_version: 1,
          result: /`result` = '((?:[^'\\]|\\.)*)'/
            .exec(query)?.[1]
            ?.replace(/\\(.)/g, "$1") as string,
        };
      if (/from `companies`/.test(query)) return [{ id: "firm" }];
      if (/from `qualities`/.test(query)) return [{ name: "75D" }];
      if (/from `order_lines` left join/.test(query))
        return [{ ...line, order_id: id }];
      if (/from `parties`/.test(query)) return parties;
      return [];
    });
    const hash = (queries: string[]) =>
      /[0-9a-f]{64}/.exec(
        queries.find((q) => q.startsWith("insert into `stock_operations`")) ??
          "",
      )?.[0] ?? "";
    const request = operation();
    const run = () =>
      createOrder(
        fixture.db,
        ravi,
        { ...input, companyId: "firm", lines: [newLine] },
        request,
      );
    return { fixture, run };
  };

  test("records a new order once, also when the save is retried", async () => {
    const { fixture, run } = create();
    await run();
    await run();
    expect(fixture.history).toEqual([
      expect.objectContaining({
        action: "added",
        title: "Order ORD-1",
        changes: [],
      }),
    ]);
  });

  test("a save that fails after its entry leaves none", async () => {
    const { fixture, run } = create(/^update `stock_operations`/);
    await expect(run()).rejects.toThrow();
    expect(
      fixture.queries.some((q) => q.startsWith("insert into `change_history`")),
    ).toBe(true);
    expect(fixture.history).toEqual([]);
    expect(lastStatement(fixture.queries)).toBe("ROLLBACK");
  });
});

describe("History of job work", () => {
  const box = {
    key: "box-1",
    boxNo: "1",
    cones: "10",
    grossKg: "30",
    packingTareKg: "0",
    skipTareIds: [],
    packType: "box" as const,
  };
  const saved = jobWorkRecordSchema.parse({
    companyId: "firm",
    date: "2026-11-02",
    jobWorkerId: "worker",
    jobWorkerName: "Dye Works",
    typeId: "jw1",
    typeName: "Job Work Challan",
    remarks: "",
    tareItems: [],
    id: "record-1",
    revision: 1,
    updatedAt: stamp,
    challanNo: "JW-7",
    lots: [
      {
        key: "lot-key",
        id: "lot-1",
        lotNo: "5",
        denier: "75D",
        sentCones: 10,
        sentKg: 30,
        boxes: [box],
      },
    ],
    totalLots: 1,
    totalBoxes: 1,
    totalCones: 10,
    totalGrossKg: 30,
    totalLessKg: 0,
    totalNetKg: 30,
  });
  const recordRow = {
    id: "record-1",
    company_id: "firm",
    kind: "job_work",
    date: "2026-11-02",
    data: JSON.stringify(saved),
    updated_at: stamp,
    challanNo: "JW-7",
    makeChallan: 1,
    typeId: "jw1",
    typeName: "Job Work Challan",
  };
  const lot: FixtureRow = {
    id: "lot-1",
    record_id: "record-1",
    company_id: "firm",
    position: 0,
    lot_no: "5",
    denier: "75D",
    job_worker_id: "worker",
    date: "2026-11-02",
    sent_cones: 10,
    sent_kg: 30,
    is_redye: 0,
    lost_cones: 0,
    lost_kg: 0,
    rejects_removed_cones: 0,
    updated_at: stamp,
  };
  const returned: FixtureRow = {
    id: "return-1",
    lot_id: "lot-1",
    company_id: "firm",
    date: "2026-11-05",
    cones: 5,
    kg: 14,
    rejected_cones: 3,
    rejected_kg: 0,
    note: "",
    created_by: "user-ravi",
    created_at: stamp,
  };
  const base: [RegExp, FixtureRow[]][] = [
    [/from `companies`/, [{ id: "firm" }]],
    [/from `operation_records`/, [recordRow]],
    [/from `parties`/, [{ id: "worker", name: "Dye Works" }]],
    [/from `colors`/, [{ id: "red", name: "Red" }]],
  ];
  const jobWork = (table: [RegExp, FixtureRow[] | FixtureRow[][]][] = []) =>
    historyDatabase(
      "user-ravi",
      answers([
        ...table,
        [/from `job_work_lots`/, [lot]],
        [/from `job_work_returns`/, [returned]],
        ...base,
      ]),
    );
  const title = "Job Work Challan JW-7";

  const newLot = {
    key: "lot-key",
    lotNo: "",
    denier: "75D",
    colorId: null,
    colorLabel: "",
    allocations: [],
    redyeOf: [],
    boxes: [box],
  };
  const keptLot = { ...newLot, id: "lot-1", lotNo: "5" };
  const fields = {
    companyId: "firm",
    date: "2026-11-02",
    jobWorkerId: "worker",
    jobWorkerName: "Dye Works",
    deliveryLocationId: null,
    deliveryLocationLabel: "",
    remarks: "",
    makeChallan: true,
    tareItems: [],
    typeId: "jw1",
    typeName: "Job Work Challan",
    lots: [keptLot],
  };
  const edit = (next: typeof fields, request = operation()) => {
    const fixture = jobWork([
      // No returns, re-dyes or deliveries yet, so the lot is free to change.
      [/from `job_work_returns`/, []],
    ]);
    const run = () =>
      saveJobWorkRecord(
        fixture.db,
        ravi,
        { revision: 1, reason: "fix", draftId: null, fields: next },
        "record-1",
        request,
      );
    return { fixture, run };
  };

  test("records a new send without a challan by its lot", async () => {
    const fixture = historyDatabase(
      "user-ravi",
      answers([
        [/^select `next_number`/, [{ next_number: 41 }]],
        [/from `job_work_lots`/, []],
        ...base,
      ]),
    );
    await saveJobWorkRecord(
      fixture.db,
      ravi,
      {
        revision: null,
        reason: "",
        draftId: null,
        fields: { ...fields, makeChallan: false, lots: [newLot] },
      },
      null,
      operation(),
    );
    expect(fixture.history).toEqual([
      expect.objectContaining({
        ...by,
        area: "job_work",
        action: "added",
        title: "Job Work lot 41",
        companyId: "firm",
        changes: [],
      }),
    ]);
  });

  test("records changed boxes and lot totals on an edit", async () => {
    const { fixture, run } = edit({
      ...fields,
      remarks: "rush",
      lots: [{ ...keptLot, boxes: [{ ...box, cones: "12" }] }],
    });
    await run();
    expect(fixture.history[0]).toMatchObject({
      action: "edited",
      title,
      changes: [
        { field: "Remarks", before: null, after: "rush" },
        { field: "Lot 5, box 1, cones", before: "10", after: "12" },
      ],
    });
  });

  test("records nothing for a send saved unchanged", async () => {
    const { fixture, run } = edit(fields);
    await run();
    expect(fixture.history).toEqual([]);
    expect(lastStatement(fixture.queries)).toBe("COMMIT");
  });

  test("records an added return", async () => {
    const fixture = jobWork();
    await createJobWorkReturn(fixture.db, ravi, "firm", "lot-1", {
      date: "2026-11-05",
      cones: 2,
      rejectedCones: 0,
      rejectedKg: 0,
      note: "",
      rest: "pending",
    });
    expect(fixture.history[0]).toMatchObject({
      ...by,
      action: "added",
      title: `Return on ${title}, Lot 5`,
      changes: [],
    });
  });

  test("records one entry for each lot of a bulk return", async () => {
    const fixture = jobWork([
      [/from `job_work_lots`/, [lot, { ...lot, id: "lot-2", lot_no: "6" }]],
    ]);
    await createBulkJobWorkReturns(fixture.db, ravi, "firm", {
      lotIds: ["lot-1", "lot-2"],
      date: "2026-11-05",
    });
    expect(fixture.history.map((row) => row.title)).toEqual([
      `Return on ${title}, Lot 5`,
      `Return on ${title}, Lot 6`,
    ]);
  });

  test("records what a return edit changed, and a deleted return", async () => {
    const edited = jobWork();
    await updateJobWorkReturn(edited.db, ravi, "firm", "return-1", {
      date: "2026-11-05",
      cones: 8,
      kg: 14,
      rejectedCones: 3,
      rejectedKg: 0,
      note: "",
    });
    expect(edited.history[0]).toMatchObject({
      action: "edited",
      title: `Return on ${title}, Lot 5`,
      changes: [{ field: "Cones", before: "5", after: "8" }],
    });

    const same = jobWork();
    await updateJobWorkReturn(same.db, ravi, "firm", "return-1", {
      date: "2026-11-05",
      cones: 5,
      kg: 14,
      rejectedCones: 3,
      rejectedKg: 0,
      note: "",
    });
    expect(same.history).toEqual([]);

    const deleted = jobWork();
    await deleteJobWorkReturn(deleted.db, ravi, "firm", "return-1");
    expect(deleted.history[0]).toMatchObject({
      action: "deleted",
      title: `Return on ${title}, Lot 5`,
    });
  });

  test("records a reopened lot, and nothing when it is already open", async () => {
    const closed = jobWork([
      [/from `job_work_lots`/, [{ ...lot, closed_at: stamp, lost_cones: 2 }]],
    ]);
    await reopenJobWorkLot(closed.db, ravi, "firm", "lot-1");
    expect(closed.history[0]).toMatchObject({
      action: "edited",
      title: `${title}, Lot 5`,
      changes: [
        { field: "Lot status", before: "Returned", after: "Out" },
        { field: "Lost cones", before: "2", after: "0" },
      ],
    });
    const open = jobWork();
    await reopenJobWorkLot(open.db, ravi, "firm", "lot-1");
    expect(open.history).toEqual([]);
  });

  test("records an assigned color by its name", async () => {
    const fixture = jobWork();
    await assignJobWorkLot(fixture.db, ravi, "firm", "lot-1", {
      colorId: "red",
    });
    expect(fixture.history[0]).toMatchObject({
      action: "edited",
      changes: [{ field: "Lot 5, color", before: null, after: "Red" }],
    });
  });

  test("records removed rejects", async () => {
    const fixture = jobWork();
    await removeJobWorkRejects(fixture.db, ravi, "firm", "lot-1", {
      cones: 2,
    });
    expect(fixture.history[0]).toMatchObject({
      action: "edited",
      changes: [{ field: "Rejects removed", before: "0", after: "2" }],
    });
  });

  test("records a deleted and a restored send", async () => {
    const deleted = jobWork([[/from `job_work_lots`/, []]]);
    await changeOperationDeletion(deleted.db, ravi, "job_work", "record-1", {
      revision: 1,
      company: "firm",
    });
    expect(deleted.history[0]).toMatchObject({
      area: "job_work",
      action: "deleted",
      title,
    });

    const restored = jobWork([
      [/from `job_work_lots`/, []],
      [/from `operation_records`/, [{ ...recordRow, deleted_at: recent() }]],
    ]);
    await changeOperationDeletion(
      restored.db,
      ravi,
      "job_work",
      "record-1",
      null,
      "firm",
    );
    expect(restored.history[0]).toMatchObject({ action: "restored", title });
  });
});

describe("History of challans", () => {
  const row = {
    key: "r1",
    boxNo: "1",
    lotNo: "5",
    denier: "75D",
    colorId: null,
    colorLabel: "",
    bags: "1",
    cones: "10",
    grossKg: "10",
    packingTareKg: "0",
    skipTareIds: [],
    packType: "box" as const,
  };
  const rows = [row];
  const fields = {
    companyId: "firm",
    challanType: "delivery" as const,
    typeId: "dc1",
    typeName: "Delivery Challan",
    date: "2026-11-03",
    partyId: "p1",
    partyName: "Ramesh Textiles",
    deliveryLocationId: null,
    deliveryLocationLabel: "",
    remarks: "",
    rows,
  };
  const save = (revision: number | null, over = {}) =>
    challanSaveSchema.parse({
      revision,
      reason: revision === null ? "" : "fix",
      fields: { ...fields, ...over },
    });
  const stored = challanRecordSchema.parse({
    ...save(null).fields,
    id: "challan-1",
    revision: 1,
    updatedAt: stamp,
    challanNo: "DC1-15",
    financialYear: "2026-27",
    finishLineIds: [],
    reason: "",
    totalRows: 1,
    totalBags: 1,
    totalCones: 10,
    totalGrossKg: 10,
    totalLessKg: 0,
    totalNetKg: 10,
  });
  const storedRow = {
    id: "challan-1",
    kind: "challan",
    company_id: "firm",
    date: "2026-11-03",
    data: JSON.stringify(stored),
    updated_at: stamp,
  };
  const finishing: FixtureRow = {
    id: "line-1",
    order_id: "order-1",
    position: 0,
    "order_lines.status": "open",
    "orders.status": "open",
    number: 12,
  };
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
  const title = "Delivery Challan DC1-15";
  const firm: [RegExp, FixtureRow[]] = [/from `companies`/, [{ id: "firm" }]];
  const base: [RegExp, FixtureRow[]][] = [
    firm,
    [/from `parties`/, [{ id: "p1", name: "Ramesh Textiles" }]],
  ];

  test("records a new challan and the order rows it finishes", async () => {
    const fixture = historyDatabase(
      "user-ravi",
      answers([
        [/^select `next_number`/, [{ next_number: 15 }]],
        [/from `challan_types`/, [{ ...storedType, prefix: "DC1" }]],
        [
          /^select .* from `order_lines` inner join `orders`.*in \('line-1'\).*<> 'cancelled'/,
          [finishing],
        ],
        [/^select `status` from `order_lines`/, [{ status: "completed" }]],
        ...base,
      ]),
    );
    await saveOperationRecord(
      fixture.db,
      ravi,
      {
        kind: "challan",
        input: { ...save(null), finishLineIds: ["line-1"] },
      },
      null,
      operation(),
    );
    expect(fixture.history).toEqual([
      expect.objectContaining({
        ...by,
        area: "challans",
        action: "added",
        title,
        companyId: "firm",
        changes: [],
      }),
      expect.objectContaining({
        area: "orders",
        action: "edited",
        title: "Order ORD-12",
        changes: [
          { field: "Status", before: "Open", after: "Completed" },
          { field: "Row 1, status", before: "Open", after: "Finished" },
        ],
      }),
    ]);
    expect(
      fixture.queries.filter((q) =>
        q.startsWith("insert into `change_history`"),
      ),
    ).toHaveLength(1);
  });

  const edit = (over = {}) => {
    const fixture = historyDatabase(
      "user-ravi",
      answers([[/from `operation_records`/, [storedRow]], ...base]),
    );
    const run = () =>
      saveOperationRecord(
        fixture.db,
        ravi,
        { kind: "challan", input: save(1, over) },
        "challan-1",
        operation(),
      );
    return { fixture, run };
  };

  test("records changed rows, and nothing for an unchanged save", async () => {
    const changed = edit({ rows: [{ ...row, cones: "12" }] });
    await changed.run();
    expect(changed.fixture.history).toEqual([
      expect.objectContaining({
        action: "edited",
        title,
        changes: [{ field: "Row 1, cones", before: "10", after: "12" }],
      }),
    ]);
    const same = edit();
    await same.run();
    expect(same.fixture.history).toEqual([]);
    expect(lastStatement(same.fixture.queries)).toBe("COMMIT");
  });

  test("records delete, with the rows it reopens, and restore", async () => {
    const deleted = historyDatabase(
      "user-ravi",
      answers([
        [/from `operation_records`/, [storedRow]],
        [
          /^select .* from `order_lines` inner join `orders`.*`finished_by` = /,
          [
            {
              ...finishing,
              "order_lines.status": "completed",
              "orders.status": "completed",
            },
          ],
        ],
        [/^select `status` from `order_lines`/, [{ status: "open" }]],
        ...base,
      ]),
    );
    await changeOperationDeletion(deleted.db, ravi, "challan", "challan-1", {
      revision: 1,
      company: "firm",
    });
    expect(deleted.history.map((row) => [row.action, row.title])).toEqual([
      ["deleted", title],
      ["edited", "Order ORD-12"],
    ]);

    const restored = historyDatabase(
      "user-ravi",
      answers([
        [/from `operation_records`/, [{ ...storedRow, deleted_at: recent() }]],
        ...base,
      ]),
    );
    await changeOperationDeletion(
      restored.db,
      ravi,
      "challan",
      "challan-1",
      null,
      "firm",
    );
    expect(restored.history).toEqual([
      expect.objectContaining({ action: "restored", title }),
    ]);
  });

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

  test("never returns entries older than 90 days", async () => {
    setSystemTime(now);
    const fixture = historyDatabase("user-ravi", () => []);
    await listHistory(fixture.db, {
      area: "orders",
      action: "edited",
      company: "firm",
      q: "Ravi ord",
    });
    const [query] = fixture.queries;
    expect(query).toContain("`change_history`.`at` >= '2026-09-29T12:00:00");
    for (const part of ["'orders'", "'edited'", "'firm'", "'ravi'", "'ord'"])
      expect(query).toContain(part);
  });

  test("refuses a cursor it did not write", async () => {
    const fixture = historyDatabase("user-ravi");
    await expect(
      listHistory(fixture.db, { cursor: "nonsense" }),
    ).rejects.toBeInstanceOf(HistoryCursorError);
    expect(fixture.queries).toEqual([]);
  });

  test("removes entries past 90 days in bounded batches", async () => {
    const statements: string[] = [];
    const fixture = historyDatabase("user-ravi", (query) => {
      statements.push(query);
      return [];
    });
    await purgeExpiredHistory(fixture.db, now);
    expect(statements).toEqual([
      expect.stringContaining(
        "delete from `change_history` where `change_history`.`at` < '2026-09-29T12:00:00",
      ),
    ]);
    expect(statements[0]).toContain("limit 500");
  });
});
