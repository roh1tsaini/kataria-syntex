import { describe, expect, test } from "bun:test";
import { challanDraftSaveSchema } from "@kataria-syntex/shared/challan";
import { jobWorkBulkReturnSchema } from "@kataria-syntex/shared/job-work-flow";
import { reference, testFirm } from "../db/firm-fixture";
import { saveChallanDraft } from "./challan-drafts";
import {
  assignJobWorkLot,
  createBulkJobWorkReturns,
  createJobWorkReturn,
  deleteJobWorkReturn,
  getJobWorkRecordDetail,
  getNextNumbers,
  getPastCones,
  listJobWorkLots,
  listJobWorkRejects,
  listJobWorkWorkers,
  removeJobWorkRejects,
  reopenJobWorkLot,
  saveJobWorkRecord,
  updateJobWorkReturn,
} from "./job-work-flow";
import { changeOperationDeletion } from "./operation-records";
import { deleteOrder, restoreOrder } from "./orders-actions";

const back = (
  cones: number | null,
  rejectedCones = 0,
  rest: "pending" | "close" | "lost" = "pending",
) => ({
  date: "2026-11-05",
  cones,
  rejectedCones,
  rejectedKg: 0,
  note: "",
  rest,
});
const rejectsChanged = { code: "rejects_changed", status: 409 };

