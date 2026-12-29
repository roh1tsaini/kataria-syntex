/**
 * What is sent about sign-in, and the services that send it. A future SMS or
 * email service is its own file added to SERVICES; Telegram stays untouched.
 */
import type { UserRole } from "@kataria-syntex/shared/access";
import type { Env } from "../../env";
import { deliverByTelegram } from "./telegram";

export type NoticePerson = Readonly<{
  id: string;
  name: string;
  role: UserRole;
  phone: string | null;
}>;

export type Notice = Readonly<
  | {
      kind: "sign-in-code";
      person: NoticePerson;
      code: string;
      expiresAt: string;
      deviceLabel: string;
    }
  | {
      kind: "created-code";
      person: NoticePerson;
      code: string;
      expiresAt: string;
      createdBy: string;
    }
  | {
      kind: "setup-code";
      person: NoticePerson;
      code: string;
      expiresAt: string;
    }
  | {
      kind: "new-device";
      person: NoticePerson;
      deviceLabel: string;
      method: "code" | "QR";
    }
  | { kind: "code-limit"; person: NoticePerson }
>;

type Service = (env: Env, notice: Notice) => Promise<boolean>;

const SERVICES: readonly Service[] = [deliverByTelegram];

/**
 * Never throws: a delivery failure must not break sign-in or a user change.
 * True when a service delivered.
 */
export async function deliver(env: Env, notice: Notice): Promise<boolean> {
  const results = await Promise.allSettled(
    SERVICES.map((service) => service(env, notice)),
  );
  return results.some(
    (result) => result.status === "fulfilled" && result.value,
  );
}
