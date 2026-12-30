import {
  createDevInstance,
  type DevInstance,
} from "../../scripts/dev-mode/api";
import { NO_ACCESS, type StaffAccess } from "@kataria-syntex/shared/access";
import { formatOrderNumber } from "@kataria-syntex/shared/orders";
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
export function seedSampleFlow({ flow, orders }: DevInstance) {
  const { saveRecord, recordReturn } = flow;
  const activeOrders = orders.allActiveOrders("test-company");
  const ord1 = activeOrders[0];
  const ord2 = activeOrders[1];
  const ord3 = activeOrders[2];
  const isoDay = (offset: number) =>
    new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);

  // Ensure every state has a live order row and lot when seeded.
  if (!ord1 || !ord2) return;
  const ord1Line0 = ord1.lines[0];
  const ord1Line1 = ord1.lines[1] ?? ord1Line0;
  const ord2Line0 = ord2.lines[0];
  if (!ord1Line0 || !ord2Line0) return;

  // 1. Out lot (no return yet) for ORD-1 line 0 at Surat Dye Works
  const jw1 = saveRecord(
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
        typeId: "jw1",
        typeName: "Job Work Challan",
        lots: [
          {
            key: "seed-l1",
            lotNo: "101",
            denier: ord1Line0.denier,
            colorId: ord1Line0.colorId,
            colorLabel: ord1Line0.colorName ?? "",
            allocations: [
              {
                orderId: ord1.id,
                orderLineId: ord1Line0.id,
                orderNo: formatOrderNumber(ord1.number),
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

  // 2. Shared lot split across two order rows + partial return with rejects + re-dye!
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
        typeId: "jw1",
        typeName: "Job Work Challan",
        lots: [
          {
            key: "seed-l2",
            lotNo: "102",
            denier: ord2Line0.denier,
            colorId: ord2Line0.colorId,
            colorLabel: ord2Line0.colorName ?? "",
            allocations: [
              {
                orderId: ord2.id,
                orderLineId: ord2Line0.id,
                orderNo: formatOrderNumber(ord2.number),
                partyName: ord2.partyName,
                cones: 50,
              },
              ...(ord1Line1
                ? [
                    {
                      orderId: ord1.id,
                      orderLineId: ord1Line1.id,
                      orderNo: formatOrderNumber(ord1.number),
                      partyName: ord1.partyName,
                      cones: 30,
                    },
                  ]
                : []),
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
    const redyeRec = saveRecord(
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
              denier: ord2Line0.denier,
              colorId: ord2Line0.colorId,
              colorLabel: ord2Line0.colorName ?? "",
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
    void redyeRec;
  }

  // 3. Partial counted return with pending rest + uncounted return on another lot
  const ord3Line0 = ord3?.lines[0];
  if (ord3 && ord3Line0) {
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
          typeId: "jw1",
          typeName: "Job Work Challan",
          lots: [
            {
              key: "seed-l5",
              lotNo: "105",
              denier: ord3Line0.denier,
              colorId: ord3Line0.colorId,
              colorLabel: ord3Line0.colorName ?? "",
              allocations: [
                {
                  orderId: ord3.id,
                  orderLineId: ord3Line0.id,
                  orderNo: formatOrderNumber(ord3.number),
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

  void jw1;
  // Note counters have bumped past 105 / 7 automatically!
}

/** Sets up a challan type the way its form does. Returns its id. */
export async function addChallanType(
  api: DevInstance["app"],
  type: { companyId?: string; name: string; challanType: string } & Record<
    string,
    unknown
  >,
): Promise<string> {
  const response = await api.request("/api/challans/types", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ companyId: "test-company", ...type }),
  });
  if (response.status !== 201)
    throw new Error(`Challan type refused: ${await response.text()}`);
  return ((await response.json()) as { id: string }).id;
}
