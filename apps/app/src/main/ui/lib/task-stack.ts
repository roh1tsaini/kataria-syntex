/**
 * URL-driven dedicated work pages inside the shell (spec.md, "Page workflows
 * and small popups"): the `task` search parameter holds a comma-separated
 * stack of page layers, oldest first. The nearest layer is the page on
 * screen; lower layers stay mounted and hidden beneath it.
 *
 * Layers are derived from the URL on every render, so browser and Android
 * Back walk through the open task before leaving the host page (Settings).
 * Closing a layer in an action replaces the current entry; opening
 * one pushes, so the host page stays underneath in history.
 */

export const TASK_PARAM = "task";

const MAX_LAYERS = 4;
const ID_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;
function isTaskId(value: string): boolean {
  return ID_PATTERN.test(value);
}

function parseTaskStack<T>(
  param: string | null,
  parseLayer: (part: string) => T | null,
): T[] {
  if (!param) return [];
  const layers: T[] = [];
  for (const part of param.split(",")) {
    if (layers.length >= MAX_LAYERS) break;
    const layer = parseLayer(part.trim());
    if (layer) layers.push(layer);
  }
  return layers;
}

export function withTaskStack<T>(
  params: URLSearchParams,
  layers: readonly T[],
  serialize: (layer: T) => string,
): URLSearchParams {
  const next = new URLSearchParams(params);
  if (layers.length === 0) next.delete(TASK_PARAM);
  else next.set(TASK_PARAM, layers.map(serialize).join(","));
  return next;
}

/** Layers for Settings > Security. */
export type SecurityTaskLayer =
  | { kind: "staff-new" }
  | { kind: "staff-detail"; id: string }
  | { kind: "staff-edit"; id: string }
  | { kind: "role-new" }
  | { kind: "role-edit"; id: string }
  | { kind: "staff-devices"; id: string };

function parseSecurityTaskLayer(part: string): SecurityTaskLayer | null {
  if (part === "staff-new" || part === "role-new") return { kind: part };
  const separator = part.indexOf(":");
  if (separator === -1) return null;
  const kind = part.slice(0, separator);
  const id = part.slice(separator + 1);
  if (!isTaskId(id)) return null;
  switch (kind) {
    case "staff-detail":
      return { kind, id };
    case "staff-edit":
      return { kind, id };
    case "role-edit":
      return { kind, id };
    case "staff-devices":
      return { kind, id };
    default:
      return null;
  }
}

export function serializeSecurityTaskLayer(layer: SecurityTaskLayer): string {
  switch (layer.kind) {
    case "staff-new":
    case "role-new":
      return layer.kind;
    default:
      return `${layer.kind}:${layer.id}`;
  }
}

export function parseSecurityTasks(param: string | null): SecurityTaskLayer[] {
  return parseTaskStack(param, parseSecurityTaskLayer);
}
