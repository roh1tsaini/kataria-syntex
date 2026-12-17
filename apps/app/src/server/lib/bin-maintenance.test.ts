import { expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import { purgeExpiredBin } from "./bin-maintenance";

test("purgeExpiredBin completes cleanly with zero deleted raw entries", async () => {
  let called = false;
  const client = connect({
    host: "database.example.invalid",
    username: "test",
    password: "test",
    database: "test",
    fetch: async () => {
      called = true;
      throw new Error("unexpected_sql");
    },
  });
  const db = drizzle({ client });
  expect(await purgeExpiredBin(db)).toBe(0);
  expect(called).toBe(false);
});
