/**
 * The one place screens ask what the signed-in person may do. Each selector
 * returns plain booleans, so a profile refresh that changes nothing about
 * access re-renders nothing.
 */
import { useShallow } from "zustand/react/shallow";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import {
  canDelete,
  canEdit,
  canView,
  isManager,
  type AccessArea,
} from "@kataria-syntex/shared/access";

export function useAccess(area: AccessArea) {
  return useAuth(
    useShallow(({ user }) => ({
      view: user !== null && canView(user, area),
      edit: user !== null && canEdit(user, area),
      remove: user !== null && canDelete(user, area),
    })),
  );
}

/** The developer and admins: History, user management and firms. */
export function useIsManager(): boolean {
  return useAuth(({ user }) => user !== null && isManager(user));
}
