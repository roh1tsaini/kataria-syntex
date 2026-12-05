import { masterInputSchema } from "@kataria-syntex/shared/masters";
import type { MasterInput } from "@kataria-syntex/shared/masters";

/**
 * The stored form of a master payload, shared by the server save path, the
 * demo API and change comparison: schema trimming and casing, the implied
 * "job worker" tag when job-worker settings exist, transporter details only
 * while the party is a transporter, no party as its own broker, and a tube
 * material only on tubes.
 */
export function normalizedMasterInput(value: MasterInput): MasterInput {
  const parsed = masterInputSchema.parse(value);
  switch (parsed.kind) {
    case "party": {
      const tags = parsed.jobWorker
        ? [...new Set([...parsed.tags, "job worker"])]
        : parsed.tags;
      const transporter = tags.includes("transporter");
      return {
        ...parsed,
        tags,
        bookingStation: transporter ? parsed.bookingStation : "",
        godownAddress: transporter ? parsed.godownAddress : "",
        distanceKm: transporter ? parsed.distanceKm : null,
      };
    }
    case "tare_item":
      return parsed.type === "tube" ? parsed : { ...parsed, material: null };
    default:
      return parsed;
  }
}

/**
 * Canonical form for comparing two master payloads: the stored form with
 * tags sorted so order alone never counts as a change, and server-assigned
 * color recipe versions stripped.
 */
function canonicalMasterPayload(value: MasterInput): unknown {
  const parsed = normalizedMasterInput(value);
  switch (parsed.kind) {
    case "party":
      return { ...parsed, tags: [...parsed.tags].sort() };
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
