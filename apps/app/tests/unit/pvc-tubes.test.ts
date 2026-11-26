import { describe, expect, test } from "bun:test";
import {
  pvcAllowanceKg,
  pvcFinancialYear,
  pvcLedgerRows,
  pvcTubeEntryInputSchema,
  pvcTubeItemInputSchema,
  pvcTubeTotals,
  pvcWeightPerPieceKg,
  type PvcTubeEntry,
} from "@kataria-syntex/shared";
import { createDemoApi } from "../../scripts/demo/api";

function entry(
  overrides: Partial<PvcTubeEntry> & Pick<PvcTubeEntry, "id" | "direction">,
): PvcTubeEntry {
  return {
    itemId: "tube-1",
    date: "2026-11-01",
    challanNo: null,
    bags: null,
    pieces: null,
    kg: 100,
    allowanceKg: 0,
    lossPercent: 0,
    createdAt: "2026-11-01T04:00:00.000Z",
    updatedAt: "2026-11-01T04:00:00.000Z",
    ...overrides,
  };
}

function operation() {
  return {
    "X-Operation-Id": crypto.randomUUID(),
    "X-Operation-Created-At": new Date().toISOString(),
    "Content-Type": "application/json",
  };
}

describe("PVC tube arithmetic", () => {
  test("movement counts fit database columns and inward pieces are positive", () => {
    const input = {
      itemId: "tube-1",
      date: "2026-11-01",
      direction: "in",
      bags: 1,
      pieces: 350,
      kg: 28,
    };
    expect(pvcTubeEntryInputSchema.safeParse(input).success).toBe(true);
    expect(
      pvcTubeEntryInputSchema.safeParse({ ...input, pieces: 0 }).success,
    ).toBe(false);
    expect(
      pvcTubeEntryInputSchema.safeParse({ ...input, bags: 2_147_483_648 })
        .success,
    ).toBe(false);
  });
  test("balance is opening plus inward and returned, less outward after allowance", () => {
    const totals = pvcTubeTotals({ openingKg: 120.5 }, [
      entry({ id: "in", direction: "in", kg: 566.3, bags: 20, pieces: 7000 }),
      entry({ id: "out", direction: "out", kg: 240, allowanceKg: 4.8 }),
      entry({ id: "return", direction: "return", kg: 10 }),
    ]);
    expect(totals.inKg).toBe(566.3);
    expect(totals.inBags).toBe(20);
    expect(totals.inPieces).toBe(7000);
    expect(totals.outKg).toBe(240);
    expect(totals.netOutKg).toBe(235.2);
    expect(totals.returnKg).toBe(10);
    expect(totals.balanceKg).toBe(461.6);
    // 566 300 g over 7 000 pieces.
    expect(totals.weightPerPieceKg).toBe(0.0809);
  });

  test("an allowance uses the percentage of the outward weight in grams", () => {
    expect(pvcAllowanceKg(296.4, 2)).toBe(5.928);
    expect(pvcAllowanceKg(121.5, 3)).toBe(3.645);
    expect(pvcAllowanceKg(100, 0)).toBe(0);
  });

  test("returns add stock and a missing piece count leaves the per-tube weight unknown", () => {
    const totals = pvcTubeTotals({ openingKg: 0 }, [
      entry({ id: "in", direction: "in", kg: 200 }),
    ]);
    expect(totals.weightPerPieceKg).toBeNull();
    expect(totals.balanceKg).toBe(200);
    expect(pvcWeightPerPieceKg(566.3, 7000)).toBe(0.0809);
    expect(pvcWeightPerPieceKg(0, 7000)).toBeNull();
    expect(pvcWeightPerPieceKg(100, 0)).toBeNull();
  });

  test("each ledger row shows the supplier balance after it, oldest first", () => {
    const rows = pvcLedgerRows({ openingKg: 10 }, [
      entry({
        id: "second",
        direction: "out",
        date: "2026-11-05",
        kg: 40,
        allowanceKg: 1.2,
      }),
      entry({ id: "first", direction: "in", date: "2026-11-02", kg: 60 }),
    ]);
    expect(rows.map((row) => row.id)).toEqual(["first", "second"]);
    expect(rows.map((row) => row.balanceKg)).toEqual([70, 31.2]);
  });

  test("the financial year starts on 1 April", () => {
    expect(pvcFinancialYear(new Date(2026, 2, 31))).toBe("2025-26");
    expect(pvcFinancialYear(new Date(2026, 3, 1))).toBe("2026-27");
    const item = {
      supplierId: "supplier",
      size: "57x170",
      piecesPerBag: 350,
      lossPercent: 2,
      openingKg: 0,
    };
    expect(
      pvcTubeItemInputSchema.safeParse({ ...item, openingYear: "2099-00" })
        .success,
    ).toBe(true);
    expect(
      pvcTubeItemInputSchema.safeParse({ ...item, openingYear: "2026-28" })
        .success,
    ).toBe(false);
  });
});

