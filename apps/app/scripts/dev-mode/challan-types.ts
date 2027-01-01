/** Dev mode's challan types and their numbers, by the server's rules. */
import { indiaToday } from "@kataria-syntex/shared/india-time";
import {
  FIXED_CHALLAN_NAMES,
  challanTypeOf,
  firstFreeNumber,
  formatOperationNumber,
  isChallanNameTaken,
  isFixedChallan,
  readOperationNumber,
  withFixedChallans,
  type ChallanNumberCheck,
  type ChallanNumberHolder,
  type ChallanType,
  type ChallanTypeSetting,
} from "@kataria-syntex/shared/challan-core";
import type {
  ChallanTypeSave,
  TypedChallanNumber,
} from "@kataria-syntex/shared/challan";
import { financialYearKey } from "@kataria-syntex/shared/print-format";
import {
  ChallanNumberTakenError,
  RegisterError,
} from "../../src/server/modules/operation-register-rules.ts";

export type DevChallanType = Omit<
  ChallanTypeSetting,
  "challanType" | "nextNumber" | "nextChallanNo" | "ready"
> & { companyId: string };

/** One numbered challan. It holds its number while it is in the Recycle bin. */
export type DevPrintedChallan = {
  id: string;
  typeId: string | null;
  challanNo: string | null;
  date: string;
  name: string;
  deleted: boolean;
};

const yearOf = (reset: boolean, date: string) =>
  reset ? financialYearKey(date) : "";

