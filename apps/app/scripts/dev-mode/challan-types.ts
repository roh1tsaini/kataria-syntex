/** Dev mode's challan types and their numbers, by the server's rules. */
import {
  formatOperationNumber,
  readOperationNumber,
  type ChallanType,
  type ChallanTypeSetting,
} from "@kataria-syntex/shared/challan-core";
import type { ChallanTypeSave } from "@kataria-syntex/shared/challan";
import { financialYearKey } from "@kataria-syntex/shared/print-format";
import { RegisterError } from "../../src/server/modules/operation-register-rules.ts";

export type DevChallanType = Omit<
  ChallanTypeSetting,
  "nextNumber" | "nextChallanNo"
> & { companyId: string };

/** What a type already printed, for the rule that no number prints twice. */
type Printed = { challanNo: string | null; date: string };

const today = () =>
  new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const yearOf = (reset: boolean, date: string) =>
  reset ? financialYearKey(date) : "";

export function createDevChallanTypes(seeds: readonly DevChallanType[]) {
  const types = new Map(seeds.map((type) => [type.id, { ...type }]));
  const numbers = new Map<string, number>();
  const key = (typeId: string, year: string) => `${typeId}|${year}`;
  const next = (type: DevChallanType, date: string) =>
    numbers.get(key(type.id, yearOf(type.resetOnFinancialYear, date))) ?? 1;

  function owned(company: string, id: string) {
    const type = types.get(id);
    return type?.companyId === company ? type : null;
  }

  function list(company: string, date = today()): ChallanTypeSetting[] {
    return [...types.values()]
      .filter((type) => type.companyId === company)
      .map(({ companyId: _companyId, ...type }) => {
        const nextNumber = next({ ...type, companyId: company }, date);
        return {
          ...type,
          nextNumber,
          nextChallanNo: formatOperationNumber(
            type.prefix,
            nextNumber,
            type.suffix,
          ),
        };
      });
  }

  function save(
    input: ChallanTypeSave,
    id: string | null,
    printed: (typeId: string) => readonly Printed[],
  ) {
    const company = input.companyId;
    const old = id ? owned(company, id) : null;
    if (id && !old) throw new RegisterError("not_found", 404);
    if (old && old.challanType !== input.challanType)
      throw new RegisterError("invalid_request", 400);
    const name = input.name.toLowerCase();
    if (
      [...types.values()].some(
        (type) =>
          type !== old &&
          type.companyId === company &&
          type.name.toLowerCase() === name,
      )
    )
      throw new RegisterError("challan_type_taken");
    const { nextNumber, ...fields } = input;
    const typeId =
      old?.id ?? crypto.randomUUID().replaceAll("-", "").slice(-16);
    const type: DevChallanType = { ...fields, id: typeId };
    const start = nextNumber ?? (old ? next(type, today()) : 1);
    const year = financialYearKey(today());
    const renumbered =
      old &&
      (nextNumber !== undefined ||
        old.prefix !== type.prefix ||
        old.suffix !== type.suffix ||
        old.resetOnFinancialYear !== type.resetOnFinancialYear);
    if (
      renumbered &&
      printed(typeId).some(
        (row) =>
          (!type.resetOnFinancialYear || financialYearKey(row.date) === year) &&
          (readOperationNumber(row.challanNo ?? "", type.prefix, type.suffix) ??
            0) >= start,
      )
    )
      throw new RegisterError("challan_number_used");
    types.set(typeId, type);
    if (!old || nextNumber !== undefined) {
      numbers.set(key(typeId, ""), start);
      numbers.set(key(typeId, year), start);
    }
    return { id: typeId };
  }

  function remove(company: string, id: string) {
    if (!owned(company, id)) throw new RegisterError("not_found", 404);
    types.delete(id);
    for (const held of [...numbers.keys()])
      if (held.startsWith(`${id}|`)) numbers.delete(held);
  }

  function remember(typeId: string, number: number, date: string) {
    for (const year of ["", financialYearKey(date)]) {
      const held = key(typeId, year);
      numbers.set(held, Math.max(numbers.get(held) ?? 1, number + 1));
    }
  }

  function take(
    company: string,
    typeId: string,
    challanType: ChallanType,
    date: string,
  ) {
    const type = owned(company, typeId);
    if (!type) throw new RegisterError("challan_type_missing");
    if (type.challanType !== challanType)
      throw new RegisterError("invalid_request", 400);
    const number = next(type, date);
    remember(typeId, number, date);
    return {
      typeName: type.name,
      challanNo: formatOperationNumber(type.prefix, number, type.suffix),
    };
  }

  /** Moves a type's counter past a challan loaded with its number. */
  function rememberPrinted(typeId: string, printed: Printed) {
    const type = types.get(typeId);
    if (!type) return;
    const number = readOperationNumber(
      printed.challanNo ?? "",
      type.prefix,
      type.suffix,
    );
    if (number !== null) remember(typeId, number, printed.date);
  }

  return {
    list,
    save,
    remove,
    take,
    rememberPrinted,
    exportState: () => ({
      challanTypes: [...types.values()].map((type) => ({ ...type })),
      numbers: Object.fromEntries(numbers),
    }),
    replaceState(state: {
      challanTypes: readonly DevChallanType[];
      numbers: Readonly<Record<string, number>>;
    }) {
      types.clear();
      for (const type of state.challanTypes) types.set(type.id, { ...type });
      numbers.clear();
      for (const [held, value] of Object.entries(state.numbers))
        if (Number.isSafeInteger(value) && value >= 1) numbers.set(held, value);
    },
  };
}

export type DevChallanTypes = ReturnType<typeof createDevChallanTypes>;
