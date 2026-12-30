import { describe, expect, test } from "bun:test";
import { createSampleApi } from "../fixtures/sample-api";
import { createSampleRecords } from "../fixtures/sample-records";
import { devMastersApi } from "../../scripts/dev-mode/masters";

const kinds = ["company", "party", "quality", "color", "tare_item"] as const;

const jsonHeaders = { "Content-Type": "application/json" };

async function createMaster(
  api: ReturnType<typeof createSampleApi>,
  kind: (typeof kinds)[number],
  name: string,
  extra: Record<string, unknown> = {},
) {
  return api.request(`/api/masters/${kind}`, {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify({ kind, name, ...extra }),
  });
}

describe("test master duplicate names", () => {
  test.each(kinds)(
    "%s rejects case and space duplicate names on create and update with 409",
    async (kind) => {
      const api = createSampleApi();
      const first = await createMaster(api, kind, "Alpha Traders");
      expect(first.status).toBe(201);
      const duplicate = await createMaster(api, kind, "  alpha   traders ");
      expect(duplicate.status).toBe(409);
      expect(await duplicate.json()).toEqual({ error: "master_name_taken" });

      const secondResponse = await createMaster(api, kind, "Beta Works");
      expect(secondResponse.status).toBe(201);
      const second = (await secondResponse.json()) as {
        record: { id: string };
      };
      const update = await api.request(
        `/api/masters/${kind}/${second.record.id}`,
        {
          method: "PUT",
          headers: jsonHeaders,
          body: JSON.stringify({
            kind,
            name: " ALPHA   traders ",
          }),
        },
      );
      expect(update.status).toBe(409);
      expect(await update.json()).toEqual({ error: "master_name_taken" });
    },
  );

  test("party and quality creation reject duplicates with 409", async () => {
    const api = createSampleApi();
    const party = await api.request("/api/masters/party", {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({
        kind: "party",
        name: "  shah   textiles ",
        locations: [],
      }),
    });
    expect(party.status).toBe(409);
    expect(await party.json()).toEqual({ error: "master_name_taken" });
    const quality = await api.request("/api/masters/quality", {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({ kind: "quality", name: " 150/48 " }),
    });
    expect(quality.status).toBe(409);
    expect(await quality.json()).toEqual({ error: "master_name_taken" });
  });
});