export function createDevChallanTypes(
  seeds: readonly DevChallanType[],
  /** Every challan of a firm that still holds its number. */
  printed: (company: string) => readonly DevPrintedChallan[] = () => [],
) {
  // Every firm has its own `delivery` and `job_work`, so the firm is in the key.
  const typeKey = (company: string, id: string) => `${company}|${id}`;
  const load = (from: readonly DevChallanType[]) =>
    from.map((type): [string, DevChallanType] => [
      typeKey(type.companyId, type.id),
      { ...type },
    ]);
  const types = new Map(load(seeds));
  const numbers = new Map<string, number>();
  const key = (company: string, typeId: string, year: string) =>
    `${typeKey(company, typeId)}|${year}`;
  const counter = (type: DevChallanType, date: string) =>
    numbers.get(
      key(type.companyId, type.id, yearOf(type.resetOnFinancialYear, date)),
    ) ?? 1;
  const taken = (type: DevChallanType, date: string) =>
    printed(type.companyId).flatMap((row) => {
      if (row.typeId !== type.id) return [];
      if (
        type.resetOnFinancialYear &&
        financialYearKey(row.date) !== financialYearKey(date)
      )
        return [];
      const number = readOperationNumber(
        row.challanNo ?? "",
        type.prefix,
        type.suffix,
      );
      return number === null ? [] : [{ ...row, number }];
    });
  const freeFrom = (type: DevChallanType, date: string, from: number) =>
    firstFreeNumber(
      from,
      taken(type, date).map((row) => row.number),
    );
  const next = (type: DevChallanType, date: string) =>
    freeFrom(type, date, counter(type, date));

  function holderOf(
    type: DevChallanType,
    date: string,
    number: number,
    record: string | null,
  ): ChallanNumberHolder | null {
    const row = taken(type, date).find(
      (entry) => entry.number === number && entry.id !== record,
    );
    return row
      ? {
          challanNo: row.challanNo ?? "",
          name: row.name,
          date: row.date,
          deleted: row.deleted,
        }
      : null;
  }

  function check(
    company: string,
    typeId: string,
    input: { date: string; number: number; record: string | null },
  ): ChallanNumberCheck {
    const type = owned(company, typeId);
    if (!type) throw new RegisterError("challan_type_missing");
    return {
      holder: holderOf(type, input.date, input.number, input.record),
      next: next(type, input.date),
      after: freeFrom(type, input.date, input.number + 1),
    };
  }

  const owned = (company: string, id: string) =>
    types.get(typeKey(company, id)) ?? null;

  function list(company: string, date = indiaToday()): ChallanTypeSetting[] {
    return withFixedChallans(
      [...types.values()]
        .filter((type) => type.companyId === company)
        .map(({ companyId: _companyId, ...type }) => {
          const nextNumber = next({ ...type, companyId: company }, date);
          return {
            ...type,
            challanType: challanTypeOf(type.id),
            nextNumber,
            nextChallanNo: formatOperationNumber(
              type.prefix,
              nextNumber,
              type.suffix,
            ),
            ready: true,
          };
        }),
    );
  }

  function save(input: ChallanTypeSave, id: string | null, first: boolean) {
    const company = input.companyId;
    const old = id ? owned(company, id) : null;
    if (old && first) throw new RegisterError("challan_type_ready");
    if (!old && !first) throw new RegisterError("not_found", 404);
    const typeId = id ?? crypto.randomUUID().replaceAll("-", "").slice(-16);
    if (isFixedChallan(typeId)) {
      if (input.name !== FIXED_CHALLAN_NAMES[typeId])
        throw new RegisterError("invalid_request", 400);
    } else if (
      isChallanNameTaken(
        input.name,
        [...types.values()].flatMap((type) =>
          type !== old && type.companyId === company ? [type.name] : [],
        ),
      )
    )
      throw new RegisterError("challan_type_taken");
    const { nextNumber, ...fields } = input;
    const type: DevChallanType = { ...fields, id: typeId };
    const start = nextNumber ?? 1;
    const year = financialYearKey(indiaToday());
    const reformatted =
      old && (old.prefix !== type.prefix || old.suffix !== type.suffix);
    const used = taken(type, indiaToday()).map((row) => row.number);
    if (
      nextNumber !== undefined
        ? used.includes(nextNumber)
        : reformatted &&
          used.some((number) => number >= counter(type, indiaToday()))
    )
      throw new RegisterError("challan_number_used");
    types.set(typeKey(company, typeId), type);
    if (!old || nextNumber !== undefined) {
      numbers.set(key(company, typeId, ""), start);
      numbers.set(key(company, typeId, year), start);
    }
    return { id: typeId };
  }

  function remove(company: string, id: string) {
    if (isFixedChallan(id)) throw new RegisterError("invalid_request", 400);
    if (!types.delete(typeKey(company, id)))
      throw new RegisterError("not_found", 404);
    for (const held of [...numbers.keys()])
      if (held.startsWith(key(company, id, ""))) numbers.delete(held);
  }

  function remember(type: DevChallanType, number: number, date: string) {
    for (const year of ["", financialYearKey(date)]) {
      const held = key(type.companyId, type.id, year);
      numbers.set(held, Math.max(numbers.get(held) ?? 1, number + 1));
    }
  }

  /**
   * Settles the number a challan is saved with, as the server does. Nothing
   * moves until `commit`, which the caller runs once the rest of the save holds.
   */
  function claim(input: {
    company: string;
    recordId: string;
    typeId: string;
    challanType: ChallanType;
    date: string;
    typed?: TypedChallanNumber;
    previous: { challanNo: string; typeName: string; date: string } | null;
  }): { typeName: string; challanNo: string; commit: () => void } {
    const { recordId, typeId, date, typed, previous } = input;
    const keep = previous && { ...previous, commit: () => undefined };
    const sameYear =
      previous && financialYearKey(previous.date) === financialYearKey(date);
    const type = owned(input.company, typeId);
    if (keep && !typed && (sameYear || !type)) return keep;
    if (!type) throw new RegisterError("challan_type_missing");
    if (challanTypeOf(typeId) !== input.challanType)
      throw new RegisterError("invalid_request", 400);
    const own = previous
      ? readOperationNumber(previous.challanNo, type.prefix, type.suffix)
      : null;
    if (previous && typed && own === null)
      throw new RegisterError("invalid_request", 400);
    const number = typed?.number ?? (previous ? own : next(type, date));
    const moved = type.resetOnFinancialYear && !sameYear;
    if (number !== null && (number !== own || moved)) {
      const holder = holderOf(type, date, number, recordId);
      if (holder) throw new ChallanNumberTakenError(holder);
    }
    if (keep && !typed) return keep;
    if (number === null) throw new RegisterError("invalid_request", 400);
    return {
      typeName: previous?.typeName || type.name,
      challanNo: formatOperationNumber(type.prefix, number, type.suffix),
      commit: () => {
        if (!typed || typed.continues) return remember(type, number, date);
        // Typing the very number that is next is the same as leaving it alone.
        for (const year of ["", financialYearKey(date)]) {
          const held = key(type.companyId, typeId, year);
          if (numbers.get(held) === number) numbers.set(held, number + 1);
        }
      },
    };
  }

  /** Moves a type's counter past a challan loaded with its number. */
  function rememberPrinted(printed: {
    companyId: string;
    typeId: string;
    challanNo: string | null;
    date: string;
  }) {
    const type = owned(printed.companyId, printed.typeId);
    if (!type) return;
    const number = readOperationNumber(
      printed.challanNo ?? "",
      type.prefix,
      type.suffix,
    );
    if (number !== null) remember(type, number, printed.date);
  }

  return {
    list,
    save,
    remove,
    check,
    claim,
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
      for (const [held, type] of load(state.challanTypes))
        types.set(held, type);
      numbers.clear();
      for (const [held, value] of Object.entries(state.numbers))
        if (Number.isSafeInteger(value) && value >= 1) numbers.set(held, value);
    },
  };
}

export type DevChallanTypes = ReturnType<typeof createDevChallanTypes>;