describe("sending", () => {
  test("blank lot and box numbers count on, past numbers typed by hand", async () => {
    const firm = testFirm();
    const { db, lot, send, all } = firm;
    await send(lot(10, { lotNo: "50", boxNo: "120" }));
    const { id } = await send(lot(10), lot(20));
    const { record } = await getJobWorkRecordDetail(db, "firm", id);
    expect(
      record.lots.map((item) => [item.lotNo, item.boxes[0]?.boxNo]),
    ).toEqual([
      ["51", "121"],
      ["52", "122"],
    ]);
    expect(await getNextNumbers(db, "firm")).toEqual({
      lot: 53,
      jobBox: 123,
      deliveryBox: 1,
    });
    // A blank never takes a number typed in the same save.
    const mixed = await send(lot(5), lot(5, { lotNo: "53" }));
    expect(mixed.lots.map((item) => item.lot_no)).toEqual(["54", "53"]);
    expect(all("select * from challan_numbers")).toHaveLength(3);
  });

  test("every box of a challan is numbered in one read and one write", async () => {
    const { lot, send, queries } = testFirm();
    queries.length = 0;
    await send(...Array.from({ length: 30 }, () => lot(10)));
    // A free Worker may make 50 requests in all.
    expect(queries.length).toBeLessThan(30);
  });

  test("a repeated save answers the first and saves nothing twice", async () => {
    const { db, auth, all, lot, jobWorkInput } = testFirm();
    const input = jobWorkInput([lot(10)]);
    const saved = reference();
    const first = await saveJobWorkRecord(db, auth, input, null, saved);
    expect(await saveJobWorkRecord(db, auth, input, null, saved)).toEqual(
      first,
    );
    expect(all("select * from job_work_lots")).toHaveLength(1);
    await expect(
      saveJobWorkRecord(db, auth, jobWorkInput([lot(11)]), null, saved),
    ).rejects.toMatchObject({ code: "operation_conflict" });
  });

  test("a repeated return, reject removal or draft is stored once", async () => {
    const { db, auth, all, lot, send } = testFirm();
    const id = (await send(lot(20))).lots[0]?.id ?? "";
    const [asReturn, asRemoval, asDraft] = [
      reference(),
      reference(),
      reference(),
    ];
    const giveBack = (cones = 5) =>
      createJobWorkReturn(db, auth, "firm", id, back(cones, 5), asReturn);
    const first = await giveBack();
    expect(await giveBack()).toEqual(first);
    await expect(giveBack(6)).rejects.toMatchObject({
      code: "operation_conflict",
    });
    expect(all("select * from job_work_returns")).toHaveLength(1);

    const remove = () =>
      removeJobWorkRejects(db, auth, "firm", id, { cones: 2 }, asRemoval);
    await remove();
    expect((await remove()).lot.availableRejectsCones).toBe(3);

    const draft = (id: string | null, operation: typeof asDraft) =>
      saveChallanDraft(
        db,
        auth,
        id,
        challanDraftSaveSchema.parse({
          revision: id ? 1 : null,
          fields: { companyId: "firm", challanType: "delivery", remarks: "x" },
        }),
        "firm",
        operation,
      );
    const made = await draft(null, asDraft);
    expect(await draft(null, asDraft)).toEqual(made);
    const edit = reference();
    expect((await draft(made.id, edit)).revision).toBe(2);
    expect((await draft(made.id, edit)).revision).toBe(2);
    expect(all("select * from challan_drafts")).toHaveLength(1);
  });

  test("every write locks the firm before it reads the firm's records", async () => {
    const { db, auth, lot, send, order, queries } = testFirm();
    const sent = await send(lot(20));
    const id = sent.lots[0]?.id ?? "";
    const [made] = await order({});
    const orderId = made?.id ?? "";
    const bulk = { lotIds: [id], date: "2026-11-05" };
    const writes: (() => Promise<unknown>)[] = [
      () => createJobWorkReturn(db, auth, "firm", id, back(5, 5), reference()),
      () =>
        removeJobWorkRejects(db, auth, "firm", id, { cones: 1 }, reference()),
      () => createBulkJobWorkReturns(db, auth, "firm", bulk),
      () => reopenJobWorkLot(db, auth, "firm", id),
      () => assignJobWorkLot(db, auth, "firm", id, { colorId: "red" }),
      () => send(lot(5)),
      () => deleteOrder(db, auth, "firm", orderId, 1),
      () => restoreOrder(db, auth, "firm", orderId),
    ];
    for (const write of writes) {
      queries.length = 0;
      await write();
      const records = queries.filter((query) =>
        /(from|into|update) `(companies|orders|job_work_\w+|operation_records)`/.test(
          query,
        ),
      );
      expect(records[0]).toMatch(/from `companies` .* for update$/);
    }
  });

  test("a repeat answers nothing once its return was undone", async () => {
    const { db, auth, lot, send } = testFirm();
    const id = (await send(lot(20))).lots[0]?.id ?? "";
    const once = reference();
    const giveBack = () =>
      createJobWorkReturn(db, auth, "firm", id, back(5), once);
    const made = await giveBack();
    await deleteJobWorkReturn(db, auth, "firm", made.return.id);
    await expect(giveBack()).rejects.toMatchObject({ code: "not_found" });
  });

  test("a live lot number is taken once, and an edit keeps its own lots", async () => {
    const { db, auth, all, lot, send, jobWorkInput } = testFirm();
    const taken = { code: "lot_number_taken", status: 409 };
    const sent = await send(lot(10, { lotNo: "A1" }));
    await expect(send(lot(10, { lotNo: " a1 " }))).rejects.toMatchObject(taken);
    const edit = (...lots: ReturnType<typeof lot>[]) =>
      saveJobWorkRecord(
        db,
        auth,
        jobWorkInput(lots, {}, 1),
        sent.id,
        reference(),
      );
    const kept = sent.lots[0]?.id;
    // The same lot id twice is one kept lot and one new one.
    await edit(
      lot(12, { lotNo: "A1", id: kept }),
      lot(5, { lotNo: "A2", id: kept }),
    );
    const lots = all("select * from job_work_lots order by position");
    expect(lots.map((item) => [item.id === kept, item.sent_cones])).toEqual([
      [true, 12],
      [false, 5],
    ]);
  });

  test("a lot in use is neither dropped, shrunk below its return nor deleted", async () => {
    const { db, auth, lot, send, jobWorkInput } = testFirm();
    const inUse = { code: "lot_in_use", status: 409 };
    const sent = await send(lot(20));
    const own = sent.lots[0]?.id ?? "";
    await createJobWorkReturn(db, auth, "firm", own, back(15), reference());
    const edit = (next: ReturnType<typeof lot>) =>
      saveJobWorkRecord(
        db,
        auth,
        jobWorkInput([next], {}, 1),
        sent.id,
        reference(),
      );
    await expect(edit(lot(20))).rejects.toMatchObject(inUse);
    await expect(edit(lot(14, { id: own }))).rejects.toMatchObject(inUse);
    await expect(
      changeOperationDeletion(db, auth, "job_work", "firm", sent.id, 1),
    ).rejects.toMatchObject(inUse);
    await edit(lot(15, { id: own }));
  });

  test("a lot that came back with more than was sent can still be edited", async () => {
    const { db, auth, lot, send, row, jobWorkInput } = testFirm();
    const sent = await send(lot(20));
    const own = sent.lots[0]?.id ?? "";
    await createJobWorkReturn(db, auth, "firm", own, back(22), reference());
    const edit = (cones: number) =>
      saveJobWorkRecord(
        db,
        auth,
        jobWorkInput([lot(cones, { id: own })], { remarks: "Urgent" }, 1),
        sent.id,
        reference(),
      );
    await expect(edit(19)).rejects.toMatchObject({ code: "lot_in_use" });
    await edit(20);
    expect(row("job_work_lots", own)).toMatchObject({ sent_cones: 20 });
  });

  test("an order deleted since stays on its lot when the challan is edited", async () => {
    const { db, auth, order, lot, send, jobWorkInput } = testFirm();
    const [first, second] = await order({}, {});
    if (!first || !second) throw new Error("No orders");
    const link = (orderId: string) => ({
      allocations: [{ orderId, orderNo: "", partyName: "", cones: null }],
    });
    const sent = await send(lot(20, link(first.id)));
    const own = sent.lots[0]?.id;
    for (const { id, revision } of [first, second])
      await deleteOrder(db, auth, "firm", id, revision);
    const edit = (orderId: string) =>
      saveJobWorkRecord(
        db,
        auth,
        jobWorkInput([lot(20, { id: own, ...link(orderId) })], {}, 1),
        sent.id,
        reference(),
      );
    await expect(edit(second.id)).rejects.toMatchObject({
      code: "invalid_request",
    });
    await edit(first.id);
  });

  test("a date moved over 1 April moves the financial year on the paper", async () => {
    const { db, auth, lot, send, jobWorkInput } = testFirm();
    const sent = await send(lot(20));
    await saveJobWorkRecord(
      db,
      auth,
      jobWorkInput(
        [lot(20, { id: sent.lots[0]?.id })],
        { date: "2027-04-01" },
        1,
      ),
      sent.id,
      reference(),
    );
    const { record } = await getJobWorkRecordDetail(db, "firm", sent.id);
    expect(record.financialYear).toBe("FY 2027-28");
  });
});

