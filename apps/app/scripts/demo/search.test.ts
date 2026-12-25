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

test("finds a challan number with its series and row box number", async () => {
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
        tareItems: [],
        remarks: "",
        rows: [
          {
            key: crypto.randomUUID(),
            boxNo: "BX-401",
            lotNo: "KS-SEARCH-LOT",
            denier: "150D/48",
            colorId: null,
            colorLabel: "Sunrise Orange",
            bags: "2",
            cones: "2",
            grossKg: "10",
            baseTareKg: "",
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
  const byBox = await search("bx401", "challans");
  expect(
    byBox.challans.some((hit: { id: string }) => hit.id === challan.id),
  ).toBe(true);
});

test("color recipes use denier, color references and notes", async () => {
  const api = createDemoApi();
  type Recipe = {
    id: string;
    qualityId: string;
    denier: string;
    colorId: string;
    colorName: string;
    note: string;
    swatchHex: string | null;
    createdAt: string;
    updatedAt: string;
  };

  const list = (await (await api.request("/api/color-recipes")).json()) as {
    items: Recipe[];
  };
  expect(list.items.map((row) => row.id)).toEqual([
    "demo-recipe-3",
    "demo-recipe-1",
    "demo-recipe-2",
  ]);
  expect(list.items.map((row) => row.denier)).toEqual([
    "75/36",
    "150/48",
    "300/96",
  ]);
  expect(list.items.map((row) => row.swatchHex)).toEqual([
    "#f4f1e6",
    "#7a1e2e",
    "#2f89c5",
  ]);

  const created = await api.request("/api/color-recipes", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      qualityId: "demo-quality-1",
      colorId: "demo-color-coffee",
      note: " First coffee recipe. ",
      swatchHex: " #AABBCC ",
    }),
  });
  expect(created.status).toBe(201);
  const createdBody = (await created.json()) as { item: Recipe };
  expect(createdBody.item).toMatchObject({
    qualityId: "demo-quality-1",
    denier: "150/48",
    colorId: "demo-color-coffee",
    colorName: "COFFEE",
    note: "First coffee recipe.",
    swatchHex: "#aabbcc",
  });
  expect(createdBody.item.id).toBeTruthy();

  const updated = await api.request(
    `/api/color-recipes/${createdBody.item.id}`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        qualityId: "demo-quality-3",
        colorId: "demo-color-red",
        note: "Adjusted red recipe.",
        swatchHex: null,
      }),
    },
  );
  expect(updated.status).toBe(200);
  const updatedBody = (await updated.json()) as { item: Recipe };
  expect(updatedBody.item).toMatchObject({
    id: createdBody.item.id,
    qualityId: "demo-quality-3",
    denier: "300/96",
    colorId: "demo-color-red",
    colorName: "RED",
    note: "Adjusted red recipe.",
    swatchHex: null,
  });

  const missing = await api.request("/api/color-recipes/does-not-exist", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      qualityId: "demo-quality-1",
      colorId: "demo-color",
      note: "No change",
    }),
  });
  expect(missing.status).toBe(404);
  expect(await missing.json()).toEqual({ error: "not_found" });

  for (const body of [
    { qualityId: "missing-quality", colorId: "demo-color", note: "" },
    { qualityId: "demo-quality-1", colorId: "missing-color", note: "" },
    { qualityId: "", colorId: "demo-color", note: "" },
    {
      qualityId: "demo-quality-1",
      colorId: "demo-color",
      note: "",
      swatchHex: "#fff",
    },
  ]) {
    const invalid = await api.request("/api/color-recipes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toEqual({ error: "invalid_request" });
  }

  const afterList = (await (
    await api.request("/api/color-recipes")
  ).json()) as { items: Recipe[] };
  expect(afterList.items).toContainEqual(
    expect.objectContaining({
      id: createdBody.item.id,
      qualityId: "demo-quality-3",
      denier: "300/96",
      colorId: "demo-color-red",
      colorName: "RED",
      note: "Adjusted red recipe.",
    }),
  );
});

