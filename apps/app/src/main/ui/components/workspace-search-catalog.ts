import { devicePermissions } from "@/lib/platform";
import type { AuthUser } from "@kataria-syntex/shared/auth-core";
import type { SearchHit } from "@kataria-syntex/shared/search-core";
import {
  canWork,
  type WorkPermission,
} from "@kataria-syntex/shared/work-role-core";

type CatalogEntry = SearchHit & {
  keywords: string;
  permission?: WorkPermission;
  owner?: boolean;
  company?: boolean;
};

const entries: CatalogEntry[] = [
  {
    id: "appearance",
    category: "settings",
    title: "Appearance",
    subtitle: "Personalize the app",
    href: "/settings?section=appearance",
    keywords: "appearance look",
  },
  {
    id: "mode",
    category: "settings",
    title: "Color mode",
    subtitle: "Light, dark or system",
    href: "/settings?section=appearance",
    keywords: "dark light system mode",
  },
  {
    id: "themes",
    category: "settings",
    title: "Themes",
    subtitle: "Choose a color theme",
    href: "/settings?section=appearance",
    keywords: "theme tokyo solar blue matcha nord graphite",
  },
  {
    id: "text-size",
    category: "settings",
    title: "Text size",
    subtitle: "Adjust text size",
    href: "/settings?section=appearance",
    keywords: "font text size bigger smaller larger zoom read",
  },
  {
    id: "contrast",
    category: "settings",
    title: "Contrast",
    subtitle: "Make text and edges clearer",
    href: "/settings?section=appearance",
    keywords: "contrast high maximum readability legibility darker text",
  },
  {
    id: "border-contrast",
    category: "settings",
    title: "Border contrast",
    subtitle: "Softer or stronger lines",
    href: "/settings?section=appearance",
    keywords: "border borders lines outline edges dividers bold strong subtle",
  },
  {
    id: "contrast-color",
    category: "settings",
    title: "Contrast color",
    subtitle: "Color of edges and focus ring",
    href: "/settings?section=appearance",
    keywords: "contrast color edge border focus ring blue green amber rose",
  },
  {
    id: "solid-surfaces",
    category: "settings",
    title: "Solid surfaces",
    subtitle: "Turn off see-through glass",
    href: "/settings?section=appearance",
    keywords: "solid transparency transparent glass blur frosted see-through",
  },
  {
    id: "updates",
    category: "settings",
    title: "Updates",
    subtitle: "Check the app version",
    href: "/settings?section=updates",
    keywords: "app updates update version",
  },
  {
    id: "security",
    category: "settings",
    title: "Security",
    subtitle: "Manage account access",
    href: "/settings?section=security",
    keywords: "account security password",
  },
  {
    id: "devices",
    category: "settings",
    title: "Connected devices",
    subtitle: "Review signed-in devices",
    href: "/devices",
    keywords: "devices sessions",
  },
  {
    id: "bin",
    category: "settings",
    title: "Recycle bin",
    subtitle: "Restore deleted records",
    href: "/recycle-bin",
    keywords: "deleted restore trash",
    permission: "history.restore",
  },
  ...[
    ["codes", "Staff sign-in codes", "otp code sign in"],
    ["staff", "Staff", "staff accounts users"],
    ["roles", "Work roles", "roles permissions"],
    ["telegram", "Telegram administrators", "telegram admin"],
    ["history", "Management history", "audit history"],
  ].map(([id, title, keywords]) => ({
    id,
    category: "settings" as const,
    title,
    keywords,
    href: "/settings?section=security",
    owner: true,
  })),
  {
    id: "new-order",
    category: "actions",
    title: "New order",
    href: "/orders?task=new",
    keywords: "create order",
    permission: "orders.manage",
    company: true,
  },
  {
    id: "new-receipt",
    category: "actions",
    title: "New receipt",
    href: "/raw-material?task=receipt.new",
    keywords: "receipt stock",
    permission: "receipts.manage",
    company: true,
  },
  {
    id: "new-send",
    category: "actions",
    title: "Send to job worker",
    href: "/job-work?task=send",
    keywords: "challan send",
    permission: "job_work.manage",
    company: true,
  },
  {
    id: "new-arrival",
    category: "actions",
    title: "Receive from job worker",
    href: "/job-work/received?task=new",
    keywords: "arrival receive",
    permission: "job_work.manage",
    company: true,
  },
  {
    id: "new-packing",
    category: "actions",
    title: "New packing",
    href: "/packing?task=new",
    keywords: "packing carton box tare weight",
    permission: "packing.manage",
    company: true,
  },
  {
    id: "new-challan",
    category: "actions",
    title: "New challan",
    href: "/challans?task=new",
    keywords: "challan delivery return custom dispatch",
    permission: "challans.manage",
    company: true,
  },
  {
    id: "new-pvc-tube",
    category: "actions",
    title: "New PVC tube",
    href: "/pvc-tubes?task=new",
    keywords: "pvc tube cone consumable supplier hisab",
    permission: "pvc.manage",
  },
];

/** Daily entry work comes first and administration last, so an owner who
    opens search without typing still lands on the work of the day. */
const adminActions: CatalogEntry[] = [
  {
    id: "new-staff",
    category: "actions",
    title: "Add staff",
    href: "/settings?section=security&task=staff-new",
    keywords: "staff account",
    owner: true,
  },
  {
    id: "new-role",
    category: "actions",
    title: "Add work role",
    href: "/settings?section=security&task=role-new",
    keywords: "role permissions",
    owner: true,
  },
];

