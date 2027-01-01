import { NO_ACCESS } from "@kataria-syntex/shared/access";
import type { Actor } from "../auth/session";

export function fixtureAuth(userId: string): Actor {
  return {
    userId,
    deviceId: "test-device",
    sessionId: "test-session",
    authVersion: 1,
    name: "Test user",
    role: "admin",
    access: NO_ACCESS,
  };
}

/** The one locking read that lets a business write through. */
export function writeAuthority(userId: string): {
  query: RegExp;
  row: Record<string, string | number | null>;
}[] {
  return [
    {
      query:
        /^select .* from `users` inner join `devices` .* inner join `sessions` .*for update$/,
      row: { id: userId },
    },
  ];
}
