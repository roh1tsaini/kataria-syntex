import type { Device } from "@kataria-syntex/app-core";
import type { AuthUser } from "@kataria-syntex/shared/auth-core";
import {
  masterInputSchema,
  newMaster,
  type MasterInput,
  type MasterRecord,
} from "@kataria-syntex/shared/masters";
import type { Company, Party, Quality } from "@kataria-syntex/shared";
import type {
  ChallanRecord,
  JobWorkReceiveRecord,
  JobWorkSendRecord,
  TareItemSnapshot,
} from "@kataria-syntex/shared/challan";
import {
  boxWeights,
  challanRowWeights,
  roundKg3,
} from "@kataria-syntex/shared/challan-core";
import { financialYearLabel } from "@kataria-syntex/shared/print-format";
import type { OrderInput } from "@kataria-syntex/shared/orders";
import type { ColorRecipeRecord } from "@kataria-syntex/shared/color-recipes";

export const DEMO_LOGIN = {
  id: "demo-login-request",
  code: "KSYN-DEMK-2226-ABCD",
  deviceLabel: "Demo computer",
  claimSecret: "demo-claim-secret-0123456789abcdefghij01234",
  ticket: "demo-qr-ticket",
};

/**
 * The one 8-digit code every Dev mode code prompt accepts, for sign-in claims
 * and owner step-up proofs alike. Dev mode holds a single local account, so
 * one well-known code keeps each flow drivable without any delivery channel.
 */
export const DEMO_CODE = "12345678";

/** The local session token every Dev mode sign-in answer carries. */
export const DEMO_TOKEN = "demo-session-token-0123456789abcdefghij0123";

/** A seeded order; its fixed id lets job work and challans link to it. */
type DemoOrderSeed = OrderInput & { id: string; companyId: string };

/** A seeded operation record loaded into the demo registers on startup. */
type DemoOperationSeed =
  | { kind: "challan"; record: ChallanRecord }
  | { kind: "job_work_send"; record: JobWorkSendRecord }
  | { kind: "job_work_receive"; record: JobWorkReceiveRecord };