describe("returning", () => {
  test("returns add up until the lot closes, and lost cones are counted", async () => {
    const { db, auth, lot, send } = testFirm();
    const { lots } = await send(lot(20));
    const id = lots[0]?.id ?? "";
    const first = await createJobWorkReturn(
      db,
      auth,
      "firm",
      id,
      back(8),
      reference(),
    );
    expect(first.lot).toMatchObject({ state: "partial", pendingCones: 12 });
    const second = await createJobWorkReturn(
      db,
      auth,
      "firm",
      id,
      back(7, 2, "lost"),
      reference(),
    );
    expect(second.lot).toMatchObject({
      state: "returned",
      returnedCones: 15,
      goodCones: 13,
      lostCones: 5,
      pendingCones: 0,
    });
    const undone = await deleteJobWorkReturn(
      db,
      auth,
      "firm",
      second.return.id,
    );
    // Nobody marked these twelve as lost, so they are pending again.
    expect(undone.lot).toMatchObject({
      state: "partial",
      returnedCones: 8,
      lostCones: 0,
      pendingCones: 12,
    });
    await createJobWorkReturn(db, auth, "firm", id, back(12), reference());
    const opened = await reopenJobWorkLot(db, auth, "firm", id);
    expect(opened.lot).toMatchObject({ state: "partial", pendingCones: 0 });
  });

  test("two people counting one lot never return it twice", async () => {
    const { db, auth, lot, send, all } = testFirm();
    const id = (await send(lot(20))).lots[0]?.id ?? "";
    const count = () =>
      createJobWorkReturn(db, auth, "firm", id, back(20), reference());
    await count();
    await expect(count()).rejects.toMatchObject({
      code: "operation_revision_changed",
      status: 409,
    });
    expect(all("select * from job_work_returns")).toHaveLength(1);
  });

  test("a count, a changed return or a lot's color never saves over a newer one", async () => {
    const { db, auth, lot, send, order } = testFirm();
    const [made] = await order({});
    const id = (await send(lot(100))).lots[0]?.id ?? "";
    const seen = async () =>
      (
        await listJobWorkLots(
          db,
          { company: "firm", state: "all", ids: [id], unassigned: false },
          "s",
        )
      ).lots[0]?.updatedAt;
    const changed = { code: "operation_revision_changed", status: 409 };
    // The clock must move between two saves, as it does for two people.
    const later = () => Bun.sleep(2);

    const before = await seen();
    await later();
    const count = (cones: number) =>
      createJobWorkReturn(
        db,
        auth,
        "firm",
        id,
        { ...back(cones), lotUpdatedAt: before },
        reference(),
      );
    const { return: first } = await count(60);
    await expect(count(60)).rejects.toMatchObject(changed);

    const opened = await seen();
    await later();
    const change = (cones: number) =>
      updateJobWorkReturn(db, auth, "firm", first.id, {
        ...back(cones),
        lotUpdatedAt: opened,
      });
    await change(70);
    await expect(change(80)).rejects.toMatchObject(changed);
    // The same save again after a lost answer is not someone else's change.
    expect((await change(70)).return.cones).toBe(70);

    const shown = await seen();
    await later();
    const assign = (input: object) =>
      assignJobWorkLot(db, auth, "firm", id, { ...input, lotUpdatedAt: shown });
    const red = { colorId: "red", allocations: [] };
    await assign(red);
    await expect(
      assign({
        colorId: null,
        allocations: [{ orderId: made?.id ?? "", cones: 100 }],
      }),
    ).rejects.toMatchObject(changed);
    expect((await assign(red)).lot.colorId).toBe("red");
  });

  test("correcting what was sent settles the missing cones again", async () => {
    const { db, auth, lot, send, row, jobWorkInput } = testFirm();
    const counted = async (...returns: ReturnType<typeof back>[]) => {
      const sent = await send(lot(20));
      const own = sent.lots[0]?.id ?? "";
      for (const input of returns)
        await createJobWorkReturn(db, auth, "firm", own, input, reference());
      let revision = 0;
      return async (cones: number) => {
        await saveJobWorkRecord(
          db,
          auth,
          jobWorkInput([lot(cones, { id: own })], {}, ++revision),
          sent.id,
          reference(),
        );
        const { lost_cones, closed_at } = row("job_work_lots", own);
        return [lost_cones, closed_at ? "returned" : "out"];
      };
    };
    const lost = await counted(back(15, 0, "lost"));
    expect(await lost(18)).toEqual([3, "returned"]);
    const full = await counted(back(20));
    expect(await full(25)).toEqual([0, "out"]);
    expect(await full(20)).toEqual([0, "returned"]);
    const uncounted = await counted(back(null));
    expect(await uncounted(30)).toEqual([0, "returned"]);
  });

  test("marking as returned twice records one return", async () => {
    const { db, auth, lot, send, all } = testFirm();
    const { lots } = await send(lot(20), lot(10));
    const input = {
      lotIds: lots.map((item) => item.id),
      date: "2026-11-05",
    };
    const first = await createBulkJobWorkReturns(db, auth, "firm", input);
    expect(first.lots.map((item) => [item.state, item.counted])).toEqual([
      ["returned", false],
      ["returned", false],
    ]);
    await createBulkJobWorkReturns(db, auth, "firm", input);
    expect(all("select * from job_work_returns")).toHaveLength(2);
  });

  test("a job worker's whole list comes back in one go", async () => {
    const { db, auth, lot, send } = testFirm();
    const lotIds: string[] = [];
    for (let challan = 0; challan < 3; challan += 1) {
      const { lots } = await send(...Array.from({ length: 40 }, () => lot(5)));
      lotIds.push(...lots.map((item) => item.id));
    }
    const input = jobWorkBulkReturnSchema.parse({ lotIds, date: "2026-11-05" });
    const saved = await createBulkJobWorkReturns(db, auth, "firm", input);
    expect(saved.returnIds).toHaveLength(120);
    expect(saved.lots.every((item) => item.closedAt)).toBe(true);
  });

  test("another firm's lot or return is never found", async () => {
    const { db, auth, lot, send } = testFirm();
    const missing = { code: "not_found", status: 404 };
    const id = (await send(lot(20))).lots[0]?.id ?? "";
    const made = await createJobWorkReturn(
      db,
      auth,
      "firm",
      id,
      back(5),
      reference(),
    );
    for (const work of [
      () =>
        createJobWorkReturn(db, auth, "other-firm", id, back(1), reference()),
      () =>
        updateJobWorkReturn(db, auth, "other-firm", made.return.id, back(1)),
      () => deleteJobWorkReturn(db, auth, "other-firm", made.return.id),
      () => reopenJobWorkLot(db, auth, "other-firm", id),
      () => assignJobWorkLot(db, auth, "other-firm", id, { colorId: "red" }),
      () =>
        createBulkJobWorkReturns(db, auth, "other-firm", {
          lotIds: [id],
          date: "2026-11-05",
        }),
    ])
      await expect(work()).rejects.toMatchObject(missing);
  });
});

