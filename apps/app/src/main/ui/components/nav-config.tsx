import {
  House,
  ClipboardList,
  BookOpen,
  Download,
  Repeat,
  FileSpreadsheet,
  BarChart3,
  FlaskConical,
  History,
  Settings,
  Trash,
  Users,
  type LucideIcon,
} from "lucide-react";
import type { AccessHolder } from "@kataria-syntex/shared/access";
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
        icon: Repeat,
      },
      {
        to: "/challans",
        label: "Challans",
        icon: FileSpreadsheet,
      },
      {
        to: "/tracker",
        label: "Tracker",
        icon: BarChart3,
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
      },
      {
        to: "/color-recipes",
        label: "Color recipes",
        icon: FlaskConical,
      },
      {
        to: "/recycle-bin",
        label: "Recycle bin",
        icon: Trash,
      },
      {
        to: "/history",
        label: "History",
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
    if (top.startsWith("detail:")) return "Order";
    if (top.startsWith("edit:")) return "Edit order";
  }
  if (path === "/challans") {
    if (top === "new") return "New challan";
    if (top === "series") return "Challan series";
    if (top.startsWith("view:")) return "Challan";
    if (top.startsWith("edit:")) return "Edit challan";
    if (top.startsWith("draft:")) return "Challan draft";
  }
  if (path === "/job-work") {
    if (top === "new") return "New challan";
    if (top === "series") return "Challan series";
    if (top.startsWith("view:")) return "Job work";
    if (top.startsWith("edit:")) return "Edit job work";
  }
  if (path === "/masters") {
    if (top === "form") return "Add master";
    if (top.startsWith("form:")) return "Edit master";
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
