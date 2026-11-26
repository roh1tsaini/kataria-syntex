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
  Company,
  HistoryVersion,
  Party,
  Quality,
  RawEntry,
  StaffAccount,
  ManagementEvent,
  TelegramAdministrator,
  WorkRole,
} from "@kataria-syntex/shared";
import { WORK_ROLE_PERMISSION_CATALOG } from "@kataria-syntex/shared";

export type DemoEntry = RawEntry & {
  companyId: string;
  deletedAt: string | null;
  versions: HistoryVersion[];
};

export const DEMO_LOGIN = {
  id: "demo-login-request",
  code: "KSYN-DEMK-2226-ABCD",
  deviceLabel: "Demo computer",
};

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
    { id: "demo-transport", name: "Shivam Roadlines", tags: ["transporter"] },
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
      userAgent: "Windows 11 · Kataria Syntex desktop app",
      lastSeenAt: ago(0.08),
      isCurrent: false,
    },
    {
      id: "demo-phone",
      label: "Android phone",
      platform: "android",
      userAgent: "Android · Kataria Syntex app",
      lastSeenAt: ago(1),
      isCurrent: false,
    },
  ];
  const entries: DemoEntry[] = Array.from({ length: 10 }, (_, index) => {
    const opening = index === 7;
    const sender = index === 6 || opening ? null : (parties[index % 3] ?? null);
    const company = companies[index === 8 ? 1 : 0];
    const quality = qualities[index % qualities.length];
    if (!company || !quality) throw new Error("Missing demo data");
    const partyOwned = index === 2 || index === 5;
    const date = ago(index).slice(0, 10);
    const snapshot = {
      date,
      entryKind: opening ? ("opening_stock" as const) : ("receipt" as const),
      supplierId: sender?.id ?? null,
      ownerId: partyOwned ? "demo-owner" : company.id,
      lotNo: index === 6 ? null : `KS-${1048 - index}`,
      netKg:
        [1248.5, 856, 2130.75, 640.25, 1520, 985.4, 418.125, 1750, 725, 360][
          index
        ] ?? 360,
      grossKg: null,
      tareKg: null,
      bags: index === 1 ? 20 : null,
      eachBagKg: index === 1 ? 42.8 : null,
      cones: index === 3 ? 240 : null,
      boxes: index === 3 ? 12 : null,
      notes:
        index === 6
          ? "Box label: printed reference 06-26"
          : opening
            ? "Opening balance on 1 April"
            : null,
      denier: quality.name,
      doNo: index === 1 ? "DO-412" : null,
      challanNo: index === 6 || opening ? null : `SY-${268 - index}`,
      invoiceNo: index === 1 ? "INV-2026-118" : index === 3 ? "MIL-889" : null,
      creditNoteWithStock: index === 4,
    };
    const initialSnapshot = {
      ...snapshot,
      netKg: index === 0 ? 1240 : snapshot.netKg,
    };
    const versions: HistoryVersion[] = [
      {
        version: 1,
        kind: "create",
        byName: user.name,
        at: ago(index),
        data: initialSnapshot,
        before: null,
      },
    ];
    if (index === 0) {
      versions.unshift({
        version: 2,
        kind: "edit",
        byName: user.name,
        at: new Date(now + 1000).toISOString(),
        data: snapshot,
        before: initialSnapshot,
      });
    }
    return {
      ...snapshot,
      id: `demo-entry-${index + 1}`,
      companyId: company.id,
      supplierName: sender?.name ?? null,
      ownerName: partyOwned ? "Shah Textiles" : company.name,
      ownerType: partyOwned ? "party" : "company",
      createdAt: ago(index),
      deletedAt: index === 9 ? ago(1) : null,
      versions,
    };
  });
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
    "demo-transport": {
      city: "Surat",
      state: "Gujarat",
      bookingStation: "Surat",
      godownAddress: "Plot 14, Transport Nagar, Surat",
      distanceKm: 310,
    },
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
  return {
    user,
    primaryTelegramOwnerId,
    workRoles,
    staff,
    telegramAdmins,
    managementEvents,
    companies,
    parties,
    qualities,
    devices,
    entries,
    masters,
  };
}
