import type { DevChallanType } from "../../scripts/dev-mode/challan-types.ts";
import type { Device } from "@kataria-syntex/app-core";
import { NO_ACCESS } from "@kataria-syntex/shared/access";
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
  TareItemSnapshot,
} from "@kataria-syntex/shared/challan";
import {
  challanRowWeights,
  roundKg,
} from "@kataria-syntex/shared/challan-core";
import { financialYearLabel } from "@kataria-syntex/shared/print-format";
import type { OrderInput } from "@kataria-syntex/shared/orders";
import type {
  DevOperationSeed,
  DevOrderSeed,
  DevRecords,
} from "../../scripts/dev-mode/records";
import type { ColorRecipeRecord } from "@kataria-syntex/shared/color-recipes";

export function createSampleRecords(): DevRecords {
  const now = Date.now();
  const day = 86_400_000;
  const ago = (days: number) => new Date(now - days * day).toISOString();
  const user: AuthUser = {
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    name: "Test user",
    email: "test@example.test",
    phone: "+919987654321",
    role: "developer",
    access: NO_ACCESS,
    status: "active",
    authVersion: 1,
    createdAt: ago(30),
  };
  const companies: Company[] = [
    { id: "test-company", name: "Kataria Syntex" },
    { id: "test-company-2", name: "Second test company" },
  ];
  const parties: Party[] = [
    { id: "test-supplier-1", name: "Shreeji Yarns" },
    { id: "test-supplier-2", name: "Arihant Textiles" },
    { id: "test-supplier-3", name: "Mahavir Polyester and Yarn Trading" },
    { id: "test-owner", name: "Shah Textiles" },
    { id: "test-worker", name: "Surat Dye Works" },
    { id: "test-in-house", name: "In-House" },
    { id: "test-quiet-buyer", name: "Om Lace Works" },
  ];
  const qualities: Quality[] = [
    { id: "test-quality-1", name: "150/48" },
    { id: "test-quality-2", name: "75/36" },
    { id: "test-quality-3", name: "300/96" },
  ];
  const devices: Device[] = [
    {
      id: "test-browser",
      label: "This browser",
      platform: "web",
      userAgent: "Local UI test browser",
      lastSeenAt: ago(0),
      isCurrent: true,
    },
    {
      id: "test-desktop",
      label: "Factory computer",
      platform: "desktop",
      userAgent: "Windows 11 · threads. desktop app",
      lastSeenAt: ago(0.08),
      isCurrent: false,
    },
    {
      id: "test-phone",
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
    "test-owner": {
      gstin: "24ABCDE1234F1Z5",
      mobile: "+919876543220",
      locations: [
        {
          id: "test-owner-location-1",
          address:
            "Shah Textiles Godown\nPlot 12, GIDC Industrial Estate\nSurat, Gujarat 395002",
        },
        {
          id: "test-owner-location-2",
          address:
            "Shah Textiles Warehouse\nNear Diamond Market\nVarachha, Surat, Gujarat 395006",
        },
      ],
    },
    "test-worker": {
      gstin: "24FGHIJ5678K2Z6",
      mobile: "+919876543221",
      locations: [
        {
          id: "test-worker-location-1",
          address:
            "Surat Dye Works Unit 1\nPlot 44, GIDC Industrial Area\nSurat, Gujarat 395003",
        },
        {
          id: "test-worker-location-2",
          address:
            "Surat Dye Works Unit 2\nNear Sachin GIDC\nSurat, Gujarat 394230",
        },
      ],
    },
    "test-quiet-buyer": {
      locations: [
        {
          id: "test-quiet-buyer-location-1",
          address:
            "Om Lace Works\nNear Powerloom Society\nBhiwandi, Maharashtra 421302",
        },
      ],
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
      }),
    ),
    ...qualities.map((row) =>
      seedMaster(row.id, { kind: "quality", name: row.name }),
    ),
    seedMaster("test-quality-4", { kind: "quality", name: "300 LICHI" }),
    seedMaster("test-quality-5", { kind: "quality", name: "255 NEPS" }),
    seedMaster("test-quality-6", { kind: "quality", name: "2/40 SPUN" }),
    seedMaster("test-quality-7", { kind: "quality", name: "40/1 SPUN" }),
    seedMaster("test-color", { kind: "color", name: "Maroon" }),
    seedMaster("test-color-sky", { kind: "color", name: "SKY" }),
    seedMaster("test-color-coffee", { kind: "color", name: "COFFEE" }),
    seedMaster("test-color-mehndi", { kind: "color", name: "MEHNDI" }),
    seedMaster("test-color-red", { kind: "color", name: "RED" }),
    seedMaster("test-color-offwhite", { kind: "color", name: "OFF WHITE" }),
    seedMaster("test-tube", {
      kind: "tare_item",
      name: "Paper tube",
      weightKg: 0.025,
      appliesTo: "cone",
    }),
    seedMaster("test-pvc-tube", {
      kind: "tare_item",
      name: "PVC tube",
      weightKg: 0.042,
      appliesTo: "cone",
    }),
    seedMaster("test-carton", {
      kind: "tare_item",
      name: "Carton",
      weightKg: 1.86,
      appliesTo: "row",
    }),
    seedMaster("test-blank-tube", {
      kind: "tare_item",
      name: "Blank tube",
      weightKg: null,
      appliesTo: "cone",
    }),
  ];
  // Seeded recipes point at real deniers and color masters above.
  const devColorRecipes: ColorRecipeRecord[] = [
    {
      id: "test-recipe-1",
      qualityId: "test-quality-1",
      denier: "150/48",
      colorId: "test-color",
      colorName: "Maroon",
      note: "Standard deep maroon recipe.",
      swatchHex: "#7a1e2e",
      createdAt: ago(10),
      updatedAt: ago(10),
    },
    {
      id: "test-recipe-2",
      qualityId: "test-quality-3",
      denier: "300/96",
      colorId: "test-color-sky",
      colorName: "SKY",
      note: "Light sky shade for the usual dye cycle.",
      swatchHex: "#2f89c5",
      createdAt: ago(8),
      updatedAt: ago(5),
    },
    {
      id: "test-recipe-3",
      qualityId: "test-quality-2",
      denier: "75/36",
      colorId: "test-color-offwhite",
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

  const orderSeeds: DevOrderSeed[] = [
    {
      id: "0a000000-0000-4000-8000-000000000001",
      companyId: "test-company",
      partyId: "test-owner",
      date: isoDay(-12),
      dueDate: isoDay(7),
      deliveryLocationId: "test-owner-location-1",
      notes: null,
      lines: [
        {
          denier: "150/48",
          colorId: "test-color",
          jobWorkerId: "test-worker",
          targetKg: 100,
          targetCones: null,
        },
        {
          denier: "75/36",
          colorId: null,
          jobWorkerId: null,
          targetKg: 200,
          targetCones: null,
        },
      ],
    },
    {
      id: "0a000000-0000-4000-8000-000000000002",
      companyId: "test-company",
      partyId: "test-owner",
      date: isoDay(-11),
      dueDate: null,
      deliveryLocationId: null,
      notes: null,
      lines: [
        {
          denier: "150/48",
          colorId: "test-color",
          jobWorkerId: "test-worker",
          targetKg: 100,
          targetCones: null,
        },
        {
          denier: "75/36",
          colorId: null,
          jobWorkerId: null,
          targetKg: 200,
          targetCones: null,
        },
      ],
    },
    {
      id: "0a000000-0000-4000-8000-000000000003",
      companyId: "test-company",
      partyId: "test-owner",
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
        },
      ],
    },
    {
      id: "0a000000-0000-4000-8000-000000000004",
      companyId: "test-company",
      partyId: "test-owner",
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
    totalGrossKg: roundKg(rows.reduce((sum, row) => sum + row.grossKg, 0)),
    totalLessKg: roundKg(rows.reduce((sum, row) => sum + row.lessKg, 0)),
    totalNetKg: roundKg(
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
  const buildChallan = (input: {
    id: string;
    challanNo: string;
    challanType: ChallanRecord["challanType"];
    typeId: string;
    typeName?: string;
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
      orderId: input.challanType === "custom" ? null : (input.orderId ?? null),
      orderLineId: null,
      lotId: null,
    }));
    const weights = rows.map((row) => challanRowWeights(row, tareItems));
    return {
      companyId: "test-company",
      challanType: input.challanType,
      typeId: input.typeId,
      typeName: input.typeName ?? "Delivery Challan",
      date: input.date,
      partyId: input.partyId,
      partyName: input.partyName,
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
      finishLineIds: [],
      totalRows: rows.length,
      totalBags: rows.reduce((sum, row) => sum + Number(row.bags), 0),
      ...totals(weights, rows),
    };
  };

  const challanSale = buildChallan({
    id: "a2000000-0000-4000-8000-000000000001",
    challanNo: "DC1-1",
    challanType: "delivery",
    typeId: "dc1",
    date: isoDay(-3),
    partyId: "test-owner",
    partyName: "Shah Textiles",
    orderId: orderSeeds[1]?.id ?? null,
    orderNo: "ORD-2",
    rows: [
      looseRow({
        key: "a2000000-0000-4000-8000-000000000101",
        lotNo: "KS-SALE-75",
        denier: "75/36",
        colorId: "test-color-sky",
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
    typeId: "ch1",
    typeName: "Job work finish",
    date: isoDay(-1),
    partyId: "test-owner",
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
    typeId: "dc1",
    date: isoDay(0),
    partyId: "test-owner",
    partyName: "Shah Textiles",
    orderId: orderSeeds[1]?.id ?? null,
    orderNo: "ORD-2",
    rows: [
      looseRow({
        key: "a2000000-0000-4000-8000-000000000102",
        lotNo: "KS-SALE-75",
        denier: "75/36",
        colorId: "test-color-sky",
        colorLabel: "SKY 60L",
        cones: "10",
        grossKg: "10",
        lessKg: "0.25",
      }),
    ],
  });

  const operationSeeds: DevOperationSeed[] = [
    { kind: "challan", record: challanSale },
    { kind: "challan", record: challanCustom },
    { kind: "challan", record: challanToday },
  ];

  const challanType = (
    id: string,
    name: string,
    does: DevChallanType["challanType"],
  ): DevChallanType => ({
    id,
    companyId: "test-company",
    name,
    challanType: does,
    prefix: id.toUpperCase(),
    suffix: "",
    terms: "",
    resetOnFinancialYear: false,
  });
  const challanTypes = [
    challanType("dc1", "Delivery Challan", "delivery"),
    challanType("jw1", "Job Work Challan", "job_work"),
    challanType("ch1", "Custom challan", "custom"),
  ];

  return {
    user,
    companies,
    parties,
    qualities,
    devices,
    managedUsers: [],
    managedDevices: {},
    history: [],
    masters,
    devColorRecipes,
    orderSeeds,
    challanTypes,
    operationSeeds,
  };
}
