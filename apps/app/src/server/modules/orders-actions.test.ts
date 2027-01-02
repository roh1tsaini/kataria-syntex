import { describe, expect, test } from "bun:test";
import { indiaToday } from "@kataria-syntex/shared/india-time";
import type { OrderUpdateInput } from "@kataria-syntex/shared/orders";
import { reference, testFirm } from "../db/firm-fixture";
import { deleteMaster } from "./masters";
import { getOrderNumbering, listOrders } from "./orders";
import {
  changeOrderStatus,
  createOrder,
  deleteOrder,
  saveOrderNumbering,
  updateOrder,
} from "./orders-actions";

const input: Omit<OrderUpdateInput, "revision"> = {
  date: "2026-11-01",
  partyId: "party",
  deliveryLocationId: null,
  denier: "75D",
  colorId: null,
  jobWorkerId: null,
  targetKg: null,
  targetCones: 100,
  notes: null,
};

describe("adding orders", () => {
  test("one bad entry saves nothing and takes no number", async () => {
    const { order, all } = testFirm();
    for (const [entry, field] of [
      [{ denier: "100D" }, "orders"],
      [{ colorId: "gone-color" }, "orders"],
      [{ jobWorkerId: "missing" }, "orders"],
      [{ partyId: "gone-party" }, "partyId"],
      [{ deliveryLocationId: "mill" }, "deliveryLocationId"],
    ] as const)
      await expect(order({}, entry)).rejects.toMatchObject({
        code: "invalid_request",
        status: 400,
        field,
      });
    expect(all("select * from orders")).toEqual([]);
    expect(all("select * from operation_sequences")).toEqual([]);
  });

  test("entries take consecutive numbers once, however often the save repeats", async () => {
    const { db, auth, all } = testFirm();
    const { date, ...entry } = input;
    const saved = reference();
    const save = (targetCones: number) =>
      createOrder(
        db,
        auth,
        {
          companyId: "firm",
          date,
          orders: [
            entry,
            { ...entry, targetCones, deliveryLocationId: "gate" },
          ],
        },
        saved,
      );
    const first = await save(20);
    expect(first.orders).toMatchObject([
      { orderNo: "ORD-1", partyName: "Ramesh Textiles", stage: "not_sent" },
      { orderNo: "ORD-2", deliveryLocationAddress: "Gate 2, Surat" },
    ]);
    const [one, two] = first.orders.map((order) => order.id);
    expect(String(one) < String(two)).toBe(true);
    expect(await save(20)).toEqual(first);
    await expect(save(30)).rejects.toMatchObject({
      code: "operation_conflict",
    });
    expect(all("select * from orders")).toHaveLength(2);
  });
});

test("orders of one day are listed newest first, across saves and pages", async () => {
  const { db, auth } = testFirm();
  const { date, ...entry } = input;
  for (const size of [30, 30])
    await createOrder(
      db,
      auth,
      { companyId: "firm", date, orders: Array(size).fill(entry) },
      reference(),
    );
  const first = await listOrders(db, { companyId: "firm" });
  const cursor = first.nextCursor;
  const second = await listOrders(db, {
    companyId: "firm",
    beforeDate: cursor?.date,
    beforeId: cursor?.id,
  });
  expect(
    [...first.orders, ...second.orders].map((order) => order.number),
  ).toEqual(Array.from({ length: 60 }, (_, index) => 60 - index));
});

describe("an order without a quantity", () => {
  test("is saved, edited and read back without one, and stays open", async () => {
    const { db, auth, order } = testFirm();
    const [made] = await order({ targetCones: null, targetKg: null });
    expect(made).toMatchObject({
      targetCones: null,
      targetKg: null,
      status: "open",
      stage: "not_sent",
      progress: {
        orderedCones: null,
        orderedKg: null,
        toSendCones: null,
        toSendKg: null,
      },
    });
    const id = made?.id ?? "";
    await updateOrder(db, auth, "firm", id, { ...input, revision: 1 });
    const { order: emptied } = await updateOrder(db, auth, "firm", id, {
      ...input,
      targetCones: null,
      revision: 2,
    });
    expect(emptied).toMatchObject({ targetCones: null, status: "open" });
  });
});

