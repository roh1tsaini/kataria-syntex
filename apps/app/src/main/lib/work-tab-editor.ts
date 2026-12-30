import { workTabPath } from "./work-route";

/**
 * The records that are being edited by a work tab's task stack.
 *
 * Each key identifies one editable record, not one route, so two tabs can
 * keep the same register open for different records while one record never
 * has two editors at once. View and other read-only layers claim
 * nothing. New blank forms have no record yet, so separate new forms stay
 * independent.
 *
 * Only the task tokens whose shapes are known here are claims. A task stack
 * has at most three layers, the same bound the layer parser applies.
 */
const LAYER_LIMIT = 3;
const LAYER_ID = /^[A-Za-z0-9._-]{1,128}$/;
const URL_ORIGIN = "https://workspace.invalid";

function recordKey(scope: string, kind: string, id: string): string | null {
  return LAYER_ID.test(id) ? `${scope}:${kind}:${id}` : null;
}

export function workTabEditorKeys(href: string): string[] {
  if (!href.startsWith("/") || href.startsWith("//")) return [];
  let url: URL;
  try {
    url = new URL(href, URL_ORIGIN);
  } catch {
    return [];
  }
  if (url.origin !== URL_ORIGIN) return [];
  const path = workTabPath(url.pathname);
  const task = url.searchParams.get("task");
  if (!task) return [];
  const layers = task
    .split(",")
    .slice(0, LAYER_LIMIT)
    .map((part) => part.trim());
  const keys: string[] = [];
  for (const layer of layers) {
    if (path === "/challans" || path === "/job-work") {
      const match = /^(edit|draft|job-edit|type):(.+)$/.exec(layer);
      // Job work and Challans edit the same job work record.
      const key = !match
        ? null
        : match[1] === "job-edit"
          ? recordKey("/job-work", "edit", match[2]!)
          : recordKey(path, match[1]!, match[2]!);
      if (key) keys.push(key);
    } else if (path === "/orders" || path === "/users") {
      const match = /^edit:(.+)$/.exec(layer);
      const key = match ? recordKey(path, "edit", match[1]!) : null;
      if (key) keys.push(key);
    } else if (path === "/masters") {
      const match = /^form:(.+)$/.exec(layer);
      const key = match ? recordKey(path, "form", match[1]!) : null;
      if (key) keys.push(key);
    }
  }
  return keys;
}

/** True when two tab addresses expose the same editable record. */
export function workTabEditorsConflict(left: string, right: string): boolean {
  const leftKeys = workTabEditorKeys(left);
  if (leftKeys.length === 0) return false;
  const rightKeys = workTabEditorKeys(right);
  return leftKeys.some((key) => rightKeys.includes(key));
}
