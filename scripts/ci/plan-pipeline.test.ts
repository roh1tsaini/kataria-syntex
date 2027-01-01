import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { YAML } from "bun";
import {
  PUSH_IGNORE_PATHS,
  PlanError,
  compareVersions,
  computeCacheKeys,
  computePlan,
  createGitRunner,
  fetchLiveRelease,
  formatOutputs,
  needsLiveReleaseCheck,
  normalizeAppOrigin,
  planOutputs,
  renderStepSummary,
  resolveChangedFiles,
  runPlanner,
  type DispatchTarget,
  type GitRunner,
  type Network,
  type PlanInput,
} from "./plan-pipeline";

const ROOT = join(import.meta.dir, "../..");
const MAIN = "refs/heads/main";
const UI = "apps/app/src/main/App.tsx";

const LIVE = (version: string) => ({ kind: "live" as const, version });

/** A main push at version 0.71 with 0.71 live, as workflow outputs. */
function plan(
  changedFiles: string[] | null,
  overrides: Partial<PlanInput> = {},
) {
  const result = computePlan({
    event: "push",
    ref: MAIN,
    changedFiles,
    dispatchTarget: "auto",
    appVersion: "0.71",
    minAppVersion: "0.71",
    appUrl: "https://app.example.invalid",
    liveRelease: LIVE("0.71"),
    cacheKeys: { checks: "1111111111111111", web: "2222222222222222" },
    ...overrides,
  });
  return {
    ...planOutputs(result),
    first_notice: result.notices[0] ?? "",
    summary: renderStepSummary(result),
  } as Record<string, string>;
}

const LANES = {
  run_checks: "checks",
  check_packages: "packages",
  check_hooks: "hooks",
  check_ci: "ci",
  format_full: "format",
  run_web: "web",
  run_app_tests: "tests",
  run_app_browser: "browser",
  run_app_build: "build",
  run_electron_build: "electron",
  deploy_web: "deploy-web",
  deploy_app: "deploy-app",
  run_desktop: "desktop",
  run_android: "android",
  publish_releases: "publish",
};

function lanes(result: Record<string, unknown>): string {
  return Object.entries(LANES)
    .filter(([key]) => result[key] === "true")
    .map(([, name]) => name)
    .join(" ");
}

const WEB = "--filter=@kataria-syntex/web...";
const APP = "--filter=@kataria-syntex/threads...";
const ANDROID = "--filter=@kataria-syntex/android...";

const APP_LANES = "tests browser build electron";

describe("a push to main runs only what its files touch", () => {
  const cases: [files: string[], lanes: string, filters: string][] = [
    [[], "", ""],
    [["README.md"], "checks", ""],
    [["apps/app/design.md", "apps/web/design.md"], "checks", ""],
    [["design-compare/a.html", "apps/web/design-compare/b.html"], "", ""],
    [["design-compare/notes.md"], "", ""],
    [[".gitignore", ".gitattributes", "LICENSE"], "", ""],
    [[".prettierrc.json"], "checks format", ""],
    [[".husky/pre-commit"], "checks hooks", ""],
    [["scripts/ci/plan-pipeline.ts"], "checks ci", ""],
    [["scripts/ci/ensure-d1-database.ts"], "checks ci web", WEB],
    [["scripts/ci/ensure-r2-bucket.ts"], "checks ci tests", APP],
    [
      [".github/actions/setup-playwright/action.yml"],
      "checks ci web browser",
      `${APP} ${WEB}`,
    ],
    [
      [".github/workflows/pipeline.yml"],
      "checks ci web tests build electron",
      `${APP} ${WEB}`,
    ],
    [["eslint.config.mjs"], "checks packages", "ALL"],
    [["turbo.json"], "checks web tests build electron", "ALL"],
    [["bunfig.toml"], "checks packages web tests build electron", "ALL"],
    [
      ["bun.lock"],
      `checks packages format web ${APP_LANES} deploy-web deploy-app`,
      "ALL",
    ],
    [
      ["packages/shared/src/orders.ts"],
      `checks packages web ${APP_LANES} deploy-web deploy-app`,
      `${APP} ${WEB}`,
    ],
    [
      ["packages/brand-new/index.ts"],
      `checks packages web ${APP_LANES} deploy-web deploy-app`,
      `${APP} ${WEB}`,
    ],
    [
      ["packages/app-core/src/api.ts"],
      `checks packages ${APP_LANES} deploy-app`,
      APP,
    ],
    [["apps/web/src/app/page.tsx"], "checks web deploy-web", WEB],
    [["apps/android/capacitor.config.ts"], "checks", ANDROID],
    [["apps/app/eslint.config.mjs"], "checks", APP],
    [["apps/app/tests/api/orders.test.ts"], "checks tests", APP],
    [["apps/app/src/server/lib/otp.test.ts"], "checks tests", APP],
    [["apps/app/tests/ui/orders.spec.ts"], "checks browser", APP],
    [["apps/app/scripts/dev-mode/ai.ts"], "checks tests browser", APP],
    [["apps/app/electron/main.ts"], "checks tests build electron", APP],
    [["apps/app/src/server/worker.ts"], "checks tests build deploy-app", APP],
    [["apps/app/drizzle/0001.sql"], "checks tests build deploy-app", APP],
    [["apps/app/scripts/publish-releases.ts"], "checks tests", APP],
    [[UI], `checks ${APP_LANES} deploy-app`, APP],
    [["apps/app/index.html"], `checks ${APP_LANES} deploy-app`, APP],
    [
      ["apps/web/src/app/page.tsx", UI, "README.md"],
      `checks web ${APP_LANES} deploy-web deploy-app`,
      `${APP} ${WEB}`,
    ],
  ];
  test.each(cases)("%p", (files, expected, filters) => {
    const result = plan(files);
    expect(lanes(result)).toBe(expected);
    expect(result.turbo_filters).toBe(filters);
  });

  test("an unknown base validates and deploys everything", () => {
    const result = plan(null);
    expect(lanes(result)).toBe(
      `checks packages hooks ci format web ${APP_LANES} deploy-web deploy-app`,
    );
    expect(result.first_notice).toContain("Changed files are unknown");
  });
});

