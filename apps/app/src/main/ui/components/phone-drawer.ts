import { Drawer } from "@base-ui/react/drawer";

/**
 * Base UI registers these on the first drawer that opens, and a registration
 * makes the browser style the whole page again, in the middle of that tap. The
 * drawer's code arrives before the shell is drawn, so registering here costs
 * nothing and leaves the library nothing to do. Same names and values as its
 * DrawerPopup.mjs; a name it no longer uses is only a property nobody reads.
 */
const DRAWER_PROPERTIES = [
  ["--drawer-swipe-movement-x", "<length>", "0px"],
  ["--drawer-swipe-movement-y", "<length>", "0px"],
  ["--drawer-snap-point-offset", "<length>", "0px"],
  ["--drawer-swipe-progress", "<number>", "0"],
  ["--drawer-swipe-strength", "<number>", "1"],
] as const;

for (const [name, syntax, initialValue] of DRAWER_PROPERTIES) {
  try {
    CSS.registerProperty({ name, syntax, inherits: false, initialValue });
  } catch {
    // Already registered, or an engine without it: the library copes alone.
  }
}

export { Drawer };
export type DrawerModule = { Drawer: typeof Drawer };
