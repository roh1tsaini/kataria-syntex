import {
  MAX_CHALLAN_BOXES,
  MAX_JOB_WORK_LOTS,
} from "@kataria-syntex/shared/challan-core";

export const LOT_IS_FULL = `One lot holds up to ${MAX_CHALLAN_BOXES} boxes.`;

const LIMITS: Record<string, string> = {
  rows: `One challan holds up to ${MAX_CHALLAN_BOXES} boxes.`,
  boxes: LOT_IS_FULL,
  lots: `One challan holds up to ${MAX_JOB_WORK_LOTS} lots.`,
};

/**
 * Plain words for what the shared challan rules refuse. The forms mark their
 * own fields first, so this is for what no single field shows.
 */
export function challanIssueTexts(
  issues: readonly {
    code: string;
    path: readonly PropertyKey[];
    message: string;
  }[],
): string[] {
  return issues.map(({ code, path, message }) => {
    const limit = LIMITS[String(path.at(-1))];
    if (code === "too_big" && limit) return limit;
    // Only our own rules carry words for people.
    return code === "custom" && !message.startsWith("Invalid")
      ? message
      : "Check the entry and save again.";
  });
}