test("the push trigger ignores exactly the paths the planner ignores", () => {
  const workflow = YAML.parse(
    readFileSync(join(ROOT, ".github/workflows/pipeline.yml"), "utf8"),
  ) as { on: { push: { "paths-ignore": string[] }; pull_request: object } };
  expect([...workflow.on.push["paths-ignore"]].sort()).toEqual(
    [...PUSH_IGNORE_PATHS].sort(),
  );
  // The required gate must resolve for every pull request.
  expect(workflow.on.pull_request).not.toHaveProperty("paths-ignore");
  expect(workflow.on.pull_request).not.toHaveProperty("paths");
});

test("the format step gets the file list up to 200 files, then a full run", () => {
  const files = Array.from({ length: 200 }, (_, i) => `apps/web/src/${i}.ts`);
  expect(JSON.parse(plan(files).changed_files_json ?? "")).toEqual(files);
  const more = plan([...files, "apps/web/src/last.ts"]);
  expect(more.format_full).toBe("true");
  expect(more.changed_files_json).toBe("[]");
});

describe("only main deploys", () => {
  test.each([
    ["pull_request", "refs/pull/7/merge"],
    ["push", "refs/heads/topic"],
  ] as const)("%s on %s validates and never deploys", (event, ref) => {
    for (const files of [null, ["bun.lock"]]) {
      const result = plan(files, {
        event,
        ref,
        appVersion: "0.72",
        liveRelease: undefined,
      });
      expect(lanes(result)).toContain("web tests browser build electron");
      expect(lanes(result)).not.toMatch(/deploy|publish|desktop|android/);
      expect(result.publish_releases).toBe("false");
    }
  });
});

describe("releases", () => {
  const release = `checks ${APP_LANES} deploy-app desktop publish`;
  const withApk = `checks ${APP_LANES} deploy-app desktop android publish`;

  test("a version above the live one publishes without an APK", () => {
    const result = plan([UI], { appVersion: "0.72" });
    expect(lanes(result)).toBe(release);
    expect(result.publish_releases).toBe("true");
  });

  test("a native Android change or a first release adds the APK", () => {
    expect(
      lanes(plan(["apps/android/capacitor.config.ts"], { appVersion: "0.72" })),
    ).toBe(withApk);
    const first = plan([UI], { liveRelease: { kind: "missing" } });
    expect(lanes(first)).toBe(withApk);
    expect(first.turbo_filters).toBe(`${ANDROID} ${APP}`);
  });

  test("the version already live skips packaging and says so", () => {
    const result = plan([UI]);
    expect(result.publish_releases).toBe("false");
    expect(result.first_notice).toContain("already live on R2");
    expect(result.summary).toContain("- Note: App version 0.71");
  });

  test("a downgrade, an invalid or an unread live version stops the plan", () => {
    expect(() => plan([UI], { liveRelease: LIVE("0.100") })).toThrow(
      "refusing to publish a downgrade",
    );
    expect(() => plan([UI], { liveRelease: LIVE("1.2.3") })).toThrow(PlanError);
    expect(() => plan([UI], { liveRelease: undefined })).toThrow(
      "live release version is required",
    );
  });

  test("R2 is asked only for a push to main that may be a release", () => {
    const check = (overrides: object) =>
      needsLiveReleaseCheck({
        event: "push",
        ref: MAIN,
        dispatchTarget: "auto",
        changedFiles: [UI],
        ...overrides,
      });
    expect(check({})).toBe(true);
    expect(check({ changedFiles: null })).toBe(true);
    expect(check({ event: "workflow_dispatch" })).toBe(true);
    expect(check({ changedFiles: ["apps/web/a.ts"] })).toBe(false);
    expect(check({ changedFiles: ["apps/app/src/server/a.ts"] })).toBe(false);
    expect(check({ event: "pull_request" })).toBe(false);
    expect(check({ ref: "refs/heads/topic" })).toBe(false);
    expect(check({ event: "workflow_dispatch", dispatchTarget: "all" })).toBe(
      false,
    );
  });
});

