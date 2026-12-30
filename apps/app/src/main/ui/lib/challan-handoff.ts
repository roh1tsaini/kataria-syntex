/** Addresses that open New challan for a task started on another page. */
import type { ChallanType } from "@kataria-syntex/shared/challan-core";

export type RedyeSelection = { lotId: string; cones: number };

export type ChallanHandoff = {
  /** What the new challan has to do, or null when any type fits. */
  use: ChallanType | null;
  rowIds: string[];
  redye: RedyeSelection[];
};

const HANDOFF_PARAMS = ["type", "rows", "redye"] as const;

export function newChallanHref(
  use: Extract<ChallanType, "job_work" | "delivery">,
  from: {
    rowIds?: readonly string[];
    redye?: readonly RedyeSelection[];
  } = {},
): string {
  const params = [`task=new`, `type=${use}`];
  if (from.rowIds?.length)
    params.push(`rows=${encodeURIComponent(from.rowIds.join(","))}`);
  if (from.redye?.length)
    params.push(
      `redye=${encodeURIComponent(
        from.redye.map((item) => `${item.lotId}:${item.cones}`).join(","),
      )}`,
    );
  return `/challans?${params.join("&")}`;
}

const listOf = (raw: string | null) => [
  ...new Set(
    (raw ?? "")
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean),
  ),
];

/** Null when the address carries no handoff. */
export function readChallanHandoff(
  params: URLSearchParams,
): ChallanHandoff | null {
  if (!HANDOFF_PARAMS.some((name) => params.has(name))) return null;
  const type = params.get("type");
  const redye = listOf(params.get("redye")).flatMap((part) => {
    const [lotId = "", count = ""] = part.split(":");
    const cones = Number(count);
    return lotId && Number.isSafeInteger(cones) && cones > 0
      ? [{ lotId, cones }]
      : [];
  });
  return {
    use:
      redye.length > 0 || type === "job_work"
        ? "job_work"
        : type === "delivery" || params.has("rows")
          ? "delivery"
          : null,
    rowIds: listOf(params.get("rows")),
    redye,
  };
}

/** Drops the handoff, so a later New challan starts clean. */
export function withoutChallanHandoff(
  params: URLSearchParams,
): URLSearchParams {
  const next = new URLSearchParams(params);
  for (const name of HANDOFF_PARAMS) next.delete(name);
  return next;
}