describe("test master delete, shared recycle bin and restore", () => {
  test.each(kinds)(
    "%s soft deletes to the shared recycle bin and restores",
    async (kind) => {
      const api = createSampleApi();
      const createdResponse = await createMaster(api, kind, `Recycle ${kind}`);
      expect(createdResponse.status).toBe(201);
      const created = (await createdResponse.json()) as {
        record: { id: string };
      };
      const deleted = await api.request(
        `/api/masters/${kind}/${created.record.id}`,
        { method: "DELETE" },
      );
      expect(deleted.status).toBe(204);
      const missing = await api.request(
        `/api/masters/${kind}/${created.record.id}`,
      );
      expect(missing.status).toBe(404);

      for (const company of ["test-company", "test-company-2"]) {
        const bin = (await (
          await api.request(`/api/recycle-bin?company=${company}`)
        ).json()) as {
          items: Array<{
            entity: string;
            id: string;
            title: string;
            companyName: string | null;
          }>;
        };
        expect(bin.items).toContainEqual(
          expect.objectContaining({
            entity: kind,
            id: created.record.id,
            title: `Recycle ${kind}`,
            companyName: null,
          }),
        );
      }

      const restored = await api.request(
        `/api/recycle-bin/${kind}/${created.record.id}/restore`,
        { method: "POST" },
      );
      expect(restored.status).toBe(200);
      expect(await restored.json()).toEqual({ status: "restored" });
      const active = await api.request(
        `/api/masters/${kind}/${created.record.id}`,
      );
      expect(active.status).toBe(200);
    },
  );

  test.each(kinds)(
    "%s restore rejects an active duplicate name with 409",
    async (kind) => {
      const api = createSampleApi();
      const firstResponse = await createMaster(api, kind, "Conflict Name");
      const first = (await firstResponse.json()) as { record: { id: string } };
      const deleted = await api.request(
        `/api/masters/${kind}/${first.record.id}`,
        { method: "DELETE" },
      );
      expect(deleted.status).toBe(204);

      const replacementResponse = await createMaster(
        api,
        kind,
        " conflict   name ",
      );
      expect(replacementResponse.status).toBe(201);
      const replacement = (await replacementResponse.json()) as {
        record: { id: string };
      };

      const blocked = await api.request(
        `/api/recycle-bin/${kind}/${first.record.id}/restore`,
        { method: "POST" },
      );
      expect(blocked.status).toBe(409);
      expect(await blocked.json()).toEqual({ error: "master_name_taken" });

      const deleteReplacement = await api.request(
        `/api/masters/${kind}/${replacement.record.id}`,
        { method: "DELETE" },
      );
      expect(deleteReplacement.status).toBe(204);
      const restored = await api.request(
        `/api/recycle-bin/${kind}/${first.record.id}/restore`,
        { method: "POST" },
      );
      expect(restored.status).toBe(200);
    },
  );

  test("blocks deleting the last active company with 409", async () => {
    const api = createSampleApi();
    const firstDelete = await api.request("/api/masters/company/test-company", {
      method: "DELETE",
    });
    expect(firstDelete.status).toBe(204);
    const lastDelete = await api.request(
      "/api/masters/company/test-company-2",
      { method: "DELETE" },
    );
    expect(lastDelete.status).toBe(409);
    expect(await lastDelete.json()).toEqual({ error: "last_company_delete" });

    const bin = (await (
      await api.request("/api/recycle-bin?company=test-company-2")
    ).json()) as {
      items: Array<{ entity: string; id: string; companyName: string | null }>;
    };
    expect(bin.items).toContainEqual(
      expect.objectContaining({
        entity: "company",
        id: "test-company",
        companyName: null,
      }),
    );
    const restored = await api.request(
      "/api/recycle-bin/company/test-company/restore",
      { method: "POST" },
    );
    expect(restored.status).toBe(200);
  });
});

