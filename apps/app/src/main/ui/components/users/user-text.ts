/** How user records read on screen, shared by the list and the detail page. */
import { fmtRelativeTime } from "@kataria-syntex/app-core/format-date";
import type { UserStatus } from "@kataria-syntex/shared/auth-core";
import { formatPhone } from "@kataria-syntex/shared/phone";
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
  return [user.phone ? formatPhone(user.phone) : "", user.email]
    .filter(Boolean)
    .join(" · ");
}

export function lastSeenText(at: string | null): string {
  return at
    ? fmtRelativeTime(at, { freshLabel: "Active now" }).text
    : "Never signed in";
}

/** The fields a refused save points at, in words. */
export function userFieldErrors(
  issues: { path: PropertyKey[]; message: string }[],
) {
  const errors: Partial<Record<"name" | "phone" | "email", string>> = {};
  for (const issue of issues) {
    const field = issue.path[0];
    if (field === "name") errors.name = "Enter a name.";
    else if (field === "email") errors.email = "Enter a valid email address.";
    else if (issue.message === "phone_or_email_required")
      errors.phone = "Give a phone number, an email or both.";
  }
  return errors;
}
