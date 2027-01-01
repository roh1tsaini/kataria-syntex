import {
  House,
  ClipboardList,
  NotebookTabs,
  Download,
  Factory,
  ReceiptText,
  Palette,
  History,
  Settings,
  Trash,
  Users,
  type LucideIcon,
} from "lucide-react";
import type { AccessHolder } from "@kataria-syntex/shared/access";
import { MASTER_LISTS } from "@kataria-syntex/shared/master-kinds";
import { isPlainBrowser } from "@/lib/platform";
import { canOpenPath } from "@/ui/lib/route-access";
export type NavItem = {
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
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
      },
      {
        to: "/orders",
        label: "Orders",
        icon: ClipboardList,
      },
      {
        to: "/job-work",
        label: "Job work",
        icon: Factory,
      },
      {
        to: "/challans",
        label: "Challans",
        icon: ReceiptText,
      },
    ],
  },
  {
    title: "Manage",
    items: [
      {
        to: "/masters",
        label: "Masters",
        icon: NotebookTabs,
      },
      {
        to: "/color-recipes",
        label: "Color recipes",
        icon: Palette,
      },
      {
        to: "/recycle-bin",
        label: "Recycle bin",
        icon: Trash,
      },
      {
        to: "/logs",
        label: "Logs",
        icon: History,
      },
      {
        to: "/users",
        label: "Users",
        icon: Users,
      },
      {
        to: "/downloads",
        label: "Download app",
        icon: Download,
      },
      {
        to: "/settings",
        label: "Settings",
        icon: Settings,
      },
    ],
  },
];

/** The page sections as this person sees them: a hidden page has no entry
 *  point, and a section left empty has no heading. Settings is not listed: it
 *  opens from the footer. Download app appears only on wide plain-browser
 *  surfaces, never in the phone drawer or installed apps. */
export function sectionsFor(
  user: AccessHolder | null,
  options?: { downloads?: boolean },
): NavSection[] {
  const showDownloads = options?.downloads === true && isPlainBrowser();
  return SECTIONS.map((section) => ({
    ...section,
    items: section.items.filter(
      (item) =>
        item.to !== "/settings" &&
        (item.to !== "/downloads" || showDownloads) &&
        canOpenPath(user, item.to),
    ),
  })).filter((section) => section.items.length > 0);
}

const WORKSPACE_ORIGIN = "https://workspace.invalid";

/** The label a tab shows for its open task layer, or null for a plain register. */
export function taskTabLabel(path: string, href: string): string | null {
  if (!href.startsWith("/") || href.startsWith("//")) return null;
  let url: URL;
  try {
    url = new URL(href, WORKSPACE_ORIGIN);
  } catch {
    return null;
  }
  if (url.origin !== WORKSPACE_ORIGIN) return null;
  const task = url.searchParams.get("task");
  if (!task) return null;
  const layers = task
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  const top = layers[layers.length - 1];
  if (!top) return null;
  if (path === "/orders") {
    if (top === "new") return "New order";
    if (top === "settings") return "Order settings";
    if (top.startsWith("detail:")) return "Order";
    if (top.startsWith("edit:")) return "Edit order";
  }
  if (path === "/challans") {
    if (top === "new") return "New challan";
    if (top === "types") return "Challan settings";
    if (top === "type-new") return "Add challan type";
    if (top.startsWith("type:")) return "Challan type";
    if (top.startsWith("type-edit:")) return "Edit challan type";
    if (/^(?:view|job):/.test(top)) return "Challan";
    if (/^(?:edit|job-edit):/.test(top)) return "Edit challan";
    if (top.startsWith("draft:")) return "Challan draft";
  }
  if (path === "/job-work") {
    if (top.startsWith("view:")) return "Job work";
    if (top.startsWith("challan:")) return "Challan";
    if (top.startsWith("edit:")) return "Edit job work";
  }
  if (path === "/masters") {
    const listKind = url.searchParams.get("list") ?? "company";
    const item =
      MASTER_LISTS.find((entry) => entry.kind === listKind) ?? MASTER_LISTS[0];
    if (top === "new") return `Add ${item.singular}`;
    if (top.startsWith("view:"))
      return item.singular.slice(0, 1).toUpperCase() + item.singular.slice(1);
    if (top.startsWith("edit:")) return `Edit ${item.singular}`;
  }
  if (path === "/color-recipes") {
    if (top === "new") return "Add recipe";
    if (top.startsWith("view:")) return "Color recipe";
    if (top.startsWith("edit:")) return "Edit recipe";
  }
  if (path === "/users") {
    if (top === "new") return "Add user";
    if (top.startsWith("view:")) return "User";
    if (top.startsWith("edit:")) return "Edit user";
  }
  return null;
}

export function firstWorkPath(): string {
  return (
    SECTIONS.flatMap((section) => section.items).find(
      (item) => item.to !== "/settings",
    )?.to ?? "/"
  );
}