describe("manual targets", () => {
  const everyCheck = "checks packages hooks ci format web";
  const targets: [DispatchTarget, string, string][] = [
    ["web", "checks web deploy-web", WEB],
    ["app", "checks tests browser build deploy-app", APP],
    ["desktop", "checks tests build electron desktop", APP],
    ["android", "checks build android", `${ANDROID} ${APP}`],
    [
      "native",
      `checks ${APP_LANES} deploy-app desktop android publish`,
      `${ANDROID} ${APP}`,
    ],
    [
      "all",
      `${everyCheck} ${APP_LANES} deploy-web deploy-app desktop android publish`,
      "ALL",
    ],
    ["validate", `${everyCheck} ${APP_LANES}`, "ALL"],
    // Automatic runs follow the changed files.
    ["auto", "checks web deploy-web", WEB],
  ];
  test.each(targets)("%s", (dispatchTarget, expected, filters) => {
    const result = plan(["apps/web/a.ts"], {
      event: "workflow_dispatch",
      dispatchTarget,
      liveRelease: undefined,
    });
    expect(lanes(result)).toBe(expected);
    expect(result.turbo_filters).toBe(filters);
  });

  test("deploying targets need main, packaging alone does not", () => {
    const from = (dispatchTarget: DispatchTarget) => () =>
      plan(null, {
        event: "workflow_dispatch",
        ref: "refs/heads/topic",
        dispatchTarget,
      });
    for (const target of ["all", "native", "web", "app"] as const)
      expect(from(target)).toThrow("must run from main");
    expect(lanes(from("desktop")())).toContain("desktop");
    expect(lanes(from("android")())).toContain("android");
  });
});

describe("versions and the app address", () => {
  test("each version part counts as a whole number", () => {
    expect(compareVersions("2.10", "2.9")).toBeGreaterThan(0);
    expect(compareVersions("0.99", "1.0")).toBeLessThan(0);
    expect(compareVersions("2.5", "2.5")).toBe(0);
    expect(() => compareVersions("2.5.1", "2.5")).toThrow(PlanError);
  });

  test("the update floor may not sit above the version", () => {
    expect(() => plan([UI], { minAppVersion: "0.72" })).toThrow(
      "is above version",
    );
  });

  test("the address becomes an HTTPS origin or fails", () => {
    for (const raw of ["app.example.com", " https://app.example.com/ "])
      expect(normalizeAppOrigin(raw)).toBe("https://app.example.com");
    for (const raw of ["http://app.example.com", "app.example.com/path"])
      expect(() => normalizeAppOrigin(raw)).toThrow(PlanError);
  });

  test("only a plan that deploys or packages the app needs it", () => {
    const appUrl = "";
    expect(() => plan([UI], { appUrl })).toThrow("APP_URL");
    expect(() => plan(["apps/app/electron/main.ts"], { appUrl })).toThrow(
      "APP_URL",
    );
    expect(lanes(plan(["apps/web/a.ts"], { appUrl }))).toContain("deploy-web");
  });
});

