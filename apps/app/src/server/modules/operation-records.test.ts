import { describe, expect, test } from "bun:test";
import { reference, testFirm } from "../db/firm-fixture";
import {
  changeOperationDeletion,
  getChallanDetail,
  saveChallan,
} from "./operation-records";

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
