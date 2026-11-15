import { sql, type SQLWrapper } from "drizzle-orm";

/** Bound CASE values let one update preserve each locked row's distinct facts. */
export function caseRowValues<
  Row extends { id: string },
  Key extends keyof Row,
>(
  rows: readonly Row[],
  key: Key,
  idColumn: SQLWrapper,
  valueColumn: SQLWrapper,
) {
  if (rows.length === 0) throw new Error("empty_case_rows");
  return sql`case ${idColumn} ${sql.join(
    rows.map((row) => sql`when ${row.id} then ${row[key]}`),
    sql` `,
  )} else ${valueColumn} end`;
}