describe("rejects", () => {
  /** A lot of 20 that came back with 10 rejected. */
  async function rejected() {
    const firm = testFirm();
    const { db, auth, lot, send } = firm;
    const sourceId = (await send(lot(20))).lots[0]?.id ?? "";
    await createJobWorkReturn(
      db,
      auth,
      "firm",
      sourceId,
      back(20, 10),
      reference(),
    );
    const again = (cones: number) =>
      lot(cones, { redyeOf: [{ lotId: sourceId, lotNo: "", cones }] });
    return { ...firm, sourceId, again };
  }

  test("the same rejects are never sent twice, across saves or within one", async () => {
    const { db, send, again } = await rejected();
    await expect(send(again(6), again(6))).rejects.toMatchObject(
      rejectsChanged,
    );
    await send(again(4), again(2));
    await expect(send(again(6))).rejects.toMatchObject(rejectsChanged);
    expect((await listJobWorkRejects(db, "firm")).rejects).toMatchObject([
      { rejectedCones: 10, redyedCones: 6, availableCones: 4 },
    ]);
  });

  test("an edit may move its own rejects from one lot to another", async () => {
    const { db, auth, lot, send, again, jobWorkInput } = await rejected();
    const sent = await send(again(10), lot(5));
    await saveJobWorkRecord(
      db,
      auth,
      jobWorkInput([{ ...again(10), id: sent.lots[1]?.id }], {}, 1),
      sent.id,
      reference(),
    );
    expect((await listJobWorkRejects(db, "firm")).rejects).toEqual([]);
  });

  test("a deleted re-dye gives its rejects back and needs them to return", async () => {
    const { db, auth, send, again } = await rejected();
    const first = await send(again(10));
    const change = (revision: number | null) =>
      changeOperationDeletion(db, auth, "job_work", "firm", first.id, revision);
    await change(1);
    await change(null);
    await change(3);
    await send(again(3));
    await expect(change(null)).rejects.toMatchObject(rejectsChanged);
  });

  test("rejects taken off the list come back with a negative count", async () => {
    const { db, auth, send, again, sourceId } = await rejected();
    await send(again(4));
    const remove = (cones: number) =>
      removeJobWorkRejects(db, auth, "firm", sourceId, { cones }, reference());
    await expect(remove(7)).rejects.toMatchObject(rejectsChanged);
    expect((await remove(6)).lot.availableRejectsCones).toBe(0);
    expect((await remove(-2)).lot.availableRejectsCones).toBe(2);
    await expect(remove(-5)).rejects.toMatchObject(rejectsChanged);
  });
});

