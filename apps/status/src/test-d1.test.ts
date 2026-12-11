import { describe, expect, test } from "bun:test";
import { testD1 } from "./test-d1";

describe("test database harness", () => {
  test("applies every migration in the migrations folder", async () => {
    const { sqlite } = await testD1();
    const tables = sqlite
      .query<{ name: string }, []>(
        "select name from sqlite_master where type = 'table'",
      )
      .all()
      .map((row) => row.name);
    // One table from each migration, so a new file cannot be skipped.
    for (const name of [
      "status_observations",
      "status_states",
      "diagnostics",
      "diagnostic_budget",
    ])
      expect(tables).toContain(name);
  });
});