describe("workflow outputs", () => {
  test("the workflow reads only outputs the planner writes", () => {
    const workflow = readFileSync(
      join(ROOT, ".github/workflows/pipeline.yml"),
      "utf8",
    );
    const written = Object.keys(plan([UI]));
    const read = [
      ...workflow.matchAll(
        /(?:needs\.plan|steps\.plan)\.outputs\.([a-z0-9_]+)/g,
      ),
    ].map(([, name]) => name);
    expect(read.length).toBeGreaterThan(20);
    for (const name of read) expect(written).toContain(name ?? "");
  });

  test("handoff files are kept only for lanes that use them", () => {
    const handoff = (files: string[], overrides = {}) => {
      const result = plan(files, overrides);
      return [
        result.upload_app_renderer,
        result.upload_app_electron,
        result.uses_handoff_artifacts,
      ].join(" ");
    };
    expect(handoff(["apps/app/electron/main.ts"])).toBe("false false false");
    expect(handoff(["apps/web/a.ts"])).toBe("false false true");
    expect(handoff([UI])).toBe("true false true");
    expect(handoff([UI], { appVersion: "0.72" })).toBe("true true true");
  });

  test("a value with a newline can never add a key", () => {
    expect(formatOutputs({ a: "1", b: "x" })).toBe("a=1\nb=x\n");
    expect(() => formatOutputs({ a: "1\nrun_web=true" })).toThrow(PlanError);
  });
});

/** Answers each git command from a table; anything else fails. */
function fakeGit(answers: Record<string, string>): GitRunner {
  return (args) => {
    const stdout = answers[args.join(" ")];
    return { ok: stdout !== undefined, stdout: stdout ?? "" };
  };
}

describe("changed files", () => {
  const PUSH = {
    "cat-file -e aaa^{commit}": "",
    "merge-base --is-ancestor aaa bbb": "",
    "diff --name-only -z aaa bbb": 'a b.ts\0é "q".ts\0',
  };
  const resolve = (
    event: PlanInput["event"],
    answers: Record<string, string>,
    base = "aaa",
    dispatchTarget: DispatchTarget = "auto",
  ) =>
    resolveChangedFiles(
      {
        event,
        dispatchTarget,
        pushBefore: base,
        prBaseSha: base,
        pushSha: "bbb",
      },
      fakeGit(answers),
    );

  test("a push, a pull request and a manual run use their own base", () => {
    expect(resolve("push", PUSH).changedFiles).toEqual(["a b.ts", 'é "q".ts']);
    expect(
      resolve("pull_request", {
        "cat-file -e aaa^{commit}": "",
        "merge-base aaa bbb": "ccc",
        "diff --name-only -z aaa...bbb": "x.ts\0",
      }).changedFiles,
    ).toEqual(["x.ts"]);
    expect(
      resolve("workflow_dispatch", {
        "cat-file -e HEAD~1^{commit}": "",
        "diff --name-only -z HEAD~1 HEAD": "y.ts\0",
      }).changedFiles,
    ).toEqual(["y.ts"]);
  });

  test("a base that cannot be trusted means every lane", () => {
    const without = (key: keyof typeof PUSH) => {
      const { [key]: _gone, ...rest } = PUSH;
      return rest;
    };
    const unknown = [
      resolve("push", PUSH, ""),
      resolve("push", PUSH, "0000000"),
      resolve("push", without("cat-file -e aaa^{commit}")),
      resolve("push", without("merge-base --is-ancestor aaa bbb")),
      resolve("push", without("diff --name-only -z aaa bbb")),
      resolve("pull_request", PUSH, ""),
      resolve("pull_request", {}),
      resolve("pull_request", { "cat-file -e aaa^{commit}": "" }),
      resolve("workflow_dispatch", {}),
    ];
    for (const { changedFiles, notes } of unknown) {
      expect(changedFiles).toBeNull();
      expect(notes[0]).toContain("Falling back to every validation");
    }
    expect(resolve("workflow_dispatch", {}, "aaa", "web").notes).toEqual([]);
  });
});

describe("cache keys", () => {
  test("the real repository gives two different content keys", () => {
    const keys = computeCacheKeys(createGitRunner(ROOT), "commit-sha");
    expect(keys.checks).toMatch(/^[0-9a-f]{16}$/);
    expect(keys.web).toMatch(/^[0-9a-f]{16}$/);
    expect(keys.checks).not.toBe(keys.web);
  });

  test("a git failure falls back to the commit", () => {
    const commit = "0123456789abcdef0123";
    expect(computeCacheKeys(fakeGit({}), commit)).toEqual({
      checks: "0123456789abcdef",
      web: "0123456789abcdef",
    });
  });
});

/** Serves the answers in order; an Error answer is a network failure. */
function fakeNetwork(...answers: (Response | Error)[]) {
  const calls: string[] = [];
  const network: Network = {
    sleep: async () => {},
    fetch: async (url) => {
      calls.push(url);
      const answer = answers[calls.length - 1];
      if (!answer || answer instanceof Error)
        throw answer ?? new Error("unexpected request");
      return answer;
    },
  };
  return { network, calls };
}

