/**
 * Which pages and page tasks a signed-in person may open. Navigation, work
 * tabs, search, prefetch and the route guard all read this one table, so an
 * entry point can never disagree with the page behind it.
 */
import {
  canDeleteAnywhere,
  canEdit,
  canView,
  isManager,
  type AccessArea,
  type AccessHolder,
} from "@kataria-syntex/shared/access";

const PAGE_AREA: Readonly<Record<string, AccessArea>> = {
  "/orders": "orders",
  "/job-work": "job_work",
  "/challans": "challans",
  "/tracker": "tracker",
  "/color-recipes": "color_recipes",
  "/masters": "masters",
};

/** The task-layer parameter (`WORK_LAYER_PARAM`), repeated here so this table
 *  stays free of the layer code's React hooks. */
const TASK_PARAM = "task";

const MANAGER_PAGES: ReadonlySet<string> = new Set(["/history", "/users"]);

/** Task layers that change records. Every other layer only shows one. */
const EDIT_TASK = /^(?:new|form|form:.*|edit:.*|draft:.*)$/;

/** Addresses without an owner here (Home, Settings) are open to everyone. A
 *  missing user means the profile is not known yet, so nothing is hidden. */
export function canOpenPath(user: AccessHolder | null, path: string): boolean {
  if (!user) return true;
  if (MANAGER_PAGES.has(path)) return isManager(user);
  if (path === "/recycle-bin") return canDeleteAnywhere(user);
  const area = PAGE_AREA[path];
  return area ? canView(user, area) : true;
}

/** `canOpenPath` plus the task layers in the query: a direct link to a form
 *  needs the access the form needs. */
export function canOpenHref(user: AccessHolder | null, href: string): boolean {
  const url = new URL(href, "https://workspace.invalid");
  const path = url.pathname.replace(/\/+$/, "") || "/";
  if (!canOpenPath(user, path)) return false;
  const area = PAGE_AREA[path];
  if (!user || !area) return true;
  const tasks = (url.searchParams.get(TASK_PARAM) ?? "")
    .split(",")
    .map((task) => task.trim());
  // Series settings belong to Challans, whichever page opens them.
  if (tasks.includes("series")) return canEdit(user, "challans");
  if (!tasks.some((task) => EDIT_TASK.test(task))) return true;
  // Firms are managed by managers only, whatever the Masters level says.
  // Companies is also the list a bare `/masters` opens.
  if (
    path === "/masters" &&
    (url.searchParams.get("list") ?? "company") === "company"
  )
    return isManager(user);
  return canEdit(user, area);
}

/** A record hit's closest address for this person: the form for someone who
 *  may edit it, its list for a viewer, and null without access. */
export function openableHref(
  user: AccessHolder | null,
  href: string,
): string | null {
  if (canOpenHref(user, href)) return href;
  const url = new URL(href, "https://workspace.invalid");
  url.searchParams.delete(TASK_PARAM);
  const list = `${url.pathname}${url.search}`;
  return canOpenHref(user, list) ? list : null;
}
