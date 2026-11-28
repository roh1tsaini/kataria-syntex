/**
 * The task stack for a register page lives in the `task` search parameter:
 * a comma-separated list of `kind.payload` layers, oldest first. The top
 * layer is the page the user sees and interacts with.
 *
 * Layers are derived from the URL on every render, so browser/Android Back
 * and Forward walk through the open task naturally and the tab strip keeps
 * its own copy of the href per work tab. The URL is the single source of
 * truth; no separate state copy can drift.
 */

export type WorkTaskLayer =
  | { kind: "receipt"; mode: "new" }
  | { kind: "receipt"; mode: "opening" }
  | { kind: "receipt"; mode: "edit"; id: string }
  | { kind: "receipt-detail"; id: string }
  | { kind: "quality-stock" }
  | { kind: "stock"; id: string }
  | { kind: "check"; id: string }
  | { kind: "send"; id: string }
  | { kind: "history"; id: string };

export const WORK_TASK_PARAM = "task";

const ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
/** A layer stack beyond this is malformed; the extras are dropped. */
const MAX_LAYERS = 4;

function parseLayer(part: string): WorkTaskLayer | null {
  if (part === "quality-stock") return { kind: "quality-stock" };
  const separator = part.indexOf(".");
  if (separator === -1) return null;
  const kind = part.slice(0, separator);
  const payload = part.slice(separator + 1);
  switch (kind) {
    case "receipt":
      if (payload === "new") return { kind: "receipt", mode: "new" };
      if (payload === "opening") return { kind: "receipt", mode: "opening" };
      if (ID_PATTERN.test(payload))
        return { kind: "receipt", mode: "edit", id: payload };
      return null;
    case "receipt-detail":
      return ID_PATTERN.test(payload)
        ? { kind: "receipt-detail", id: payload }
        : null;
    case "stock":
      return ID_PATTERN.test(payload) ? { kind: "stock", id: payload } : null;
    case "check":
      return ID_PATTERN.test(payload) ? { kind: "check", id: payload } : null;
    case "send":
      return ID_PATTERN.test(payload) ? { kind: "send", id: payload } : null;
    case "history":
      return ID_PATTERN.test(payload) ? { kind: "history", id: payload } : null;
    default:
      return null;
  }
}

export function parseWorkTaskStack(param: string | null): WorkTaskLayer[] {
  if (!param) return [];
  const layers: WorkTaskLayer[] = [];
  for (const part of param.split(",")) {
    if (layers.length >= MAX_LAYERS) break;
    const layer = parseLayer(part.trim());
    if (layer) layers.push(layer);
  }
  return layers;
}

export function serializeWorkTaskStack(
  layers: readonly WorkTaskLayer[],
): string {
  return layers
    .map((layer) => {
      switch (layer.kind) {
        case "receipt":
          return layer.mode === "new"
            ? "receipt.new"
            : layer.mode === "opening"
              ? "receipt.opening"
              : `receipt.${layer.id}`;
        case "receipt-detail":
          return `receipt-detail.${layer.id}`;
        case "quality-stock":
          return "quality-stock";
        case "stock":
          return `stock.${layer.id}`;
        case "check":
          return `check.${layer.id}`;
        case "send":
          return `send.${layer.id}`;
        case "history":
          return `history.${layer.id}`;
      }
    })
    .join(",");
}

/** Applies a stack change to an existing params object. */
export function withWorkTaskStack(
  params: URLSearchParams,
  layers: readonly WorkTaskLayer[],
): URLSearchParams {
  const next = new URLSearchParams(params);
  if (layers.length === 0) next.delete(WORK_TASK_PARAM);
  else next.set(WORK_TASK_PARAM, serializeWorkTaskStack(layers));
  return next;
}
