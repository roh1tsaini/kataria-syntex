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

/**
 * On the very first start the app does not know the person yet, and only the
 * loading frame is on screen. It draws the full page, because a button that
 * arrives later pushes everything under it down. Nothing in it can be pressed.
 */
export function useAccess(area: AccessArea) {
  return useAuth(
    useShallow(({ user, status }) => {
      const starting = user === null && status === "loading";
      return {
        view: starting || (user !== null && canView(user, area)),
        edit: starting || (user !== null && canEdit(user, area)),
        remove: starting || (user !== null && canDelete(user, area)),
      };
    }),
  );
}

/** The developer and admins: History, user management and firms. */
export function useIsManager(): boolean {
  return useAuth(({ user, status }) =>
    user === null ? status === "loading" : isManager(user),
  );
}
