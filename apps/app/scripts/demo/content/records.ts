import type { Device, useAuth } from "@kataria-syntex/app-core";
import {
  IN_HOUSE_PARTY_ID,
  IN_HOUSE_PARTY_NAME,
  masterInputSchema,
  newMaster,
  type MasterInput,
  type MasterRecord,
} from "@kataria-syntex/shared/masters";
import type {
  ActiveLoginCode,
  Company,
  Party,
  Quality,
  StaffAccount,
  ManagementEvent,
  TelegramAdministrator,
  WorkRole,
  WorkRoleAccess,
} from "@kataria-syntex/shared";
import { WORK_ROLE_PERMISSION_CATALOG } from "@kataria-syntex/shared";
import type {
  ChallanRecord,
  JobWorkReceiveRecord,
  JobWorkSendRecord,
  PackingRecord,
} from "@kataria-syntex/shared/packing-challan";
import {
  challanRowWeights,
  packingBoxWeights,
  roundKg3,
} from "@kataria-syntex/shared/packing-challan-core";
import { financialYearLabel } from "@kataria-syntex/shared/print-format";
import type { OrderInput } from "@kataria-syntex/shared/orders";

export const DEMO_LOGIN = {
  id: "demo-login-request",
  code: "KSYN-DEMK-2226-ABCD",
  deviceLabel: "Demo computer",
  claimSecret: "demo-claim-secret-0123456789abcdefghij01234",
  ticket: "demo-qr-ticket",
};

/**
 * The one 8-digit code every demo code prompt accepts, for sign-in claims and
 * owner step-up proofs alike. The sample workspace holds a single account, so
 * one well-known code keeps each flow drivable without any delivery channel.
 */
export const DEMO_CODE = "12345678";

/** The sample session token every demo sign-in answer carries. */
export const DEMO_TOKEN = "demo-session-token-0123456789abcdefghij0123";

/** A seeded order; its fixed id lets packing, job work and challans link to it. */
export type DemoOrderSeed = OrderInput & { id: string; companyId: string };

/** A seeded operation record loaded into the demo registers on startup. */
export type DemoOperationSeed =
  | { kind: "packing"; record: PackingRecord }
  | { kind: "challan"; record: ChallanRecord }
  | { kind: "job_work_send"; record: JobWorkSendRecord }
  | { kind: "job_work_receive"; record: JobWorkReceiveRecord };