describe("PVC tube API behaviour in the sample-data demo", () => {
  test("lists a supplier ledger with real bags, pieces and allowance", async () => {
    const api = createDemoApi();
    const list = (await (await api.request("/api/pvc-tubes/items")).json()) as {
      items: { id: string; totals: { balanceKg: number } }[];
    };
    expect(list.items.length).toBeGreaterThan(0);
    const first = list.items[0];
    if (!first) throw new Error("missing demo tube item");
    const response = await api.request(`/api/pvc-tubes/items/${first.id}`);
    expect(response.status).toBe(200);
    const ledger = (await response.json()) as {
      item: { size: string; totals: { weightPerPieceKg: number | null } };
      rows: { direction: string; balanceKg: number }[];
    };
    expect(ledger.item.size).toBe("57x170");
    expect(ledger.item.totals.weightPerPieceKg).toBe(0.0809);
    expect(ledger.rows.length).toBe(4);
    expect(ledger.rows[0]?.direction).toBe("return");
  });

  test("a retried tube save with the same reference lands one item", async () => {
    const api = createDemoApi();
    const headers = operation();
    const body = JSON.stringify({
      supplierId: "demo-supplier-1",
      size: "70x190",
      piecesPerBag: 300,
      lossPercent: 3,
      openingKg: 25,
      openingYear: "2026-27",
    });
    const first = await api.request("/api/pvc-tubes/items", {
      method: "POST",
      headers,
      body,
    });
    const second = await api.request("/api/pvc-tubes/items", {
      method: "POST",
      headers,
      body,
    });
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    const saved = (await first.json()) as { item: { id: string } };
    const replay = (await second.json()) as { item: { id: string } };
    expect(replay.item.id).toBe(saved.item.id);
    const list = (await (await api.request("/api/pvc-tubes/items")).json()) as {
      items: { size: string }[];
    };
    expect(list.items.filter((item) => item.size === "70x190")).toHaveLength(1);
  });

  test("a second tube with the same supplier and size is refused", async () => {
    const api = createDemoApi();
    const response = await api.request("/api/pvc-tubes/items", {
      method: "POST",
      headers: operation(),
      body: JSON.stringify({
        supplierId: "demo-supplier-1",
        size: "57x170",
        piecesPerBag: 350,
        lossPercent: 2,
        openingKg: 0,
        openingYear: "2026-27",
      }),
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_request" });
  });

  test("capital letters or spaces in a tube size do not make a second tube", async () => {
    const api = createDemoApi();
    const response = await api.request("/api/pvc-tubes/items", {
      method: "POST",
      headers: operation(),
      body: JSON.stringify({
        supplierId: "demo-supplier-1",
        size: " 57 X 170 ",
        piecesPerBag: 350,
        lossPercent: 2,
        openingKg: 0,
        openingYear: "2026-27",
      }),
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_request" });
  });

  test("a retried movement counts once and keeps its allowance", async () => {
    const api = createDemoApi();
    const headers = operation();
    const body = JSON.stringify({
      itemId: "demo-pvc-tube-2",
      direction: "out",
      date: "2026-11-24",
      challanNo: "JW-99",
      bags: null,
      pieces: null,
      kg: 100,
    });
    const first = await api.request(
      "/api/pvc-tubes/items/demo-pvc-tube-2/entries",
      {
        method: "POST",
        headers,
        body,
      },
    );
    const second = await api.request(
      "/api/pvc-tubes/items/demo-pvc-tube-2/entries",
      {
        method: "POST",
        headers,
        body,
      },
    );
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    const saved = (await first.json()) as {
      entry: { id: string; allowanceKg: number; lossPercent: number };
      item: { totals: { balanceKg: number; allowanceKg: number } };
    };
    // The demo item carries a 3% allowance.
    expect(saved.entry.allowanceKg).toBe(3);
    expect(saved.entry.lossPercent).toBe(3);
    const replay = (await second.json()) as {
      item: { totals: { allowanceKg: number } };
    };
    expect(replay.item.totals.allowanceKg).toBe(saved.item.totals.allowanceKg);
    const ledger = (await (
      await api.request("/api/pvc-tubes/items/demo-pvc-tube-2")
    ).json()) as { rows: { challanNo: string | null }[] };
    expect(ledger.rows.filter((row) => row.challanNo === "JW-99")).toHaveLength(
      1,
    );
  });

  test("an inward movement without pieces is refused", async () => {
    const api = createDemoApi();
    const response = await api.request(
      "/api/pvc-tubes/items/demo-pvc-tube-2/entries",
      {
        method: "POST",
        headers: operation(),
        body: JSON.stringify({
          itemId: "demo-pvc-tube-2",
          direction: "in",
          date: "2026-11-24",
          challanNo: null,
          bags: 5,
          pieces: null,
          kg: 40,
        }),
      },
    );
    expect(response.status).toBe(400);
  });

  test("a corrected movement replaces the saved row", async () => {
    const api = createDemoApi();
    const ledger = (await (
      await api.request("/api/pvc-tubes/items/demo-pvc-tube-1")
    ).json()) as { rows: { id: string; direction: string; kg: number }[] };
    const outward = ledger.rows.find((row) => row.direction === "out");
    if (!outward) throw new Error("missing outward row");
    const response = await api.request(`/api/pvc-tubes/entries/${outward.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        itemId: "demo-pvc-tube-1",
        direction: "out",
        date: "2026-11-10",
        challanNo: "JW-88",
        bags: null,
        pieces: null,
        kg: 250,
      }),
    });
    expect(response.status).toBe(200);
    const corrected = (await response.json()) as {
      entry: { id: string; kg: number; allowanceKg: number };
      item: { totals: { outKg: number } };
    };
    expect(corrected.entry.id).toBe(outward.id);
    expect(corrected.entry.kg).toBe(250);
    expect(corrected.entry.allowanceKg).toBe(5);
    // The other outward row keeps its saved weight.
    expect(corrected.item.totals.outKg).toBe(490);
  });

  test("editing an item's loss percentage leaves existing outward rows intact", async () => {
    const api = createDemoApi();
    const before = (await (
      await api.request("/api/pvc-tubes/items/demo-pvc-tube-1")
    ).json()) as {
      item: {
        supplierId: string;
        size: string;
        piecesPerBag: number;
        openingKg: number;
        openingYear: string;
      };
      rows: {
        id: string;
        direction: string;
        date: string;
        challanNo: string | null;
        kg: number;
        lossPercent: number;
        allowanceKg: number;
      }[];
    };
    const updateItem = await api.request(
      "/api/pvc-tubes/items/demo-pvc-tube-1",
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          supplierId: before.item.supplierId,
          size: before.item.size,
          piecesPerBag: before.item.piecesPerBag,
          lossPercent: 4,
          openingKg: before.item.openingKg,
          openingYear: before.item.openingYear,
        }),
      },
    );
    expect(updateItem.status).toBe(200);

    const outward = before.rows.find((row) => row.direction === "out");
    if (!outward) throw new Error("missing outward row");
    const corrected = await api.request(
      `/api/pvc-tubes/entries/${outward.id}`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          itemId: "demo-pvc-tube-1",
          direction: "out",
          date: outward.date,
          challanNo: outward.challanNo,
          bags: null,
          pieces: null,
          kg: 200,
        }),
      },
    );
    expect(corrected.status).toBe(200);
    const body = (await corrected.json()) as {
      entry: { lossPercent: number; allowanceKg: number };
    };
    expect(body.entry.lossPercent).toBe(2);
    expect(body.entry.allowanceKg).toBe(4);
  });
});
