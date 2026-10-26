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

export function isItemActive(item: NavItem, pathname: string): boolean {
  return item.end
    ? pathname === item.to
    : pathname === item.to || pathname.startsWith(`${item.to}/`);
}