export function createDemoRecords() {
  const now = Date.now();
  const day = 86_400_000;
  const ago = (days: number) => new Date(now - days * day).toISOString();
  const user: NonNullable<ReturnType<typeof useAuth.getState>["user"]> = {
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    name: "Demo user",
    email: "demo@example.test",
    phone: "+919987654321",
    username: null,
    role: "super_admin",
    permissionVersion: 1,
    workRole: null,
  };
  const primaryTelegramOwnerId = "900000001";
  const viewRoleId = "33333333-3333-4333-8333-333333333333";
  const allRoleId = "44444444-4444-4444-8444-444444444444";
  const workRoles: WorkRole[] = [
    {
      id: viewRoleId,
      name: "Stock viewer",
      permissions: ["stock.view"],
      allWorkPermissions: false,
      version: 1,
      createdAt: ago(30),
      updatedAt: ago(30),
      createdBy: user.id,
      updatedBy: user.id,
    },
    {
      id: allRoleId,
      name: "All work permissions",
      permissions: [...WORK_ROLE_PERMISSION_CATALOG],
      allWorkPermissions: true,
      version: 1,
      createdAt: ago(30),
      updatedAt: ago(30),
      createdBy: user.id,
      updatedBy: user.id,
    },
  ];
  // The sample account carries the full permission catalog, so every demo
  // screen (job work included) opens without a separate sign-in.
  const ownerWorkRole: WorkRoleAccess = {
    id: allRoleId,
    name: "All work permissions",
    permissions: [...WORK_ROLE_PERMISSION_CATALOG],
    allWorkPermissions: true,
    version: 1,
  };
  user.workRole = ownerWorkRole;
  const staff: StaffAccount[] = [
    {
      id: "11111111-1111-4111-8111-111111111111",
      name: "Packing operator",
      phone: "+919876543210",
      email: null,
      username: "packing.operator",
      role: "staff",
      workRoleId: viewRoleId,
      workRoleName: "Stock viewer",
      status: "active",
      permissionVersion: 1,
    },
    {
      id: "22222222-2222-4222-8222-222222222222",
      name: "Stock manager",
      phone: "+919876543211",
      email: null,
      username: "stock.manager",
      role: "staff",
      workRoleId: allRoleId,
      workRoleName: "All work permissions",
      status: "active",
      permissionVersion: 1,
    },
  ];
  // Live sample sign-in codes for the owner's protected code view. Only staff
  // codes are ever listed; the owner's own codes stay private and never appear.
  const loginCodes: ActiveLoginCode[] = [
    {
      requestId: "b2000000-0000-4000-8000-000000000001",
      userId: "11111111-1111-4111-8111-111111111111",
      name: "Packing operator",
      username: "packing.operator",
      deviceLabel: "Android phone",
      expiresAt: new Date(now + 4 * 60_000).toISOString(),
      code: "48151623",
    },
    {
      requestId: "b2000000-0000-4000-8000-000000000002",
      userId: "22222222-2222-4222-8222-222222222222",
      name: "Stock manager",
      username: "stock.manager",
      deviceLabel: "Factory computer",
      expiresAt: new Date(now + 2 * 60_000).toISOString(),
      code: "90210947",
    },
  ];
  const telegramAdmins: TelegramAdministrator[] = [
    {
      telegramId: "712345678",
      enabled: true,
      createdAt: ago(12),
      updatedAt: ago(2),
    },
    {
      telegramId: "823456789",
      enabled: false,
      createdAt: ago(20),
      updatedAt: ago(7),
    },
  ];
  const managementEvents: ManagementEvent[] = [
    {
      id: "a1000000-0000-4000-8000-000000000001",
      actorSource: "session",
      actorId: user.id,
      ownerUserId: user.id,
      action: "admin.add",
      subjectId: "712345678",
      at: ago(4),
    },
    {
      id: "a1000000-0000-4000-8000-000000000002",
      actorSource: "telegram",
      actorId: "712345678",
      ownerUserId: user.id,
      action: "admin.remove",
      subjectId: "634567890",
      at: ago(3),
    },
    {
      id: "a1000000-0000-4000-8000-000000000003",
      actorSource: "session",
      actorId: user.id,
      ownerUserId: user.id,
      action: "staff.reset",
      subjectId: "11111111-1111-4111-8111-111111111111",
      at: ago(1),
    },
  ];
  const companies: Company[] = [
    { id: "demo-company", name: "Kataria Syntex" },
    { id: "demo-company-2", name: "Second demo company" },
  ];
  const parties: Party[] = [
    { id: "demo-supplier-1", name: "Shreeji Yarns", tags: ["supplier"] },
    { id: "demo-supplier-2", name: "Arihant Textiles", tags: ["supplier"] },
    {
      id: "demo-supplier-3",
      name: "Mahavir Polyester and Yarn Trading",
      tags: ["supplier"],
    },
    { id: "demo-owner", name: "Shah Textiles", tags: ["customer"] },
    { id: IN_HOUSE_PARTY_ID, name: IN_HOUSE_PARTY_NAME, tags: ["job worker"] },
    { id: "demo-worker", name: "Surat Dye Works", tags: ["job worker"] },
    { id: "demo-broker", name: "Navkar Yarn Agency", tags: ["broker"] },
    { id: "demo-quiet-buyer", name: "Om Lace Works", tags: ["customer"] },
  ];
  const qualities: Quality[] = [
    { id: "demo-quality-1", name: "150/48" },
    { id: "demo-quality-2", name: "75/36" },
    { id: "demo-quality-3", name: "300/96" },
  ];
  const devices: Device[] = [
    {
      id: "demo-browser",
      label: "This browser",
      platform: "web",
      userAgent: "Local UI demo browser",
      lastSeenAt: ago(0),
      isCurrent: true,
    },
    {
      id: "demo-desktop",
      label: "Factory computer",
      platform: "desktop",
      userAgent: "Windows 11 · Threads desktop app",
      lastSeenAt: ago(0.08),
      isCurrent: false,
    },
    {
      id: "demo-phone",
      label: "Android phone",
      platform: "android",
      userAgent: "Android · Threads app",
      lastSeenAt: ago(1),
      isCurrent: false,
    },
  ];
  // Invented sample values in the trade's shapes; never copied from real records.
  const seed = (
    id: string,
    input: Partial<MasterInput> & Pick<MasterInput, "kind">,
  ) =>
    ({
      ...masterInputSchema.parse({ ...newMaster(input.kind), ...input }),
      id,
    }) as MasterRecord;
  const partyDetails: Record<
    string,
    Partial<Extract<MasterInput, { kind: "party" }>>
  > = {
    "demo-owner": {
      shortCode: "SHAH",
      city: "Surat",
      state: "Gujarat",
      defaultBrokerId: "demo-broker",
    },
    "demo-worker": { shortCode: "SDW", city: "Surat", state: "Gujarat" },
    "demo-broker": { shortCode: "NAVKAR", city: "Surat", state: "Gujarat" },
    "demo-quiet-buyer": {
      city: "Bhiwandi",
      state: "Maharashtra",
      printNameOnDocument: false,
    },
  };
  const qualityDetails: Record<
    string,
    Partial<Extract<MasterInput, { kind: "quality" }>>
  > = {
    "demo-quality-1": {
      family: "filament_dty",
      denierOrCount: 150,
      hsnCode: "54023300",
      tubeColor: "Green",
    },
    "demo-quality-2": {
      family: "filament_dty",
      denierOrCount: 75,
      hsnCode: "54023300",
      tubeColor: "Yellow",
    },
    "demo-quality-3": {
      family: "filament_dty",
      denierOrCount: 300,
      hsnCode: "54023300",
      tubeColor: "Orange",
    },
  };
  const masters: MasterRecord[] = [
    ...companies.map((row) =>
      seed(row.id, { kind: "company", name: row.name }),
    ),
    ...parties.map((row) =>
      seed(row.id, {
        kind: "party",
        name: row.name,
        tags: row.tags,
        ...partyDetails[row.id],
        jobWorker:
          row.id === IN_HOUSE_PARTY_ID || row.id === "demo-worker"
            ? {
                capacityCones: row.id === "demo-worker" ? 80 : null,
                alertDays: row.id === "demo-worker" ? 3 : null,
              }
            : null,
      }),
    ),
    ...qualities.map((row) =>
      seed(row.id, {
        kind: "quality",
        name: row.name,
        ...qualityDetails[row.id],
      }),
    ),
    seed("demo-quality-4", {
      kind: "quality",
      name: "300 LICHI",
      family: "filament_dty",
      denierOrCount: 300,
      qualityName: "LICHI",
      hsnCode: "54023300",
      tubeColor: "Red",
      aliases: ["300D LICHI"],
    }),
    seed("demo-quality-5", {
      kind: "quality",
      name: "255 NEPS",
      family: "filament_dty",
      denierOrCount: 255,
      qualityName: "NEPS",
      hsnCode: "54023300",
      tubeColor: "Blue",
    }),
    seed("demo-quality-6", {
      kind: "quality",
      name: "2/40 SPUN",
      family: "spun",
      denierOrCount: 40,
      ply: 2,
      qualityName: "SPUN",
      hsnCode: "55092100",
      tubeColor: "Black",
      aliases: ["2/40 SPUN YARN"],
    }),
    seed("demo-quality-7", {
      kind: "quality",
      name: "40/1 SPUN",
      family: "spun",
      denierOrCount: 40,
      ply: 1,
      qualityName: "SPUN",
      hsnCode: "55092100",
      tubeColor: "White",
    }),
    seed("demo-color", {
      kind: "color",
      name: "Maroon",
      code: "8016",
      shadeSystem: "block_code",
      partyId: "demo-owner",
      notes: "Sample shade",
      isDark: true,
    }),
    seed("demo-color-sky", {
      kind: "color",
      name: "SKY",
      code: "60L",
      shadeSystem: "raj_card",
      depth: "L",
      defaultQualityId: "demo-quality-4",
    }),
    seed("demo-color-coffee", {
      kind: "color",
      name: "COFFEE",
      code: "2215",
      shadeSystem: "customer_name",
      isDark: true,
      aliases: ["COFFY"],
    }),
    seed("demo-color-mehndi", {
      kind: "color",
      name: "MEHNDI",
      code: "1043",
      shadeSystem: "block_code",
      defaultQualityId: "demo-quality-6",
      aliases: ["MEHANDI", "मेहंदी"],
    }),
    seed("demo-color-red", {
      kind: "color",
      name: "RED",
      shadeSystem: "customer_name",
      aliases: ["लाल"],
    }),
    seed("demo-color-offwhite", {
      kind: "color",
      name: "OFF WHITE",
      code: "LD-117",
      shadeSystem: "lab_dip",
      defaultQualityId: "demo-quality-4",
    }),
    seed("demo-tube", {
      kind: "tare_item",
      name: "Paper tube",
      type: "tube",
      material: "paper",
      grams: 25,
    }),
    seed("demo-pvc-tube", {
      kind: "tare_item",
      name: "PVC tube",
      type: "tube",
      material: "pvc",
      grams: 42,
    }),
    seed("demo-carton", {
      kind: "tare_item",
      name: "Carton",
      type: "box",
      grams: 1860,
    }),
  ];
  const isoDay = (offset: number) =>
    new Date(now + offset * day).toISOString().slice(0, 10);
  const at = (date: string) => `${date}T09:15:00.000Z`;

  const orderSeeds: DemoOrderSeed[] = [
    {
      id: "0a000000-0000-4000-8000-000000000001",
      companyId: "demo-company",
      partyId: "demo-owner",
      date: isoDay(-12),
      dueDate: isoDay(7),
      deliveryLocationId: null,
      notes: null,
      lines: [
        {
          denier: "150/48",
          colorId: "demo-color",
          targetKg: 100,
          targetCones: null,
          notes: null,
        },
        {
          denier: "75/36",
          colorId: null,
          targetKg: 200,
          targetCones: null,
          notes: null,
        },
      ],
    },
    {
      id: "0a000000-0000-4000-8000-000000000002",
      companyId: "demo-company",
      partyId: "demo-owner",
      date: isoDay(-11),
      dueDate: null,
      deliveryLocationId: null,
      notes: null,
      lines: [
        {
          denier: "150/48",
          colorId: "demo-color",
          targetKg: 100,
          targetCones: null,
          notes: null,
        },
        {
          denier: "75/36",
          colorId: null,
          targetKg: 200,
          targetCones: null,
          notes: null,
        },
      ],
    },
    {
      id: "0a000000-0000-4000-8000-000000000003",
      companyId: "demo-company",
      partyId: "demo-owner",
      date: isoDay(-10),
      dueDate: null,
      deliveryLocationId: null,
      notes: null,
      lines: [
        {
          denier: "300/96",
          colorId: null,
          targetKg: 100,
          targetCones: null,
          notes: null,
        },
      ],
    },
    {
      id: "0a000000-0000-4000-8000-000000000004",
      companyId: "demo-company",
      partyId: "demo-owner",
      date: isoDay(-9),
      dueDate: null,
      deliveryLocationId: null,
      notes: null,
      lines: [
        {
          denier: "300/96",
          colorId: null,
          targetKg: 100,
          targetCones: null,
          notes: null,
        },
      ],
    },
  ];

  type BoxSeed = {
    batchId: string;
    boxNo: string;
    gross: string;
    cones: string;
    isReject?: boolean;
    rejectNote?: string;
  };
  const packingBox = (input: BoxSeed) => ({
    key: input.batchId,
    boxNo: input.boxNo,
    unit: "kg" as const,
    gross: input.gross,
    cones: input.cones,
    manualLess: false,
    less: "",
    isReject: input.isReject ?? false,
    rejectNote: input.rejectNote ?? "",
    batchId: input.batchId,
  });
  const totals = (
    rows: ReadonlyArray<{ grossKg: number; lessKg: number }>,
    sourceRows: ReadonlyArray<{ cones: string }>,
  ) => ({
    totalCones: sourceRows.reduce(
      (sum, row) => sum + (Number(row.cones) || 0),
      0,
    ),
    totalGrossKg: roundKg3(rows.reduce((sum, row) => sum + row.grossKg, 0)),
    totalLessKg: roundKg3(rows.reduce((sum, row) => sum + row.lessKg, 0)),
    totalNetKg: roundKg3(
      rows.reduce((sum, row) => sum + row.grossKg - row.lessKg, 0),
    ),
  });
  const buildPacking = (input: {
    id: string;
    date: string;
    lotNo: string;
    denier: string;
    colorId?: string | null;
    colorLabel?: string;
    customerId?: string | null;
    customerName?: string;
    orderId?: string | null;
    orderNo?: string;
    sourceReceiveId?: string | null;
    sourceReceiveNo?: string;
    remarks?: string;
    boxes: BoxSeed[];
  }): PackingRecord => {
    const tubeGrams = 25;
    const boxGrams = 1860;
    const boxes = input.boxes.map(packingBox);
    const weights = boxes.map((box) =>
      packingBoxWeights(box, tubeGrams, boxGrams),
    );
    return {
      companyId: "demo-company",
      date: input.date,
      lotNo: input.lotNo,
      colorId: input.colorId ?? null,
      colorLabel: input.colorLabel ?? "",
      denier: input.denier,
      customerId: input.customerId ?? null,
      customerName: input.customerName ?? "",
      orderId: input.orderId ?? null,
      orderNo: input.orderNo ?? "",
      sourceReceiveId: input.sourceReceiveId ?? null,
      sourceReceiveNo: input.sourceReceiveNo ?? "",
      tubeTareId: "demo-tube",
      tubeTareLabel: "Paper tube",
      tubeGrams,
      boxTareId: "demo-carton",
      boxTareLabel: "Carton",
      boxGrams,
      remarks: input.remarks ?? "",
      boxes,
      id: input.id,
      revision: 1,
      updatedAt: at(input.date),
      financialYear: financialYearLabel(input.date),
      totalBoxes: boxes.length,
      rejectBoxes: boxes.filter((box) => box.isReject).length,
      totalCones: weights.reduce((sum, row) => sum + row.cones, 0),
      totalGrossKg: roundKg3(
        weights.reduce((sum, row) => sum + row.grossKg, 0),
      ),
      totalLessKg: roundKg3(weights.reduce((sum, row) => sum + row.lessKg, 0)),
      totalNetKg: roundKg3(weights.reduce((sum, row) => sum + row.netKg, 0)),
    };
  };
  const importRow = (
    sourceBatchId: string,
    row: {
      boxNo: string;
      lotNo: string;
      denier: string;
      colorId: string | null;
      colorLabel: string;
      cones: number;
      grossKg: number;
      lessKg: number;
    },
    key = sourceBatchId,
  ) => ({
    key,
    sourceBatchId,
    boxNo: row.boxNo,
    lotNo: row.lotNo,
    denier: row.denier,
    colorId: row.colorId,
    colorLabel: row.colorLabel,
    bags: "1",
    cones: String(row.cones),
    grossKg: String(row.grossKg),
    lessKg: String(row.lessKg),
  });
  const boxRow = (packing: PackingRecord, batchId: string) => {
    const box = packing.boxes.find((row) => row.batchId === batchId);
    if (!box) throw new Error("Demo packing box missing");
    const weights = packingBoxWeights(box, packing.tubeGrams, packing.boxGrams);
    return importRow(batchId, {
      boxNo: box.boxNo,
      lotNo: packing.lotNo,
      denier: packing.denier,
      colorId: packing.colorId,
      colorLabel: packing.colorLabel,
      cones: weights.cones,
      grossKg: weights.grossKg,
      lessKg: weights.lessKg,
    });
  };
  const looseRow = (input: {
    key: string;
    lotNo: string;
    denier: string;
    colorId: string | null;
    colorLabel: string;
    cones: string;
    grossKg: string;
    lessKg: string;
  }) => ({
    ...input,
    sourceBatchId: null,
    boxNo: "",
    bags: "1",
  });
  type ImportRow = ReturnType<typeof importRow>;
  type LooseRow = ReturnType<typeof looseRow>;
  const buildSend = (input: {
    id: string;
    sendNo: string;
    date: string;
    dueDate?: string | null;
    jobWorkerId: string;
    jobWorkerName: string;
    orderId?: string | null;
    orderNo?: string;
    remarks?: string;
    closedManually?: boolean;
    rows: Array<ImportRow | LooseRow>;
  }): JobWorkSendRecord => {
    const weights = input.rows.map(challanRowWeights);
    return {
      companyId: "demo-company",
      date: input.date,
      dueDate: input.dueDate ?? null,
      jobWorkerId: input.jobWorkerId,
      jobWorkerName: input.jobWorkerName,
      orderId: input.orderId ?? null,
      orderNo: input.orderNo ?? "",
      remarks: input.remarks ?? "",
      closedManually: input.closedManually ?? false,
      rows: input.rows,
      id: input.id,
      revision: 1,
      updatedAt: at(input.date),
      sendNo: input.sendNo,
      financialYear: financialYearLabel(input.date),
      reason: "",
      totalRows: input.rows.length,
      totalBags: input.rows.reduce((sum, row) => sum + Number(row.bags), 0),
      ...totals(weights, input.rows),
    };
  };
  const receiveRow = (input: {
    batchId: string;
    boxNo: string;
    lotNo: string;
    denier: string;
    colorId: string | null;
    colorLabel: string;
    cones: string;
    gross: string;
    less?: string;
    manualLess?: boolean;
    isReject?: boolean;
    rejectNote?: string;
    bags?: string;
  }) => ({
    key: input.batchId,
    unit: "kg" as const,
    boxNo: input.boxNo,
    lotNo: input.lotNo,
    denier: input.denier,
    colorId: input.colorId,
    colorLabel: input.colorLabel,
    bags: input.bags ?? "1",
    cones: input.cones,
    gross: input.gross,
    manualLess: input.manualLess ?? true,
    less: input.less ?? "",
    isReject: input.isReject ?? false,
    rejectNote: input.rejectNote ?? "",
    batchId: input.batchId,
  });
  type ReceiveRow = ReturnType<typeof receiveRow>;
  const buildReceive = (input: {
    id: string;
    receiveNo: string;
    date: string;
    jobWorkerId: string;
    jobWorkerName: string;
    workerChallanNo?: string;
    orderId?: string | null;
    orderNo?: string;
    sendLinks?: Array<{ sendId: string; sendNo: string }>;
    closeLinkedSends?: boolean;
    alreadyPacked?: boolean;
    remarks?: string;
    rows: ReceiveRow[];
  }): JobWorkReceiveRecord => {
    const weights = input.rows.map((row) => packingBoxWeights(row, 0, 0));
    const totalGoodKg = roundKg3(
      input.rows.reduce(
        (sum, row, index) =>
          row.isReject ? sum : sum + (weights[index]?.netKg ?? 0),
        0,
      ),
    );
    const totalRejectKg = roundKg3(
      input.rows.reduce(
        (sum, row, index) =>
          row.isReject ? sum + (weights[index]?.netKg ?? 0) : sum,
        0,
      ),
    );
    return {
      companyId: "demo-company",
      date: input.date,
      jobWorkerId: input.jobWorkerId,
      jobWorkerName: input.jobWorkerName,
      workerChallanNo: input.workerChallanNo ?? "",
      orderId: input.orderId ?? null,
      orderNo: input.orderNo ?? "",
      sendLinks: input.sendLinks ?? [],
      closeLinkedSends: input.closeLinkedSends ?? false,
      alreadyPacked: input.alreadyPacked ?? false,
      tubeTareId: null,
      tubeTareLabel: "",
      tubeGrams: 0,
      boxTareId: null,
      boxTareLabel: "",
      boxGrams: 0,
      remarks: input.remarks ?? "",
      rows: input.rows,
      id: input.id,
      revision: 1,
      updatedAt: at(input.date),
      receiveNo: input.receiveNo,
      financialYear: financialYearLabel(input.date),
      reason: "",
      totalRows: input.rows.length,
      totalBags: input.rows.reduce((sum, row) => sum + Number(row.bags), 0),
      totalGoodKg,
      totalRejectKg,
      ...totals(weights, input.rows),
    };
  };
  const buildChallan = (input: {
    id: string;
    challanNo: string;
    challanType: ChallanRecord["challanType"];
    seriesCode: string;
    customHeading?: string;
    date: string;
    partyId: string;
    partyName: string;
    orderId?: string | null;
    orderNo?: string;
    remarks?: string;
    rows: Array<ImportRow | LooseRow>;
  }): ChallanRecord => {
    const weights = input.rows.map(challanRowWeights);
    return {
      companyId: "demo-company",
      challanType: input.challanType,
      seriesCode: input.seriesCode,
      customHeading: input.customHeading ?? "",
      date: input.date,
      partyId: input.partyId,
      partyName: input.partyName,
      orderId: input.orderId ?? null,
      orderNo: input.orderNo ?? "",
      deliveryLocationId: null,
      deliveryLocationLabel: "",
      brokerId: null,
      broker: "",
      buyersOrderNo: "",
      invoiceNo: "",
      hsnCode: "54023300",
      remarks: input.remarks ?? "",
      rows: input.rows,
      id: input.id,
      revision: 1,
      updatedAt: at(input.date),
      challanNo: input.challanNo,
      financialYear: financialYearLabel(input.date),
      reason: "",
      totalRows: input.rows.length,
      totalBags: input.rows.reduce((sum, row) => sum + Number(row.bags), 0),
      ...totals(weights, input.rows),
    };
  };

  const packingJw = buildPacking({
    id: "b1000000-0000-4000-8000-000000000001",
    date: isoDay(-25),
    lotNo: "KS-JW-150",
    denier: "150/48",
    colorId: "demo-color",
    colorLabel: "Maroon 8016",
    customerId: "demo-owner",
    customerName: "Shah Textiles",
    orderId: orderSeeds[0]?.id ?? null,
    orderNo: "ORD-1",
    boxes: [
      {
        batchId: "c1000000-0000-4000-8000-000000000001",
        boxNo: "BOX-101",
        gross: "12.500",
        cones: "12",
      },
      {
        batchId: "c1000000-0000-4000-8000-000000000002",
        boxNo: "BOX-102",
        gross: "11.800",
        cones: "11",
      },
      {
        batchId: "c1000000-0000-4000-8000-000000000003",
        boxNo: "BOX-103",
        gross: "12.200",
        cones: "12",
      },
    ],
  });
  const packingSale = buildPacking({
    id: "b1000000-0000-4000-8000-000000000002",
    date: isoDay(-18),
    lotNo: "KS-SALE-75",
    denier: "75/36",
    colorId: "demo-color-sky",
    colorLabel: "SKY 60L",
    customerId: "demo-owner",
    customerName: "Shah Textiles",
    orderId: orderSeeds[1]?.id ?? null,
    orderNo: "ORD-2",
    boxes: [
      {
        batchId: "c1000000-0000-4000-8000-000000000011",
        boxNo: "BOX-201",
        gross: "9.500",
        cones: "10",
      },
      {
        batchId: "c1000000-0000-4000-8000-000000000012",
        boxNo: "BOX-202",
        gross: "10.000",
        cones: "10",
      },
    ],
  });
  const packingInHouse = buildPacking({
    id: "b1000000-0000-4000-8000-000000000003",
    date: isoDay(-6),
    lotNo: "KS-JW-300",
    denier: "300/96",
    customerId: "demo-owner",
    customerName: "Shah Textiles",
    orderId: orderSeeds[1]?.id ?? null,
    orderNo: "ORD-2",
    boxes: [
      {
        batchId: "c1000000-0000-4000-8000-000000000021",
        boxNo: "BOX-301",
        gross: "15.000",
        cones: "15",
      },
      {
        batchId: "c1000000-0000-4000-8000-000000000022",
        boxNo: "BOX-302",
        gross: "14.500",
        cones: "14",
      },
    ],
  });

  const sendOverdue = buildSend({
    id: "d1000000-0000-4000-8000-000000000001",
    sendNo: "JW1-1",
    date: isoDay(-20),
    dueDate: isoDay(-6),
    jobWorkerId: "demo-worker",
    jobWorkerName: "Surat Dye Works",
    orderId: orderSeeds[0]?.id ?? null,
    orderNo: "ORD-1",
    remarks: "Dark shade dyeing, urgent.",
    rows: [
      boxRow(packingJw, "c1000000-0000-4000-8000-000000000001"),
      looseRow({
        key: "d1000000-0000-4000-8000-000000000101",
        lotNo: "KS-JW-150",
        denier: "150/48",
        colorId: "demo-color",
        colorLabel: "Maroon 8016",
        cones: "8",
        grossKg: "8",
        lessKg: "0.5",
      }),
    ],
  });
  const sendPartial = buildSend({
    id: "d1000000-0000-4000-8000-000000000002",
    sendNo: "JW1-2",
    date: isoDay(-12),
    dueDate: isoDay(2),
    jobWorkerId: "demo-worker",
    jobWorkerName: "Surat Dye Works",
    orderId: orderSeeds[0]?.id ?? null,
    orderNo: "ORD-1",
    remarks: "Second lot.",
    rows: [
      boxRow(packingJw, "c1000000-0000-4000-8000-000000000002"),
      looseRow({
        key: "d1000000-0000-4000-8000-000000000102",
        lotNo: "KS-JW-150",
        denier: "150/48",
        colorId: "demo-color",
        colorLabel: "Maroon 8016",
        cones: "6",
        grossKg: "6.5",
        lessKg: "0.25",
      }),
    ],
  });
  const sendInHouse = buildSend({
    id: "d1000000-0000-4000-8000-000000000003",
    sendNo: "JW1-3",
    date: isoDay(-5),
    dueDate: null,
    jobWorkerId: IN_HOUSE_PARTY_ID,
    jobWorkerName: IN_HOUSE_PARTY_NAME,
    orderId: orderSeeds[1]?.id ?? null,
    orderNo: "ORD-2",
    closedManually: true,
    rows: [
      boxRow(packingInHouse, "c1000000-0000-4000-8000-000000000021"),
      boxRow(packingInHouse, "c1000000-0000-4000-8000-000000000022"),
    ],
  });

  const receivePartial = buildReceive({
    id: "e1000000-0000-4000-8000-000000000001",
    receiveNo: "JWR-1",
    date: isoDay(-4),
    jobWorkerId: "demo-worker",
    jobWorkerName: "Surat Dye Works",
    workerChallanNo: "SDW-118",
    orderId: orderSeeds[0]?.id ?? null,
    orderNo: "ORD-1",
    sendLinks: [{ sendId: sendPartial.id, sendNo: sendPartial.sendNo }],
    rows: [
      receiveRow({
        batchId: "f1000000-0000-4000-8000-000000000001",
        boxNo: "BOX-102",
        lotNo: "KS-JW-150",
        denier: "150/48",
        colorId: "demo-color",
        colorLabel: "Maroon 8016",
        cones: "6",
        gross: "10",
        less: "0.4",
      }),
      receiveRow({
        batchId: "f1000000-0000-4000-8000-000000000002",
        boxNo: "BOX-102",
        lotNo: "KS-JW-150",
        denier: "150/48",
        colorId: "demo-color",
        colorLabel: "Maroon 8016",
        cones: "2",
        gross: "2",
        less: "0.1",
        isReject: true,
        rejectNote: "Shade patch",
      }),
    ],
  });
  const receivePacked = buildReceive({
    id: "e1000000-0000-4000-8000-000000000002",
    receiveNo: "JWR-2",
    date: isoDay(-2),
    jobWorkerId: IN_HOUSE_PARTY_ID,
    jobWorkerName: IN_HOUSE_PARTY_NAME,
    orderId: orderSeeds[1]?.id ?? null,
    orderNo: "ORD-2",
    sendLinks: [{ sendId: sendInHouse.id, sendNo: sendInHouse.sendNo }],
    closeLinkedSends: true,
    alreadyPacked: true,
    remarks: "Returned finished cartons.",
    rows: [
      receiveRow({
        batchId: "f2000000-0000-4000-8000-000000000011",
        boxNo: "BOX-401",
        lotNo: "KS-JW-300",
        denier: "300/96",
        colorId: null,
        colorLabel: "",
        cones: "15",
        gross: "13",
        less: "0.4",
      }),
      receiveRow({
        batchId: "f2000000-0000-4000-8000-000000000012",
        boxNo: "BOX-402",
        lotNo: "KS-JW-300",
        denier: "300/96",
        colorId: null,
        colorLabel: "",
        cones: "14",
        gross: "12.5",
        less: "0.4",
      }),
    ],
  });
  const packingReceived = buildPacking({
    id: "b1000000-0000-4000-8000-000000000004",
    date: isoDay(-1),
    lotNo: "KS-RCVD-150",
    denier: "150/48",
    colorId: "demo-color",
    colorLabel: "Maroon 8016",
    customerId: "demo-owner",
    customerName: "Shah Textiles",
    orderId: orderSeeds[0]?.id ?? null,
    orderNo: "ORD-1",
    sourceReceiveId: receivePartial.id,
    sourceReceiveNo: receivePartial.receiveNo,
    remarks: "Packed from JWR-1.",
    boxes: [
      {
        batchId: "c1000000-0000-4000-8000-000000000031",
        boxNo: "BOX-501",
        gross: "11.500",
        cones: "6",
      },
    ],
  });

  const challanSale = buildChallan({
    id: "a2000000-0000-4000-8000-000000000001",
    challanNo: "DC1-1",
    challanType: "delivery",
    seriesCode: "DC1",
    date: isoDay(-3),
    partyId: "demo-owner",
    partyName: "Shah Textiles",
    orderId: orderSeeds[1]?.id ?? null,
    orderNo: "ORD-2",
    rows: [boxRow(packingSale, "c1000000-0000-4000-8000-000000000011")],
  });
  const challanReturn = buildChallan({
    id: "a2000000-0000-4000-8000-000000000002",
    challanNo: "RT1-1",
    challanType: "return",
    seriesCode: "RT1",
    date: isoDay(-2),
    partyId: "demo-worker",
    partyName: "Surat Dye Works",
    remarks: "Returned packed carton.",
    rows: [
      importRow("f2000000-0000-4000-8000-000000000011", {
        boxNo: "BOX-401",
        lotNo: "KS-JW-300",
        denier: "300/96",
        colorId: null,
        colorLabel: "",
        cones: 15,
        grossKg: 13,
        lessKg: 0.4,
      }),
    ],
  });
  const challanCustom = buildChallan({
    id: "a2000000-0000-4000-8000-000000000003",
    challanNo: "CH1-1",
    challanType: "custom",
    seriesCode: "CH1",
    customHeading: "Job work finish",
    date: isoDay(-1),
    partyId: "demo-owner",
    partyName: "Shah Textiles",
    orderId: orderSeeds[0]?.id ?? null,
    orderNo: "ORD-1",
    rows: [
      importRow("f2000000-0000-4000-8000-000000000012", {
        boxNo: "BOX-402",
        lotNo: "KS-JW-300",
        denier: "300/96",
        colorId: null,
        colorLabel: "",
        cones: 14,
        grossKg: 12.5,
        lessKg: 0.4,
      }),
    ],
  });
  const challanToday = buildChallan({
    id: "a2000000-0000-4000-8000-000000000004",
    challanNo: "DC1-2",
    challanType: "delivery",
    seriesCode: "DC1",
    date: isoDay(0),
    partyId: "demo-owner",
    partyName: "Shah Textiles",
    orderId: orderSeeds[1]?.id ?? null,
    orderNo: "ORD-2",
    rows: [boxRow(packingSale, "c1000000-0000-4000-8000-000000000012")],
  });

  const operationSeeds: DemoOperationSeed[] = [
    { kind: "packing", record: packingJw },
    { kind: "packing", record: packingSale },
    { kind: "packing", record: packingInHouse },
    { kind: "job_work_send", record: sendOverdue },
    { kind: "job_work_send", record: sendPartial },
    { kind: "job_work_send", record: sendInHouse },
    { kind: "job_work_receive", record: receivePartial },
    { kind: "job_work_receive", record: receivePacked },
    { kind: "packing", record: packingReceived },
    { kind: "challan", record: challanSale },
    { kind: "challan", record: challanReturn },
    { kind: "challan", record: challanCustom },
    { kind: "challan", record: challanToday },
  ];

  return {
    user,
    primaryTelegramOwnerId,
    workRoles,
    staff,
    loginCodes,
    telegramAdmins,
    managementEvents,
    companies,
    parties,
    qualities,
    devices,
    masters,
    orderSeeds,
    operationSeeds,
  };
}