export function createDemoRecords({ seed = true }: { seed?: boolean } = {}) {
  const now = Date.now();
  const day = 86_400_000;
  const ago = (days: number) => new Date(now - days * day).toISOString();
  if (!seed) {
    const user: AuthUser = {
      id: "dev-user",
      name: "Dev mode",
      email: "dev@local.test",
      phone: "+910000000000",
      status: "active",
      authVersion: 1,
      createdAt: ago(30),
    };
    const devices: Device[] = [
      {
        id: "dev-browser",
        label: "This browser",
        platform: "web",
        userAgent: "Local dev mode browser",
        lastSeenAt: ago(0),
        isCurrent: true,
      },
    ];
    return {
      user,
      companies: [] as Company[],
      parties: [] as Party[],
      qualities: [] as Quality[],
      devices,
      masters: [] as MasterRecord[],
      demoColorRecipes: [] as ColorRecipeRecord[],
      orderSeeds: [] as DemoOrderSeed[],
      operationSeeds: [] as DemoOperationSeed[],
    };
  }
  const user: AuthUser = {
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    name: "Demo user",
    email: "demo@example.test",
    phone: "+919987654321",
    status: "active",
    authVersion: 1,
    createdAt: ago(30),
  };
  const companies: Company[] = [
    { id: "demo-company", name: "Kataria Syntex" },
    { id: "demo-company-2", name: "Second demo company" },
  ];
  const parties: Party[] = [
    { id: "demo-supplier-1", name: "Shreeji Yarns" },
    { id: "demo-supplier-2", name: "Arihant Textiles" },
    { id: "demo-supplier-3", name: "Mahavir Polyester and Yarn Trading" },
    { id: "demo-owner", name: "Shah Textiles" },
    { id: "demo-worker", name: "Surat Dye Works" },
    { id: "demo-quiet-buyer", name: "Om Lace Works" },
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
      userAgent: "Windows 11 · threads. desktop app",
      lastSeenAt: ago(0.08),
      isCurrent: false,
    },
    {
      id: "demo-phone",
      label: "Android phone",
      platform: "android",
      userAgent: "Android · threads. app",
      lastSeenAt: ago(1),
      isCurrent: false,
    },
  ];
  // Invented sample values in the trade's shapes; never copied from real records.
  const seedMaster = (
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
      address:
        "Shah Textiles\nRing Road, Near Textile Market\nSurat, Gujarat 395002",
      gstin: "24ABCDE1234F1Z5",
      mobile: "+919876543220",
      city: "Surat",
      state: "Gujarat",
      locations: [
        {
          id: "demo-owner-location-1",
          address:
            "Shah Textiles Godown\nPlot 12, GIDC Industrial Estate\nSurat, Gujarat 395002",
        },
        {
          id: "demo-owner-location-2",
          address:
            "Shah Textiles Warehouse\nNear Diamond Market\nVarachha, Surat, Gujarat 395006",
        },
      ],
    },
    "demo-worker": {
      address:
        "Surat Dye Works\nPlot 44, GIDC Industrial Area\nSurat, Gujarat 395003",
      gstin: "24FGHIJ5678K2Z6",
      mobile: "+919876543221",
      city: "Surat",
      state: "Gujarat",
      locations: [
        {
          id: "demo-worker-location-1",
          address:
            "Surat Dye Works Unit 1\nPlot 44, GIDC Industrial Area\nSurat, Gujarat 395003",
        },
        {
          id: "demo-worker-location-2",
          address:
            "Surat Dye Works Unit 2\nNear Sachin GIDC\nSurat, Gujarat 394230",
        },
      ],
    },
    "demo-quiet-buyer": {
      address:
        "Om Lace Works\nNear Powerloom Society\nBhiwandi, Maharashtra 421302",
      city: "Bhiwandi",
      state: "Maharashtra",
    },
  };
  const masters: MasterRecord[] = [
    ...companies.map((row) =>
      seedMaster(row.id, { kind: "company", name: row.name }),
    ),
    ...parties.map((row) =>
      seedMaster(row.id, {
        kind: "party",
        name: row.name,
        ...partyDetails[row.id],
        jobWorker: row.id === "demo-worker" ? { alertDays: 3 } : null,
      }),
    ),
    ...qualities.map((row) =>
      seedMaster(row.id, { kind: "quality", name: row.name }),
    ),
    seedMaster("demo-quality-4", { kind: "quality", name: "300 LICHI" }),
    seedMaster("demo-quality-5", { kind: "quality", name: "255 NEPS" }),
    seedMaster("demo-quality-6", { kind: "quality", name: "2/40 SPUN" }),
    seedMaster("demo-quality-7", { kind: "quality", name: "40/1 SPUN" }),
    seedMaster("demo-color", { kind: "color", name: "Maroon" }),
    seedMaster("demo-color-sky", { kind: "color", name: "SKY" }),
    seedMaster("demo-color-coffee", { kind: "color", name: "COFFEE" }),
    seedMaster("demo-color-mehndi", { kind: "color", name: "MEHNDI" }),
    seedMaster("demo-color-red", { kind: "color", name: "RED" }),
    seedMaster("demo-color-offwhite", { kind: "color", name: "OFF WHITE" }),
    seedMaster("demo-tube", {
      kind: "tare_item",
      name: "Paper tube",
      weightKg: 0.025,
      appliesTo: "cone",
    }),
    seedMaster("demo-pvc-tube", {
      kind: "tare_item",
      name: "PVC tube",
      weightKg: 0.042,
      appliesTo: "cone",
    }),
    seedMaster("demo-carton", {
      kind: "tare_item",
      name: "Carton",
      weightKg: 1.86,
      appliesTo: "row",
    }),
    seedMaster("demo-blank-tube", {
      kind: "tare_item",
      name: "Blank tube",
      weightKg: null,
      appliesTo: "cone",
    }),
  ];
  // Seeded recipes point at real deniers and color masters above.
  const demoColorRecipes: ColorRecipeRecord[] = [
    {
      id: "demo-recipe-1",
      qualityId: "demo-quality-1",
      denier: "150/48",
      colorId: "demo-color",
      colorName: "Maroon",
      note: "Standard deep maroon recipe.",
      swatchHex: "#7a1e2e",
      createdAt: ago(10),
      updatedAt: ago(10),
    },
    {
      id: "demo-recipe-2",
      qualityId: "demo-quality-3",
      denier: "300/96",
      colorId: "demo-color-sky",
      colorName: "SKY",
      note: "Light sky shade for the usual dye cycle.",
      swatchHex: "#2f89c5",
      createdAt: ago(8),
      updatedAt: ago(5),
    },
    {
      id: "demo-recipe-3",
      qualityId: "demo-quality-2",
      denier: "75/36",
      colorId: "demo-color-offwhite",
      colorName: "OFF WHITE",
      note: "Keep the base clean and free of shade carry-over.",
      swatchHex: "#f4f1e6",
      createdAt: ago(3),
      updatedAt: ago(3),
    },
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
          jobWorkerId: "demo-worker",
          targetKg: 100,
          targetCones: null,
          notes: null,
        },
        {
          denier: "75/36",
          colorId: null,
          jobWorkerId: null,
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
          jobWorkerId: "demo-worker",
          targetKg: 100,
          targetCones: null,
          notes: null,
        },
        {
          denier: "75/36",
          colorId: null,
          jobWorkerId: null,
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
          jobWorkerId: null,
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
          jobWorkerId: null,
          targetKg: 100,
          targetCones: null,
          notes: null,
        },
      ],
    },
  ];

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
  const looseRow = (input: {
    key: string;
    lotNo: string;
    denier: string;
    colorId: string | null;
    colorLabel: string;
    cones: string;
    grossKg: string;
    lessKg: string;
    baseTareKg?: string;
  }) => ({
    ...input,
    boxNo: "",
    bags: "1",
  });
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
    deliveryLocationId?: string | null;
    deliveryLocationLabel?: string;
    remarks?: string;
    closedManually?: boolean;
    rows: Array<LooseRow>;
  }): JobWorkSendRecord => {
    const weights = input.rows.map((row) => challanRowWeights(row));
    return {
      companyId: "demo-company",
      date: input.date,
      dueDate: input.dueDate ?? null,
      jobWorkerId: input.jobWorkerId,
      jobWorkerName: input.jobWorkerName,
      orderId: input.orderId ?? null,
      orderNo: input.orderNo ?? "",
      deliveryLocationId: input.deliveryLocationId ?? null,
      deliveryLocationLabel: input.deliveryLocationLabel ?? "",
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
    key: string;
    boxNo: string;
    lotNo: string;
    denier: string;
    colorId: string | null;
    colorLabel: string;
    cones: string;
    grossKg: string;
    baseTareKg?: string;
    lessKg?: string | null;
    isReject?: boolean;
    rejectNote?: string;
    bags?: string;
  }) => ({
    key: input.key,
    boxNo: input.boxNo,
    lotNo: input.lotNo,
    denier: input.denier,
    colorId: input.colorId,
    colorLabel: input.colorLabel,
    bags: input.bags ?? "1",
    cones: input.cones,
    grossKg: input.grossKg,
    baseTareKg: input.baseTareKg ?? "",
    lessKg: input.lessKg ?? null,
    isReject: input.isReject ?? false,
    rejectNote: input.rejectNote ?? "",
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
    deliveryLocationId?: string | null;
    deliveryLocationLabel?: string;
    sendLinks?: Array<{ sendId: string; sendNo: string }>;
    closeLinkedSends?: boolean;
    tareItems?: TareItemSnapshot[];
    remarks?: string;
    rows: ReceiveRow[];
  }): JobWorkReceiveRecord => {
    const tareItems = input.tareItems ?? [];
    const weights = input.rows.map((row) => boxWeights(row, tareItems));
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
      deliveryLocationId: input.deliveryLocationId ?? null,
      deliveryLocationLabel: input.deliveryLocationLabel ?? "",
      sendLinks: input.sendLinks ?? [],
      closeLinkedSends: input.closeLinkedSends ?? false,
      tareItems,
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
    tareItems?: TareItemSnapshot[];
    rows: Array<LooseRow>;
  }): ChallanRecord => {
    const tareItems = input.tareItems ?? [];
    const rows = input.rows.map((row) => ({
      ...row,
      baseTareKg:
        "baseTareKg" in row && typeof row.baseTareKg === "string"
          ? row.baseTareKg
          : "",
    }));
    const weights = rows.map((row) => challanRowWeights(row, tareItems));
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
      tareItems,
      remarks: input.remarks ?? "",
      rows,
      id: input.id,
      revision: 1,
      updatedAt: at(input.date),
      challanNo: input.challanNo,
      financialYear: financialYearLabel(input.date),
      reason: "",
      totalRows: rows.length,
      totalBags: rows.reduce((sum, row) => sum + Number(row.bags), 0),
      ...totals(weights, rows),
    };
  };

  const sendOverdue = buildSend({
    id: "d1000000-0000-4000-8000-000000000001",
    sendNo: "JW1-1",
    date: isoDay(-20),
    dueDate: isoDay(-6),
    jobWorkerId: "demo-worker",
    jobWorkerName: "Surat Dye Works",
    orderId: orderSeeds[0]?.id ?? null,
    orderNo: "ORD-1",
    deliveryLocationId: "demo-worker-location-1",
    deliveryLocationLabel:
      "Surat Dye Works Unit 1\nPlot 44, GIDC Industrial Area\nSurat, Gujarat 395003",
    remarks: "Dark shade dyeing, urgent.",
    rows: [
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
      looseRow({
        key: "d1000000-0000-4000-8000-000000000105",
        lotNo: "KS-JW-150",
        denier: "150/48",
        colorId: "demo-color",
        colorLabel: "Maroon 8016",
        cones: "10",
        grossKg: "10",
        lessKg: "0.25",
      }),
    ],
  });
  const sendFinished = buildSend({
    id: "d1000000-0000-4000-8000-000000000003",
    sendNo: "JW1-3",
    date: isoDay(-5),
    dueDate: null,
    jobWorkerId: "demo-worker",
    jobWorkerName: "Surat Dye Works",
    orderId: orderSeeds[1]?.id ?? null,
    orderNo: "ORD-2",
    closedManually: true,
    rows: [
      looseRow({
        key: "d1000000-0000-4000-8000-000000000103",
        lotNo: "KS-JW-300",
        denier: "300/96",
        colorId: null,
        colorLabel: "",
        cones: "15",
        grossKg: "15",
        lessKg: "0.4",
      }),
      looseRow({
        key: "d1000000-0000-4000-8000-000000000104",
        lotNo: "KS-JW-300",
        denier: "300/96",
        colorId: null,
        colorLabel: "",
        cones: "14",
        grossKg: "14.5",
        lessKg: "0.4",
      }),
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
        key: "f1000000-0000-4000-8000-000000000001",
        boxNo: "BOX-102",
        lotNo: "KS-JW-150",
        denier: "150/48",
        colorId: "demo-color",
        colorLabel: "Maroon 8016",
        cones: "6",
        grossKg: "10",
        lessKg: "0.4",
      }),
      receiveRow({
        key: "f1000000-0000-4000-8000-000000000002",
        boxNo: "BOX-102",
        lotNo: "KS-JW-150",
        denier: "150/48",
        colorId: "demo-color",
        colorLabel: "Maroon 8016",
        cones: "2",
        grossKg: "2",
        lessKg: "0.1",
        isReject: true,
        rejectNote: "Shade patch",
      }),
    ],
  });
  const receiveFinished = buildReceive({
    id: "e1000000-0000-4000-8000-000000000002",
    receiveNo: "JWR-2",
    date: isoDay(-2),
    jobWorkerId: "demo-worker",
    jobWorkerName: "Surat Dye Works",
    orderId: orderSeeds[1]?.id ?? null,
    orderNo: "ORD-2",
    sendLinks: [{ sendId: sendFinished.id, sendNo: sendFinished.sendNo }],
    closeLinkedSends: true,
    remarks: "Returned finished cartons.",
    rows: [
      receiveRow({
        key: "f2000000-0000-4000-8000-000000000011",
        boxNo: "BOX-401",
        lotNo: "KS-JW-300",
        denier: "300/96",
        colorId: null,
        colorLabel: "",
        cones: "15",
        grossKg: "13",
        lessKg: "0.4",
      }),
      receiveRow({
        key: "f2000000-0000-4000-8000-000000000012",
        boxNo: "BOX-402",
        lotNo: "KS-JW-300",
        denier: "300/96",
        colorId: null,
        colorLabel: "",
        cones: "14",
        grossKg: "12.5",
        lessKg: "0.4",
      }),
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
    rows: [
      looseRow({
        key: "a2000000-0000-4000-8000-000000000101",
        lotNo: "KS-SALE-75",
        denier: "75/36",
        colorId: "demo-color-sky",
        colorLabel: "SKY 60L",
        cones: "10",
        grossKg: "9.5",
        lessKg: "0.25",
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
    remarks: "Standalone gate pass.",
    rows: [
      looseRow({
        key: "a2000000-0000-4000-8000-000000000103",
        lotNo: "KS-JW-300",
        denier: "300/96",
        colorId: null,
        colorLabel: "",
        cones: "14",
        grossKg: "12.5",
        lessKg: "0.4",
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
    rows: [
      looseRow({
        key: "a2000000-0000-4000-8000-000000000102",
        lotNo: "KS-SALE-75",
        denier: "75/36",
        colorId: "demo-color-sky",
        colorLabel: "SKY 60L",
        cones: "10",
        grossKg: "10",
        lessKg: "0.25",
      }),
    ],
  });

  const operationSeeds: DemoOperationSeed[] = [
    { kind: "job_work_send", record: sendOverdue },
    { kind: "job_work_send", record: sendPartial },
    { kind: "job_work_send", record: sendFinished },
    { kind: "job_work_receive", record: receivePartial },
    { kind: "job_work_receive", record: receiveFinished },
    { kind: "challan", record: challanSale },
    { kind: "challan", record: challanCustom },
    { kind: "challan", record: challanToday },
  ];

  return {
    user,
    companies,
    parties,
    qualities,
    devices,
    masters,
    demoColorRecipes,
    orderSeeds,
    operationSeeds,
  };
}