describe("order numbers", () => {
  const settings = {
    companyId: "firm",
    prefix: "PO-",
    suffix: "",
    resetOnFinancialYear: false,
  };

  test("a number already used is refused, Recycle bin included", async () => {
    const { db, auth, order } = testFirm();
    await saveOrderNumbering(db, auth, { ...settings, nextNumber: 10 });
    const [made] = await order();
    expect(made?.orderNo).toBe("PO-10");
    await deleteOrder(db, auth, "firm", made?.id ?? "", 1);
    await expect(
      saveOrderNumbering(db, auth, { ...settings, nextNumber: 10 }),
    ).rejects.toMatchObject({ code: "order_number_used", status: 409 });
    expect(
      await saveOrderNumbering(db, auth, {
        ...settings,
        suffix: "/A",
        nextNumber: 11,
      }),
    ).toMatchObject({ nextNumber: 11, nextOrderNo: "PO-11/A" });
  });

  test("a yearly restart counts each year alone and never loses the long count", async () => {
    const { db, auth } = testFirm();
    const { date: _date, ...entry } = input;
    const today = indiaToday();
    const nextApril = `${Number(today.slice(0, 4)) + 1}-04-01`;
    await saveOrderNumbering(db, auth, {
      ...settings,
      resetOnFinancialYear: true,
    });
    const add = async (date: string) =>
      (
        await createOrder(
          db,
          auth,
          { companyId: "firm", date, orders: [entry] },
          reference(),
        )
      ).orders[0]?.orderNo;
    expect(await add(today)).toBe("PO-1");
    expect(await add(today)).toBe("PO-2");
    expect(await add(nextApril)).toBe("PO-1");
    expect((await getOrderNumbering(db, "firm", today)).nextNumber).toBe(3);
    expect((await getOrderNumbering(db, "firm", nextApril)).nextNumber).toBe(2);
  });
});

describe("changing an order", () => {
  test("another firm's order is not found, and an old revision is refused", async () => {
    const { db, auth, order } = testFirm();
    const id = (await order())[0]?.id ?? "";
    const status = { status: "completed" as const, reason: null };
    const changes = (firm: string, revision: number) => [
      () => updateOrder(db, auth, firm, id, { ...input, revision }),
      () => changeOrderStatus(db, auth, firm, id, { ...status, revision }),
      () => deleteOrder(db, auth, firm, id, revision),
    ];
    for (const change of changes("other-firm", 1))
      await expect(change()).rejects.toMatchObject({ status: 404 });
    for (const change of changes("firm", 2))
      await expect(change()).rejects.toMatchObject({
        code: "order_revision_conflict",
        status: 409,
      });
  });

  test("the same edit again after a lost answer is not someone else's change", async () => {
    const { db, auth, order, all } = testFirm();
    const id = (await order())[0]?.id ?? "";
    const save = (notes: string) =>
      updateOrder(db, auth, "firm", id, { ...input, notes, revision: 1 });
    const { order: first } = await save("Gate 2");
    const logged = all("select * from change_history").length;
    expect((await save("Gate 2")).order).toEqual(first);
    expect(all("select * from change_history")).toHaveLength(logged);
    await expect(save("Gate 3")).rejects.toMatchObject({
      code: "order_revision_conflict",
    });
  });

  test("a deleted party or color stays where it was and cannot be chosen anew", async () => {
    const { db, auth, order } = testFirm();
    const id =
      (await order({ colorId: "red", jobWorkerId: "worker" }))[0]?.id ?? "";
    for (const [kind, master] of [
      ["party", "party"],
      ["party", "worker"],
      ["color", "red"],
    ] as const)
      await deleteMaster(db, auth, kind, master);
    const own = { ...input, colorId: "red", jobWorkerId: "worker" };
    const { order: kept } = await updateOrder(db, auth, "firm", id, {
      ...own,
      targetCones: 50,
      revision: 1,
    });
    expect(kept).toMatchObject({
      colorName: "Red",
      jobWorkerName: "Dye Works",
      revision: 2,
      progress: { toSendCones: 50 },
    });
    for (const [change, field] of [
      [{ partyId: "gone-party" }, "partyId"],
      [{ colorId: "gone-color" }, "colorId"],
      [{ jobWorkerId: "gone-party" }, "jobWorkerId"],
    ] as const)
      await expect(
        updateOrder(db, auth, "firm", id, { ...own, ...change, revision: 2 }),
      ).rejects.toMatchObject({ code: "invalid_request", field });
  });

  test("a status is set once, and by hand it no longer belongs to a challan", async () => {
    const { db, auth, order, challanInput, deliver } = testFirm();
    const id = (await order())[0]?.id ?? "";
    await deliver(
      challanInput([{ orderId: id }], {}, { finishOrderIds: [id] }),
    );
    const change = (status: "open" | "completed") =>
      changeOrderStatus(db, auth, "firm", id, {
        status,
        reason: null,
        revision: 2,
      });
    await expect(change("completed")).rejects.toMatchObject({
      code: "invalid_order_transition",
    });
    expect((await change("open")).order).toMatchObject({
      status: "open",
      finishedBy: null,
    });
  });
});
