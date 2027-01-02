import type { AccessHolder } from "@kataria-syntex/shared/access";
import { devicePermissions, isPlainBrowser } from "@/lib/platform";
import { canOpenHref } from "@/ui/lib/route-access";
import type { SearchHit } from "@kataria-syntex/shared/search-core";

type CatalogEntry = SearchHit & {
  keywords: string;
  company?: boolean;
};

const entries: CatalogEntry[] = [
  {
    id: "settings",
    category: "settings",
    title: "Settings",
    href: "/settings",
    keywords: "settings preferences configuration options",
  },
  {
    id: "order-numbers",
    category: "settings",
    title: "Order numbers",
    href: "/settings?section=orders",
    keywords:
      "order settings numbering prefix next suffix restart 1 april financial year",
  },
  {
    id: "challan-types",
    category: "settings",
    title: "Challan types",
    href: "/settings?section=challans",
    keywords:
      "challan settings numbers numbering prefix next suffix restart 1 april financial year terms custom delivery job work",
  },
  {
    id: "appearance",
    category: "settings",
    title: "Appearance",
    href: "/settings?section=appearance",
    keywords: "appearance look",
  },
  {
    id: "mode",
    category: "settings",
    title: "Color mode",
    href: "/settings?section=appearance",
    keywords: "dark light system mode",
  },
  {
    id: "themes",
    category: "settings",
    title: "Theme",
    href: "/settings?section=appearance",
    keywords:
      "theme color accent threads indigo blue teal green brown orange pink purple slate black",
  },
  {
    id: "text-size",
    category: "settings",
    title: "Text size",
    href: "/settings?section=appearance",
    keywords: "font text size bigger smaller larger zoom read",
  },
  {
    id: "contrast",
    category: "settings",
    title: "Contrast",
    href: "/settings?section=appearance",
    keywords:
      "contrast percent readability legibility darker text border borders edges lines",
  },
  {
    id: "updates",
    category: "settings",
    title: "Updates",
    href: "/settings?section=updates",
    keywords: "app updates update version",
  },
  {
    id: "account",
    category: "settings",
    title: "Account",
    href: "/settings?section=account",
    keywords: "account profile name phone email role sign out",
  },
  {
    id: "devices",
    category: "settings",
    title: "Connected devices",
    href: "/settings?section=devices",
    keywords: "devices sessions",
  },
  {
    id: "bin",
    category: "settings",
    title: "Recycle bin",
    href: "/recycle-bin",
    keywords: "deleted restore trash",
  },
  {
    id: "logs",
    category: "settings",
    title: "Logs",
    href: "/logs",
    keywords: "logs history changes changed who what",
  },
  {
    id: "users",
    category: "settings",
    title: "Users",
    href: "/users",
    keywords: "users staff people team access block",
  },
  {
    id: "ai-connections",
    category: "settings",
    title: "AI connections",
    href: "/settings?section=ai",
    keywords: "ai mcp claude agent connector assistant chatgpt",
  },
  {
    id: "new-order",
    category: "actions",
    title: "New order",
    href: "/orders?task=new",
    keywords: "create order",
    company: true,
  },
  {
    id: "new-job-work-send",
    category: "actions",
    title: "New job work challan",
    href: "/challans?task=new&type=job_work",
    keywords: "job work challan send outward worker",
    company: true,
  },
  {
    id: "new-challan",
    category: "actions",
    title: "New challan",
    href: "/challans?task=new",
    keywords: "challan delivery dispatch print",
    company: true,
  },
];

type IndexedEntry = CatalogEntry & { haystack: string };

/** Every searchable string for an entry, lowercased once at module load so a
    keystroke never rebuilds a haystack. */
function catalogHaystack(entry: {
  title: string;
  subtitle?: string;
  keywords: string;
}): string {
  return `${entry.title} ${entry.subtitle ?? ""} ${entry.keywords}`.toLowerCase();
}

const indexedEntries: IndexedEntry[] = entries.map((entry) => ({
  ...entry,
  haystack: catalogHaystack(entry),
}));

// Only shells that report Android permissions have this Settings section.
const permissionEntries: CatalogEntry[] = [
  {
    id: "permissions",
    category: "settings",
    title: "Permissions",
    href: "/settings?section=permissions",
    keywords: "permissions camera access allow install updates android",
  },
];

const indexedPermissionEntries: IndexedEntry[] = permissionEntries.map(
  (entry) => ({ ...entry, haystack: catalogHaystack(entry) }),
);

// Only plain wide browsers list Download app in Search.
const downloadEntries: CatalogEntry[] = [
  {
    id: "downloads",
    category: "settings",
    title: "Download app",
    href: "/downloads",
    keywords: "download app installer desktop windows mac linux android apk",
  },
];

