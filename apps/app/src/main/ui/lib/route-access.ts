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

/** Challans holds every challan, so either area opens it; the page then shows
 *  only the challans the person may see. */
const PAGE_AREA: Readonly<Record<string, readonly AccessArea[]>> = {
  "/orders": ["orders"],
  "/job-work": ["job_work"],
  "/challans": ["challans", "job_work"],
  "/color-recipes": ["color_recipes"],
  "/masters": ["masters"],
};

/** The task-layer parameter (`WORK_LAYER_PARAM`), repeated here so this table
 *  stays free of the layer code's React hooks. */
const TASK_PARAM = "task";

const MANAGER_PAGES: ReadonlySet<string> = new Set(["/logs", "/users"]);

/** Task layers that change records. Every other layer only shows one. */
const EDIT_TASK = /^(?:new|edit:.*|draft:.*)$/;
/** On Challans, layers named for a job work record follow Job work access. */
const JOB_WORK_TASK = /^job(?:-edit)?:/;
/** Challan settings open to whoever sees Challans; changing them needs Edit. */
const CHALLAN_SETTING_TASK = /^type-(?:new$|edit:)/;

/** Addresses without an owner here (Home, Settings) are open to everyone. A
 *  missing user means the profile is not known yet, so nothing is hidden. */
export function canOpenPath(user: AccessHolder | null, path: string): boolean {
  if (!user) return true;
  if (MANAGER_PAGES.has(path)) return isManager(user);
  if (path === "/recycle-bin") return canDeleteAnywhere(user);
  const areas = PAGE_AREA[path];
  return areas ? areas.some((area) => canView(user, area)) : true;
}

/** `canOpenPath` plus the task layers in the query: a direct link to a form
 *  needs the access the form needs. */
export function canOpenHref(user: AccessHolder | null, href: string): boolean {
  const url = new URL(href, "https://workspace.invalid");
  const path = url.pathname.replace(/\/+$/, "") || "/";
  if (!canOpenPath(user, path)) return false;
  // Only a manager lets AI apps in.
  if (path === "/settings" && url.searchParams.get("section") === "ai")
    return !user || isManager(user);
  const areas = PAGE_AREA[path];
  if (!user || !areas) return true;
  const tasks = (url.searchParams.get(TASK_PARAM) ?? "")
    .split(",")
    .map((task) => task.trim());
  if (path === "/challans") {
    if (tasks.some((task) => CHALLAN_SETTING_TASK.test(task)))
      return canEdit(user, "challans");
    if (tasks.some((task) => task.startsWith("job-edit:")))
      return canEdit(user, "job_work");
    if (tasks.some((task) => JOB_WORK_TASK.test(task)))
      return canView(user, "job_work");
    if (tasks.some((task) => /^(?:view|edit):/.test(task)))
      return tasks.some((task) => task.startsWith("edit:"))
        ? canEdit(user, "challans")
        : canView(user, "challans");
    const use = url.searchParams.get("type");
    if (tasks.includes("new") && use)
      return canEdit(user, use === "job_work" ? "job_work" : "challans");
  }
  if (!tasks.some((task) => EDIT_TASK.test(task))) return true;
  // Firms are managed by managers only, whatever the Masters level says.
  // Companies is also the list a bare `/masters` opens.
  if (
    path === "/masters" &&
    (url.searchParams.get("list") ?? "company") === "company"
  )
    return isManager(user);
  return areas.some((area) => canEdit(user, area));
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
