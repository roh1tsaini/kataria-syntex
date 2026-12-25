import type { DrawerModule } from "@/ui/components/phone-drawer";

let loaded: DrawerModule | null = null;
let pending: Promise<DrawerModule> | null = null;

/** The phone drawer module once loaded; null on wide layouts and before load. */
export function loadedDrawerModule(): DrawerModule | null {
  return loaded;
}

/** Loads the phone drawer chunk once, retrying after a failed load. */
export function loadDrawerModule(): Promise<DrawerModule> {
  if (loaded) return Promise.resolve(loaded);
  pending ??= import("@/ui/components/phone-drawer").then(
    (module) => {
      loaded = module;
      return module;
    },
    (error: unknown) => {
      pending = null;
      throw error;
    },
  );
  return pending;
}
