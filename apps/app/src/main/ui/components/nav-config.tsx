import {
  House,
  ClipboardList,
  BookOpen,
  Repeat,
  FileSpreadsheet,
  BarChart3,
  FlaskConical,
  Settings,
  Trash,
  type LucideIcon,
} from "lucide-react";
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
        to: "/analysis",
        label: "Match & Analysis",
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
        to: "/settings",
        label: "Settings",
        icon: Settings,
      },
    ],
  },
];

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
    const received = url.searchParams.get("tab") === "received";
    if (top === "new") return received ? "New receive" : "New Job Work Challan";
    if (top === "series") return "Challan series";
    if (top.startsWith("view:"))
      return received ? "Job work receive" : "Job Work Challan";
    if (top.startsWith("edit:"))
      return received ? "Edit receive" : "Edit Job Work Challan";
  }
  if (path === "/masters") {
    if (top === "form") return "Add master";
    if (top.startsWith("form:")) return "Edit master";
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
