import { describe, expect, test } from "bun:test";
import { createDemoApi } from "./api.ts";
import { createDemoRecords } from "./content/records.ts";

describe("demo search", () => {
  test("validates requests and filters categories and companies", async () => {
    const app = createDemoApi();
    const data = createDemoRecords();
    const entry = data.entries.find((row) => !row.deletedAt);
    expect(entry).toBeDefined();
    if (!entry) throw new Error("Missing demo entry");
    const query = encodeURIComponent(entry.ownerName);
    const response = await app.request(
      `/api/search?company=${entry.companyId}&q=${query}`,
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(
      body.receipts.some((row: { id: string }) => row.id === entry.id),
    ).toBe(true);
    const filtered = await (
      await app.request(
        `/api/search?company=${entry.companyId}&q=${query}&category=masters`,
      )
    ).json();
    expect(filtered.receipts).toEqual([]);
    expect(filtered.orders).toEqual([]);
    expect(filtered.sends).toEqual([]);
    expect(filtered.arrivals).toEqual([]);
    expect(filtered.packing).toEqual([]);
    expect(filtered.challans).toEqual([]);
    expect(filtered.color_recipes).toEqual([]);
    const other = await (
      await app.request(`/api/search?company=other&q=${query}`)
    ).json();
    expect(other.receipts).toEqual([]);
    const invalid = await app.request("/api/search?q=%20");
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toEqual({ error: "invalid_request" });
  });
});

test("searches real orders, sends, arrivals and masters without empty number matches", async () => {
  const api = createDemoApi();
  const headers = { "Content-Type": "application/json" };
  const sendId = crypto.randomUUID();
  const sent = await api.request("/api/job-work/send", {
    method: "POST",
    headers,
    body: JSON.stringify({
      id: sendId,
      companyId: "demo-company",
      workerId: "demo-worker",
      sourceBatchId: "demo-entry-1",
      date: new Date().toISOString().slice(0, 10),
      material: "soft",
      grossKg: 100,
      manualLessKg: 0,
      cones: 100,
      bags: 3,
      allMaterialMoved: false,
      tubeTareId: null,
      bagTareId: null,
      colorIds: ["demo-color"],
      remarks: null,
    }),
  });
  expect(sent.status).toBe(201);
  const { send } = await sent.json();
  const arrivalId = crypto.randomUUID();
  const arrival = await api.request("/api/job-work/arrivals", {
    method: "POST",
    headers: {
      ...headers,
      "X-Operation-Id": crypto.randomUUID(),
      "X-Operation-Created-At": new Date().toISOString(),
    },
    body: JSON.stringify({
      id: arrivalId,
      companyId: "demo-company",
      workerId: "demo-worker",
      date: new Date().toISOString().slice(0, 10),
      challanNo: "UNIQUE-ARRIVAL",
      notes: null,
      measurements: { grossKg: null, tareKg: null, netKg: null },
      outputs: [
        {
          id: crypto.randomUUID(),
          matchingStatus: "matched",
          recovered: false,
          qcStatus: "good",
          lotNo: null,
          denier: null,
          colorId: null,
          bags: null,
          cones: null,
          measurements: { grossKg: null, tareKg: null, netKg: 98 },
          sourceLinks: [
            { sendId, netKg: null, coneRelation: "unknown", cones: null },
          ],
        },
      ],
    }),
  });
  expect(arrival.status).toBe(201);
  const search = async (q: string) =>
    (
      await api.request(
        `/api/search?company=demo-company&q=${encodeURIComponent(q)}`,
      )
    ).json();
  expect((await search("ORD-1")).orders.length).toBeGreaterThan(0);
  expect((await search("ord 1")).orders.length).toBeGreaterThan(0);
  expect(
    (await search(send.number.replaceAll("-", " "))).sends.some(
      (row: { id: string }) => row.id === sendId,
    ),
  ).toBe(true);
  expect(
    (await search("UNIQUE-ARRIVAL")).arrivals.some(
      (row: { id: string }) => row.id === arrivalId,
    ),
  ).toBe(true);
  const data = createDemoRecords();
  expect((await search(data.masters[0].name)).masters.length).toBeGreaterThan(
    0,
  );
  const punctuation = await search("---");
  expect(punctuation.orders).toEqual([]);
  expect(punctuation.sends).toEqual([]);
  expect(punctuation.packing).toEqual([]);
  expect(punctuation.color_recipes).toEqual([]);
  const invalid = await api.request("/api/search?q=test&category=invalid");
  expect(invalid.status).toBe(400);
  expect(await invalid.json()).toEqual({ error: "invalid_request" });
});

test("master links use the selected kind and color recipe text is excluded", async () => {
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
  const color = data.masters.find((master) => master.kind === "color");
  if (!color) throw new Error("Missing demo color");
  const recipeText = color.recipes
    .flatMap((recipe) => [recipe.yarnName, recipe.yarnType])
    .find(
      (value) =>
        value &&
        !color.name.toLowerCase().includes(value.toLowerCase()) &&
        !color.code.toLowerCase().includes(value.toLowerCase()),
    );
  if (recipeText) {
    const response = await api.request(
      `/api/search?category=masters&q=${encodeURIComponent(recipeText)}`,
    );
    const body = await response.json();
    expect(
      body.masters.some((hit: { id: string }) => hit.id === color.id),
    ).toBe(false);
  }
});

test("finds a packed box, a challan number with its series and a colour recipe", async () => {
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

  const stockBody = await (
    await api.request("/api/packing/stock?company=demo-company")
  ).json();
  const source: { id: string } | undefined = stockBody.stock[0];
  if (!source) throw new Error("Missing demo stock");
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
        sourceBatchId: source.id,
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
        vehicleNo: "MH12AB1234",
        driver: "",
        ewayBillNo: "",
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

  const recipeId = crypto.randomUUID();
  const recipeResponse = await api.request("/api/color-recipes", {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({
      colorId: null,
      expectedVersion: null,
      shadeName: "Peacock Search",
      shadeCode: "PS-77",
      isDark: false,
      recipe: {
        id: recipeId,
        version: 1,
        yarnName: "300D/96 bright",
        yarnType: "Polyester",
        steps: "Boil for twenty minutes.",
        items: [{ name: "Soda Ash", role: "salt_alkali", gramsPerKg: 3 }],
      },
    }),
  });
  expect(recipeResponse.status).toBe(200);
  const recipe = (await recipeResponse.json()) as { id: string };

  const byShade = await search("Peacock Search", "color_recipes");
  expect(byShade.color_recipes).toContainEqual(
    expect.objectContaining({
      id: recipeId,
      title: "Peacock Search · 300D/96 bright",
      badge: "1 ingredient",
      href: `/color-recipes?task=color:${recipe.id}:${recipeId}`,
    }),
  );
  const byShadeCode = await search("ps-77", "color_recipes");
  expect(
    byShadeCode.color_recipes.some(
      (hit: { id: string }) => hit.id === recipeId,
    ),
  ).toBe(true);
  // The recipe's yarn quality and dye names find it too.
  for (const query of ["300d/96 bright", "soda ash", "polyester"]) {
    const body = await search(query, "color_recipes");
    expect(
      body.color_recipes.some((hit: { id: string }) => hit.id === recipeId),
    ).toBe(true);
  }
});
