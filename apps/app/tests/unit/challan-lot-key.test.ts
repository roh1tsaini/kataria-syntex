import { describe, expect, test } from "bun:test";
import { createSampleApi } from "../fixtures/sample-api";

const COMPANY = "test-company";

async function saveDelivery(
  api: ReturnType<typeof createSampleApi>,
  rows: {
    key: string;
    boxNo: string;
    lotNo: string;
    lotKey: string | null;
    denier: string;
    grossKg: string;
    cones: string;
  }[],
) {
  const res = await api.request("http://test.local/api/challans", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Operation-Id": crypto.randomUUID(),
      "X-Operation-Created-At": new Date().toISOString(),
    },
    body: JSON.stringify({
      revision: null,
      reason: "",
      finishLineIds: [],
      fields: {
        companyId: COMPANY,
        challanType: "delivery",
        typeId: "dc1",
        typeName: "Delivery Challan",
        date: "2026-12-26",
        partyId: "test-owner",
        partyName: "Shah Textiles",
        deliveryLocationId: null,
        deliveryLocationLabel: "",
        tareItems: [],
        remarks: "",
        rows: rows.map((row) => ({
          ...row,
          colorId: null,
          colorLabel: "",
          bags: "",
          packingTareKg: "",
          skipTareIds: [],
          packType: "box",
          orderId: null,
          orderLineId: null,
          lotId: null,
        })),
      },
    }),
  });
  expect(res.status).toBe(201);
  const { id } = (await res.json()) as { id: string };
  const detailRes = await api.request(
    `http://test.local/api/challans/${id}?company=${COMPANY}`,
  );
  expect(detailRes.status).toBe(200);
  return (
    (await detailRes.json()) as {
      record: {
        rows: { lotNo: string; boxNo: string; lotKey?: string | null }[];
      };
    }
  ).record;
}

describe("delivery challan automatic lotKey", () => {
  test("assigns one shared lot number to blank-lot boxes sharing a lotKey", async () => {
    const api = createSampleApi();
    const saved = await saveDelivery(api, [
      {
        key: "b1",
        boxNo: "",
        lotNo: "",
        lotKey: "card-a",
        denier: "150/48",
        grossKg: "10",
        cones: "10",
      },
      {
        key: "b2",
        boxNo: "",
        lotNo: "",
        lotKey: "card-a",
        denier: "150/48",
        grossKg: "12",
        cones: "10",
      },
      {
        key: "b3",
        boxNo: "",
        lotNo: "",
        lotKey: "card-b",
        denier: "75/36",
        grossKg: "8",
        cones: "5",
      },
    ]);
    expect(saved.rows).toHaveLength(3);
    expect(saved.rows[0]?.lotNo).toBeTruthy();
    expect(saved.rows[0]?.lotNo).toBe(saved.rows[1]?.lotNo);
    expect(saved.rows[2]?.lotNo).not.toBe(saved.rows[0]?.lotNo);
    // lotKey is transient and cleared on the stored record.
    expect(saved.rows.every((r) => !r.lotKey)).toBe(true);
    // Each box still gets its own sequential box number.
    expect(new Set(saved.rows.map((r) => r.boxNo)).size).toBe(3);
  });

  test("two concurrent saves get distinct lot and box numbers without collision", async () => {
    const api = createSampleApi();
    const [first, second] = await Promise.all([
      saveDelivery(api, [
        {
          key: "a1",
          boxNo: "",
          lotNo: "",
          lotKey: "concurrent-1",
          denier: "150/48",
          grossKg: "10",
          cones: "10",
        },
        {
          key: "a2",
          boxNo: "",
          lotNo: "",
          lotKey: "concurrent-1",
          denier: "150/48",
          grossKg: "11",
          cones: "10",
        },
      ]),
      saveDelivery(api, [
        {
          key: "b1",
          boxNo: "",
          lotNo: "",
          lotKey: "concurrent-2",
          denier: "75/36",
          grossKg: "9",
          cones: "8",
        },
        {
          key: "b2",
          boxNo: "",
          lotNo: "",
          lotKey: "concurrent-2",
          denier: "75/36",
          grossKg: "9.5",
          cones: "8",
        },
      ]),
    ]);
    expect(first.rows[0]?.lotNo).toBe(first.rows[1]?.lotNo);
    expect(second.rows[0]?.lotNo).toBe(second.rows[1]?.lotNo);
    expect(first.rows[0]?.lotNo).not.toBe(second.rows[0]?.lotNo);
    const allBoxNos = [...first.rows, ...second.rows].map((r) => r.boxNo);
    expect(new Set(allBoxNos).size).toBe(4);
  });
});