describe("order progress", () => {
  test("follows the lots for an order, also while the order is in the bin", async () => {
    const { db, auth, lot, send, order, row } = testFirm();
    const [first, second] = await order({}, {});
    const firstId = first?.id ?? "";
    const secondId = second?.id ?? "";
    expect(row("orders", firstId)).toMatchObject({
      to_send_cones: 100,
      need_to_send: 1,
    });
    const allocation = (orderId: string, cones: number) => ({
      orderId,
      orderNo: "",
      partyName: "",
      cones,
    });
    const { lots } = await send(
      lot(60, {
        allocations: [allocation(firstId, 40), allocation(secondId, 20)],
      }),
    );
    const lotId = lots[0]?.id ?? "";
    expect(row("orders", firstId)).toMatchObject({
      sent_cones: 40,
      to_send_cones: 60,
      pending_cones: 40,
      need_at_worker: 1,
    });
    expect(row("orders", secondId).sent_cones).toBe(20);

    await deleteOrder(db, auth, "firm", firstId, 1);
    await createJobWorkReturn(
      db,
      auth,
      "firm",
      lotId,
      back(60, 6),
      reference(),
    );
    await restoreOrder(db, auth, "firm", firstId);
    expect(row("orders", firstId)).toMatchObject({
      good_cones: 36,
      rejected_cones: 4,
      need_at_worker: 0,
      need_ready: 1,
      order_no: "ORD-1",
      target_cones: 100,
    });

    // Given to the second order alone, the first has nothing sent any more.
    const assigned = await assignJobWorkLot(db, auth, "firm", lotId, {
      colorId: "red",
      allocations: [allocation(secondId, 60)],
    });
    expect(assigned.lot).toMatchObject({
      colorLabel: "Red",
      allocations: [{ orderNo: "ORD-2", partyName: "Ramesh Textiles" }],
    });
    expect(row("orders", firstId).sent_cones).toBe(0);
    expect(row("orders", secondId).sent_cones).toBe(60);
  });
});

