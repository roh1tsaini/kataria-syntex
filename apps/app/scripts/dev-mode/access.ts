/**
 * The access the server's routes demand, so a test acting as limited staff is
 * refused in Dev mode wherever production refuses. Never imported by
 * production builds.
 */
import {
  ACCESS_AREAS,
  canDelete,
  canDeleteAnywhere,
  canEdit,
  canView,
  isManager,
  type AccessArea,
  type AccessHolder,
} from "@kataria-syntex/shared/access";

type Rule = (user: AccessHolder) => boolean;

/** One order by id, not `options`, `duplicate-check`, `numbering` or `rows`. */
const ORDER_ID = /^(?!options$|duplicate-check$|numbering$|rows$)[^/]+$/;

const view =
  (...areas: AccessArea[]): Rule =>
  (user) =>
    areas.some((area) => canView(user, area));

/** View to read, Edit to write, and the Delete switch for DELETE. */
function area(method: string, name: AccessArea): Rule {
  if (method === "GET") return view(name);
  return (user) =>
    method === "DELETE" ? canDelete(user, name) : canEdit(user, name);
}

/** The areas whose forms need each master list, besides Masters. */
const PICKERS: Record<string, AccessArea[]> = {
  company: ["challans", "job_work"],
  party: ["orders", "job_work", "challans"],
  quality: ["orders", "job_work", "challans", "color_recipes"],
  color: ["orders", "job_work", "challans", "color_recipes"],
  tare_item: ["job_work", "challans"],
};

const RESTORE_AREA: Record<string, AccessArea> = {
  order: "orders",
  challan: "challans",
  job_work: "job_work",
  color_recipe: "color_recipes",
  party: "masters",
  quality: "masters",
  color: "masters",
  tare_item: "masters",
};

function masters(method: string, parts: readonly string[]): Rule {
  const [kind = "", rest] = parts;
  if (method === "GET")
    return rest ? view("masters") : view("masters", ...(PICKERS[kind] ?? []));
  if (kind === "company") return isManager;
  return area(method, "masters");
}

function challans(method: string, parts: readonly string[]): Rule {
  const [first] = parts;
  if (!first && method === "GET") return view("challans", "job_work");
  if (first === "types") {
    if (method === "GET" && parts[2] === "number")
      return (user) => canEdit(user, "challans") || canEdit(user, "job_work");
    if (method === "GET") return view("challans", "job_work");
    // Whoever may make a job work challan may set it up the first time.
    if (method !== "DELETE")
      return (user) =>
        canEdit(user, "challans") ||
        (method === "POST" &&
          parts[1] === "job_work" &&
          canEdit(user, "job_work"));
  }
  if (first === "drafts") {
    if (method === "GET") return view("challans", "job_work");
    return (user) => canEdit(user, "challans") || canEdit(user, "job_work");
  }
  return area(method, "challans");
}

/** Null where any signed-in person may call. `path` starts after `/api/`. */
export function requiredAccess(method: string, path: string): Rule | null {
  const [root = "", ...parts] = path.split("/");
  switch (root) {
    case "ai":
      return parts[0] === "connect" ? null : isManager;
    case "users":
    case "history":
      return isManager;
    case "recycle-bin": {
      const entity = parts[0];
      if (!entity) return canDeleteAnywhere;
      const owner = RESTORE_AREA[entity];
      return owner ? (user) => canDelete(user, owner) : isManager;
    }
    case "orders":
      if (method === "GET" && parts[0] === "rows")
        return view("orders", "job_work", "challans");
      return method === "GET" && ORDER_ID.test(parts.join("/"))
        ? view("orders")
        : area(method, "orders");
    case "job-work":
      if (method === "GET" && parts[0] === "lots")
        return view("orders", "job_work", "challans");
      if (method === "GET" && parts[0] === "next-numbers")
        return view("job_work", "challans");
      if (method === "GET" && parts[0] === "workers") return view("job_work");
      return area(method, "job_work");
    case "color-recipes":
      return area(method, "color_recipes");
    case "challans":
      return challans(method, parts);
    case "print":
      return view("challans", "job_work");
    case "masters":
      return masters(method, parts);
    case "parties":
      return view("orders", "job_work", "challans", "masters");
    case "qualities":
      return view(...ACCESS_AREAS);
    default:
      return null;
  }
}
