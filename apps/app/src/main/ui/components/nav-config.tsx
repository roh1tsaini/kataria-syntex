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
        to: "/packing",
        label: "Packing",
        icon: PackageCheck,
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
      {
        to: "/color-recipes",
        label: "Color recipes",
        icon: FlaskConical,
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

export function firstWorkPath(): string {
  return (
    SECTIONS.flatMap((section) => section.items).find(
      (item) => item.to !== "/settings",
    )?.to ?? "/"
  );
}