describe("reading", () => {
  test("lots are filtered, counted and paged by firm", async () => {
    const { db, auth, lot, send } = testFirm();
    const { lots } = await send(lot(20), lot(10, { colorId: "red" }), lot(5));
    const [a = "", b = ""] = lots.map((item) => item.id);
    await createJobWorkReturn(db, auth, "firm", a, back(20, 5), reference());
    await createJobWorkReturn(db, auth, "firm", b, back(4), reference());
    const list = (over: object, company = "firm") =>
      listJobWorkLots(
        db,
        { company, state: "all", unassigned: false, ...over },
        "scope",
      );
    const everything = await list({});
    expect(everything.summary).toEqual({
      total: 3,
      count: 3,
      openTotal: 2,
      outCount: 1,
      partialCount: 1,
      returnedCount: 1,
    });
    expect(everything.lots[0]).toMatchObject({
      challanNo: "JW-1",
      makeChallan: true,
      jobWorkerName: "Dye Works",
    });
    expect((await list({ state: "out" })).lots).toHaveLength(2);
    expect((await list({ q: "red" })).lots.map((item) => item.id)).toEqual([b]);
    expect((await list({ first: "2026-11-03" })).summary?.count).toBe(0);
    expect((await list({ last: "2026-11-02" })).summary?.count).toBe(3);
    expect((await list({}, "other-firm")).lots).toEqual([]);

    const redye = await send(
      lot(5, { redyeOf: [{ lotId: a, lotNo: "", cones: 5 }] }),
    );
    expect((await list({ redyeOf: [a] })).lots).toMatchObject([
      { id: redye.lots[0]?.id, redyeOf: [{ lotId: a, lotNo: "1", cones: 5 }] },
    ]);
  });

  test("a job worker's balance and the usual cone counts", async () => {
    const { db, auth, lot, send } = testFirm();
    const { lots } = await send(lot(20), lot(20), lot(8));
    await createJobWorkReturn(
      db,
      auth,
      "firm",
      lots[0]?.id ?? "",
      back(18, 3, "lost"),
      reference(),
    );
    expect((await listJobWorkWorkers(db, "firm")).workers).toMatchObject([
      {
        jobWorkerName: "Dye Works",
        sentCones: 48,
        goodCones: 15,
        rejectedCones: 3,
        lostCones: 2,
        pendingCones: 28,
        lotsOut: 2,
        conesOutNoOrder: 28,
        oldestOpenDate: "2026-11-02",
      },
    ]);
    const past = (filters: object) => getPastCones(db, "firm", filters);
    expect(await past({ worker: "worker", denier: "75d" })).toEqual({
      cones: [20, 8],
    });
    expect(await past({ denier: "100D" })).toEqual({ cones: [] });
  });
});
