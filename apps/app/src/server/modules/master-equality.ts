import { masterInputSchema, type MasterInput } from "@kataria-syntex/shared";

/**
 * Canonical form for comparing two master payloads: applies schema trimming
 * and casing, includes the implied "job worker" tag when job-worker settings
 * exist, sorts tags so order alone never counts as a change, and strips
 * server-assigned color recipe versions.
 */
function canonicalMasterPayload(value: MasterInput): unknown {
  const parsed = masterInputSchema.parse(value);
  switch (parsed.kind) {
    case "party": {
      const tags = parsed.jobWorker
        ? [...new Set([...parsed.tags, "job worker"])]
        : [...parsed.tags];
      tags.sort();
      return { ...parsed, tags };
    }
    case "color":
      return {
        ...parsed,
        recipes: parsed.recipes.map((recipe) => {
          const { version, ...content } = recipe;
          void version;
          return content;
        }),
      };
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
