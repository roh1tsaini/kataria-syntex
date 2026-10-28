import {
  Home,
  BookOpen,
  MonitorSmartphone,
  PackageOpen,
  Settings,
  Trash2,
  type LucideIcon,
} from "lucide-react";

export type NavItem = {
  to: string;
  label: string;
  icon: LucideIcon;
  description: string;
  end?: boolean;
};
export type NavSection = { title: string; items: NavItem[] };

export const SECTIONS: NavSection[] = [
  {
    title: "Workspace",
    items: [
      {
        to: "/",
        label: "Home",
        icon: Home,
        description: "Company overview and recent material",
        end: true,
      },
      {
        to: "/raw-material",
        label: "Raw material",
        icon: PackageOpen,
        description: "Received yarn, suppliers and entry history",
      },
    ],
  },
  {
    title: "Manage",
    items: [
      {
        to: "/masters",
        label: "Masters",
        icon: BookOpen,
        description: "Companies, parties, colors, denier and tare details",
      },
      {
        to: "/devices",
        label: "Connected devices",
        icon: MonitorSmartphone,
        description: "Review sign-ins and approve a device",
      },
      {
        to: "/recycle-bin",
        label: "Recycle bin",
        icon: Trash2,
        description: "Restore deleted records within 30 days",
      },
      {
        to: "/settings",
        label: "Settings",
        icon: Settings,
        description: "Appearance, updates and account security",
      },
    ],
  },
];

export function isItemActive(item: NavItem, pathname: string): boolean {
  return item.end
    ? pathname === item.to
    : pathname === item.to || pathname.startsWith(`${item.to}/`);
}
