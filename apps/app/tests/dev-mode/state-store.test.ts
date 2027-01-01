import { setUpChallan } from "../fixtures/sample-api";
import { createSampleInstance } from "../fixtures/sample-api";
import { describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { createDevInstance } from "../../scripts/dev-mode/api";
import {
  createStateWriter,
  loadDevState,
  resolveDevStatePath,
  validateStateSnapshot,
} from "../../scripts/dev-mode/state-store";

function withTempDir(fn: (dir: string) => Promise<void> | void) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "kc-dev-state-test-"));
  const finish = () => rmSync(dir, { recursive: true, force: true });
  try {
    const out = fn(dir);
    if (out && typeof out.then === "function") {
      return out.finally(finish);
    }
    finish();
  } catch (err) {
    finish();
    throw err;
  }
}

const json = (body: unknown) => ({
  headers: {
    "Content-Type": "application/json",
    "X-Operation-Id": crypto.randomUUID(),
    "X-Operation-Created-At": new Date().toISOString(),
  },
  body: JSON.stringify(body),
});

describe("test dev state persistence", () => {
  test("resolveDevStatePath refuses unset paths and paths inside the repository", () => {
    const logs: string[] = [];
    expect(
      resolveDevStatePath(undefined, "/repo", (m) => logs.push(m)),
    ).toBeNull();
    expect(resolveDevStatePath("   ", "/repo", (m) => logs.push(m))).toBeNull();
    expect(
      resolveDevStatePath("/repo/apps/app/state.json", "/repo", (m) =>
        logs.push(m),
      ),
    ).toBeNull();
    expect(logs.length).toBeGreaterThan(0);
    expect(resolveDevStatePath("/repo/.preview/data/state.json", "/repo")).toBe(
      "/repo/.preview/data/state.json",
    );
    expect(
      resolveDevStatePath("/tmp/kataria-state.json", "/repo", (m) =>
        logs.push(m),
      ),
    ).toBe("/tmp/kataria-state.json");
  });

  test("round trip persists every store and counters never go backwards", async () => {
    await withTempDir(async (dir) => {
      const file = path.join(dir, "state.json");
      const first = createDevInstance();
      const api = first.app;

      const comp = (
        (await (
          await api.request("/api/masters/company", {
            method: "POST",
            ...json({ kind: "company", name: "Persist Firm" }),
          })
        ).json()) as { record: { id: string } }
      ).record;
      const party = (
        (await (
          await api.request("/api/masters/party", {
            method: "POST",
            ...json({
              kind: "party",
              name: "Persist Party",
              locations: [{ id: "loc-1", address: "Shop 1\nRing Road" }],
            }),
          })
        ).json()) as { record: { id: string } }
      ).record;
      const worker = (
        (await (
          await api.request("/api/masters/party", {
            method: "POST",
            ...json({ kind: "party", name: "Persist Worker" }),
          })
        ).json()) as { record: { id: string } }
      ).record;
      await api.request("/api/masters/quality", {
        method: "POST",
        ...json({ kind: "quality", name: "150/48" }),
      });
      const color = (
        (await (
          await api.request("/api/masters/color", {
            method: "POST",
            ...json({ kind: "color", name: "Navy" }),
          })
        ).json()) as { record: { id: string } }
      ).record;

      const order = (
        (await (
          await api.request("/api/orders", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "X-Operation-Id": "aaaa0000-0000-4000-8000-000000000001",
              "X-Operation-Created-At": new Date().toISOString(),
            },
            body: JSON.stringify({
              companyId: comp.id,
              date: "2026-12-20",
              orders: [
                {
                  partyId: party.id,
                  deliveryLocationId: "loc-1",
                  denier: "150/48",
                  colorId: color.id,
                  jobWorkerId: worker.id,
                  targetCones: 100,
                  targetKg: 100,
                  notes: null,
                },
              ],
            }),
          })
        ).json()) as { orders: { id: string; orderNo: string }[] }
      ).orders[0]!;

      const jwRes = await api.request("/api/job-work/records", {
        method: "POST",
        ...json({
          revision: null,
          reason: "",
          fields: {
            companyId: comp.id,
            date: "2026-12-21",
            jobWorkerId: worker.id,
            jobWorkerName: "Persist Worker",
            makeChallan: true,
            typeId: await setUpChallan(api, "job_work", {
              companyId: comp.id,
              prefix: "JWX",
            }),
            typeName: "Job Work Delivery Challan",
            lots: [
              {
                key: "k1",
                lotNo: "50",
                denier: "150/48",
                colorId: color.id,
                colorLabel: "Navy",
                allocations: [
                  {
                    orderId: order.id,
                    orderNo: order.orderNo,
                    partyName: "Persist Party",
                    cones: 100,
                  },
                ],
                redyeOf: [],
                boxes: [
                  {
                    key: "b1",
                    boxNo: "120",
                    cones: "100",
                    grossKg: "102",
                    packingTareKg: "2",
                    skipTareIds: [],
                    packType: "box",
                  },
                ],
              },
            ],
          },
        }),
      });
      const jwId = ((await jwRes.json()) as { id: string }).id;
      const detail = (await (
        await api.request(`/api/job-work/records/${jwId}?company=${comp.id}`)
      ).json()) as { lotStates: { id: string }[] };
      const lotId = detail.lotStates[0]?.id ?? "";

      await api.request(
        `/api/job-work/lots/${lotId}/returns?company=${comp.id}`,
        {
          method: "POST",
          ...json({
            date: "2026-12-22",
            cones: 60,
            kg: 60,
            rejectedCones: 5,
            rejectedKg: 5,
            rest: "pending",
          }),
        },
      );

      // Save a second job work record and delete it into the recycle bin.
      const binJw = (
        (await (
          await api.request("/api/job-work/records", {
            method: "POST",
            ...json({
              revision: null,
              reason: "",
              fields: {
                companyId: comp.id,
                date: "2026-12-22",
                jobWorkerId: worker.id,
                jobWorkerName: "Persist Worker",
                makeChallan: false,
                typeId: null,
                typeName: "",
                lots: [
                  {
                    key: "k-bin",
                    lotNo: "51",
                    denier: "150/48",
                    colorId: null,
                    colorLabel: "",
                    allocations: [],
                    redyeOf: [],
                    boxes: [
                      {
                        key: "b-bin",
                        boxNo: "",
                        cones: "10",
                        grossKg: "",
                        packingTareKg: "",
                        skipTareIds: [],
                        packType: "box",
                      },
                    ],
                  },
                ],
              },
            }),
          })
        ).json()) as { id: string }
      ).id;
      await api.request(`/api/job-work/records/${binJw}?company=${comp.id}`, {
        method: "DELETE",
        ...json({ revision: 1 }),
      });

      // Draft.
      await api.request("/api/challan-drafts", {
        method: "POST",
        ...json({
          kind: "challan",
          fields: {
            companyId: comp.id,
            challanType: "delivery",
            typeId: "delivery",
            date: "2026-12-23",
            partyId: party.id,
            partyName: "Persist Party",
            rows: [],
          },
        }),
      });
      const writer = createStateWriter(file, first.exportState, {
        debounceMs: 5,
      });
      writer.scheduleSave();
      await writer.flush();

      // Sabotage counters in JSON to verify counters NEVER go backwards on load.
      const disk = JSON.parse(readFileSync(file, "utf8")) as Record<
        string,
        unknown
      >;
      disk.flowCounters = { [`${comp.id}|LOT`]: 1, [`${comp.id}|JWBOX`]: 1 };
      disk.orderCounters = { [`${comp.id}|`]: 1 };
      writeFileSync(file, JSON.stringify(disk), "utf8");

      const logs: string[] = [];
      const loaded = loadDevState(file, (m) => logs.push(m));
      expect(loaded).not.toBeNull();
      expect(loaded?.totalSkipped).toBe(0);

      const second = createDevInstance();
      if (loaded) second.importState(loaded.snapshot);

      const nextNums = (await (
        await second.app.request(
          `/api/job-work/next-numbers?company=${comp.id}`,
        )
      ).json()) as { lot: number; jobBox: number };
      expect(nextNums.lot).toBe(52); // Past lot 51 (even though disk said 1!)
      expect(nextNums.jobBox).toBe(122); // Past box 120 + auto 121!

      const rows = (await (
        await second.app.request(`/api/orders/rows?company=${comp.id}`)
      ).json()) as {
        rows: {
          id: string;
          progress: { goodCones: number; pendingCones: number };
        }[];
      };
      expect(rows.rows).toHaveLength(1);
      expect(rows.rows[0]?.progress.goodCones).toBe(55);
      expect(rows.rows[0]?.progress.pendingCones).toBe(40);

      const bin = (await (
        await second.app.request(`/api/recycle-bin?company=${comp.id}`)
      ).json()) as { items: { entity: string; id: string }[] };
      expect(
        bin.items.some((i) => i.entity === "job_work" && i.id === binJw),
      ).toBe(true);
    });
  });

  test("saves users and History", async () => {
    await withTempDir(async (dir) => {
      const file = path.join(dir, "state.json");
      const first = createDevInstance();
      await first.app.request("/api/users", {
        method: "POST",
        ...json({
          name: "Ravi",
          phone: "9876543210",
          email: null,
          role: "staff",
          access: {
            orders: "view",
            job_work: "hidden",
            challans: "hidden",
            color_recipes: "hidden",
            masters: "hidden",
            delete: false,
          },
        }),
      });
      const writer = createStateWriter(file, first.exportState, {
        debounceMs: 5,
      });
      writer.scheduleSave();
      await writer.flush();

      const loaded = loadDevState(file, () => undefined);
      expect(loaded?.totalSkipped).toBe(0);
      const second = createDevInstance();
      if (loaded) second.importState(loaded.snapshot);
      const users = (await (await second.app.request("/api/users")).json()) as {
        users: { name: string }[];
      };
      expect(users.users.map((user) => user.name)).toEqual(["Ravi"]);
      const history = (await (
        await second.app.request("/api/history")
      ).json()) as { items: { title: string }[] };
      expect(history.items.map((entry) => entry.title)).toEqual(["User Ravi"]);
    });
  });

  test("unreadable or corrupt state file never crashes and logs a warning", async () => {
    await withTempDir(async (dir) => {
      const missing = path.join(dir, "missing.json");
      expect(loadDevState(missing)).toBeNull();

      const badJson = path.join(dir, "bad.json");
      writeFileSync(badJson, "{ not valid json", "utf8");
      const logs: string[] = [];
      expect(loadDevState(badJson, (m) => logs.push(m))).toBeNull();
      expect(logs.some((m) => m.includes("could not parse JSON"))).toBe(true);

      const dirAsFile = path.join(dir, "folder-as-file");
      writeFileSync(dirAsFile, "[]", "utf8");
      const logs2: string[] = [];
      expect(loadDevState(dirAsFile, (m) => logs2.push(m))).toBeNull();
      expect(logs2.some((m) => m.includes("not an object"))).toBe(true);
      void chmodSync;
    });
  });

  test("outdated record and its dependent lots/returns are skipped while valid records remain", async () => {
    const inst = createSampleInstance();
    const snap = inst.exportState();
    const firstFlow = snap.flowRecords[0];
    expect(firstFlow).toBeDefined();
    if (!firstFlow) return;
    const droppedRecordId = firstFlow.record.id;
    const expectedDroppedLots = snap.flowLots.filter(
      (l) => l.recordId === droppedRecordId,
    ).length;
    const expectedDroppedReturns = snap.flowReturns.filter((r) =>
      snap.flowLots.some(
        (l) => l.recordId === droppedRecordId && l.id === r.lotId,
      ),
    ).length;

    const mutated = {
      ...snap,
      flowRecords: [
        ...snap.flowRecords.slice(1),
        { ...firstFlow, record: { id: droppedRecordId, broken: true } },
      ],
    };
    const logs: string[] = [];
    const validated = validateStateSnapshot(mutated, (m) => logs.push(m));
    expect(validated).not.toBeNull();
    expect(validated?.skipped.flowRecords).toBe(1);
    expect(validated?.skipped.flowLots).toBe(expectedDroppedLots);
    if (expectedDroppedReturns > 0) {
      expect(validated?.skipped.flowReturns).toBe(expectedDroppedReturns);
    }
    expect(validated?.snapshot.flowRecords.length).toBe(
      snap.flowRecords.length - 1,
    );
    expect(logs.some((m) => m.includes("skipped"))).toBe(true);
  });

  test("concurrent writes coalesce cleanly, keep one session backup, and leave no temp files", async () => {
    await withTempDir(async (dir) => {
      const file = path.join(dir, "state.json");
      writeFileSync(file, JSON.stringify({ original: true }), "utf8");

      let counter = 0;
      const writer = createStateWriter(
        file,
        () => {
          const inst = createDevInstance();
          const snap = inst.exportState();
          snap.orderCounters = { c1: ++counter };
          return snap;
        },
        { debounceMs: 10 },
      );

      for (let i = 0; i < 10; i++) {
        writer.scheduleSave();
      }
      await writer.flush();

      expect(existsSync(`${file}.bak`)).toBe(true);
      expect(JSON.parse(readFileSync(`${file}.bak`, "utf8"))).toEqual({
        original: true,
      });
      const finalData = JSON.parse(readFileSync(file, "utf8")) as {
        orderCounters: { c1: number };
      };
      expect(finalData.orderCounters.c1).toBeGreaterThanOrEqual(1);
      // Coalescing means 10 rapid saves wrote far fewer than 10 times!
      expect(finalData.orderCounters.c1).toBeLessThan(10);
      // No leftover .tmp files in directory.
      const files = readdirSync(dir);
      expect(files.some((f) => f.endsWith(".tmp"))).toBe(false);
    });
  });

  test("test API pages >2 pages (50, 50, 20) in both asc and desc directions for /orders/rows and /job-work/lots", async () => {
    const api = createDevInstance().app;
    const comp = (
      (await (
        await api.request("/api/masters/company", {
          method: "POST",
          ...json({ kind: "company", name: "Page Firm" }),
        })
      ).json()) as { record: { id: string } }
    ).record;
    const partyA = (
      (await (
        await api.request("/api/masters/party", {
          method: "POST",
          ...json({ kind: "party", name: "Alpha Textiles" }),
        })
      ).json()) as { record: { id: string } }
    ).record;
    const partyB = (
      (await (
        await api.request("/api/masters/party", {
          method: "POST",
          ...json({ kind: "party", name: "Beta Textiles" }),
        })
      ).json()) as { record: { id: string } }
    ).record;
    const worker = (
      (await (
        await api.request("/api/masters/party", {
          method: "POST",
          ...json({ kind: "party", name: "Page Worker" }),
        })
      ).json()) as { record: { id: string } }
    ).record;
    await api.request("/api/masters/quality", {
      method: "POST",
      ...json({ kind: "quality", name: "150/48" }),
    });

    // Seed 120 orders across 60 saves of 2 orders each, plus 120 no-order lots.
    const createdOrderIds = new Set<string>();
    for (let i = 0; i < 60; i++) {
      const date = `2026-10-${String((i % 28) + 1).padStart(2, "0")}`;
      const partyId = i % 2 === 0 ? partyA.id : partyB.id;
      const res = await api.request("/api/orders", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Operation-Id": `bbbb0000-0000-4000-8000-${String(i).padStart(12, "0")}`,
          "X-Operation-Created-At": new Date().toISOString(),
        },
        body: JSON.stringify({
          companyId: comp.id,
          date,
          orders: [
            {
              partyId,
              deliveryLocationId: null,
              denier: "150/48",
              colorId: null,
              jobWorkerId: worker.id,
              targetCones: 10,
              targetKg: 10,
              notes: null,
            },
            {
              partyId,
              deliveryLocationId: null,
              denier: "150/48",
              colorId: null,
              jobWorkerId: worker.id,
              targetCones: 10,
              targetKg: 10,
              notes: null,
            },
          ],
        }),
      });
      const saved = ((await res.json()) as { orders: { id: string }[] }).orders;
      for (const item of saved) createdOrderIds.add(item.id);
    }
    expect(createdOrderIds.size).toBe(120);

    // Create 120 no-order lots in 4 batches of 30 lots.
    const createdLotNos = new Set<string>();
    for (let b = 0; b < 4; b++) {
      const lotsBatch = Array.from({ length: 30 }, (_, j) => {
        const idx = b * 30 + j + 1;
        createdLotNos.add(String(idx));
        return {
          key: `l-${idx}`,
          lotNo: String(idx),
          denier: "150/48",
          colorId: null,
          colorLabel: "",
          allocations: [],
          redyeOf: [],
          boxes: [
            {
              key: `b-${idx}`,
              boxNo: "",
              cones: "5",
              grossKg: "5",
              packingTareKg: "0",
              skipTareIds: [],
              packType: "box",
            },
          ],
        };
      });
      const res = await api.request("/api/job-work/records", {
        method: "POST",
        ...json({
          revision: null,
          reason: "",
          fields: {
            companyId: comp.id,
            date: `2026-10-${String(b * 5 + 1).padStart(2, "0")}`,
            jobWorkerId: worker.id,
            jobWorkerName: "Page Worker",
            makeChallan: false,
            typeId: null,
            typeName: "",
            lots: lotsBatch,
          },
        }),
      });
      expect(res.status).toBe(201);
    }

    // 1. /api/orders/rows across sort=date and sort=party in both asc and desc (3 pages: 50, 50, 20).
    for (const sort of ["date", "party"] as const) {
      for (const direction of ["desc", "asc"] as const) {
        const seen: string[] = [];
        let cursor: unknown = undefined;
        let pages = 0;
        const sizes: number[] = [];
        do {
          const qs = new URLSearchParams({
            company: comp.id,
            sort,
            direction,
            ...(cursor ? { cursor: JSON.stringify(cursor) } : {}),
          });
          const data = (await (
            await api.request(`/api/orders/rows?${qs.toString()}`)
          ).json()) as {
            rows: { id: string }[];
            next: unknown;
            summary: object | null;
          };
          // Only the first page counts.
          if (cursor) expect(data.summary).toBeNull();
          else expect(data.summary).toMatchObject({ total: 120, count: 120 });
          sizes.push(data.rows.length);
          seen.push(...data.rows.map((r) => r.id));
          cursor = data.next;
          pages++;
        } while (cursor && pages < 10);
        expect(pages).toBe(3);
        expect(sizes).toEqual([50, 50, 20]);
        expect(new Set(seen).size).toBe(120);
      }
    }

    // 2. /api/job-work/lots (3 pages: 50, 50, 20).
    {
      const seen: string[] = [];
      let cursor: unknown = undefined;
      let pages = 0;
      const sizes: number[] = [];
      do {
        const qs = new URLSearchParams({
          company: comp.id,
          ...(cursor ? { cursor: JSON.stringify(cursor) } : {}),
        });
        const data = (await (
          await api.request(`/api/job-work/lots?${qs.toString()}`)
        ).json()) as {
          lots: { id: string }[];
          next: unknown;
          summary: object | null;
        };
        if (cursor) expect(data.summary).toBeNull();
        else
          expect(data.summary).toMatchObject({
            total: 120,
            count: 120,
            outCount: 120,
          });
        sizes.push(data.lots.length);
        seen.push(...data.lots.map((l) => l.id));
        cursor = data.next;
        pages++;
      } while (cursor && pages < 10);
      expect(pages).toBe(3);
      expect(sizes).toEqual([50, 50, 20]);
      expect(new Set(seen).size).toBe(120);
    }
  });

  test("a file from before the two fixed challans reads as the database does", () => {
    const sample = createSampleInstance().exportState();
    const old = JSON.parse(JSON.stringify(sample)) as Record<
      string,
      unknown
    > & {
      operationRecords: { record: Record<string, unknown> }[];
    };
    const company = "test-company";
    const type = (id: string, name: string, challanType: string) => ({
      id,
      companyId: company,
      name,
      challanType,
      prefix: id.toUpperCase(),
      suffix: "",
      terms: `${name} terms`,
      resetOnFinancialYear: false,
    });
    old.challanTypes = [
      type("dc1", "Outward", "delivery"),
      type("dc2", "Second", "delivery"),
      type("jw1", "Dyeing", "job_work"),
      type("gp", "delivery challan", "custom"),
    ];
    old.operationNumbers = { "dc1|": 8, "dc2|": 3, "jw1|2026-27": 5, "gp|": 2 };
    const [one, two] = old.operationRecords;
    if (!one || !two) throw new Error("The sample has too few challans");
    Object.assign(one.record, { typeId: "dc1", typeName: "Outward" });
    Object.assign(two.record, { typeId: "dc2", typeName: "Second" });
    const read = validateStateSnapshot(old);
    expect(read?.totalSkipped).toBe(0);
    expect(read?.snapshot.challanTypes).toMatchObject([
      {
        id: "delivery",
        name: "Delivery Challan",
        prefix: "DC1",
        terms: "Outward terms",
      },
      { id: "job_work", name: "Job Work Delivery Challan", prefix: "JW1" },
      { id: "gp", name: "delivery challan (custom)" },
    ]);
    expect(read?.snapshot.operationNumbers).toEqual({
      [`${company}|delivery|`]: 8,
      [`${company}|job_work|2026-27`]: 5,
      [`${company}|gp|`]: 2,
    });
    // Saved challans stay. One of a dropped type stands as a deleted type's.
    expect(
      read?.snapshot.operationRecords
        .slice(0, 2)
        .map(({ record }) => [record.typeId, record.typeName]),
    ).toEqual([
      ["delivery", "Outward"],
      ["dc2", "Second"],
    ]);
    // Read again, nothing moves.
    expect(
      validateStateSnapshot(JSON.parse(JSON.stringify(read?.snapshot)))
        ?.snapshot,
    ).toEqual(read?.snapshot);
  });
});
