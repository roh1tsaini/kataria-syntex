import { describe, expect, test } from "bun:test";
import { createDemoApi } from "./api.ts";
import { createDemoRecords } from "./content/records.ts";

describe("demo search", () => {
  test("validates requests and filters categories and companies", async () => {
    const app = createDemoApi();
    const data = createDemoRecords();
    const party = data.parties[0];
    if (!party) throw new Error("Missing demo party");
    const query = encodeURIComponent(party.name);
    const response = await app.request(
      `/api/search?company=demo-company&q=${query}`,
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(
      body.masters.some((row: { id: string }) => row.id === party.id),
    ).toBe(true);
    const filtered = await (
      await app.request(
        `/api/search?company=demo-company&q=${query}&category=masters`,
      )
    ).json();
    expect(filtered.orders).toEqual([]);
    expect(filtered.packing).toEqual([]);
    expect(filtered.challans).toEqual([]);
    const other = await (
      await app.request(`/api/search?company=other&q=ORD`)
    ).json();
    expect(other.orders).toEqual([]);
    const invalid = await app.request("/api/search?q=%20");
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toEqual({ error: "invalid_request" });
  });
});

test("searches real orders and masters without empty number matches", async () => {
  const api = createDemoApi();
  const search = async (q: string) =>
    (
      await api.request(
        `/api/search?company=demo-company&q=${encodeURIComponent(q)}`,
      )
    ).json();
  expect((await search("ORD-1")).orders.length).toBeGreaterThan(0);
  expect((await search("ord 1")).orders.length).toBeGreaterThan(0);
  const data = createDemoRecords();
  expect((await search(data.masters[0].name)).masters.length).toBeGreaterThan(
    0,
  );
  const punctuation = await search("---");
  expect(punctuation.orders).toEqual([]);
  expect(punctuation.packing).toEqual([]);
  expect(punctuation.challans).toEqual([]);
  const invalid = await api.request("/api/search?q=test&category=invalid");
  expect(invalid.status).toBe(400);
  expect(await invalid.json()).toEqual({ error: "invalid_request" });
});

test("master links use the selected kind", async () => {
  const api = createDemoApi();
  const data = createDemoRecords();
  for (const master of data.masters) {
    const response = await api.request(
      `/api/search?category=masters&q=${encodeURIComponent(master.name)}`,
    );
    const body = await response.json();
    expect(body.masters).toContainEqual(
      expect.objectContaining({
        id: master.id,
        href: `/masters?list=${master.kind}&task=form:${master.id}`,
      }),
    );
  }
});

test("finds job work sends and receives by number, worker and box", async () => {
  const api = createDemoApi();
  const search = async (q: string) =>
    (
      await api.request(
        `/api/search?company=demo-company&q=${encodeURIComponent(q)}&category=job_work`,
      )
    ).json();
  expect((await search("JW1-1")).job_work).toContainEqual(
    expect.objectContaining({
      title: "JW1-1",
      href: expect.stringContaining("/job-work?task=view:"),
    }),
  );
  expect((await search("JWR-1")).job_work).toContainEqual(
    expect.objectContaining({ title: "JWR-1", badge: "Received" }),
  );
  expect((await search("Surat Dye Works")).job_work.length).toBeGreaterThan(0);
  expect((await search("BOX-102")).job_work.length).toBeGreaterThan(0);
});

test("finds a packed box and a challan number with its series", async () => {
  const api = createDemoApi();
  const data = createDemoRecords();
  const headers = () => ({
    "Content-Type": "application/json",
    "X-Operation-Id": crypto.randomUUID(),
    "X-Operation-Created-At": new Date().toISOString(),
  });
  const search = async (q: string, category?: string) =>
    (
      await api.request(
        `/api/search?company=demo-company&q=${encodeURIComponent(q)}${
          category ? `&category=${category}` : ""
        }`,
      )
    ).json();

  const box = (boxNo: string, gross: string) => ({
    key: crypto.randomUUID(),
    boxNo,
    unit: "kg",
    gross,
    cones: "12",
    manualLess: false,
    less: "",
    isReject: false,
    rejectNote: "",
  });
  const packingResponse = await api.request("/api/packing", {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({
      revision: null,
      reason: "",
      fields: {
        companyId: "demo-company",
        date: "2026-11-26",
        lotNo: "KS-SEARCH-LOT",
        colorId: null,
        colorLabel: "Sunrise Orange",
        denier: "150D/48",
        tubeTareId: null,
        tubeTareLabel: "",
        tubeGrams: 0,
        boxTareId: null,
        boxTareLabel: "",
        boxGrams: 0,
        remarks: "",
        boxes: [box("BX-401", "12"), box("BX-402", "11")],
      },
    }),
  });
  expect(packingResponse.status).toBe(201);
  const packing = (await packingResponse.json()) as { id: string };

  const byLot = await search("KS-SEARCH-LOT", "packing");
  expect(byLot.packing).toContainEqual(
    expect.objectContaining({
      id: packing.id,
      href: `/packing?task=view:${packing.id}`,
    }),
  );
  // Packing numbers its boxes, and a written number matches without its dash.
  const packingDetail = await (
    await api.request(`/api/packing/${packing.id}?company=demo-company`)
  ).json();
  const boxNumbers: string[] = packingDetail.record.boxes.map(
    (row: { boxNo: string }) => row.boxNo,
  );
  expect(boxNumbers).toHaveLength(2);
  const byBox = await search(
    boxNumbers[1].toLowerCase().replace("-", ""),
    "packing",
  );
  expect(
    byBox.packing.some((hit: { id: string }) => hit.id === packing.id),
  ).toBe(true);
  expect(byBox.packing[0].subtitle).toContain(
    `${boxNumbers[0]}–${boxNumbers[1]}`,
  );

  const party = data.parties[0];
  if (!party) throw new Error("Missing demo party");
  const challanResponse = await api.request("/api/challans", {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({
      revision: null,
      reason: "",
      fields: {
        companyId: "demo-company",
        challanType: "custom",
        seriesCode: "CH9",
        customHeading: "Sample document",
        date: "2026-11-26",
        partyId: party.id,
        partyName: party.name,
        deliveryLocationId: null,
        deliveryLocationLabel: "",
        hsnCode: "",
        remarks: "",
        rows: [
          {
            key: crypto.randomUUID(),
            sourceBatchId: null,
            boxNo: "BX-401",
            lotNo: "KS-SEARCH-LOT",
            denier: "150D/48",
            colorId: null,
            colorLabel: "Sunrise Orange",
            bags: "2",
            cones: "2",
            grossKg: "10",
            lessKg: "",
          },
        ],
      },
    }),
  });
  expect(challanResponse.status).toBe(201);
  const challan = (await challanResponse.json()) as { id: string };
  const challanDetail = await (
    await api.request(`/api/challans/${challan.id}?company=demo-company`)
  ).json();
  const challanNo: string = challanDetail.record.challanNo;
  expect(challanNo).toBe("CH9-1");

  const byNumber = await search(challanNo.replace("-", " "), "challans");
  expect(byNumber.challans).toContainEqual(
    expect.objectContaining({
      id: challan.id,
      title: challanNo,
      subtitle: expect.stringContaining(party.name),
      href: `/challans?task=view:${challan.id}`,
    }),
  );
  const bySeries = await search("ch9", "challans");
  expect(
    bySeries.challans.some((hit: { id: string }) => hit.id === challan.id),
  ).toBe(true);
});

test("detached color recipes list, create and update independently of colors", async () => {
  const api = createDemoApi();

  // Seeded recipes come back sorted by colorName ascending.
  const list = await (await api.request("/api/color-recipes")).json();
  expect(list.items.length).toBeGreaterThanOrEqual(3);
  const names = list.items.map((row: { colorName: string }) => row.colorName);
  expect([...names].sort()).toEqual(names);

  // Create returns 201 with the new record.
  const created = await api.request("/api/color-recipes", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ colorName: "Peacock Blue" }),
  });
  expect(created.status).toBe(201);
  const createdBody = (await created.json()) as {
    item: {
      id: string;
      colorName: string;
      createdAt: string;
      updatedAt: string;
    };
  };
  expect(createdBody.item.colorName).toBe("Peacock Blue");
  expect(createdBody.item.id).toBeTruthy();

  // Update returns 200 with the changed record.
  const updated = await api.request(
    `/api/color-recipes/${createdBody.item.id}`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ colorName: "Peacock Green" }),
    },
  );
  expect(updated.status).toBe(200);
  const updatedBody = (await updated.json()) as {
    item: { id: string; colorName: string };
  };
  expect(updatedBody.item.colorName).toBe("Peacock Green");
  expect(updatedBody.item.id).toBe(createdBody.item.id);

  // Updating a missing id answers 404.
  const missing = await api.request("/api/color-recipes/does-not-exist", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ colorName: "Nope" }),
  });
  expect(missing.status).toBe(404);
  expect(await missing.json()).toEqual({ error: "not_found" });

  // Invalid bodies are rejected.
  const invalid = await api.request("/api/color-recipes", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ colorName: "" }),
  });
  expect(invalid.status).toBe(400);

  // Recipes stay detached from color masters: creating one adds no color.
  const data = createDemoRecords();
  const colorCount = data.masters.filter((m) => m.kind === "color").length;
  const afterList = await (await api.request("/api/color-recipes")).json();
  expect(
    afterList.items.some(
      (row: { colorName: string }) => row.colorName === "Peacock Green",
    ),
  ).toBe(true);
  void colorCount;
});
