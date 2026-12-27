import type { Device } from "@kataria-syntex/app-core";
import type { AuthUser } from "@kataria-syntex/shared/auth-core";
import type { MasterRecord } from "@kataria-syntex/shared/masters";
import type { Company, Party, Quality } from "@kataria-syntex/shared";
import type { ChallanRecord } from "@kataria-syntex/shared/challan";
import type { OrderInput } from "@kataria-syntex/shared/orders";
import type { ColorRecipeRecord } from "@kataria-syntex/shared/color-recipes";

export const DEV_LOGIN = {
  id: "dev-login-request",
  code: "KSYN-DEMK-2226-ABCD",
  deviceLabel: "Dev computer",
  claimSecret: "dev-claim-secret-00123456789abcdefghij01234",
  ticket: "dev-qr-ticket",
};

/**
 * The one 8-digit code every Dev mode code prompt accepts, for sign-in claims
 * and owner step-up proofs alike. Dev mode holds a single local account, so
 * one well-known code keeps each flow drivable without any delivery channel.
 */
export const DEV_CODE = "12345678";

/** The local session token every Dev mode sign-in answer carries. */
export const DEV_TOKEN = "dev-session-token-00123456789abcdefghij0123";

/** An order loaded at startup; its fixed id lets job work and challans link to it. */
export type DevOrderSeed = OrderInput & { id: string; companyId: string };

/** A saved challan loaded into the registers at startup. */
export type DevOperationSeed = { kind: "challan"; record: ChallanRecord };

/** Everything Dev mode starts from. */
export type DevRecords = ReturnType<typeof createBlankRecords>;

/** A blank app: one local account, one device and no business records. */
export function createBlankRecords() {
  const ago = (days: number) =>
    new Date(Date.now() - days * 86_400_000).toISOString();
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
    devColorRecipes: [] as ColorRecipeRecord[],
    orderSeeds: [] as DevOrderSeed[],
    operationSeeds: [] as DevOperationSeed[],
  };
}
