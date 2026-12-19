import { masterInputSchema } from "@kataria-syntex/shared/masters";
import type { MasterInput } from "@kataria-syntex/shared/masters";

/**
 * The stored form of a master payload, shared by the server save path, the
 * demo API and change comparison: schema trimming and casing, and the implied
 * "job worker" tag when job-worker settings exist.
 */
export function normalizedMasterInput(value: MasterInput): MasterInput {
  const parsed = masterInputSchema.parse(value);
  switch (parsed.kind) {
    case "party": {
      const tags = parsed.jobWorker
        ? [...new Set([...parsed.tags, "job worker"])]
        : parsed.tags;
      return { ...parsed, tags };
    }
    default:
      return parsed;
  }
}

/**
 * Canonical form for comparing two master payloads: the stored form with
 * tags sorted so order alone never counts as a change.
 */
function canonicalMasterPayload(value: MasterInput): unknown {
  const parsed = normalizedMasterInput(value);
  switch (parsed.kind) {
    case "party":
      return { ...parsed, tags: [...parsed.tags].sort() };
    default:
      return parsed;
  }
}

export function masterInputsEqual(a: MasterInput, b: MasterInput): boolean {
  if (a.kind !== b.kind) return false;
  return (
    JSON.stringify(canonicalMasterPayload(a)) ===
    JSON.stringify(canonicalMasterPayload(b))
  );
}
