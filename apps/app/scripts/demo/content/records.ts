import type { Device, useAuth } from "@kataria-syntex/app-core";
import {
  IN_HOUSE_PARTY_ID,
  newMaster,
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
    { id: IN_HOUSE_PARTY_ID, name: "in-house", tags: ["job worker"] },
    { id: "demo-worker", name: "Surat Dye Works", tags: ["job worker"] },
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
    const sender = index === 6 ? null : (parties[index % 3] ?? null);
    const company = companies[index === 8 ? 1 : 0];
    const quality = qualities[index % qualities.length];
    if (!company || !quality) throw new Error("Missing demo data");
    const partyOwned = index === 2 || index === 5;
    const date = ago(index).slice(0, 10);
    const snapshot = {
      date,
      supplierId: sender?.id ?? null,
      ownerId: partyOwned ? "demo-owner" : company.id,
      lotNo: index === 6 ? null : `KS-${1048 - index}`,
      netKg:
        [1248.5, 856, 2130.75, 640.25, 1520, 985.4, 418.125, 1750, 725, 360][
          index
        ] ?? 360,
      grossKg: null,
      tareKg: null,
      bags: null,
      cones: null,
      notes: index === 6 ? "Box label: printed reference 06-26" : null,
      denier: quality.name,
      challanNo: index === 6 ? null : `SY-${268 - index}`,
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
  const masters: MasterRecord[] = [
    ...companies.map((row) => ({ ...newMaster("company"), ...row })),
    ...parties.map((row) => ({
      ...newMaster("party"),
      ...row,
      jobWorker:
        row.id === IN_HOUSE_PARTY_ID || row.id === "demo-worker"
          ? {
              capacityCones: row.id === "demo-worker" ? 80 : null,
              alertDays: row.id === "demo-worker" ? 3 : null,
            }
          : null,
    })),
    ...qualities.map((row) => ({ ...newMaster("quality"), ...row })),
    {
      ...newMaster("color"),
      id: "demo-color",
      kind: "color",
      name: "Maroon",
      code: "8016",
      partyId: "demo-owner",
      notes: "Sample shade",
      isDark: true,
      recipes: [],
    },
    {
      kind: "tare_item",
      id: "demo-tube",
      name: "Paper tube",
      type: "tube",
      grams: 25,
      active: true,
    },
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
