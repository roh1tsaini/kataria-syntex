import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import { jobSendRecordSchema } from "@kataria-syntex/shared/job-work";
import type { WorkPermission } from "@kataria-syntex/shared/work-role-core";
import {
  fixtureAuth,
  fixtureWorkRoleRow,
  writeAuthority,
} from "./auth-fixture";
import { insertedRows } from "./sql-fixture";

type Row = Record<string, string | number | null>;
const copy = <Value>(value: Value): Value => structuredClone(value);
export function responsibilityFixture(
  permissions: WorkPermission[] = ["job_work.manage", "job_work.settle"],
) {
  const auth = fixtureAuth("user");
  const send = jobSendRecordSchema.parse({
    id: "send",
    companyId: "company",
    workerId: "worker",
    sourceBatchId: "original",
    number: "JW-1",
    date: "2026-11-01",
    workerName: "Worker",
    workerAddress: null,
    workerGstin: null,
    companyName: "Company",
    companyAddress: null,
    companyGstin: null,
    companyPan: null,
    companyMobile: null,
    companyTerms: null,
    ownerId: "company",
    ownerType: "company",
    ownerName: "Company",
    lotNo: null,
    denier: null,
    material: "raw",
    grossKg: 100,
    lessKg: 0,
    netKg: 100,
    allMaterialMoved: false,
    bags: 0,
    cones: null,
    capacityCones: null,
    alertDays: null,
    tubeTare: null,
    bagTare: null,
    manualLess: true,
    remarks: null,
    byName: "User",
    createdAt: "2026-11-01T00:00:00.000Z",
    rows: [],
  });
  let tables: Record<string, Row[]> = {
    companies: [{ id: "company" }],
    job_sends: [
      {
        id: send.id,
        company_id: send.companyId,
        worker_id: send.workerId,
        source_batch_id: send.sourceBatchId,
        data: JSON.stringify(send),
      },
    ],
    stock_operations: [],
    worker_missing_cases: [],
    worker_responsibility_events: [],
    worker_send_balances: [
      {
        send_id: "send",
        company_id: "company",
        worker_id: "worker",
        sent_net_kg: 100,
        sent_cones: null,
        received_known_net_kg: 80,
        unknown_return_count: 0,
        settled_missing_known_net_kg: 0,
        unknown_missing_settlement_count: 0,
        returned_same_cones_known: 0,
        unknown_same_cone_return_count: 0,
        non_comparable_return_count: 1,
        settled_missing_same_cones_known: 0,
        unknown_missing_cone_settlement_count: 0,
        revision: 1,
        physical_complete_at: null,
        closed_at: null,
        closed_by: null,
        updated_at: "2026-11-02T00:00:00.000Z",
      },
    ],
  };
  for (const step of writeAuthority(auth.userId)) {
    const table = /from `([^`]+)`/.exec(step.query.source)?.[1];
    if (table) tables[table] = [copy(step.row)];
  }
  tables.work_roles = [
    {
      ...fixtureWorkRoleRow,
      permissions: JSON.stringify(permissions),
      all_work_permissions: 0,
    },
  ];
  const device = tables.devices?.[0],
    session = tables.sessions?.[0];
  if (!device || !session) throw new Error("Missing authority fixture");
  device.user_id = auth.userId;
  session.user_id = auth.userId;
  session.device_id = auth.deviceId;
  let snapshot = copy(tables);
  const queries: string[] = [];
  let failEvents = false;
  const literal = (text: string): string | number | null => {
    const value = insertedRows({
      query: `insert into \`fixture\` (\`value\`) values (${text})`,
    })[0]?.value;
    if (
      typeof value !== "string" &&
      typeof value !== "number" &&
      value !== null
    )
      throw new Error("Invalid fixture SQL literal");
    return value;
  };
  const selectedRows = (table: string, query: string): Row[] => {
    const conditions = [
      ...query.matchAll(/`([^`]+)` = ('(?:\\.|''|[^'])*'|\d+)/g),
    ].map((item) => ({
      key: item[1] ?? "",
      value: literal(item[2] ?? "null"),
    }));
    return (tables[table] ?? []).filter((row) =>
      conditions.every(({ key, value }) => row[key] === value),
    );
  };
  const client = connect({
    host: "database.example.invalid",
    username: "test",
    password: "test",
    database: "test",
    fetch: async (_url, init) => {
      const input: unknown = JSON.parse(init?.body ?? "{}");
      if (
        !input ||
        typeof input !== "object" ||
        !("query" in input) ||
        typeof input.query !== "string"
      )
        throw new Error("Invalid fixture request");
      const query = input.query;
      queries.push(query);
      let selected: Row[] = [];
      let changed = 0;
      let errorCode: string | null = null;
      if (query === "BEGIN") snapshot = copy(tables);
      else if (query === "ROLLBACK") tables = copy(snapshot);
      else if (query !== "COMMIT") {
        const table = /^(?:select .* from|insert into|update) `([^`]+)`/.exec(
          query,
        )?.[1];
        if (!table || !Object.hasOwn(tables, table))
          throw new Error(`Unexpected fixture query: ${query}`);
        if (query.startsWith("select")) selected = selectedRows(table, query);
        else if (query.startsWith("insert")) {
          const rows = insertedRows({ query }).map((row) =>
            Object.fromEntries(
              Object.entries(row).map(([key, value]) => {
                if (
                  value !== null &&
                  typeof value !== "number" &&
                  typeof value !== "string"
                )
                  throw new Error("Invalid SQL value");
                return [key, value];
              }),
            ),
          );
          if (
            table === "worker_responsibility_events" &&
            (failEvents ||
              rows.some((row) =>
                (tables[table] ?? []).some(
                  (old) =>
                    old.user_id === row.user_id &&
                    old.operation_id === row.operation_id,
                ),
              ))
          )
            errorCode = failEvents ? "1105" : "1062";
          else {
            tables[table]?.push(...rows);
            changed = rows.length;
          }
        } else {
          selected = selectedRows(table, query.slice(query.indexOf(" where ")));
          const assignments = [
            ...query
              .slice(0, query.indexOf(" where "))
              .matchAll(
                /`([^`]+)` = ('(?:\\.|''|[^'])*'|-?\d+(?:\.\d+)?|null)/g,
              ),
          ];
          for (const row of selected)
            for (const assignment of assignments)
              row[assignment[1] ?? ""] = literal(assignment[2] ?? "null");
          changed = selected.length;
          selected = [];
        }
      }
      const fields =
        /^select (.*?) from /i
          .exec(query)?.[1]
          ?.split(", ")
          .map(
            (field) => [...field.matchAll(/`([^`]+)`/g)].at(-1)?.[1] ?? field,
          ) ?? [];
      return Response.json(
        errorCode
          ? { code: errorCode, message: "Fixture failure" }
          : {
              rows: selected.map((row) =>
                fields.map((field) =>
                  row[field] == null ? null : String(row[field]),
                ),
              ),
              types: fields.map((name) => ({
                name,
                type:
                  typeof selected[0]?.[name] === "number"
                    ? "DOUBLE"
                    : "VARCHAR",
              })),
              rowsAffected: changed,
            },
        {
          status: errorCode ? 400 : 200,
          headers: { "TiDB-Session": "responsibility-test" },
        },
      );
    },
  });
  return {
    auth,
    db: drizzle({ client }),
    queries,
    rows: (table: string) => copy(tables[table] ?? []),
    failEvents: (enabled = true) => {
      failEvents = enabled;
    },
    clearProjection: () => {
      tables.worker_send_balances = [];
    },
    setProjection: (values: Row) => {
      const row = tables.worker_send_balances?.[0];
      if (!row) throw new Error("Missing projection");
      Object.assign(row, values);
    },
  };
}
