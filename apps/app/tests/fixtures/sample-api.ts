import {
  createDevInstance,
  type DevInstance,
} from "../../scripts/dev-mode/api";
import {
  FIXED_CHALLAN_NAMES,
  type FixedChallanId,
} from "@kataria-syntex/shared/challan-core";
import { NO_ACCESS, type StaffAccess } from "@kataria-syntex/shared/access";
import { createSampleRecords } from "./sample-records";

const DAY = 86_400_000;

/** Turns the sample session into staff with this access. */
export type SampleStaff = Partial<StaffAccess>;

/** The Dev mode API filled with made-up records, for tests only. */
export function createSampleInstance(staff?: SampleStaff) {
  const records = createSampleRecords();
  if (staff)
    Object.assign(records.user, {
      role: "staff",
      access: { ...NO_ACCESS, ...staff },
    });
  const instance = createDevInstance(records);
  seedSampleFlow(instance);
  return instance;
}

export function createSampleApi(staff?: SampleStaff) {
  return createSampleInstance(staff).app;
}

/** Lots, returns and deliveries in every state, on top of the sample orders. */
function seedSampleFlow({ flow, orders }: DevInstance) {
  const { saveRecord, recordReturn } = flow;
  const activeOrders = orders.allActiveOrders("test-company");
  const ord1 = activeOrders[0];
  const ord2 = activeOrders[1];
  const ord3 = activeOrders[2];
  const isoDay = (offset: number) =>
    new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);

  if (!ord1 || !ord2) return;

  // 1. Out lot (no return yet) for ORD-1 at Surat Dye Works
  saveRecord(
    {
      revision: null,
      reason: "",
      fields: {
        companyId: "test-company",
        date: isoDay(-8),
        jobWorkerId: "test-worker",
        jobWorkerName: "Surat Dye Works",
        deliveryLocationId: "test-worker-location-1",
        deliveryLocationLabel: "",
        remarks: "Test lot out at worker",
        makeChallan: true,
        typeId: "job_work",
        typeName: "Job Work Delivery Challan",
        lots: [
          {
            key: "seed-l1",
            lotNo: "101",
            denier: ord1.denier,
            colorId: ord1.colorId,
            colorLabel: ord1.colorName ?? "",
            allocations: [
              {
                orderId: ord1.id,
                orderNo: ord1.orderNo,
                partyName: ord1.partyName,
                cones: 60,
              },
            ],
            redyeOf: [],
            boxes: [
              {
                key: "seed-b1",
                boxNo: "1",
                cones: "30",
                grossKg: "32.5",
                packingTareKg: "2.5",
                skipTareIds: [],
                packType: "box",
              },
              {
                key: "seed-b2",
                boxNo: "2",
                cones: "30",
                grossKg: "32.2",
                packingTareKg: "2.2",
                skipTareIds: [],
                packType: "box",
              },
            ],
          },
        ],
      },
    },
    null,
  );

  // 2. Shared lot split across two orders + partial return with rejects + re-dye!
  const jw2 = saveRecord(
    {
      revision: null,
      reason: "",
      fields: {
        companyId: "test-company",
        date: isoDay(-6),
        jobWorkerId: "test-in-house",
        jobWorkerName: "In-House",
        deliveryLocationId: null,
        deliveryLocationLabel: "",
        remarks: "Shared in-house batch",
        makeChallan: true,
        typeId: "job_work",
        typeName: "Job Work Delivery Challan",
        lots: [
          {
            key: "seed-l2",
            lotNo: "102",
            denier: ord2.denier,
            colorId: ord2.colorId,
            colorLabel: ord2.colorName ?? "",
            allocations: [
              {
                orderId: ord2.id,
                orderNo: ord2.orderNo,
                partyName: ord2.partyName,
                cones: 50,
              },
              {
                orderId: ord1.id,
                orderNo: ord1.orderNo,
                partyName: ord1.partyName,
                cones: 30,
              },
            ],
            redyeOf: [],
            boxes: [
              {
                key: "seed-b3",
                boxNo: "3",
                cones: "40",
                grossKg: "44",
                packingTareKg: "4",
                skipTareIds: [],
                packType: "box",
              },
              {
                key: "seed-b4",
                boxNo: "4",
                cones: "40",
                grossKg: "43.5",
                packingTareKg: "3.5",
                skipTareIds: [],
                packType: "box",
              },
            ],
          },
          // Kg-only advance lot with no order and blank color
          {
            key: "seed-l3",
            lotNo: "103",
            denier: "150/48",
            colorId: null,
            colorLabel: "",
            allocations: [],
            redyeOf: [],
            boxes: [
              {
                key: "seed-b5",
                boxNo: "5",
                cones: "",
                grossKg: "55",
                packingTareKg: "5",
                skipTareIds: [],
                packType: "box",
              },
            ],
          },
        ],
      },
    },
    null,
  );

  const rec2Lots = flow.exportState().lots.filter((l) => l.recordId === jw2.id);
  const sharedLot = rec2Lots.find((l) => l.lotNo === "102");
  if (sharedLot) {
    // Returned with 10 rejects, closed.
    recordReturn("test-company", sharedLot.id, {
      date: isoDay(-4),
      cones: 80,
      kg: 79.1,
      rejectedCones: 10,
      rejectedKg: 9.8,
      note: "10 cones patchy shade",
      rest: "close",
    });

    // Re-dye 6 of those 10 rejects with "No challan" (leaving 4 available!)
    saveRecord(
      {
        revision: null,
        reason: "",
        fields: {
          companyId: "test-company",
          date: isoDay(-3),
          jobWorkerId: "test-in-house",
          jobWorkerName: "In-House",
          deliveryLocationId: null,
          deliveryLocationLabel: "",
          remarks: "Re-dye from Lot 102 rejects",
          makeChallan: false,
          typeId: null,
          typeName: "",
          lots: [
            {
              key: "seed-l4",
              lotNo: "104",
              denier: ord2.denier,
              colorId: ord2.colorId,
              colorLabel: ord2.colorName ?? "",
              allocations: [],
              redyeOf: [
                {
                  lotId: sharedLot.id,
                  lotNo: "102",
                  cones: 6,
                },
              ],
              boxes: [
                {
                  key: "seed-b6",
                  boxNo: "6",
                  cones: "6",
                  grossKg: "",
                  packingTareKg: "",
                  skipTareIds: [],
                  packType: "box",
                },
              ],
            },
          ],
        },
      },
      null,
    );
  }

  // 3. Uncounted return on another lot
  if (ord3) {
    const jw3 = saveRecord(
      {
        revision: null,
        reason: "",
        fields: {
          companyId: "test-company",
          date: isoDay(-5),
          jobWorkerId: "test-worker",
          jobWorkerName: "Surat Dye Works",
          deliveryLocationId: null,
          deliveryLocationLabel: "",
          remarks: "Cones-only uncounted test lot",
          makeChallan: true,
          typeId: "job_work",
          typeName: "Job Work Delivery Challan",
          lots: [
            {
              key: "seed-l5",
              lotNo: "105",
              denier: ord3.denier,
              colorId: ord3.colorId,
              colorLabel: ord3.colorName ?? "",
              allocations: [
                {
                  orderId: ord3.id,
                  orderNo: ord3.orderNo,
                  partyName: ord3.partyName,
                  cones: 40,
                },
              ],
              redyeOf: [],
              boxes: [
                {
                  key: "seed-b7",
                  boxNo: "7",
                  cones: "40",
                  grossKg: "",
                  packingTareKg: "",
                  skipTareIds: [],
                  packType: "box",
                },
              ],
            },
          ],
        },
      },
      null,
    );
    const lot105 = flow.exportState().lots.find((l) => l.recordId === jw3.id);
    if (lot105) {
      recordReturn("test-company", lot105.id, {
        date: isoDay(-2),
        cones: null,
        kg: null,
      });
    }
  }
}

async function postChallanType(
  api: DevInstance["app"],
  path: string,
  type: Record<string, unknown>,
): Promise<string> {
  const response = await api.request(
    `http://test.local/api/challans/types${path}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ companyId: "test-company", ...type }),
    },
  );
  if (response.status !== 201)
    throw new Error(`Challan refused: ${await response.text()}`);
  return ((await response.json()) as { id: string }).id;
}

/** Adds a custom challan the way its form does. Returns its id. */
export const addChallanType = (
  api: DevInstance["app"],
  type: { name: string } & Record<string, unknown>,
) => postChallanType(api, "", type);

/** Sets a fixed challan up the way its first popup does. */
export const setUpChallan = (
  api: DevInstance["app"],
  id: FixedChallanId,
  settings: Record<string, unknown> = {},
) =>
  postChallanType(api, `/${id}`, {
    name: FIXED_CHALLAN_NAMES[id],
    ...settings,
  });
