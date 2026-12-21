import {
  House,
  ClipboardList,
  BookOpen,
  PackageCheck,
  Repeat,
  FileSpreadsheet,
  BarChart3,
  FlaskConical,
  Settings,
  Trash,
  type LucideIcon,
} from "lucide-react";
import type { AuthUser } from "@kataria-syntex/shared/auth-core";
import {
  canWork,
  WORK_ROLE_PERMISSION_CATALOG,
  type WorkPermission,
} from "@kataria-syntex/shared/work-role-core";

export type NavItem = {
  to: string;
  label: string;
  icon: LucideIcon;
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
        icon: House,
        end: true,
        permissions: [
          "orders.view",
          "orders.manage",
          "stock.view",
          "packing.manage",
          "challans.manage",
          "job_work.manage",
        ],
      },
      {
        to: "/orders",
        label: "Orders",
        icon: ClipboardList,
        permissions: ["orders.view", "orders.manage"],
      },
      {
        to: "/packing",
        label: "Packing",
        icon: PackageCheck,
        permissions: ["stock.view", "packing.manage"],
      },
      {
        to: "/job-work",
        label: "Job work",
        icon: Repeat,
        permissions: ["job_work.manage", "stock.view"],
      },
      {
        to: "/challans",
        label: "Challans",
        icon: FileSpreadsheet,
        permissions: ["stock.view", "challans.manage"],
      },
      {
        to: "/analysis",
        label: "Match & Analysis",
        icon: BarChart3,
        // Matching reads every stock workflow, so any business work
        // permission opens it; the page itself narrows what it shows.
        permissions: [...WORK_ROLE_PERMISSION_CATALOG],
      },
      {
        to: "/color-recipes",
        label: "Color recipes",
        icon: FlaskConical,
        permissions: ["stock.view", "masters.manage"],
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
        permissions: ["stock.view", "masters.manage"],
      },
      {
        to: "/recycle-bin",
        label: "Recycle bin",
        icon: Trash,
        permissions: ["history.restore"],
      },
      {
        to: "/settings",
        label: "Settings",
        icon: Settings,
      },
    ],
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