const indexedEntries = entries.map((entry) => ({
  ...entry,
  haystack:
    `${entry.title} ${entry.subtitle ?? ""} ${entry.keywords}`.toLowerCase(),
}));

const indexedAdminActions = adminActions.map((entry) => ({
  ...entry,
  haystack: `${entry.title} ${entry.keywords}`.toLowerCase(),
}));

const pageHaystacks = new Map<string, string>();
function pageHaystack(entry: CatalogEntry): string {
  const cached = pageHaystacks.get(entry.id);
  if (cached !== undefined) return cached;
  const haystack =
    `${entry.title} ${entry.subtitle ?? ""} ${entry.keywords}`.toLowerCase();
  pageHaystacks.set(entry.id, haystack);
  return haystack;
}

export function workspaceSearchCatalog(
  user: AuthUser | null,
  companyId: string | null | undefined,
  query = "",
): SearchHit[] {
  const needle = query.trim().toLowerCase();
  const recipeReadPermission: WorkPermission = canWork(user, "stock.view")
    ? "stock.view"
    : "masters.manage";
  const recipeActions: CatalogEntry[] = [
    {
      id: "new-color-recipe",
      category: "actions",
      title: "New color recipe",
      href: "/color-recipes?task=new",
      keywords: "color recipe shade dye formula batch",
      permission: "masters.manage",
    },
  ];
  // Only shells that report Android permissions have this Settings section.
  const permissionEntries: CatalogEntry[] =
    devicePermissions() !== null
      ? [
          {
            id: "permissions",
            category: "settings",
            title: "Permissions",
            subtitle: "Camera and app update access",
            href: "/settings?section=permissions",
            keywords: "permissions camera access allow install updates android",
          },
        ]
      : [];
  const pages: CatalogEntry[] = [
    {
      id: "open-home",
      category: "actions",
      title: "Open Home",
      href: "/",
      keywords: "home",
    },
    {
      id: "open-orders",
      category: "actions",
      title: "Open Orders",
      href: "/orders",
      keywords: "orders",
      permission: canWork(user, "orders.view")
        ? "orders.view"
        : "orders.manage",
    },
    {
      id: "open-raw",
      category: "actions",
      title: "Open Raw material",
      href: "/raw-material",
      keywords: "raw material",
      permission: canWork(user, "stock.view")
        ? "stock.view"
        : "receipts.manage",
    },
    ...(
      [
        ["job-work", "Job work", "/job-work", "job work sent"],
        [
          "received-yarn",
          "Received yarn",
          "/job-work/received",
          "received yarn arrivals",
        ],
        [
          "colour-program",
          "Color program",
          "/job-work/color-program",
          "color program colour program planned delivered pending broker",
        ],
        [
          "job-work-reconciliation",
          "Job work reconciliation",
          "/job-work/reconciliation",
          "reconciliation monthly worker statement dyer shortage surplus gain yarn settlement hisab",
        ],
      ] as const
    ).map(([id, title, href, keywords]) => ({
      id: `open-${id}`,
      category: "actions" as const,
      title: `Open ${title}`,
      href,
      keywords,
      permission: canWork(user, "stock.view")
        ? ("stock.view" as const)
        : canWork(user, "job_work.manage")
          ? ("job_work.manage" as const)
          : ("job_work.settle" as const),
    })),
    {
      id: "open-packing",
      category: "actions",
      title: "Open Packing",
      href: "/packing",
      keywords: "packing cartons boxes",
      permission: canWork(user, "stock.view") ? "stock.view" : "packing.manage",
    },
    {
      id: "open-challans",
      category: "actions",
      title: "Open Challans",
      href: "/challans",
      keywords: "challans delivery return custom",
      permission: canWork(user, "stock.view")
        ? "stock.view"
        : "challans.manage",
    },
    {
      id: "open-color-recipes",
      category: "actions",
      title: "Open Color recipes",
      href: "/color-recipes",
      keywords: "color recipes shades dyes formula",
      permission: recipeReadPermission,
    },
    {
      id: "open-pvc-tubes",
      category: "actions",
      title: "Open PVC tubes",
      href: "/pvc-tubes",
      keywords: "pvc tubes cones hisab supplier ledger",
      permission: canWork(user, "stock.view") ? "stock.view" : "pvc.manage",
    },
    {
      id: "open-masters",
      category: "actions",
      title: "Open Masters",
      href: "/masters",
      keywords: "masters",
      permission: canWork(user, "stock.view") ? "stock.view" : "masters.manage",
    },
  ];
  return [
    ...indexedEntries,
    ...permissionEntries.map((entry) => ({
      ...entry,
      haystack: pageHaystack(entry),
    })),
    ...recipeActions.map((entry) => ({
      ...entry,
      haystack: pageHaystack(entry),
    })),
    ...indexedAdminActions,
    ...(needle
      ? pages.map((entry) => ({
          ...entry,
          haystack: pageHaystack(entry),
        }))
      : []),
  ].filter(
    (entry) =>
      (!entry.owner || user?.role === "super_admin") &&
      (!entry.company || Boolean(companyId)) &&
      (!entry.permission || canWork(user, entry.permission)) &&
      entry.haystack.includes(needle),
  );
}
