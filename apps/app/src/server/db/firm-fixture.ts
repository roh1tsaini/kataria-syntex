/**
 * Test support: a small firm in a real SQL database, so a test saves and reads
 * through the same code as the app. Row locks are the one thing it cannot show.
 */
import type { ChallanSave } from "@kataria-syntex/shared/challan";
import { challanSaveSchema } from "@kataria-syntex/shared/challan";
import type { HistoryChange } from "@kataria-syntex/shared/history";
import {
  jobWorkSaveSchema,
  type JobWorkLotInput,
  type JobWorkSave,
} from "@kataria-syntex/shared/job-work-flow";
import type { OrderCreateInput } from "@kataria-syntex/shared/orders";
import { testTidb } from "../lib/test-tidb";
import { saveJobWorkRecord } from "../modules/job-work-flow";
import { saveChallan } from "../modules/operation-records";
import { createOrder } from "../modules/orders-actions";
import { fixtureAuth } from "./auth-fixture";

const at = "2026-11-01T00:00:00.000Z";
const stamps = { created_at: at, updated_at: at };

/** A new reference for one save. */
export const reference = () => ({
  id: crypto.randomUUID(),
  createdAt: new Date().toISOString(),
});

export function testFirm() {
  const tidb = testTidb();
  const { db, insert, all } = tidb;
  const auth = fixtureAuth("user");
  insert("users", {
    id: "user",
    name: auth.name,
    phone: "+919876543210",
    status: "active",
    role: "admin",
    access: "",
    auth_version: 1,
    ...stamps,
  });
  insert("devices", {
    id: auth.deviceId,
    user_id: "user",
    label: "Test",
    platform: "web",
    created_at: at,
    last_seen_at: at,
  });
  insert("sessions", {
    id: auth.sessionId,
    device_id: auth.deviceId,
    token_hash: "hash",
    created_at: at,
  });
  insert(
    "companies",
    { id: "firm", name: "Kataria", ...stamps },
    { id: "other-firm", name: "Other", ...stamps },
  );
  insert(
    "parties",
    { id: "party", name: "Ramesh Textiles", ...stamps },
    { id: "party-2", name: "Suresh Mills", ...stamps },
    { id: "worker", name: "Dye Works", ...stamps },
    { id: "gone-party", name: "Gone", deleted_at: at, ...stamps },
  );
  insert(
    "locations",
    { id: "gate", party_id: "party", address: "Gate 2, Surat", position: 0 },
    { id: "mill", party_id: "party-2", address: "Mill Road", position: 0 },
  );
  insert(
    "colors",
    { id: "red", name: "Red", ...stamps },
    { id: "gone-color", name: "Gone", deleted_at: at, ...stamps },
  );
  insert("qualities", { id: "75d", name: "75D", ...stamps });
  const type = { company_id: "firm", terms: null, ...stamps };
  insert(
    "challan_types",
    {
      id: "dc",
      name: "Delivery",
      challan_type: "delivery",
      prefix: "DC",
      ...type,
    },
    {
      id: "jw",
      name: "Job Work",
      challan_type: "job_work",
      prefix: "JW",
      ...type,
    },
  );

  const newOrder: OrderCreateInput["orders"][number] = {
    partyId: "party",
    deliveryLocationId: null,
    denier: "75D",
    colorId: null,
    jobWorkerId: null,
    targetKg: null,
    targetCones: 100,
    notes: null,
  };
  /** Saves one order for each entry. */
  const order = async (...entries: Partial<typeof newOrder>[]) =>
    (
      await createOrder(
        db,
        auth,
        {
          companyId: "firm",
          date: "2026-11-01",
          orders: (entries.length ? entries : [{}]).map((entry) => ({
            ...newOrder,
            ...entry,
          })),
        },
        reference(),
      )
    ).orders;

  let key = 0;
  const lot = (
    cones: number,
    over: Partial<JobWorkLotInput> & { boxNo?: string } = {},
  ) => {
    const { boxNo = "", ...rest } = over;
    return {
      key: `lot-${++key}`,
      denier: "75D",
      boxes: [
        {
          key: `box-${key}`,
          boxNo,
          cones: String(cones),
          grossKg: String(cones),
        },
      ],
      ...rest,
    };
  };
  const jobWorkInput = (
    lots: ReturnType<typeof lot>[],
    over: Record<string, unknown> = {},
    revision: number | null = null,
  ): JobWorkSave =>
    jobWorkSaveSchema.parse({
      revision,
      fields: {
        companyId: "firm",
        date: "2026-11-02",
        jobWorkerId: "worker",
        jobWorkerName: "Dye Works",
        typeId: "jw",
        lots,
        ...over,
      },
    });
  /** Saves a job work record and answers it with its lots. */
  const send = async (...lots: ReturnType<typeof lot>[]) => {
    const { id } = await saveJobWorkRecord(
      db,
      auth,
      jobWorkInput(lots),
      null,
      reference(),
    );
    return {
      id,
      lots: all<{ id: string; lot_no: string; sent_cones: number }>(
        "select * from job_work_lots where record_id = ? order by position",
        id,
      ),
    };
  };

  const challanInput = (
    rows: Partial<ChallanSave["fields"]["rows"][number]>[],
    over: Record<string, unknown> = {},
    save: Partial<Omit<ChallanSave, "fields">> = {},
  ): ChallanSave =>
    challanSaveSchema.parse({
      revision: null,
      reason: save.revision ? "fix" : "",
      ...save,
      fields: {
        companyId: "firm",
        challanType: "delivery",
        typeId: "dc",
        typeName: "Delivery",
        date: "2026-11-03",
        partyId: "party",
        partyName: "Ramesh Textiles",
        deliveryLocationId: null,
        deliveryLocationLabel: "",
        remarks: "",
        rows: rows.map((row, index) => ({
          key: `row-${index}`,
          boxNo: "",
          lotNo: "",
          denier: "75D",
          colorId: null,
          colorLabel: "",
          bags: "1",
          cones: "10",
          grossKg: "10",
          packingTareKg: "0",
          skipTareIds: [],
          packType: "box",
          ...row,
        })),
        ...over,
      },
    });
  const deliver = (input: ChallanSave) =>
    saveChallan(db, auth, input, null, reference());

  const row = (table: string, id: string) =>
    all(`select * from ${table} where id = ?`, id)[0] ?? {};
  /** What Logs holds, oldest first; cleared as it is read. */
  const logs = () => {
    const rows = all<Record<string, string>>(
      "select * from change_history order by rowid",
    );
    tidb.sqlite.exec("delete from change_history");
    return rows.map(({ action, title, area, changes }) => ({
      area,
      action,
      title,
      changes: JSON.parse(changes) as HistoryChange[],
    }));
  };

  return {
    ...tidb,
    auth,
    order,
    lot,
    jobWorkInput,
    send,
    challanInput,
    deliver,
    row,
    logs,
  };
}