test("color recipe duplicates block saves and deleted recipes restore from the recycle bin", async () => {
  const api = createDemoApi();
  const jsonHeaders = { "Content-Type": "application/json" };

  const duplicate = await api.request("/api/color-recipes", {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify({
      qualityId: "demo-quality-1",
      colorId: "demo-color",
      note: "",
    }),
  });
  expect(duplicate.status).toBe(409);
  expect(await duplicate.json()).toEqual({ error: "color_recipe_taken" });

  const duplicateUpdate = await api.request(
    "/api/color-recipes/demo-recipe-2",
    {
      method: "PUT",
      headers: jsonHeaders,
      body: JSON.stringify({
        qualityId: "demo-quality-1",
        colorId: "demo-color",
        note: "",
      }),
    },
  );
  expect(duplicateUpdate.status).toBe(409);
  expect(await duplicateUpdate.json()).toEqual({ error: "color_recipe_taken" });

  const createdResponse = await api.request("/api/color-recipes", {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify({
      qualityId: "demo-quality-4",
      colorId: "demo-color-red",
      note: "",
      swatchHex: "#123abc",
    }),
  });
  expect(createdResponse.status).toBe(201);
  const created = (await createdResponse.json()) as {
    item: { id: string; swatchHex: string | null };
  };
  expect(created.item.swatchHex).toBe("#123abc");

  const deleted = await api.request(`/api/color-recipes/${created.item.id}`, {
    method: "DELETE",
  });
  expect(deleted.status).toBe(204);
  expect(await deleted.text()).toBe("");

  const listAfterDelete = (await (
    await api.request("/api/color-recipes")
  ).json()) as { items: { id: string }[] };
  expect(listAfterDelete.items.some((row) => row.id === created.item.id)).toBe(
    false,
  );

  const bin = (await (
    await api.request("/api/recycle-bin?company=demo-company")
  ).json()) as {
    items: {
      entity: string;
      id: string;
      title: string;
      description: string;
      companyName: string | null;
      purgeAt: string;
      swatchHex?: string | null;
    }[];
    summary: { count: number; total: number };
  };
  expect(bin.items).toContainEqual(
    expect.objectContaining({
      entity: "color_recipe",
      id: created.item.id,
      title: "300 LICHI · RED",
      description: "No note",
      companyName: null,
      purgeAt: expect.any(String),
      swatchHex: "#123abc",
    }),
  );
  expect(bin.summary.total).toBeGreaterThanOrEqual(1);

  const replacementResponse = await api.request("/api/color-recipes", {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify({
      qualityId: "demo-quality-4",
      colorId: "demo-color-red",
      note: "Replacement",
    }),
  });
  expect(replacementResponse.status).toBe(201);
  const replacement = (await replacementResponse.json()) as {
    item: { id: string };
  };

  const blockedRestore = await api.request(
    `/api/recycle-bin/color_recipe/${created.item.id}/restore`,
    { method: "POST" },
  );
  expect(blockedRestore.status).toBe(409);
  expect(await blockedRestore.json()).toEqual({ error: "color_recipe_taken" });

  const deleteReplacement = await api.request(
    `/api/color-recipes/${replacement.item.id}`,
    { method: "DELETE" },
  );
  expect(deleteReplacement.status).toBe(204);

  const restored = await api.request(
    `/api/recycle-bin/color_recipe/${created.item.id}/restore`,
    { method: "POST" },
  );
  expect(restored.status).toBe(200);
  expect(await restored.json()).toEqual({ status: "restored" });

  const listAfterRestore = (await (
    await api.request("/api/color-recipes")
  ).json()) as { items: { id: string; swatchHex: string | null }[] };
  expect(
    listAfterRestore.items.find((row) => row.id === created.item.id),
  ).toMatchObject({ swatchHex: "#123abc" });

  const missing = await api.request(
    "/api/recycle-bin/color_recipe/missing/restore",
    { method: "POST" },
  );
  expect(missing.status).toBe(404);
  expect(await missing.json()).toEqual({ error: "not_found" });
});

