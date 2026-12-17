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
    expect(filtered.color_recipes).toEqual([]);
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
