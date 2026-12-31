import type { Device } from "@kataria-syntex/app-core";
import { NO_ACCESS } from "@kataria-syntex/shared/access";
import type { ManagedDevice, ManagedUser } from "@kataria-syntex/shared/users";
import type { DevHistoryEntry } from "./history.ts";
import type { AuthUser } from "@kataria-syntex/shared/auth-core";
import type { MasterRecord } from "@kataria-syntex/shared/masters";
import type { Company, Party, Quality } from "@kataria-syntex/shared";
import type { ChallanRecord } from "@kataria-syntex/shared/challan";
import type { OrderFields } from "@kataria-syntex/shared/orders";
import type { DevChallanType } from "./challan-types.ts";
import type { ColorRecipeRecord } from "@kataria-syntex/shared/color-recipes";

export const DEV_LOGIN = {
  id: "dev-login-request",
  code: "KSYN-DEMK-2226-ABCD",
  deviceLabel: "Dev computer",
  claimSecret: "dev-claim-secret-00123456789abcdefghij01234",
  ticket: "dev-qr-ticket",
};

/**
 * The one sign-in code every Dev mode code prompt accepts. Dev mode holds a
 * single local account, so one well-known code keeps sign-in drivable without
 * any delivery channel.
 */
export const DEV_CODE = "K7MP4XRT";

/** The local session token every Dev mode sign-in answer carries. */
export const DEV_TOKEN = "dev-session-token-00123456789abcdefghij0123";

/** An order loaded at startup; its fixed id lets job work and challans link to it. */
export type DevOrderSeed = OrderFields & {
  id: string;
  companyId: string;
  date: string;
  status?: "open" | "completed" | "cancelled";
  statusReason?: string | null;
};

/** A saved challan loaded into the registers at startup. */
export type DevOperationSeed = { kind: "challan"; record: ChallanRecord };

/** Everything Dev mode starts from. */
export type DevRecords = ReturnType<typeof createBlankRecords>;

/** A blank app: the developer account, one device and no records. */
export function createBlankRecords() {
  const ago = (days: number) =>
    new Date(Date.now() - days * 86_400_000).toISOString();
  const user: AuthUser = {
    id: "dev-user",
    name: "Dev mode",
    email: "dev@local.test",
    phone: "+919800000000",
    role: "developer",
    access: NO_ACCESS,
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
    managedUsers: [] as ManagedUser[],
    managedDevices: {} as Record<string, ManagedDevice[]>,
    history: [] as DevHistoryEntry[],
    masters: [] as MasterRecord[],
    devColorRecipes: [] as ColorRecipeRecord[],
    orderSeeds: [] as DevOrderSeed[],
    challanTypes: [] as DevChallanType[],
    operationSeeds: [] as DevOperationSeed[],
  };
}