test("a deleted recipe waits for its binned denier or color to be restored first", async () => {
  const api = createDemoApi();
  const jsonHeaders = { "Content-Type": "application/json" };
  const createdResponse = await api.request("/api/color-recipes", {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify({
      qualityId: "demo-quality-4",
      colorId: "demo-color-red",
      note: "",
    }),
  });
  expect(createdResponse.status).toBe(201);
  const created = (await createdResponse.json()) as { item: { id: string } };
  expect(
    (
      await api.request(`/api/color-recipes/${created.item.id}`, {
        method: "DELETE",
      })
    ).status,
  ).toBe(204);
  expect(
    (
      await api.request("/api/masters/quality/demo-quality-4", {
        method: "DELETE",
      })
    ).status,
  ).toBe(204);
  const blocked = await api.request(
    `/api/recycle-bin/color_recipe/${created.item.id}/restore`,
    { method: "POST" },
  );
  expect(blocked.status).toBe(409);
  expect(await blocked.json()).toEqual({
    error: "color_recipe_master_binned",
  });
  expect(
    (
      await api.request("/api/recycle-bin/quality/demo-quality-4/restore", {
        method: "POST",
      })
    ).status,
  ).toBe(200);
  const restored = await api.request(
    `/api/recycle-bin/color_recipe/${created.item.id}/restore`,
    { method: "POST" },
  );
  expect(restored.status).toBe(200);
  expect(await restored.json()).toEqual({ status: "restored" });
});

test("plain box numbers stay as entered and BOX works as a custom series", async () => {
  const api = createDemoApi();
  const json = { "Content-Type": "application/json" };
  const operationHeaders = () => ({
    ...json,
    "X-Operation-Id": crypto.randomUUID(),
    "X-Operation-Created-At": new Date().toISOString(),
  });
  const receiveBody = (boxNo: string) => ({
    revision: null,
    reason: "",
    fields: {
      companyId: "demo-company",
      date: "2026-11-26",
      jobWorkerId: "demo-worker",
      jobWorkerName: "Surat Dye Works",
      rows: [
        {
          key: crypto.randomUUID(),
          boxNo,
          lotNo: "BOX-FIRM-LOT",
          denier: "150D/48",
          colorId: null,
          colorLabel: "",
          bags: "1",
          cones: "10",
          grossKg: "10",
          baseTareKg: "",
          lessKg: null,
          isReject: false,
          rejectNote: "",
        },
      ],
    },
  });
  for (const boxNo of ["", "CUSTOM-7"]) {
    const created = await api.request("/api/job-work/receives", {
      method: "POST",
      headers: operationHeaders(),
      body: JSON.stringify(receiveBody(boxNo)),
    });
    expect(created.status).toBe(201);
    const { id } = (await created.json()) as { id: string };
    const detail = (await (
      await api.request(`/api/job-work/receives/${id}?company=demo-company`)
    ).json()) as { record: { rows: Array<{ boxNo: string }> } };
    expect(detail.record.rows[0]?.boxNo).toBe(boxNo);
  }
  const customBox = await api.request("/api/challans", {
    method: "POST",
    headers: operationHeaders(),
    body: JSON.stringify({
      revision: null,
      reason: "",
      fields: {
        companyId: "demo-company",
        challanType: "custom",
        seriesCode: "BOX",
        customHeading: "Box series pass",
        date: "2026-11-26",
        partyId: "demo-owner",
        partyName: "Shah Textiles",
        deliveryLocationId: null,
        deliveryLocationLabel: "",
        tareItems: [],
        remarks: "",
        rows: [
          {
            key: crypto.randomUUID(),
            boxNo: "CUSTOM-7",
            lotNo: "BOX-SERIES-LOT",
            denier: "150D/48",
            colorId: null,
            colorLabel: "",
            bags: "1",
            cones: "10",
            grossKg: "10",
            baseTareKg: "",
            lessKg: "",
          },
        ],
      },
    }),
  });
  expect(customBox.status).toBe(201);
  const detail = (await customBox.json()) as { id: string };
  expect(detail.id).toBeTruthy();
});

