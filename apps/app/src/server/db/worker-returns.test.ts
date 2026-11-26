import { describe, expect, test } from "bun:test";
import { getTableConfig } from "drizzle-orm/mysql-core";
import {
  workerArrivals,
  workerReturnEvidence,
  workerReturnOutputs,
  workerReturnSources,
  workerSendBalances,
} from "./worker-returns";

type WorkerReturnTable = Parameters<typeof getTableConfig>[0];

function column(table: WorkerReturnTable, name: string) {
  const found = getTableConfig(table).columns.find(
    (candidate) => candidate.name === name,
  );
  if (!found) throw new Error(`Missing ${getTableConfig(table).name}.${name}`);
  return found;
}

function columnNames(table: WorkerReturnTable): string[] {
  return getTableConfig(table).columns.map((entry) => entry.name);
}

function indexes(table: WorkerReturnTable) {
  return getTableConfig(table).indexes.map(({ config }) => ({
    name: config.name,
    columns: config.columns.map((entry) => {
      if (!("name" in entry) || typeof entry.name !== "string")
        throw new Error(`Unexpected SQL expression in ${config.name}`);
      return entry.name;
    }),
    unique: config.unique ?? false,
  }));
}

describe("worker-return DB schema", () => {
  test("contains the exact normalized tables and fields", () => {
    expect(columnNames(workerArrivals)).toEqual([
      "id",
      "company_id",
      "worker_id",
      "date",
      "challan_no",
      "worker_invoice_no",
      "notes",
      "gross_kg",
      "tare_kg",
      "net_kg",
      "revision",
      "created_by",
      "updated_by",
      "created_at",
      "updated_at",
    ]);
    expect(columnNames(workerReturnOutputs)).toEqual([
      "id",
      "arrival_id",
      "position",
      "batch_id",
      "matching_status",
      "recovered",
      "qc_status",
      "lot_no",
      "color_id",
      "denier",
      "cones",
      "bags",
      "gross_kg",
      "tare_kg",
      "net_kg",
      "gain_kg",
    ]);
    expect(columnNames(workerReturnSources)).toEqual([
      "output_id",
      "send_id",
      "source_batch_id",
      "net_kg",
      "cone_relation",
      "cones",
    ]);
    expect(columnNames(workerSendBalances)).toEqual([
      "send_id",
      "company_id",
      "worker_id",
      "sent_net_kg",
      "received_known_net_kg",
      "unknown_return_count",
      "settled_missing_known_net_kg",
      "unknown_missing_settlement_count",
      "sent_cones",
      "returned_same_cones_known",
      "unknown_same_cone_return_count",
      "non_comparable_return_count",
      "settled_missing_same_cones_known",
      "unknown_missing_cone_settlement_count",
      "revision",
      "physical_complete_at",
      "closed_at",
      "closed_by",
      "updated_at",
    ]);
    expect(columnNames(workerReturnEvidence)).toEqual([
      "id",
      "company_id",
      "arrival_id",
      "revision",
      "kind",
      "user_id",
      "at",
      "data",
    ]);
  });

  test("keeps unknown measurements nullable and balance totals numeric", () => {
    for (const name of ["challan_no", "notes", "gross_kg", "tare_kg", "net_kg"])
      expect(column(workerArrivals, name).notNull).toBe(false);

    for (const name of [
      "batch_id",
      "lot_no",
      "color_id",
      "denier",
      "cones",
      "bags",
      "gross_kg",
      "tare_kg",
      "net_kg",
      "gain_kg",
    ])
      expect(column(workerReturnOutputs, name).notNull).toBe(false);

    expect(column(workerReturnSources, "net_kg").notNull).toBe(false);
    expect(column(workerReturnSources, "cones").notNull).toBe(false);
    expect(column(workerSendBalances, "sent_cones").notNull).toBe(false);
    expect(column(workerSendBalances, "sent_net_kg").notNull).toBe(true);
    expect(column(workerArrivals, "revision").hasDefault).toBe(true);
    expect(column(workerSendBalances, "unknown_return_count").hasDefault).toBe(
      true,
    );
  });

  test("declares the required query and uniqueness indexes", () => {
    expect(indexes(workerArrivals)).toEqual([
      {
        name: "idx_worker_arrivals_company_date_id",
        columns: ["company_id", "date", "id"],
        unique: false,
      },
      {
        name: "idx_worker_arrivals_worker_date_id",
        columns: ["worker_id", "date", "id"],
        unique: false,
      },
    ]);
    expect(indexes(workerReturnOutputs)).toEqual([
      {
        name: "uq_worker_return_outputs_batch",
        columns: ["batch_id"],
        unique: true,
      },
      {
        name: "idx_worker_return_outputs_arrival_id",
        columns: ["arrival_id", "position", "id"],
        unique: false,
      },
      {
        name: "idx_worker_return_outputs_matching_status_id",
        columns: ["matching_status", "id"],
        unique: false,
      },
    ]);
    expect(indexes(workerReturnSources)).toEqual([
      {
        name: "idx_worker_return_sources_send_output",
        columns: ["send_id", "output_id"],
        unique: false,
      },
    ]);
    expect(indexes(workerSendBalances)).toEqual([
      {
        name: "idx_worker_send_balances_company_worker_send",
        columns: ["company_id", "worker_id", "send_id"],
        unique: false,
      },
    ]);
    expect(indexes(workerReturnEvidence)).toEqual([
      {
        name: "uq_worker_return_evidence_arrival_revision",
        columns: ["arrival_id", "revision"],
        unique: true,
      },
    ]);
  });
});
