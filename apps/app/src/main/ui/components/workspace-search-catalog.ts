import {
  canWork,
  type AuthUser,
  type SearchHit,
  type WorkPermission,
} from "@kataria-syntex/shared";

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
    keywords: "font text size",
  },
  {
    id: "updates",
    category: "settings",
    title: "App updates",
    subtitle: "Check the app version",
    href: "/settings?section=updates",
    keywords: "update version",
  },
  {
    id: "security",
    category: "settings",
    title: "Account security",
    subtitle: "Manage account access",
    href: "/settings?section=security",
    keywords: "security account password",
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
    ["staff", "Staff accounts", "staff users"],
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
    title: "Receive raw yarn",
    href: "/raw-material?task=receipt.new",
    keywords: "receipt stock",
    permission: "receipts.manage",
    company: true,
  },
  {
    id: "new-send",
    category: "actions",
    title: "Send to job worker",
    href: "/send-to-job-worker?task=send",
    keywords: "challan send",
    permission: "job_work.manage",
    company: true,
  },
  {
    id: "new-arrival",
    category: "actions",
    title: "Receive from job worker",
    href: "/receive-from-job-worker?task=new",
    keywords: "arrival receive",
    permission: "job_work.manage",
    company: true,
  },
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
        ["send", "Send to job worker"],
        ["receive", "Receive from job worker"],
      ] as const
    ).map(([id, title]) => ({
      id: `open-${id}`,
      category: "actions" as const,
      title: `Open ${title}`,
      href: id === "send" ? "/send-to-job-worker" : "/receive-from-job-worker",
      keywords: title,
      permission: canWork(user, "stock.view")
        ? ("stock.view" as const)
        : canWork(user, "job_work.manage")
          ? ("job_work.manage" as const)
          : ("job_work.settle" as const),
    })),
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
