import {
  Home,
  ClipboardList,
  BookOpen,
  MonitorSmartphone,
  PackageOpen,
  PackageCheck,
  FileSpreadsheet,
  FlaskConical,
  Settings,
  Trash2,
  ArrowUpFromLine,
  ArrowDownToLine,
  type LucideIcon,
} from "lucide-react";
import {
  canWork,
  type AuthUser,
  type WorkPermission,
} from "@kataria-syntex/shared";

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
        to: "/send-to-job-worker",
        label: "Send to job worker",
        icon: ArrowUpFromLine,
        description: "Issue send-out challans and track yarn at workers",
        permissions: ["stock.view", "job_work.manage", "job_work.settle"],
      },
      {
        to: "/receive-from-job-worker",
        label: "Receive from job worker",
        icon: ArrowDownToLine,
        description: "Full and partial returns, and pending yarn",
        permissions: ["stock.view", "job_work.manage", "job_work.settle"],
      },
      {
        to: "/packing",
        label: "Packing",
        icon: PackageCheck,
        description: "Pack cartons and boxes with gross, tare and net weights",
        permissions: ["stock.view"],
      },
      {
        to: "/challans",
        label: "Challans",
        icon: FileSpreadsheet,
        description: "Prepare delivery, return and custom challans",
        permissions: ["stock.view"],
      },
      {
        to: "/color-recipes",
        label: "Color recipes",
        icon: FlaskConical,
        description: "Shade recipes, bath settings and batch scaling",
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
        description: "Companies, parties, colors, denier and tare details",
        permissions: ["stock.view", "masters.manage"],
      },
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
        description: "Restore deleted records within 30 days",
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
