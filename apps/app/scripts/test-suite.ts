/**
 * Runs the business app's test commands, so the unit and coverage runs share
 * one path list instead of repeating it in package.json.
 *
 * Usage: bun scripts/test-suite.ts [coverage]
 *
 * `coverage` adds the coverage and JUnit reporters the `app-tests` lane
 * uploads, and widens the run to the API contracts: CI has always received one
 * combined report, and those contracts keep no separate lane of their own.
 */
import { join } from "node:path";

const APP_DIRECTORY = join(import.meta.dir, "..");

/** Suites every run covers, the shared packages included. */
const UNIT_PATHS = [
  "./src",
  "./electron",
  "./tests/dev-mode",
  "./tests/unit",
  "../../packages/app-core/src",
  "../../packages/shared/src",
];

/** Added for the coverage run. */
const COVERAGE_PATHS = ["./tests/api"];

const COVERAGE_FLAGS = [
  "--coverage",
  "--coverage-reporter=text",
  "--coverage-reporter=lcov",
  "--reporter=junit",
  "--reporter-outfile=test-results/unit.xml",
];

/** `bun test` arguments for one run. */
export function testArgs(coverage: boolean): string[] {
  return [
    "test",
    ...(coverage ? COVERAGE_FLAGS : []),
    ...UNIT_PATHS,
    ...(coverage ? COVERAGE_PATHS : []),
  ];
}

function main(): void {
  const result = Bun.spawnSync(
    ["bun", ...testArgs(process.argv.includes("coverage"))],
    {
      cwd: APP_DIRECTORY,
      stdio: ["inherit", "inherit", "inherit"],
    },
  );
  process.exit(result.exitCode ?? 1);
}

if (import.meta.main) main();
