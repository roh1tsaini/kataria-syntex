import { describe, expect, test } from "bun:test";
import { createDemoApi } from "./api.ts";
import { createDemoRecords } from "./content/records.ts";
import { demoMastersApi } from "./masters.ts";

const kinds = ["company", "party", "quality", "color", "tare_item"] as const;

const jsonHeaders = { "Content-Type": "application/json" };

async function createMaster(
  api: ReturnType<typeof createDemoApi>,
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

describe("demo master duplicate names", () => {
  test.each(kinds)(
    "%s rejects case and space duplicate names on create and update with 409",
    async (kind) => {
      const api = createDemoApi();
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

  test("quick-add party and quality shortcuts reject duplicates with 409", async () => {
    const api = createDemoApi();
    const party = await api.request("/api/parties", {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({ name: "  shah   textiles " }),
    });
    expect(party.status).toBe(409);
    expect(await party.json()).toEqual({ error: "master_name_taken" });
    const quality = await api.request("/api/qualities", {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({ name: " 150/48 " }),
    });
    expect(quality.status).toBe(409);
    expect(await quality.json()).toEqual({ error: "master_name_taken" });
  });
});

describe("demo master delete, shared recycle bin and restore", () => {
  test.each(kinds)(
    "%s soft deletes to the shared recycle bin and restores",
    async (kind) => {
      const api = createDemoApi();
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

      for (const company of ["demo-company", "demo-company-2"]) {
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
      const api = createDemoApi();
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
    const api = createDemoApi();
    const firstDelete = await api.request("/api/masters/company/demo-company", {
      method: "DELETE",
    });
    expect(firstDelete.status).toBe(204);
    const lastDelete = await api.request(
      "/api/masters/company/demo-company-2",
      { method: "DELETE" },
    );
    expect(lastDelete.status).toBe(409);
    expect(await lastDelete.json()).toEqual({ error: "last_company_delete" });

    const bin = (await (
      await api.request("/api/recycle-bin?company=demo-company-2")
    ).json()) as {
      items: Array<{ entity: string; id: string; companyName: string | null }>;
    };
    expect(bin.items).toContainEqual(
      expect.objectContaining({
        entity: "company",
        id: "demo-company",
        companyName: null,
      }),
    );
    const restored = await api.request(
      "/api/recycle-bin/company/demo-company/restore",
      { method: "POST" },
    );
    expect(restored.status).toBe(200);
  });
});

describe("demo tare weights and color recipes", () => {
  test("accepts a blank or zero tare weight and per-row applies-to", async () => {
    const api = createDemoApi();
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
        id: "demo-blank-tube",
        name: "Blank tube",
        weightKg: null,
        appliesTo: "cone",
      }),
    );
    expect(seeded.records).toContainEqual(
      expect.objectContaining({
        id: "demo-carton",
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
      await api.request("/api/search?company=demo-company&q=0%20kg")
    ).json()) as { masters: Array<{ title: string }> };
    expect(search.masters.some((hit) => hit.title === "Blank tube")).toBe(true);
    const byAppliesTo = (await (
      await api.request(
        `/api/search?company=demo-company&q=${encodeURIComponent("Per row")}`,
      )
    ).json()) as { masters: Array<{ title: string }> };
    expect(byAppliesTo.masters.some((hit) => hit.title === "Carton")).toBe(
      true,
    );
  });

  test("tare items edit weight and applies-to and restore from the recycle bin", async () => {
    const api = createDemoApi();
    const edited = await api.request("/api/masters/tare_item/demo-tube", {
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
        id: "demo-tube",
        weightKg: 0.03,
        appliesTo: "row",
      },
    });
    const deleted = await api.request("/api/masters/tare_item/demo-tube", {
      method: "DELETE",
    });
    expect(deleted.status).toBe(204);
    const bin = (await (
      await api.request("/api/recycle-bin?company=demo-company")
    ).json()) as {
      items: Array<{ entity: string; id: string; description: string }>;
    };
    expect(bin.items).toContainEqual(
      expect.objectContaining({
        entity: "tare_item",
        id: "demo-tube",
        description: "0.03 kg · Per row",
      }),
    );
    const restored = await api.request(
      "/api/recycle-bin/tare_item/demo-tube/restore",
      { method: "POST" },
    );
    expect(restored.status).toBe(200);
    const active = (await (
      await api.request("/api/masters/tare_item/demo-tube")
    ).json()) as { record: { weightKg: number; appliesTo: string } };
    expect(active.record).toMatchObject({
      weightKg: 0.03,
      appliesTo: "row",
    });
  });

  test("color recipes reflect live Denier renames and sort Denier then Color", async () => {
    const api = createDemoApi();
    const renamed = await api.request("/api/masters/quality/demo-quality-1", {
      method: "PUT",
      headers: jsonHeaders,
      body: JSON.stringify({ kind: "quality", name: "150/48 RENAMED" }),
    });
    expect(renamed.status).toBe(200);

    const createdResponse = await api.request("/api/color-recipes", {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({
        qualityId: "demo-quality-2",
        colorId: "demo-color-red",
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
      "demo-recipe-3",
      created.item.id,
      "demo-recipe-1",
      "demo-recipe-2",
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
      list.items.find((item) => item.id === "demo-recipe-1"),
    ).toMatchObject({ qualityId: "demo-quality-1", denier: "150/48 RENAMED" });
  });

  test("recycle description trims stored whitespace like the server", async () => {
    const data = createDemoRecords();
    const party = data.masters.find((row) => row.kind === "party");
    expect(party?.kind).toBe("party");
    if (!party || party.kind !== "party") return;
    party.city = "  Surat  ";
    party.state = "Gujarat";
    party.mobile = "";
    const masters = demoMastersApi(data);
    const deleted = await masters.app.request(`/masters/party/${party.id}`, {
      method: "DELETE",
    });
    expect(deleted.status).toBe(204);
    const item = masters.recycleItems().find((row) => row.id === party.id);
    expect(item?.description).toBe("Surat  , Gujarat");
  });

  test("color recipes keep binned master names live and allow note edits on unchanged masters", async () => {
    const api = createDemoApi();
    const rename = await api.request("/api/masters/quality/demo-quality-1", {
      method: "PUT",
      headers: jsonHeaders,
      body: JSON.stringify({ kind: "quality", name: "150/48 LIVE" }),
    });
    expect(rename.status).toBe(200);
    for (const [kind, id] of [
      ["quality", "demo-quality-1"],
      ["color", "demo-color"],
      ["color", "demo-color-sky"],
      ["quality", "demo-quality-3"],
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
      list.items.find((item) => item.id === "demo-recipe-1"),
    ).toMatchObject({
      denier: "150/48 LIVE",
      colorName: "Maroon",
      swatchHex: "#7a1e2e",
    });
    const edit = await api.request("/api/color-recipes/demo-recipe-1", {
      method: "PUT",
      headers: jsonHeaders,
      body: JSON.stringify({
        qualityId: "demo-quality-1",
        colorId: "demo-color",
        note: "Edited after deletion",
        swatchHex: "#7a1e2e",
      }),
    });
    expect(edit.status).toBe(200);
    expect(await edit.json()).toMatchObject({
      item: {
        id: "demo-recipe-1",
        denier: "150/48 LIVE",
        colorName: "Maroon",
        note: "Edited after deletion",
        swatchHex: "#7a1e2e",
      },
    });
    const changedQuality = await api.request(
      "/api/color-recipes/demo-recipe-1",
      {
        method: "PUT",
        headers: jsonHeaders,
        body: JSON.stringify({
          qualityId: "demo-quality-3",
          colorId: "demo-color",
          note: "Changed",
        }),
      },
    );
    expect(changedQuality.status).toBe(400);
    const changedColor = await api.request("/api/color-recipes/demo-recipe-1", {
      method: "PUT",
      headers: jsonHeaders,
      body: JSON.stringify({
        qualityId: "demo-quality-1",
        colorId: "demo-color-sky",
        note: "Changed",
      }),
    });
    expect(changedColor.status).toBe(400);
  });

  test("orders keep binned masters on edits, history names and analysis stock", async () => {
    const api = createDemoApi();
    const orderId = "0a000000-0000-4000-8000-000000000001";
    const orderResponse = await api.request(
      `/api/orders/${orderId}?company=demo-company`,
    );
    expect(orderResponse.status).toBe(200);
    type DemoOrderView = {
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
    const envelope = (await orderResponse.json()) as DemoOrderView;
    for (const [kind, id] of [
      ["party", "demo-owner"],
      ["color", "demo-color"],
      ["color", "demo-color-sky"],
      ["party", "demo-worker"],
    ] as const) {
      const deleted = await api.request(`/api/masters/${kind}/${id}`, {
        method: "DELETE",
      });
      expect(deleted.status).toBe(204);
    }
    const bodyFor = (order: DemoOrderView["order"]) => ({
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
        notes: line.notes,
      })),
    });
    const edited = await api.request(
      `/api/orders/${orderId}?company=demo-company`,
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
    const editedBody = (await edited.json()) as DemoOrderView;
    expect(editedBody.order).toMatchObject({
      partyName: "Shah Textiles",
      notes: "Edited after binned masters",
    });
    expect(editedBody.order.lines[0]).toMatchObject({
      colorId: "demo-color",
      colorName: "Maroon",
    });

    const changedParty = await api.request(
      `/api/orders/${orderId}?company=demo-company`,
      {
        method: "PUT",
        headers: jsonHeaders,
        body: JSON.stringify({
          ...bodyFor(editedBody.order),
          partyId: "demo-worker",
        }),
      },
    );
    expect(changedParty.status).toBe(400);
    const changedColor = await api.request(
      `/api/orders/${orderId}?company=demo-company`,
      {
        method: "PUT",
        headers: jsonHeaders,
        body: JSON.stringify({
          ...bodyFor(editedBody.order),
          lines: bodyFor(editedBody.order).lines.map((line, index) =>
            index === 0 ? { ...line, colorId: "demo-color-sky" } : line,
          ),
        }),
      },
    );
    expect(changedColor.status).toBe(400);

    const history = (await (
      await api.request(`/api/orders/${orderId}/history?company=demo-company`)
    ).json()) as {
      partyNames: Record<string, string>;
      colorNames: Record<string, string>;
    };
    expect(history.partyNames["demo-owner"]).toBe("Shah Textiles");
    expect(history.colorNames["demo-color"]).toBe("Maroon");

    const analysis = (await (
      await api.request("/api/analysis?company=demo-company&tab=packing_godown")
    ).json()) as {
      packingRows: Array<{ colorId: string | null; colorLabel: string }>;
    };
    expect(
      analysis.packingRows.some(
        (row) =>
          row.colorId === "demo-color" && row.colorLabel === "Maroon 8016",
      ),
    ).toBe(true);
  });
});
