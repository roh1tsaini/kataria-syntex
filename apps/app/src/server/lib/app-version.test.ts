import { expect, test } from "bun:test";
import { ACCESS_AREAS, NO_ACCESS } from "@kataria-syntex/shared/access";
import { compareSemver } from "@kataria-syntex/shared/semver";
import { toAuthUser } from "../auth/users";
import { MIN_APP_VERSION } from "./app-version";

/**
 * An app reads the signed-in profile strictly, so one from before a change to
 * its shape cannot sign in. When this fails, update the shape below, set
 * `since` to the version being released and raise `minAppVersion` in
 * package.json to it: older apps are then asked to update.
 */
const PROFILE = {
  since: "2.34",
  user: [
    "access",
    "authVersion",
    "createdAt",
    "email",
    "id",
    "name",
    "phone",
    "role",
    "status",
  ],
  access: [
    "challans",
    "color_recipes",
    "delete",
    "job_work",
    "masters",
    "orders",
  ],
};

test("a changed sign-in profile asks every older app to update", () => {
  const user = toAuthUser({
    id: "00000000-0000-4000-8000-000000000001",
    name: "Owner",
    phone: "+919876543210",
    email: null,
    role: "developer",
    access: "",
    status: "active",
    authVersion: 1,
    createdAt: "2026-11-05T12:00:00.000Z",
  });
  expect(Object.keys(user).sort()).toEqual(PROFILE.user);
  expect(Object.keys(NO_ACCESS).sort()).toEqual(PROFILE.access);
  expect([...ACCESS_AREAS, "delete"].sort()).toEqual(PROFILE.access);
  expect(compareSemver(MIN_APP_VERSION, PROFILE.since)).toBeGreaterThanOrEqual(
    0,
  );
});
