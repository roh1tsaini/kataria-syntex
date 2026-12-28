/** How user records read on screen, shared by the list and the detail page. */
import { fmtRelativeTime } from "@kataria-syntex/app-core/format-date";
import type { UserStatus } from "@kataria-syntex/shared/auth-core";
import type { ManagedUser } from "@kataria-syntex/shared/users";

export const USER_STATUS: Record<
  UserStatus,
  { label: string; badge: "success" | "destructive" | "warning" }
> = {
  active: { label: "Active", badge: "success" },
  disabled: { label: "Blocked", badge: "destructive" },
  pending: { label: "Not set up", badge: "warning" },
};

export function userContact(user: ManagedUser): string {
  return [user.phone, user.email].filter(Boolean).join(" · ");
}

export function lastSeenText(at: string | null): string {
  return at
    ? fmtRelativeTime(at, { freshLabel: "Active now" }).text
    : "Never signed in";
}