const indexedDownloadEntries: IndexedEntry[] = downloadEntries.map((entry) => ({
  ...entry,
  haystack: catalogHaystack(entry),
}));

/** Page entries keep the work of the day first. */
type PageTemplate = {
  id: string;
  title: string;
  href: string;
  keywords: string;
  haystack: string;
};

const pageEntries: Omit<PageTemplate, "haystack">[] = [
  {
    id: "open-home",
    title: "Open Home",
    href: "/",
    keywords: "home",
  },
  {
    id: "open-orders",
    title: "Open Orders",
    href: "/orders",
    keywords: "orders",
  },
  {
    id: "open-job-work",
    title: "Open Job work",
    href: "/job-work",
    keywords: "job work challans receives",
  },
  {
    id: "open-challans",
    title: "Open Challans",
    href: "/challans",
    keywords: "challans delivery job work print",
  },
  {
    id: "open-color-recipes",
    title: "Open Color recipes",
    href: "/color-recipes",
    keywords: "color names saved colors",
  },
  {
    id: "open-masters",
    title: "Open Masters",
    href: "/masters",
    keywords: "masters",
  },
];

const pageTemplates: PageTemplate[] = pageEntries.map((entry) => ({
  ...entry,
  // A page has no subtitle, so the shared haystack keeps the same spacing as
  // every other entry and the same matches as before.
  haystack: catalogHaystack(entry),
}));

const indexedPageEntries: IndexedEntry[] = pageTemplates.map((page) => ({
  id: page.id,
  category: "actions",
  title: page.title,
  href: page.href,
  keywords: page.keywords,
  haystack: page.haystack,
}));

/**
 * Whether this shell reports Android permissions, which decides whether the
 * Permissions entry exists. Cached by `window.location.search` because the
 * answer only changes when the address changes.
 */
let permissionsKey: string | null = null;
let permissionsAvailable = false;

function hasDevicePermissions(): boolean {
  const key = typeof window === "undefined" ? "" : window.location.search;
  if (key !== permissionsKey) {
    permissionsKey = key;
    permissionsAvailable = devicePermissions() !== null;
  }
  return permissionsAvailable;
}

/** Letters and digits continue a word; anything else (space, hyphen,
    punctuation) is a word boundary. */
function isWordChar(char: string): boolean {
  return (char >= "a" && char <= "z") || (char >= "0" && char <= "9");
}

/**
 * Where one typed word matches inside a haystack: 3 for a whole word, 2 for
 * a word start (the typed word begins a longer word), 0 for no match. A match
 * that begins mid-word does not count at all: typing "orders" must find the
 * Orders destination, never the "orders" sitting inside "borders". Every
 * match this admits is also a substring match, so the rule only ever narrows
 * what a query finds, never widens it.
 */
function wordMatchScore(haystack: string, word: string): number {
  let best = 0;
  let from = 0;
  while (best < 3) {
    const at = haystack.indexOf(word, from);
    if (at === -1) return best;
    const before = at === 0 ? "" : haystack.charAt(at - 1);
    if (!isWordChar(before)) {
      best = isWordChar(haystack.charAt(at + word.length)) ? 2 : 3;
    }
    from = at + 1;
  }
  return best;
}

export function workspaceSearchCatalog(
  companyId: string | null | undefined,
  query = "",
  user: AccessHolder | null = null,
  options?: { downloads?: boolean },
): SearchHit[] {
  const needle = query.trim().toLowerCase();
  // Words match in any order, as the workspace search rules require.
  const words = needle.split(/\s+/).filter(Boolean);
  const showDownloads = options?.downloads === true && isPlainBrowser();
  const matched = [
    ...indexedEntries,
    ...(showDownloads ? indexedDownloadEntries : []),
    ...(hasDevicePermissions() ? indexedPermissionEntries : []),
    // An empty query lists the work of the day, which is exactly the entries
    // that need no page rows.
    ...(needle ? indexedPageEntries : []),
  ].filter(
    (entry) =>
      (!entry.company || Boolean(companyId)) &&
      // An entry never leads to a page or form the person may not open.
      canOpenHref(user, entry.href) &&
      words.every((word) => wordMatchScore(entry.haystack, word) > 0),
  );
  // An empty query keeps the catalog order exactly as the filters list it.
  if (words.length === 0) return matched;
  // Rank whole-word matches ahead of word-start prefixes so a typed word
  // finds the destination named after it first; equal scores keep the
  // catalog order (the sort is stable and the index tie-break makes that
  // explicit).
  return matched
    .map((entry, index) => ({
      entry,
      index,
      score: words.reduce(
        (total, word) => total + wordMatchScore(entry.haystack, word),
        0,
      ),
    }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map(({ entry }) => entry);
}
