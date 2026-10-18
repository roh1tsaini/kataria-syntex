import {
  Home,
  MonitorSmartphone,
  PackageOpen,
  Settings,
  Trash2,
  type LucideIcon,
} from "lucide-react";

type NavItem = {
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
  /** Opens as an overlay over the current screen instead of replacing it
   *  (modal route, App.tsx): the row pushes `to` with the current location as
   *  the background, and closing returns here. */
  modal?: boolean;
};
export type NavSection = { title: string; items: NavItem[] };

export const SECTIONS: NavSection[] = [
  {
    title: "General",
    items: [
      {
        to: "/",
        label: "Home",
        icon: Home,
        end: true,
      },
      {
        to: "/devices",
        label: "Connected Devices",
        icon: MonitorSmartphone,
      },
      {
        to: "/settings",
        label: "Settings",
        icon: Settings,
        modal: true,
      },
      {
        to: "/recycle-bin",
        label: "Recycle bin",
        icon: Trash2,
      },
    ],
  },
  {
    title: "Operations",
    items: [
      {
        to: "/raw-material",
        label: "Raw material",
        icon: PackageOpen,
      },
    ],
  },
];

export const SIDEBAR_STORAGE_KEY = "kataria-sidebar-collapsed";

export function isItemActive(item: NavItem, pathname: string): boolean {
  return item.end
    ? pathname === item.to
    : pathname === item.to || pathname.startsWith(`${item.to}/`);
}