test("recycle bin scopes deleted orders and operations by firm while sharing color recipes", async () => {
  const api = createDemoApi();
  const json = { "Content-Type": "application/json" };
  const operationHeaders = () => ({
    ...json,
    "X-Operation-Id": crypto.randomUUID(),
    "X-Operation-Created-At": new Date().toISOString(),
  });
  const createOrder = async (companyId: string) => {
    const response = await api.request("/api/orders", {
      method: "POST",
      headers: operationHeaders(),
      body: JSON.stringify({
        companyId,
        partyId: "demo-owner",
        date: "2026-11-26",
        dueDate: null,
        deliveryLocationId: null,
        notes: `BIN-${companyId}`,
        lines: [
          {
            denier: "150/48",
            colorId: null,
            targetKg: 10,
            targetCones: null,
            notes: null,
          },
        ],
      }),
    });
    expect(response.status).toBe(201);
    const { order } = (await response.json()) as {
      order: { id: string; revision: number };
    };
    const deleted = await api.request(
      `/api/orders/${order.id}?company=${companyId}`,
      {
        method: "DELETE",
        headers: json,
        body: JSON.stringify({ revision: order.revision }),
      },
    );
    expect(deleted.status).toBe(204);
    return order.id;
  };
  const orderA = await createOrder("demo-company");
  const orderB = await createOrder("demo-company-2");

  const challanResponse = await api.request("/api/challans", {
    method: "POST",
    headers: operationHeaders(),
    body: JSON.stringify({
      revision: null,
      reason: "",
      fields: {
        companyId: "demo-company-2",
        challanType: "custom",
        seriesCode: "CH1",
        customHeading: "Firm B document",
        date: "2026-11-26",
        partyId: "demo-owner",
        partyName: "Shah Textiles",
        deliveryLocationId: null,
        deliveryLocationLabel: "",
        tareItems: [],
        remarks: "",
        rows: [
          {
            key: crypto.randomUUID(),
            boxNo: "BIN-BOX-1",
            lotNo: "BIN-CHALLAN-LOT",
            denier: "150D/48",
            colorId: null,
            colorLabel: "",
            bags: "1",
            cones: "10",
            grossKg: "10",
            baseTareKg: "",
            lessKg: "",
          },
        ],
      },
    }),
  });
  expect(challanResponse.status).toBe(201);
  const challanId = ((await challanResponse.json()) as { id: string }).id;
  const deletedChallan = await api.request(
    `/api/challans/${challanId}?company=demo-company-2`,
    {
      method: "DELETE",
      headers: json,
      body: JSON.stringify({ revision: 1 }),
    },
  );
  expect(deletedChallan.status).toBe(204);

  const deletedRecipe = await api.request("/api/color-recipes/demo-recipe-1", {
    method: "DELETE",
  });
  expect(deletedRecipe.status).toBe(204);

  const bin = async (company: string) =>
    (await (
      await api.request(`/api/recycle-bin?company=${company}`)
    ).json()) as {
      items: Array<{ entity: string; id: string }>;
    };
  const firmA = await bin("demo-company");
  expect(firmA.items).toContainEqual(
    expect.objectContaining({ entity: "order", id: orderA }),
  );
  expect(firmA.items).toContainEqual(
    expect.objectContaining({ entity: "color_recipe", id: "demo-recipe-1" }),
  );
  expect(firmA.items.some((item) => item.id === orderB)).toBe(false);
  expect(firmA.items.some((item) => item.id === challanId)).toBe(false);

  const firmB = await bin("demo-company-2");
  expect(firmB.items).toContainEqual(
    expect.objectContaining({ entity: "order", id: orderB }),
  );
  expect(firmB.items).toContainEqual(
    expect.objectContaining({ entity: "challan", id: challanId }),
  );
  expect(firmB.items).toContainEqual(
    expect.objectContaining({ entity: "color_recipe", id: "demo-recipe-1" }),
  );
  expect(firmB.items.some((item) => item.id === orderA)).toBe(false);

  expect(
    (
      await api.request(
        `/api/recycle-bin/order/${orderA}/restore?company=demo-company-2`,
        { method: "POST" },
      )
    ).status,
  ).toBe(404);
  expect(
    (
      await api.request(
        `/api/recycle-bin/challan/${challanId}/restore?company=demo-company`,
        { method: "POST" },
      )
    ).status,
  ).toBe(404);
  expect(
    (
      await api.request(
        `/api/recycle-bin/order/${orderA}/restore?company=demo-company`,
        { method: "POST" },
      )
    ).status,
  ).toBe(200);
});

test("packing and stock routes are gone in the demo API", async () => {
  const api = createDemoApi();
  for (const path of [
    "/api/packing?company=demo-company",
    "/api/packing/stock?company=demo-company",
    "/api/challans/stock?company=demo-company",
    "/api/job-work/sends/stock?company=demo-company",
  ]) {
    const response = await api.request(path);
    expect(response.status).toBe(404);
  }
});
