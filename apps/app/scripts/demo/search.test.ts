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
    expect(filtered.challans).toEqual([]);
    expect(filtered.arrivals).toEqual([]);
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
    (await search(send.number.replaceAll("-", " "))).challans.some(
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
  expect(punctuation.challans).toEqual([]);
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
