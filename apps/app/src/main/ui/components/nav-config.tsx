import {
  Home,
  ClipboardList,
  BookOpen,
  MonitorSmartphone,
  PackageOpen,
  PackageCheck,
  FileSpreadsheet,
  FlaskConical,
  Cylinder,
  Settings,
  Trash2,
  ArrowUpFromLine,
  type LucideIcon,
} from "lucide-react";
import type { AuthUser } from "@kataria-syntex/shared/auth-core";
import {
  canWork,
  type WorkPermission,
} from "@kataria-syntex/shared/work-role-core";

export type NavItem = {
  to: string;
  label: string;
  icon: LucideIcon;
  description: string;
  end?: boolean;
  permissions?: WorkPermission[];
};
type NavSection = { title: string; items: NavItem[] };

export const SECTIONS: NavSection[] = [
  {
    title: "Workspace",
    items: [
      {
        to: "/",
        label: "Home",
        icon: Home,
        description: "Company process overview and pending work",
        end: true,
        permissions: [
          "orders.view",
          "orders.manage",
          "stock.view",
          "receipts.manage",
          "job_work.manage",
          "job_work.settle",
        ],
      },
      {
        to: "/orders",
        label: "Orders",
        icon: ClipboardList,
        description: "Party orders, colors, deniers and delivery dates",
        permissions: ["orders.view", "orders.manage"],
      },
      {
        to: "/raw-material",
        label: "Raw material",
        icon: PackageOpen,
        description: "Received yarn, suppliers and entry history",
        permissions: ["stock.view", "receipts.manage"],
      },
      {
        to: "/job-work",
        label: "Job work",
        icon: ArrowUpFromLine,
        description: "Track yarn sent to and received from job workers",
        permissions: ["stock.view", "job_work.manage", "job_work.settle"],
      },
      {
        to: "/packing",
        label: "Packing",
        icon: PackageCheck,
        description: "Pack cartons and boxes with gross, tare and net weights",
        permissions: ["stock.view", "packing.manage"],
      },
      {
        to: "/challans",
        label: "Challans",
        icon: FileSpreadsheet,
        description: "Prepare delivery, return and custom challans",
        permissions: ["stock.view", "challans.manage"],
      },
      {
        to: "/color-recipes",
        label: "Color recipes",
        icon: FlaskConical,
        description: "Shade recipes, bath settings and batch scaling",
        permissions: ["stock.view", "masters.manage"],
      },
      {
        to: "/pvc-tubes",
        label: "PVC tubes",
        icon: Cylinder,
        description: "Tube supplier ledger with inward, outward and returns",
        permissions: ["stock.view", "pvc.manage"],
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
        permissions: ["stock.view", "masters.manage"],
      },
      {
        to: "/recycle-bin",
        label: "Recycle bin",
        icon: Trash2,
        description: "Find and restore deleted records",
        permissions: ["history.restore"],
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

export const SETTINGS_LINKS: NavItem[] = [
  {
    to: "/devices",
    label: "Connected devices",
    icon: MonitorSmartphone,
    description: "Review your signed-in devices",
  },
  {
    to: "/recycle-bin",
    label: "Recycle bin",
    icon: Trash2,
    description: "Find and restore deleted records",
    permissions: ["history.restore"],
  },
];

export function canOpenNavItem(user: AuthUser | null, item: NavItem): boolean {
  return (
    !item.permissions ||
    item.permissions.some((permission) => canWork(user, permission))
  );
}

export function firstWorkPath(user: AuthUser | null): string {
  return (
    SECTIONS.flatMap((section) => section.items).find(
      (item) => item.permissions && canOpenNavItem(user, item),
    )?.to ?? "/settings"
  );
}
