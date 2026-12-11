import type { Page } from "@playwright/test";

/** One staff work role, as the app reads it from the signed-in user. */
export type StaffWorkRole = {
  id: string;
  name: string;
  permissions: string[];
};

/**
 * Answers /api/auth/me as a staff worker holding `workRole`, so a test can
 * check what that role reaches. `user` is the demo user the API returns.
 */
export async function signInAsStaff(
  page: Page,
  user: Record<string, unknown>,
  workRole: StaffWorkRole,
) {
  await page.route("**/api/auth/me", (route) =>
    route.fulfill({
      json: {
        user: {
          ...user,
          role: "staff",
          workRole: { ...workRole, allWorkPermissions: false, version: 1 },
        },
      },
    }),
  );
}
