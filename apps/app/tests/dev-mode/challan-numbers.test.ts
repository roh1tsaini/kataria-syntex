import { describe, expect, test } from "bun:test";
import type { ChallanRecord } from "@kataria-syntex/shared/challan";
import { createSampleApi } from "../fixtures/sample-api";

/** Numbers typed by hand, by the rules in spec.md, Numbering. */

type Api = ReturnType<typeof createSampleApi>;
type Typed = { number: number; continues?: boolean };
const json = { "Content-Type": "application/json" };
const firm = "company=test-company";
const headers = () => ({
  ...json,
  "X-Operation-Id": crypto.randomUUID(),
  "X-Operation-Created-At": new Date().toISOString(),
});

const row = () => ({
  key: crypto.randomUUID(),
  boxNo: "",
  lotNo: "",
  denier: "150/48",
  colorId: null,
  colorLabel: "",
  bags: "1",
  cones: "3",
  grossKg: "3",
  packingTareKg: "0.2",
  skipTareIds: [],
  packType: "box",
});

const fields = (typeId: string, date = "2026-12-28") => ({
  companyId: "test-company",
  challanType: "custom",
  typeId,
  date,
  partyId: "test-owner",
  partyName: "Shah Textiles",
  deliveryLocationId: null,
  deliveryLocationLabel: "",
  remarks: "",
  rows: [row()],
});

async function setUp(over: object = {}) {
  const api = createSampleApi();
  const body = {
    companyId: "test-company",
    name: "Numbered",
    challanType: "custom",
    prefix: "JE",
    suffix: "",
    ...over,
  };
  const made = (await (
    await api.request("/api/challans/types", {
      method: "POST",
      headers: json,
      body: JSON.stringify(body),
    })
  ).json()) as { id: string };
  const type = made.id;
  const next = async (date = "2026-12-28") =>
    (
      (await (
        await api.request(`/api/challans/types?${firm}&date=${date}`)
      ).json()) as { types: { id: string; nextChallanNo: string }[] }
    ).types.find((entry) => entry.id === type)?.nextChallanNo;
  const post = (typedNumber?: Typed, date?: string, more: object = {}) =>
    api.request("/api/challans", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({
        revision: null,
        reason: "",
        fields: fields(type, date),
        ...(typedNumber ? { typedNumber } : {}),
        ...more,
      }),
    });
  const read = async (id: string) =>
    (
      (await (await api.request(`/api/challans/${id}?${firm}`)).json()) as {
        record: ChallanRecord;
      }
    ).record;
  const make = async (typedNumber?: Typed, date?: string) => {
    const saved = await post(typedNumber, date);
    expect(saved.status).toBe(201);
    return read(((await saved.json()) as { id: string }).id);
  };
  const edit = (
    record: ChallanRecord,
    typedNumber?: Typed,
    date = record.date,
  ) =>
    api.request(`/api/challans/${record.id}`, {
      method: "PUT",
      headers: headers(),
      body: JSON.stringify({
        revision: record.revision,
        reason: "Wrong number",
        fields: { ...fields(type, date), rows: record.rows },
        ...(typedNumber ? { typedNumber } : {}),
      }),
    });
  const check = async (number: number, date = "2026-12-28", record = "") =>
    (await (
      await api.request(
        `/api/challans/types/${type}/number?${firm}&date=${date}&number=${number}${record && `&record=${record}`}`,
      )
    ).json()) as unknown;
  const change = (over: object) =>
    api.request(`/api/challans/types/${type}`, {
      method: "PUT",
      headers: json,
      body: JSON.stringify({ ...body, ...over }),
    });
  const remove = (record: ChallanRecord) =>
    api.request(`/api/challans/${record.id}?${firm}`, {
      method: "DELETE",
      headers: json,
      body: JSON.stringify({ revision: record.revision }),
    });
  return { api, type, next, post, make, read, edit, check, change, remove };
}

const taken = (challanNo: string, date = "2026-12-28", deleted = false) => ({
  error: "challan_number_taken",
  holder: { challanNo, name: "Shah Textiles", date, deleted },
});

