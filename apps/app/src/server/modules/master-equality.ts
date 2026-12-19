import { masterInputSchema } from "@kataria-syntex/shared/masters";
import type { MasterInput } from "@kataria-syntex/shared/masters";

/**
 * The stored form of a master payload, shared by the server save path and
 * change comparison: schema trimming and casing.
 */
export function normalizedMasterInput(value: MasterInput): MasterInput {
  return masterInputSchema.parse(value);
}

export function masterInputsEqual(a: MasterInput, b: MasterInput): boolean {
  if (a.kind !== b.kind) return false;
  return (
    JSON.stringify(normalizedMasterInput(a)) ===
    JSON.stringify(normalizedMasterInput(b))
  );
}
