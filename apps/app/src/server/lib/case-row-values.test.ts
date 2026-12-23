import { expect, test } from "bun:test";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { operationRecords } from "../db/schema";
import { caseRowValues } from "./case-row-values";

test("bulk updates bind row identities and text rather than interpolating SQL", () => {
  const rows = [
    { id: "first", lot: "LOT-1" },
    { id: "second' OR 1=1", lot: "'); DROP TABLE operation_records; --" },
    { id: "third", lot: null },
  ];
  const query = new MySqlDialect().sqlToQuery(
    caseRowValues(rows, "lot", operationRecords.id, operationRecords.data),
  );
  expect(query.sql).not.toContain("DROP TABLE");
  expect(query.sql).not.toContain("OR 1=1");
  expect(query.params).toEqual([
    "first",
    "LOT-1",
    "second' OR 1=1",
    "'); DROP TABLE operation_records; --",
    "third",
    null,
  ]);
  expect(query.sql).toContain("else `operation_records`.`data` end");
});
