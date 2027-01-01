/** Reads a state file from before the two fixed challans, as the
 *  `fixed_challans` migration reads the database. */
import {
  FIXED_CHALLAN_NAMES,
  isChallanNameTaken,
  type FixedChallanId,
} from "@kataria-syntex/shared/challan-core";

type Raw = Record<string, unknown>;
const isRaw = (value: unknown): value is Raw =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const list = (value: unknown) =>
  Array.isArray(value) ? value.filter(isRaw) : [];

export function withFixedChallanIds(raw: Raw): Raw {
  const old = list(raw.challanTypes);
  if (!old.some((type) => "challanType" in type)) return raw;
  const moves = new Map<unknown, { id: FixedChallanId; first: boolean }>();
  const seen = new Set<string>();
  const types = old.flatMap(({ challanType: does, ...type }): Raw[] => {
    if (does !== "delivery" && does !== "job_work") {
      const name = String(type.name);
      return [
        isChallanNameTaken(name, [])
          ? { ...type, name: `${name} (custom)` }
          : type,
      ];
    }
    // A state file keeps its types in the order they were added.
    const key = `${String(type.companyId)}|${does}`;
    const first = !seen.has(key);
    seen.add(key);
    moves.set(type.id, { id: does, first });
    return first
      ? [{ ...type, id: does, name: FIXED_CHALLAN_NAMES[does] }]
      : [];
  });
  const moved = (record: Raw): Raw => {
    const move = moves.get(record.typeId);
    return move?.first ? { ...record, typeId: move.id } : record;
  };
  const company = new Map(old.map((type) => [type.id, type.companyId]));
  return {
    ...raw,
    challanTypes: types,
    operationNumbers: Object.fromEntries(
      Object.entries(isRaw(raw.operationNumbers) ? raw.operationNumbers : {})
        .map(([key, next]): [string, unknown] | null => {
          const [typeId = "", year = ""] = key.split("|");
          const move = moves.get(typeId);
          if (!company.has(typeId) || (move && !move.first)) return null;
          return [
            `${String(company.get(typeId))}|${move?.id ?? typeId}|${year}`,
            next,
          ];
        })
        .filter((entry) => entry !== null),
    ),
    operationRecords: list(raw.operationRecords).map((row) =>
      isRaw(row.record) ? { ...row, record: moved(row.record) } : row,
    ),
    flowRecords: list(raw.flowRecords).map((row) =>
      isRaw(row.record) ? { ...row, record: moved(row.record) } : row,
    ),
    // A draft has no number yet, so any type of its kind becomes the fixed one.
    drafts: list(raw.drafts).map((draft) => {
      const move = moves.get(draft.typeId);
      return move
        ? { ...draft, typeId: move.id, typeName: FIXED_CHALLAN_NAMES[move.id] }
        : draft;
    }),
  };
}