describe("the live release on R2", () => {
  const ORIGIN = "https://app.example.com";
  const status = (code: number) => new Response("", { status: code });

  test("a version, or a first release on 404", async () => {
    const live = fakeNetwork(Response.json({ version: "2.5" }));
    expect(await fetchLiveRelease(ORIGIN, "sha 1", live.network)).toEqual(
      LIVE("2.5"),
    );
    expect(live.calls).toEqual([
      `${ORIGIN}/releases/app/android/latest.json?check=sha%201`,
    ]);
    const first = fakeNetwork(status(404));
    expect(await fetchLiveRelease(ORIGIN, "s", first.network)).toEqual({
      kind: "missing",
    });
  });

  test("a passing failure is retried", async () => {
    const { network, calls } = fakeNetwork(
      status(503),
      new Error("reset"),
      Response.json({ version: "2.5" }),
    );
    expect(await fetchLiveRelease(ORIGIN, "s", network)).toEqual(LIVE("2.5"));
    expect(calls.length).toBe(3);
  });

  test("nothing else ever reads as a release", async () => {
    const failing: [(Response | Error)[], number, string][] = [
      [[status(500), status(502), status(503)], 3, "HTTP 503"],
      [[new Error("a"), new Error("b"), new Error("c")], 3, "network error: c"],
      [[status(403)], 1, "HTTP 403"],
      [[new Response("<html>")], 1, "not valid JSON"],
      [[Response.json({ version: "2.5.1" })], 1, "invalid version"],
      [[Response.json(null)], 1, "invalid version"],
    ];
    for (const [answers, requests, message] of failing) {
      const { network, calls } = fakeNetwork(...answers);
      await expect(fetchLiveRelease(ORIGIN, "s", network)).rejects.toThrow(
        message,
      );
      expect(calls.length).toBe(requests);
    }
  });
});

describe("the whole planner", () => {
  async function run(
    files: string[],
    options: {
      manifest?: object;
      env?: Record<string, string>;
      answers?: Response[];
    } = {},
  ) {
    const root = mkdtempSync(join(tmpdir(), "plan-pipeline-"));
    mkdirSync(join(root, "apps/app"), { recursive: true });
    writeFileSync(
      join(root, "apps/app/package.json"),
      JSON.stringify(
        options.manifest ?? { version: "2.6", minAppVersion: "2.0" },
      ),
    );
    const { network, calls } = fakeNetwork(...(options.answers ?? []));
    const logs: string[] = [];
    const output = join(root, "output");
    const summary = join(root, "summary");
    const done = runPlanner({
      env: {
        EVENT_NAME: "push",
        GITHUB_REF: MAIN,
        PUSH_BEFORE: "aaa",
        PUSH_SHA: "bbb",
        APP_URL: "app.example.com",
        GITHUB_OUTPUT: output,
        GITHUB_STEP_SUMMARY: summary,
        ...options.env,
      },
      root,
      git: fakeGit({
        "cat-file -e aaa^{commit}": "",
        "merge-base --is-ancestor aaa bbb": "",
        "diff --name-only -z aaa bbb": files.join("\0"),
      }),
      network,
      log: (line) => logs.push(line),
    });
    return { done, calls, logs, output, summary };
  }

  test("a release push writes its outputs and summary", async () => {
    const { done, calls, logs, output, summary } = await run([UI], {
      answers: [Response.json({ version: "2.5" })],
    });
    await done;
    expect(calls.length).toBe(1);
    const written = readFileSync(output, "utf8");
    expect(written).toContain("publish_releases=true\n");
    expect(written).toContain("app_origin=https://app.example.com\n");
    expect(written).toContain("app_version=2.6\n");
    expect(readFileSync(summary, "utf8")).toContain("- Release: v2.6");
    expect(logs.at(-1)).toContain("release: v2.6");
  });

  test("a website push never asks R2", async () => {
    const { done, calls } = await run(["apps/web/a.ts"]);
    await done;
    expect(calls).toEqual([]);
  });

  test("a bad manifest or event stops before the network", async () => {
    const bad: Parameters<typeof run>[1][] = [
      { manifest: {} },
      { manifest: { version: "2.6", minAppVersion: "2.7" } },
      { env: { EVENT_NAME: "schedule" } },
      { env: { DISPATCH_TARGET: "ios" } },
    ];
    for (const options of bad) {
      const { done, calls } = await run([UI], options);
      await expect(done).rejects.toThrow(PlanError);
      expect(calls).toEqual([]);
    }
  });
});