describe("test tare weights and color recipes", () => {
  test("accepts a blank or zero tare weight and per-row applies-to", async () => {
    const api = createSampleApi();
    const seeded = (await (
      await api.request("/api/masters/tare_item")
    ).json()) as {
      records: Array<{
        id: string;
        name: string;
        weightKg: number | null;
        appliesTo: string;
      }>;
    };
    expect(seeded.records).toContainEqual(
      expect.objectContaining({
        id: "test-blank-tube",
        name: "Blank tube",
        weightKg: null,
        appliesTo: "cone",
      }),
    );
    expect(seeded.records).toContainEqual(
      expect.objectContaining({
        id: "test-carton",
        name: "Carton",
        weightKg: 1.86,
        appliesTo: "row",
      }),
    );
    const blankResponse = await createMaster(
      api,
      "tare_item",
      "New blank tube",
    );
    expect(blankResponse.status).toBe(201);
    const blank = (await blankResponse.json()) as {
      record: { weightKg: number | null; appliesTo: string };
    };
    expect(blank.record.weightKg).toBeNull();
    expect(blank.record.appliesTo).toBe("cone");
    const zeroResponse = await createMaster(api, "tare_item", "Zero tube", {
      weightKg: 0,
      appliesTo: "row",
    });
    expect(zeroResponse.status).toBe(201);
    const zero = (await zeroResponse.json()) as {
      record: { weightKg: number | null; appliesTo: string };
    };
    expect(zero.record.weightKg).toBe(0);
    expect(zero.record.appliesTo).toBe("row");
    const search = (await (
      await api.request("/api/search?company=test-company&q=0%20kg")
    ).json()) as { masters: Array<{ title: string }> };
    expect(search.masters.some((hit) => hit.title === "Blank tube")).toBe(true);
    const byAppliesTo = (await (
      await api.request(
        `/api/search?company=test-company&q=${encodeURIComponent("Per row")}`,
      )
    ).json()) as { masters: Array<{ title: string }> };
    expect(byAppliesTo.masters.some((hit) => hit.title === "Carton")).toBe(
      true,
    );
  });

  test("tare items edit weight and applies-to and restore from the recycle bin", async () => {
    const api = createSampleApi();
    const edited = await api.request("/api/masters/tare_item/test-tube", {
      method: "PUT",
      headers: jsonHeaders,
      body: JSON.stringify({
        kind: "tare_item",
        name: "Paper tube",
        weightKg: 0.03,
        appliesTo: "row",
      }),
    });
    expect(edited.status).toBe(200);
    expect(await edited.json()).toMatchObject({
      record: {
        id: "test-tube",
        weightKg: 0.03,
        appliesTo: "row",
      },
    });
    const deleted = await api.request("/api/masters/tare_item/test-tube", {
      method: "DELETE",
    });
    expect(deleted.status).toBe(204);
    const bin = (await (
      await api.request("/api/recycle-bin?company=test-company")
    ).json()) as {
      items: Array<{ entity: string; id: string; description: string }>;
    };
    expect(bin.items).toContainEqual(
      expect.objectContaining({
        entity: "tare_item",
        id: "test-tube",
        description: "0.03 kg · Per row",
      }),
    );
    const restored = await api.request(
      "/api/recycle-bin/tare_item/test-tube/restore",
      { method: "POST" },
    );
    expect(restored.status).toBe(200);
    const active = (await (
      await api.request("/api/masters/tare_item/test-tube")
    ).json()) as { record: { weightKg: number; appliesTo: string } };
    expect(active.record).toMatchObject({
      weightKg: 0.03,
      appliesTo: "row",
    });
  });

  test("color recipes reflect live Denier renames and sort Denier then Color", async () => {
    const api = createSampleApi();
    const renamed = await api.request("/api/masters/quality/test-quality-1", {
      method: "PUT",
      headers: jsonHeaders,
      body: JSON.stringify({ kind: "quality", name: "150/48 RENAMED" }),
    });
    expect(renamed.status).toBe(200);

    const createdResponse = await api.request("/api/color-recipes", {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({
        qualityId: "test-quality-2",
        colorId: "test-color-red",
        note: "Same denier, later color",
        swatchHex: " #ABCDEF ",
      }),
    });
    expect(createdResponse.status).toBe(201);
    const created = (await createdResponse.json()) as {
      item: { id: string; swatchHex: string | null };
    };
    expect(created.item.swatchHex).toBe("#abcdef");

    const list = (await (await api.request("/api/color-recipes")).json()) as {
      items: Array<{
        id: string;
        qualityId: string;
        denier: string;
        colorName: string;
        swatchHex: string | null;
      }>;
    };
    expect(list.items.map((item) => item.id)).toEqual([
      "test-recipe-3",
      created.item.id,
      "test-recipe-1",
      "test-recipe-2",
    ]);
    expect(list.items.map((item) => item.denier)).toEqual([
      "75/36",
      "75/36",
      "150/48 RENAMED",
      "300/96",
    ]);
    expect(list.items.map((item) => item.colorName)).toEqual([
      "OFF WHITE",
      "RED",
      "Maroon",
      "SKY",
    ]);
    expect(list.items.map((item) => item.swatchHex)).toEqual([
      "#f4f1e6",
      "#abcdef",
      "#7a1e2e",
      "#2f89c5",
    ]);
    expect(
      list.items.find((item) => item.id === "test-recipe-1"),
    ).toMatchObject({ qualityId: "test-quality-1", denier: "150/48 RENAMED" });
  });

  test("recycle description trims stored whitespace like the server", async () => {
    const data = createSampleRecords();
    const party = data.masters.find((row) => row.kind === "party");
    expect(party?.kind).toBe("party");
    if (!party || party.kind !== "party") return;
    party.mobile = "  9876543210  ";
    party.gstin = "";
    const masters = devMastersApi(data);
    const deleted = await masters.app.request(`/masters/party/${party.id}`, {
      method: "DELETE",
    });
    expect(deleted.status).toBe(204);
    const item = masters.recycleItems().find((row) => row.id === party.id);
    expect(item?.description).toBe("+91 98765 43210");
  });

  test("finds companies and parties by partial, bare, +91 and 0-prefixed phone queries", async () => {
    const api = createSampleApi();
    const companyRes = await api.request("/api/masters/company", {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({
        kind: "company",
        name: "Phone Test Mill",
        phones: ["98765 43210"],
      }),
    });
    expect(companyRes.status).toBe(201);
    const company = ((await companyRes.json()) as { record: { id: string } })
      .record;
    const partyRes = await api.request("/api/masters/party", {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({
        kind: "party",
        name: "Phone Test Party",
        mobile: "09876543210",
      }),
    });
    expect(partyRes.status).toBe(201);
    const party = ((await partyRes.json()) as { record: { id: string } })
      .record;

    for (const q of ["98765", "9876543210", "+91 98765 43210", "09876543210"]) {
      const encoded = encodeURIComponent(q);
      const companyReg = (await (
        await api.request(`/api/masters/company/register?q=${encoded}`)
      ).json()) as { records: { id: string }[] };
      expect(
        companyReg.records.some((r) => r.id === company.id),
        q,
      ).toBe(true);
      const partyReg = (await (
        await api.request(`/api/masters/party/register?q=${encoded}`)
      ).json()) as { records: { id: string }[] };
      expect(
        partyReg.records.some((r) => r.id === party.id),
        q,
      ).toBe(true);
      const search = (await (
        await api.request(`/api/search?category=masters&q=${encoded}`)
      ).json()) as { masters: { id: string }[] };
      expect(
        search.masters.some((r) => r.id === company.id),
        q,
      ).toBe(true);
      expect(
        search.masters.some((r) => r.id === party.id),
        q,
      ).toBe(true);
    }
  });

  test("color recipes keep binned master names live and allow note edits on unchanged masters", async () => {
    const api = createSampleApi();
    const rename = await api.request("/api/masters/quality/test-quality-1", {
      method: "PUT",
      headers: jsonHeaders,
      body: JSON.stringify({ kind: "quality", name: "150/48 LIVE" }),
    });
    expect(rename.status).toBe(200);
    for (const [kind, id] of [
      ["quality", "test-quality-1"],
      ["color", "test-color"],
      ["color", "test-color-sky"],
      ["quality", "test-quality-3"],
    ] as const) {
      const deleted = await api.request(`/api/masters/${kind}/${id}`, {
        method: "DELETE",
      });
      expect(deleted.status).toBe(204);
    }
    const list = (await (await api.request("/api/color-recipes")).json()) as {
      items: Array<{
        id: string;
        denier: string;
        colorName: string;
        swatchHex: string | null;
      }>;
    };
    expect(
      list.items.find((item) => item.id === "test-recipe-1"),
    ).toMatchObject({
      denier: "150/48 LIVE",
      colorName: "Maroon",
      swatchHex: "#7a1e2e",
    });
    const edit = await api.request("/api/color-recipes/test-recipe-1", {
      method: "PUT",
      headers: jsonHeaders,
      body: JSON.stringify({
        qualityId: "test-quality-1",
        colorId: "test-color",
        note: "Edited after deletion",
        swatchHex: "#7a1e2e",
      }),
    });
    expect(edit.status).toBe(200);
    expect(await edit.json()).toMatchObject({
      item: {
        id: "test-recipe-1",
        denier: "150/48 LIVE",
        colorName: "Maroon",
        note: "Edited after deletion",
        swatchHex: "#7a1e2e",
      },
    });
    const changedQuality = await api.request(
      "/api/color-recipes/test-recipe-1",
      {
        method: "PUT",
        headers: jsonHeaders,
        body: JSON.stringify({
          qualityId: "test-quality-3",
          colorId: "test-color",
          note: "Changed",
        }),
      },
    );
    expect(changedQuality.status).toBe(400);
    const changedColor = await api.request("/api/color-recipes/test-recipe-1", {
      method: "PUT",
      headers: jsonHeaders,
      body: JSON.stringify({
        qualityId: "test-quality-1",
        colorId: "test-color-sky",
        note: "Changed",
      }),
    });
    expect(changedColor.status).toBe(400);
  });

  test("orders keep binned masters on edits", async () => {
    const api = createSampleApi();
    const orderId = "0a000000-0000-4000-8000-000000000001";
    const orderResponse = await api.request(
      `/api/orders/${orderId}?company=test-company`,
    );
    expect(orderResponse.status).toBe(200);
    type TestOrderView = {
      order: {
        revision: number;
        date: string;
        dueDate: string | null;
        partyId: string;
        partyName: string;
        deliveryLocationId: string | null;
        notes: string | null;
        lines: Array<{
          id: string;
          denier: string;
          colorId: string | null;
          colorName: string | null;
          targetKg: number | null;
          targetCones: number | null;
          notes: string | null;
        }>;
      };
    };
    const envelope = (await orderResponse.json()) as TestOrderView;
    for (const [kind, id] of [
      ["party", "test-owner"],
      ["color", "test-color"],
      ["color", "test-color-sky"],
      ["party", "test-worker"],
    ] as const) {
      const deleted = await api.request(`/api/masters/${kind}/${id}`, {
        method: "DELETE",
      });
      expect(deleted.status).toBe(204);
    }
    const bodyFor = (order: TestOrderView["order"]) => ({
      revision: order.revision,
      date: order.date,
      dueDate: order.dueDate,
      partyId: order.partyId,
      deliveryLocationId: order.deliveryLocationId,
      notes: order.notes,
      lines: order.lines.map((line) => ({
        id: line.id,
        denier: line.denier,
        colorId: line.colorId,
        targetKg: line.targetKg,
        targetCones: line.targetCones,
      })),
    });
    const edited = await api.request(
      `/api/orders/${orderId}?company=test-company`,
      {
        method: "PUT",
        headers: jsonHeaders,
        body: JSON.stringify({
          ...bodyFor(envelope.order),
          notes: "Edited after binned masters",
        }),
      },
    );
    expect(edited.status).toBe(200);
    const editedBody = (await edited.json()) as TestOrderView;
    expect(editedBody.order).toMatchObject({
      partyName: "Shah Textiles",
      notes: "Edited after binned masters",
    });
    expect(editedBody.order.lines[0]).toMatchObject({
      colorId: "test-color",
      colorName: "Maroon",
    });

    const changedParty = await api.request(
      `/api/orders/${orderId}?company=test-company`,
      {
        method: "PUT",
        headers: jsonHeaders,
        body: JSON.stringify({
          ...bodyFor(editedBody.order),
          partyId: "test-worker",
        }),
      },
    );
    expect(changedParty.status).toBe(400);
    const changedColor = await api.request(
      `/api/orders/${orderId}?company=test-company`,
      {
        method: "PUT",
        headers: jsonHeaders,
        body: JSON.stringify({
          ...bodyFor(editedBody.order),
          lines: bodyFor(editedBody.order).lines.map((line, index) =>
            index === 0 ? { ...line, colorId: "test-color-sky" } : line,
          ),
        }),
      },
    );
    expect(changedColor.status).toBe(400);
  });
});
