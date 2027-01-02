import { describe, expect, test } from "bun:test";
import { reference, testFirm } from "../db/firm-fixture";
import {
  changeOperationDeletion,
  getChallanDetail,
  saveChallan,
} from "./operation-records";
import { changeOrderStatus, deleteOrder, updateOrder } from "./orders-actions";

const refused = { code: "invalid_request", status: 400 };

describe("saving a challan", () => {
  test("settles its number, names, weights and blank lot and box numbers", async () => {
    const { db, challanInput, deliver } = testFirm();
    const { id } = await deliver(
      challanInput(
        [
          { lotKey: "a", grossKg: "12", packingTareKg: "1.5" },
          { lotKey: "a" },
          { lotNo: "9", boxNo: "40" },
          {},
        ],
        { deliveryLocationId: "gate", partyName: "Forged" },
      ),
    );
    const { record } = await getChallanDetail(db, "firm", id);
    expect(record).toMatchObject({
      challanNo: "DC-1",
      partyName: "Ramesh Textiles",
      deliveryLocationLabel: "Gate 2, Surat",
      totalNetKg: 40.5,
    });
    expect(record.rows.map((row) => [row.lotNo, row.boxNo])).toEqual([
      ["1", "1"],
      ["1", "2"],
      ["9", "40"],
      ["10", "41"],
    ]);
    await expect(getChallanDetail(db, "other-firm", id)).rejects.toMatchObject({
      status: 404,
    });
  });

  test("a repeated save answers the first, and another body conflicts", async () => {
    const { db, auth, all, challanInput } = testFirm();
    const saved = reference();
    const save = (cones: string) =>
      saveChallan(db, auth, challanInput([{ cones }]), null, saved);
    const first = await save("10");
    expect(await save("10")).toEqual(first);
    await expect(save("11")).rejects.toMatchObject({
      code: "operation_conflict",
    });
    expect(all("select * from operation_records")).toHaveLength(1);
  });

  test("a line names only a live order of the same party and firm", async () => {
    const { order, lot, send, challanInput, deliver } = testFirm();
    const own = (await order())[0]?.id;
    const others = (await order({ partyId: "party-2" }))[0]?.id;
    const lotId = (await send(lot(10))).lots[0]?.id;
    await expect(
      deliver(challanInput([{ orderId: others }])),
    ).rejects.toMatchObject(refused);
    await expect(
      deliver(challanInput([{ orderId: own }], { companyId: "other-firm" })),
    ).rejects.toMatchObject(refused);
    await expect(
      deliver(challanInput([{ lotId: "nowhere" }])),
    ).rejects.toMatchObject(refused);
    await expect(
      deliver(challanInput([{ colorId: "gone-color" }])),
    ).rejects.toMatchObject(refused);
    await deliver(challanInput([{ orderId: own, lotId }]));
  });

  test("an order is delivered, finished and reopened with its challan", async () => {
    const { db, auth, order, row, challanInput, deliver } = testFirm();
    const [first = "", second = ""] = (await order({}, {})).map(
      (item) => item.id,
    );
    const { id } = await deliver(
      challanInput(
        [{ orderId: first }, { orderId: second, cones: "30" }],
        {},
        { finishOrderIds: [first] },
      ),
    );
    expect(row("orders", first)).toMatchObject({
      delivered_cones: 10,
      status: "completed",
      finished_by: id,
      need_to_send: 0,
    });
    expect(row("orders", second)).toMatchObject({
      delivered_cones: 30,
      to_send_cones: 70,
      status: "open",
    });
    // The edit drops the second order and no longer finishes the first.
    await saveChallan(
      db,
      auth,
      challanInput([{ orderId: first, cones: "15" }], {}, { revision: 1 }),
      id,
      reference(),
    );
    expect(row("orders", first)).toMatchObject({
      delivered_cones: 15,
      status: "open",
      finished_by: null,
    });
    expect(row("orders", second).delivered_cones).toBe(0);
    const change = (revision: number | null) =>
      changeOperationDeletion(db, auth, "challan", "firm", id, revision);
    await expect(change(1)).rejects.toMatchObject({
      code: "operation_revision_changed",
    });
    await change(2);
    expect(row("orders", first).delivered_cones).toBe(0);
    await change(null);
    expect(row("orders", first).delivered_cones).toBe(15);
  });

  test("an edit keeps the reason written on an order the challan finished", async () => {
    const { db, auth, order, row, challanInput, deliver } = testFirm();
    const first = (await order())[0]?.id ?? "";
    const input = (
      fields: Record<string, unknown>,
      more: Record<string, unknown>,
    ) =>
      challanInput([{ orderId: first }], fields, {
        finishOrderIds: [first],
        ...more,
      });
    const { id } = await deliver(input({}, {}));
    const edit = (remarks: string, revision: number) =>
      saveChallan(db, auth, input({ remarks }, { revision }), id, reference());
    const finished = row("orders", first);
    await edit("Gate 2", 1);
    expect(row("orders", first)).toMatchObject({
      revision: finished.revision,
      status_changed_at: finished.status_changed_at,
    });

    // The app writes a reason by opening the order and completing it again.
    const change = (status: "open" | "completed", reason: string | null) =>
      changeOrderStatus(db, auth, "firm", first, {
        status,
        reason,
        revision: Number(row("orders", first).revision),
      });
    await change("open", null);
    await change("completed", "Five cones short");
    await edit("Gate 3", 2);
    expect(row("orders", first)).toMatchObject({
      status: "completed",
      status_reason: "Five cones short",
      finished_by: id,
    });
  });

  test("can be edited after its order or lot was deleted, cancelled or given to another party", async () => {
    const { db, auth, order, lot, send, row, challanInput, deliver } =
      testFirm();
    const [gone, stopped, moved] = await order({}, {}, {});
    if (!gone || !stopped || !moved) throw new Error("No orders");
    const sent = await send(lot(10));
    const rows = [
      { orderId: gone.id, lotId: sent.lots[0]?.id, lotNo: "1" },
      { orderId: stopped.id, lotNo: "2" },
      { orderId: moved.id, lotNo: "3" },
    ];
    const finishOrderIds = [gone.id, stopped.id];
    const { id } = await deliver(challanInput(rows, {}, { finishOrderIds }));
    const challan = (revision: number | null) =>
      changeOperationDeletion(db, auth, "challan", "firm", id, revision);
    await challan(1);
    await changeOperationDeletion(db, auth, "job_work", "firm", sent.id, 1);
    await challan(null);
    await saveChallan(
      db,
      auth,
      challanInput(rows, {}, { finishOrderIds, revision: 3 }),
      id,
      reference(),
    );
    const now = (orderId: string) => Number(row("orders", orderId).revision);
    await deleteOrder(db, auth, "firm", gone.id, now(gone.id));
    await changeOrderStatus(db, auth, "firm", stopped.id, {
      status: "cancelled",
      reason: null,
      revision: now(stopped.id),
    });
    await updateOrder(db, auth, "firm", moved.id, {
      partyId: "party-2",
      deliveryLocationId: null,
      denier: "75D",
      colorId: null,
      jobWorkerId: null,
      targetCones: 100,
      targetKg: null,
      notes: null,
      date: moved.date,
      revision: now(moved.id),
    });
    const edit = (next: typeof rows, over: object = {}) =>
      saveChallan(
        db,
        auth,
        challanInput(
          next,
          { remarks: "Gate 2", ...over },
          { finishOrderIds, revision: 4 },
        ),
        id,
        reference(),
      );
    await expect(edit(rows, { partyId: "party-2" })).rejects.toMatchObject(
      refused,
    );
    await edit(rows);
    expect(row("orders", stopped.id)).toMatchObject({ status: "cancelled" });
    const { record } = await getChallanDetail(db, "firm", id);
    expect(record).toMatchObject({ remarks: "Gate 2", revision: 5 });
  });

  test("a date moved over 1 April moves the financial year on the paper", async () => {
    const { db, auth, challanInput, deliver } = testFirm();
    const { id } = await deliver(challanInput([{}], { date: "2027-03-31" }));
    const year = async () =>
      (await getChallanDetail(db, "firm", id)).record.financialYear;
    expect(await year()).toBe("FY 2026-27");
    await saveChallan(
      db,
      auth,
      challanInput([{}], { date: "2027-04-01" }, { revision: 1 }),
      id,
      reference(),
    );
    expect(await year()).toBe("FY 2027-28");
  });
});

test("nothing older than the Recycle bin keeps is restored", async () => {
  const { db, auth, sqlite, challanInput, deliver } = testFirm();
  const { id } = await deliver(challanInput([{}]));
  await changeOperationDeletion(db, auth, "challan", "firm", id, 1);
  sqlite.exec(
    "update operation_records set deleted_at = '2026-01-01T00:00:00.000Z'",
  );
  await expect(
    changeOperationDeletion(db, auth, "challan", "firm", id, null),
  ).rejects.toMatchObject({ status: 404 });
});