describe("typed challan numbers", () => {
  test("a used number is refused and names who has it", async () => {
    const { make, post, check, remove } = await setUp();
    const first = await make();
    const refused = await post({ number: 1 });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual(taken("JE-1"));
    expect(await check(1)).toEqual({
      holder: taken("JE-1").holder,
      next: 2,
      after: 2,
    });
    // In the Recycle bin it still holds its number.
    expect((await remove(first)).status).toBe(204);
    const binned = await post({ number: 1 });
    expect(await binned.json()).toEqual(taken("JE-1", "2026-12-28", true));
  });

  test("the second of two saves with one typed number is refused", async () => {
    const { post } = await setUp();
    const both = await Promise.all([post({ number: 9 }), post({ number: 9 })]);
    expect(both.map((saved) => saved.status).sort()).toEqual([201, 409]);
  });

  test("a higher number continues the count, or stands alone", async () => {
    const { make, next, check } = await setUp();
    expect(await check(50)).toEqual({ holder: null, next: 1, after: 51 });
    expect((await make({ number: 50 })).challanNo).toBe("JE-50");
    expect(await next()).toBe("JE-1");
    await make({ number: 70, continues: true });
    expect(await next()).toBe("JE-71");
    // The count never moves back.
    await make({ number: 60, continues: true });
    expect(await next()).toBe("JE-71");
  });

  test("a lower free number leaves the count alone, and the next one is as untouched", async () => {
    const { make, next } = await setUp({ nextNumber: 10 });
    expect((await make({ number: 4 })).challanNo).toBe("JE-4");
    expect(await next()).toBe("JE-10");
    expect((await make({ number: 10 })).challanNo).toBe("JE-10");
    expect(await next()).toBe("JE-11");
  });

  test("automatic numbers step over the ones typed by hand", async () => {
    const { make, next } = await setUp({ nextNumber: 49 });
    await make({ number: 50 });
    expect((await make()).challanNo).toBe("JE-49");
    expect(await next()).toBe("JE-51");
    expect((await make()).challanNo).toBe("JE-51");
  });

  test("numbers are compared within a year only when the type restarts", async () => {
    const yearly = await setUp({ resetOnFinancialYear: true });
    await yearly.make({ number: 3 }, "2026-03-31");
    expect((await yearly.make({ number: 3 }, "2026-04-01")).challanNo).toBe(
      "JE-3",
    );
    expect((await yearly.post({ number: 3 }, "2026-03-30")).status).toBe(409);
    const running = await setUp();
    await running.make({ number: 3 }, "2026-03-31");
    expect((await running.post({ number: 3 }, "2026-04-01")).status).toBe(409);
  });

  test("editing changes the number, frees the old one and is logged", async () => {
    const { api, make, edit, read, next, check } = await setUp();
    const first = await make();
    const second = await make();
    expect(await (await edit(second, { number: 1 })).json()).toEqual(
      taken("JE-1"),
    );
    // Its own number is not in its way.
    expect(await check(2, "2026-12-28", second.id)).toMatchObject({
      holder: null,
    });
    expect((await edit(second, { number: 5 })).status).toBe(200);
    expect((await read(second.id)).challanNo).toBe("JE-5");
    expect(await next()).toBe("JE-3");
    expect((await make({ number: 2 })).challanNo).toBe("JE-2");
    const log = await (await api.request("/api/history")).text();
    expect(log).toContain("Challan number");
    expect(log).toContain("JE-5");
    // The list and the search show the new number.
    const list = await (
      await api.request(`/api/challans?${firm}&q=JE-5`)
    ).text();
    expect(list).toContain(second.id);
    expect(list).not.toContain(first.id);
  });

  test("moving a saved challan into a year where its number is used is refused", async () => {
    const { make, edit } = await setUp({ resetOnFinancialYear: true });
    await make(undefined, "2026-03-31");
    const later = await make(undefined, "2026-04-01");
    expect(later.challanNo).toBe("JE-1");
    const moved = await edit(later, undefined, "2026-03-30");
    expect(await moved.json()).toEqual(taken("JE-1", "2026-03-31"));
  });

  test("a draft has no number: each takes the next one when it is saved", async () => {
    const { api, type, next, post, read } = await setUp();
    const draft = async () => {
      const saved = await api.request(`/api/challans/drafts?${firm}`, {
        method: "POST",
        headers: headers(),
        // A number sent with a draft is dropped.
        body: JSON.stringify({
          fields: { ...fields(type), typedNumber: { number: 40 } },
        }),
      });
      const body = (await saved.json()) as { id: string; draft: object };
      expect(JSON.stringify(body.draft)).not.toMatch(/typedNumber|challanNo/);
      return body.id;
    };
    const drafts = [await draft(), await draft()];
    expect(await next()).toBe("JE-1");
    expect(
      (await post({ number: 9 }, undefined, { draftId: drafts[0] })).status,
    ).toBe(400);
    const numbers: string[] = [];
    for (const draftId of drafts) {
      const saved = await post(undefined, undefined, { draftId });
      const { id } = (await saved.json()) as { id: string };
      numbers.push((await read(id)).challanNo);
    }
    expect(numbers).toEqual(["JE-1", "JE-2"]);
  });

  test("restoring from the Recycle bin never makes a duplicate", async () => {
    const { api, make, post, remove, read } = await setUp();
    const first = await make();
    await remove(first);
    expect((await make()).challanNo).toBe("JE-2");
    expect((await post({ number: 1 })).status).toBe(409);
    const restored = await api.request(
      `/api/recycle-bin/challan/${first.id}/restore?${firm}`,
      { method: "POST" },
    );
    expect(restored.status).toBe(200);
    expect((await read(first.id)).challanNo).toBe("JE-1");
  });

  test("the next number in Challan settings is refused only when it is used", async () => {
    const { make, change, next } = await setUp();
    await make({ number: 50 });
    expect(await (await change({ nextNumber: 50 })).json()).toEqual({
      error: "challan_number_used",
    });
    expect((await change({ nextNumber: 49 })).status).toBe(200);
    await make();
    expect(await next()).toBe("JE-51");
  });

  test("a job work challan follows the same rules, and gives its number up with No challan", async () => {
    const api: Api = createSampleApi();
    const send = (body: object, id = "") =>
      api.request(`/api/job-work/records${id && `/${id}`}`, {
        method: id ? "PUT" : "POST",
        headers: headers(),
        body: JSON.stringify(body),
      });
    const lot = (lotNo: string) => ({
      key: "lot",
      lotNo,
      denier: "150/48",
      colorId: null,
      colorLabel: "",
      allocations: [],
      redyeOf: [],
      boxes: [{ ...row(), key: "box" }],
    });
    const work = (lotNo: string, over: object = {}) => ({
      companyId: "test-company",
      date: "2026-12-28",
      jobWorkerId: "test-worker",
      jobWorkerName: "Surat Dye Works",
      deliveryLocationId: null,
      deliveryLocationLabel: "",
      remarks: "",
      makeChallan: true,
      typeId: "jw1",
      lots: [lot(lotNo)],
      ...over,
    });
    const create = (lotNo: string, typedNumber?: Typed) =>
      send({
        revision: null,
        reason: "",
        fields: work(lotNo),
        ...(typedNumber ? { typedNumber } : {}),
      });
    const made = await create("T-1", { number: 80 });
    expect(made.status).toBe(201);
    const { id } = (await made.json()) as { id: string };
    const refused = await create("T-2", { number: 80 });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({
      holder: { name: "Surat Dye Works", deleted: false },
    });
    const edited = await send(
      {
        revision: 1,
        reason: "",
        typedNumber: { number: 81 },
        fields: work("T-1"),
      },
      id,
    );
    expect(edited.status).toBe(200);
    // The lot on the Job work page shows the new number.
    const lots = await (await api.request(`/api/job-work/lots?${firm}`)).text();
    expect(lots).toContain("-81");
    expect((await create("T-3", { number: 80 })).status).toBe(201);
    await send(
      {
        revision: 2,
        reason: "",
        fields: work("T-1", { makeChallan: false, typeId: null }),
      },
      id,
    );
    expect((await create("T-4", { number: 81 })).status).toBe(201);
  });

  test("only someone who may edit that kind of challan can ask", async () => {
    const ask = async (access: Parameters<typeof createSampleApi>[0]) =>
      (
        await createSampleApi(access).request(
          `/api/challans/types/dc1/number?${firm}&date=2026-12-28&number=5`,
        )
      ).status;
    expect(await ask({ challans: "edit" })).toBe(200);
    expect(await ask({ challans: "view" })).toBe(403);
    expect(await ask({ job_work: "edit" })).toBe(404);
  });
});
