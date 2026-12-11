import { describe, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CACHE_KEY_PATHS,
  PlanError,
  checksCacheKeyPaths,
  classifyPaths,
  compareVersions,
  computeCacheKeys,
  computePlan,
  createGitRunner,
  fetchLiveRelease,
  fallbackCacheKey,
  hashCacheKey,
  needsLiveReleaseCheck,
  normalizeAppOrigin,
  parseDispatchTarget,
  parseEvent,
  planOutputs,
  pushIgnorePaths,
  readAppDirectories,
  readAppDirectoriesFromGit,
  readAppManifest,
  resolveChangedFiles,
  runPlanner,
  turboFilterOutput,
  writePlanOutputs,
  type GitRunner,
  type PipelinePlan,
  type PlanInput,
  type VersionedRelease,
} from "./plan-pipeline";

const REPO_ROOT = join(import.meta.dir, "../..");

const CACHE_KEYS = {
  checks: "1111111111111111",
  web: "2222222222222222",
  docs: "3333333333333333",
};

const WEB_FILTER = "@kataria-syntex/web...";
const DOCS_FILTER = "@kataria-syntex/docs...";
const STATUS_FILTER = "@kataria-syntex/status...";
const APP_FILTER = "@kataria-syntex/biz-app...";
const ANDROID_FILTER = "@kataria-syntex/android...";

const LIVE_071: VersionedRelease = { kind: "live", version: "0.71" };

/** A main-branch push of the given files at 0.71 with 0.71 live. */
function plan(
  changedFiles: string[] | null,
  overrides: Partial<PlanInput> = {},
): PipelinePlan {
  return computePlan({
    event: "push",
    ref: "refs/heads/main",
    changedFiles,
    appVersion: "0.71",
    minAppVersion: "0.71",
    appUrl: "https://app.example.invalid",
    liveRelease: LIVE_071,
    cacheKeys: CACHE_KEYS,
    ...overrides,
  });
}

/** Lane flags only, so an assertion reads as the lanes it expects. */
function lanes(result: PipelinePlan): string[] {
  const names: string[] = [];
  if (result.runChecks) names.push("checks");
  if (result.checkPackages) names.push("packages");
  if (result.checkHooks) names.push("hooks");
  if (result.checkCi) names.push("ci");
  if (result.runWeb) names.push("web");
  if (result.runDocs) names.push("docs");
  if (result.runStatus) names.push("status");
  if (result.runAppTests) names.push("app-tests");
  if (result.runAppBrowser) names.push("app-browser");
  if (result.runAppBuild) names.push("app-build");
  if (result.runElectronBuild) names.push("electron");
  return names;
}

function deploys(result: PipelinePlan): string[] {
  const names: string[] = [];
  if (result.deployWeb) names.push("web");
  if (result.deployApp) names.push("app");
  if (result.deployDocs) names.push("docs");
  if (result.runDesktop) names.push("desktop");
  if (result.runAndroid) names.push("android");
  if (result.publishReleases) names.push("releases");
  return names;
}

describe("ignored and documentation-only changes", () => {
  test("a docs-only pull request checks formatting and nothing else", () => {
    const result = plan(["README.md"], {
      event: "pull_request",
      ref: "refs/pull/7/merge",
    });
    expect(lanes(result)).toEqual(["checks"]);
    expect(deploys(result)).toEqual([]);
    expect(result.formatFull).toBe(false);
    expect(turboFilterOutput(result)).toBe("");
    expect(result.summary).toContain("checks: format");
    expect(result.summary).not.toContain("typecheck");
    expect(result.changedFilesJson).toBe('["README.md"]');
    expect(result.isRelease).toBe(false);
    expect(result.usesHandoffArtifacts).toBe(false);
  });

  test("changed Markdown inside a workspace still only runs Prettier", () => {
    const result = plan(["apps/app/README.md", "apps/web/design.md"]);
    expect(lanes(result)).toEqual(["checks"]);
    expect(deploys(result)).toEqual([]);
  });

  test("scratch directories never need Prettier, so no lane runs", () => {
    const result = plan([
      "demos/mobile-ios-circle-sidebar.html",
      "design-compare/astra-challan-compare.html",
      "apps/web/design-compare/bunny.html",
    ]);
    expect(lanes(result)).toEqual([]);
    expect(deploys(result)).toEqual([]);
    expect(result.changedFilesJson).toBe(
      '["demos/mobile-ios-circle-sidebar.html","design-compare/astra-challan-compare.html","apps/web/design-compare/bunny.html"]',
    );
  });

  test("a demo Markdown file does not start the checks lane", () => {
    expect(plan(["demos/notes.md"]).runChecks).toBe(false);
  });

  test("gitignore, gitattributes and the licence need no lane", () => {
    const result = plan([".gitignore", ".gitattributes", "LICENSE"]);
    expect(lanes(result)).toEqual([]);
  });

  test("an empty change list stays idle", () => {
    expect(plan([]).runChecks).toBe(false);
    expect(plan([]).changedFilesJson).toBe("[]");
  });
});

describe("workflow trigger", () => {
  // A YAML trigger cannot import the planner's lists, so this test is what
  // keeps the push filter and the planner's ignored paths in step: a path on
  // one side only is either a wasted run or a skipped gate.
  const workflow = Bun.YAML.parse(
    readFileSync(join(REPO_ROOT, ".github/workflows/pipeline.yml"), "utf8"),
  ) as {
    on?: {
      push?: { "paths-ignore"?: string[] };
      pull_request?: Record<string, unknown>;
    };
  };

  test("the push trigger ignores exactly the paths the planner ignores", () => {
    const pathsIgnore = workflow.on?.push?.["paths-ignore"] ?? [];
    expect([...pathsIgnore].sort()).toEqual([...pushIgnorePaths()].sort());
  });

  test("pull requests keep every path so the gate always resolves", () => {
    const pullRequest = workflow.on?.pull_request ?? {};
    expect(Object.keys(pullRequest)).not.toContain("paths");
    expect(Object.keys(pullRequest)).not.toContain("paths-ignore");
  });
});

describe("website, docs, status and Android changes", () => {
  test("a website change builds, validates and deploys the website", () => {
    const result = plan(["apps/web/src/app/page.tsx"]);
    expect(lanes(result)).toEqual(["checks", "web"]);
    expect(deploys(result)).toEqual(["web"]);
    expect(result.turboFilters).toEqual([WEB_FILTER]);
    expect(result.changedFilesJson).toBe('["apps/web/src/app/page.tsx"]');
  });

  test("the shared-documents site deploys only its own Worker", () => {
    const result = plan(["apps/docs/app/doc/route.ts"]);
    expect(lanes(result)).toEqual(["checks", "docs"]);
    expect(deploys(result)).toEqual(["docs"]);
    expect(result.turboFilters).toEqual([DOCS_FILTER]);
  });

  test("the status page validates without a deploy job", () => {
    const result = plan(["apps/status/src/app/page.tsx"]);
    expect(lanes(result)).toEqual(["checks", "status"]);
    expect(deploys(result)).toEqual([]);
    expect(result.turboFilters).toEqual([STATUS_FILTER]);
  });

  test("an Android change checks the live version first", () => {
    const result = plan(["apps/android/app/src/main/AndroidManifest.xml"]);
    expect(lanes(result)).toEqual(["checks"]);
    expect(deploys(result)).toEqual([]);
    expect(result.turboFilters).toEqual([ANDROID_FILTER]);
    expect(result.isRelease).toBe(false);
  });

  test("a bumped Android change publishes a native release", () => {
    const result = plan(["apps/android/app/src/main/AndroidManifest.xml"], {
      appVersion: "0.72",
      minAppVersion: "0.71",
    });
    expect(result.isRelease).toBe(true);
    expect(result.runAndroid).toBe(true);
    expect(result.runDesktop).toBe(true);
    expect(result.publishReleases).toBe(true);
    expect(result.deployApp).toBe(true);
    expect(result.turboFilters).toEqual([ANDROID_FILTER, APP_FILTER]);
  });
});

describe("business app changes", () => {
  test("a unit or API test change runs the app tests only", () => {
    for (const file of [
      "apps/app/tests/unit/calculator.test.ts",
      "apps/app/tests/api/orders.test.ts",
      "apps/app/src/main/lib/calculator.test.tsx",
    ]) {
      const result = plan([file]);
      expect(lanes(result)).toEqual(["checks", "app-tests"]);
      expect(deploys(result)).toEqual([]);
      expect(result.turboFilters).toEqual([APP_FILTER]);
      expect(
        needsLiveReleaseCheck({
          event: "push",
          ref: "refs/heads/main",
          changedFiles: [file],
        }),
      ).toBe(false);
    }
  });

  test("a browser test change runs the browser lane only", () => {
    for (const file of [
      "apps/app/tests/ui/navigation.spec.ts",
      "apps/app/playwright.config.ts",
    ]) {
      const result = plan([file]);
      expect(lanes(result)).toEqual(["checks", "app-browser"]);
      expect(deploys(result)).toEqual([]);
    }
  });

  test("the demo bundle feeds both the unit tests and the browser suite", () => {
    const result = plan(["apps/app/scripts/demo/serve-ui-test.ts"]);
    expect(lanes(result)).toEqual(["checks", "app-tests", "app-browser"]);
    expect(deploys(result)).toEqual([]);
  });

  test("an Electron change builds the shell without deploying the Worker", () => {
    const result = plan(["apps/app/electron/main.ts"]);
    expect(lanes(result)).toEqual([
      "checks",
      "app-tests",
      "app-build",
      "electron",
    ]);
    expect(deploys(result)).toEqual([]);
    expect(result.uploadAppElectron).toBe(false);
    expect(result.uploadAppRenderer).toBe(false);
  });

  test("the Electron entry points share one lane", () => {
    for (const file of [
      "apps/app/tsconfig.electron.json",
      "apps/app/scripts/package-electron.ts",
    ]) {
      expect(plan([file]).runElectronBuild).toBe(true);
    }
  });

  test("a server change validates and deploys the app Worker without browser shards", () => {
    const result = plan(["apps/app/src/server/modules/orders/create.ts"]);
    expect(lanes(result)).toEqual(["checks", "app-tests", "app-build"]);
    expect(deploys(result)).toEqual(["app"]);
    expect(result.uploadAppRenderer).toBe(true);
    expect(result.uploadAppElectron).toBe(false);
    expect(result.usesHandoffArtifacts).toBe(true);
  });

  test("the Worker and its docs contract redeploy the docs site", () => {
    for (const file of [
      "apps/app/src/server/worker.ts",
      "apps/app/src/server/modules/shared-documents/read.ts",
    ]) {
      const result = plan([file]);
      expect(result.runDocs).toBe(true);
      expect(result.deployDocs).toBe(true);
      expect(result.turboFilters).toEqual([APP_FILTER, DOCS_FILTER]);
    }
  });

  test("database and Worker configuration follow the server lane", () => {
    for (const file of [
      "apps/app/drizzle/0012_orders.sql",
      "apps/app/wrangler.jsonc",
      "apps/app/scripts/migrate-db.ts",
      "apps/app/tsconfig.server.json",
    ]) {
      const result = plan([file]);
      expect(result.runAppTests).toBe(true);
      expect(result.runAppBuild).toBe(true);
      expect(result.deployApp).toBe(true);
      expect(result.runAppBrowser).toBe(false);
    }
  });

  test("the release publisher only needs tests and the live version", () => {
    const result = plan(["apps/app/scripts/publish-releases.ts"]);
    expect(lanes(result)).toEqual(["checks", "app-tests"]);
    expect(deploys(result)).toEqual([]);
  });

  test("an app UI change at the live version deploys the Worker but skips native packaging", () => {
    const result = plan(["apps/app/src/main/App.tsx"]);
    expect(lanes(result)).toEqual([
      "checks",
      "app-tests",
      "app-browser",
      "app-build",
      "electron",
    ]);
    expect(deploys(result)).toEqual(["app"]);
    expect(result.isRelease).toBe(false);
    expect(result.notices).toEqual([
      "App version 0.71 is already live on R2, so native desktop and Android packaging are skipped. Bump apps/app/package.json version to publish a native release.",
    ]);
    expect(result.uploadAppRenderer).toBe(true);
  });

  test("an app UI change with a bumped version is a release", () => {
    const result = plan(["apps/app/src/main/App.tsx"], {
      appVersion: "0.72",
      minAppVersion: "0.71",
    });
    expect(result.isRelease).toBe(true);
    expect(deploys(result)).toEqual(["app", "desktop", "android", "releases"]);
    expect(result.uploadAppRenderer).toBe(true);
    expect(result.uploadAppElectron).toBe(true);
    expect(result.usesHandoffArtifacts).toBe(true);
  });

  test("the app lint config only needs checks", () => {
    const result = plan(["apps/app/eslint.config.mjs"]);
    expect(lanes(result)).toEqual(["checks"]);
    expect(deploys(result)).toEqual([]);
    expect(result.turboFilters).toEqual([APP_FILTER]);
  });

  test("the app shell entry files take the full app lane", () => {
    for (const file of [
      "apps/app/src/main/main.tsx",
      "apps/app/public/icon.svg",
      "apps/app/index.html",
      "apps/app/whatsapp.html",
      "apps/app/vite.config.ts",
      "apps/app/package.json",
      "apps/app/tsconfig.json",
    ]) {
      const result = plan([file]);
      expect(result.runAppTests).toBe(true);
      expect(result.runAppBrowser).toBe(true);
      expect(result.runAppBuild).toBe(true);
      expect(result.runElectronBuild).toBe(true);
      expect(result.deployApp).toBe(true);
    }
  });
});

describe("shared packages", () => {
  test("packages/shared fans out to the website, docs and app", () => {
    const result = plan(["packages/shared/src/orders/create.ts"], {
      appVersion: "0.72",
      minAppVersion: "0.71",
    });
    expect(result.checkPackages).toBe(true);
    expect(result.turboFilters).toEqual([
      ANDROID_FILTER,
      APP_FILTER,
      DOCS_FILTER,
      WEB_FILTER,
    ]);
    expect(lanes(result)).toContain("web");
    expect(lanes(result)).toContain("docs");
    expect(lanes(result)).toContain("app-browser");
    expect(result.deployWeb).toBe(true);
    expect(result.deployDocs).toBe(true);
    expect(result.deployApp).toBe(true);
    expect(result.isRelease).toBe(true);
  });

  test("packages/app-core reaches only the business app", () => {
    const result = plan(["packages/app-core/src/orders/list.ts"], {
      appVersion: "0.72",
      minAppVersion: "0.71",
    });
    expect(result.checkPackages).toBe(true);
    expect(result.turboFilters).toEqual([ANDROID_FILTER, APP_FILTER]);
    expect(lanes(result)).toEqual([
      "checks",
      "packages",
      "app-tests",
      "app-browser",
      "app-build",
      "electron",
    ]);
    expect(result.deployWeb).toBe(false);
    expect(result.deployDocs).toBe(false);
    expect(result.deployApp).toBe(true);
    expect(result.isRelease).toBe(true);
  });

  test("an unlisted shared package is treated as shared", () => {
    const result = plan(["packages/theme/src/tokens.ts"]);
    expect(result.checkPackages).toBe(true);
    expect(result.runWeb).toBe(true);
    expect(result.runDocs).toBe(true);
    expect(result.runAppTests).toBe(true);
  });
});

describe("tooling changes", () => {
  test("the pipeline workflow validates every workspace without deploying", () => {
    const result = plan([".github/workflows/pipeline.yml"]);
    expect(lanes(result)).toEqual([
      "checks",
      "ci",
      "web",
      "docs",
      "status",
      "app-tests",
      "app-build",
      "electron",
    ]);
    expect(deploys(result)).toEqual([]);
    expect(result.turboFilters).toEqual([
      APP_FILTER,
      DOCS_FILTER,
      STATUS_FILTER,
      WEB_FILTER,
    ]);
  });

  test("the workspace action follows the pipeline lane", () => {
    const result = plan([".github/actions/setup-workspace/action.yml"]);
    expect(result.checkCi).toBe(true);
    expect(result.runAppBuild).toBe(true);
    expect(result.runElectronBuild).toBe(true);
    expect(result.runAppBrowser).toBe(false);
    expect(deploys(result)).toEqual([]);
  });

  test("the Playwright action also validates the browser lane", () => {
    const result = plan([".github/actions/setup-playwright/action.yml"]);
    expect(lanes(result)).toEqual(["checks", "ci", "web", "app-browser"]);
    expect(deploys(result)).toEqual([]);
    expect(result.turboFilters).toEqual([APP_FILTER, WEB_FILTER]);
  });

  test("the D1 script validates the website Worker", () => {
    const result = plan(["scripts/ci/ensure-d1-database.ts"]);
    expect(lanes(result)).toEqual(["checks", "ci", "web"]);
    expect(deploys(result)).toEqual([]);
  });

  test("the R2 script validates the app tests", () => {
    const result = plan(["scripts/ci/ensure-r2-bucket.ts"]);
    expect(lanes(result)).toEqual(["checks", "ci", "app-tests"]);
    expect(deploys(result)).toEqual([]);
  });

  test("the planner itself only reruns CI checks", () => {
    const result = plan(["scripts/ci/plan-pipeline.ts"]);
    expect(lanes(result)).toEqual(["checks", "ci"]);
    expect(deploys(result)).toEqual([]);
  });

  test("a root CI script reruns the checks that lint it", () => {
    // The root scripts folder is the CI toolchain: the checks job lints and
    // tests it, so a change there must rerun those lanes.
    const result = plan(["scripts/csp-hashes.ts"]);
    expect(lanes(result)).toEqual(["checks", "ci"]);
    expect(deploys(result)).toEqual([]);
  });

  test("Prettier configuration runs the full format check", () => {
    for (const file of [".prettierrc", ".prettierrc.json", ".prettierignore"]) {
      const result = plan([file]);
      expect(lanes(result)).toEqual(["checks"]);
      expect(result.formatFull).toBe(true);
      expect(result.changedFilesJson).toBe("[]");
      expect(deploys(result)).toEqual([]);
    }
  });

  test("a hook script runs the hook checks", () => {
    const result = plan([".husky/pre-commit"]);
    expect(lanes(result)).toEqual(["checks", "hooks"]);
    expect(result.changedFilesJson).toBe('[".husky/pre-commit"]');
    expect(deploys(result)).toEqual([]);
  });

  test("the root lint config lints every workspace without deploying", () => {
    const result = plan(["eslint.config.mjs"]);
    expect(lanes(result)).toEqual(["checks", "packages"]);
    expect(turboFilterOutput(result)).toBe("ALL");
    expect(deploys(result)).toEqual([]);
  });

  test("Turbo and TypeScript settings validate every build without deploying", () => {
    for (const file of ["turbo.json", "packages/tsconfig/base.json"]) {
      const result = plan([file]);
      expect(turboFilterOutput(result)).toBe("ALL");
      expect(result.runWeb).toBe(true);
      expect(result.runDocs).toBe(true);
      expect(result.runStatus).toBe(true);
      expect(result.runAppTests).toBe(true);
      expect(result.runAppBuild).toBe(true);
      expect(result.runElectronBuild).toBe(true);
      expect(result.runAppBrowser).toBe(false);
      expect(result.checkPackages).toBe(false);
      expect(deploys(result)).toEqual([]);
    }
  });

  test("root dependencies rebuild everything and deploy on main", () => {
    for (const file of ["package.json", "bun.lock"]) {
      const result = plan([file], {
        appVersion: "0.72",
        minAppVersion: "0.71",
      });
      expect(turboFilterOutput(result)).toBe("ALL");
      expect(result.checkPackages).toBe(true);
      expect(result.formatFull).toBe(true);
      expect(result.runAppBrowser).toBe(true);
      expect(result.deployWeb).toBe(true);
      expect(result.deployDocs).toBe(true);
      expect(result.deployApp).toBe(true);
      expect(result.isRelease).toBe(true);
      expect(result.changedFilesJson).toBe("[]");
    }
  });

  test("an unknown root file validates every workspace but deploys nothing", () => {
    const result = plan(["bunfig.toml"]);
    expect(turboFilterOutput(result)).toBe("ALL");
    expect(lanes(result)).toEqual([
      "checks",
      "packages",
      "web",
      "docs",
      "status",
      "app-tests",
      "app-build",
      "electron",
    ]);
    expect(deploys(result)).toEqual([]);
  });
});

describe("deploy gating by event and branch", () => {
  test("a pull request never deploys or publishes", () => {
    const result = plan(["packages/shared/src/orders/create.ts"], {
      event: "pull_request",
      ref: "refs/pull/7/merge",
      appVersion: "0.72",
      minAppVersion: "0.71",
    });
    expect(deploys(result)).toEqual([]);
    expect(result.isRelease).toBe(false);
    expect(result.usesHandoffArtifacts).toBe(false);
  });

  test("a push outside main validates without deploying", () => {
    const result = plan(["apps/web/src/app/page.tsx"], {
      ref: "refs/heads/topic",
    });
    expect(lanes(result)).toEqual(["checks", "web"]);
    expect(deploys(result)).toEqual([]);
  });

  test("a push outside main never checks the live release", () => {
    expect(
      needsLiveReleaseCheck({
        event: "push",
        ref: "refs/heads/topic",
        changedFiles: ["apps/app/src/main/App.tsx"],
      }),
    ).toBe(false);
  });
});

describe("live release comparison", () => {
  test("no live release triggers the first native release", () => {
    const result = plan(["apps/app/src/main/App.tsx"], {
      liveRelease: { kind: "missing" },
    });
    expect(result.isRelease).toBe(true);
    expect(result.notices).toEqual([
      "No live release found (404), so this triggers the initial native release.",
    ]);
    expect(result.runDesktop).toBe(true);
    expect(result.runAndroid).toBe(true);
    expect(result.publishReleases).toBe(true);
    expect(result.deployApp).toBe(true);
  });

  test("a version above the live release publishes", () => {
    const result = plan(["apps/app/src/main/App.tsx"], {
      appVersion: "0.72",
      minAppVersion: "0.71",
      liveRelease: { kind: "live", version: "0.71" },
    });
    expect(result.isRelease).toBe(true);
    expect(result.notices).toEqual([]);
  });

  test("a version below the live release refuses to publish a downgrade", () => {
    expect(() =>
      plan(["apps/app/src/main/App.tsx"], {
        appVersion: "0.70",
        minAppVersion: "0.70",
        liveRelease: { kind: "live", version: "0.71" },
      }),
    ).toThrow("refusing to publish a downgrade");
  });

  test("an invalid live version fails loudly", () => {
    expect(() =>
      plan(["apps/app/src/main/App.tsx"], {
        liveRelease: { kind: "live", version: "1.0.0" },
      }),
    ).toThrow("live release version must be two numeric parts");
  });

  test("a missing live version for a checked push is a planning error", () => {
    expect(() =>
      computePlan({
        event: "push",
        ref: "refs/heads/main",
        changedFiles: ["apps/app/src/main/App.tsx"],
        appVersion: "0.71",
        minAppVersion: "0.71",
        appUrl: "https://app.example.invalid",
      }),
    ).toThrow("The live release version is required to plan this push.");
  });

  test("only app, Electron, Android, packages and dependency changes check R2", () => {
    const cases: [string[], boolean][] = [
      [["apps/app/src/main/App.tsx"], true],
      [["apps/app/electron/main.ts"], true],
      [["apps/app/scripts/publish-releases.ts"], true],
      [["apps/android/app/src/main/AndroidManifest.xml"], true],
      [["packages/app-core/src/orders/list.ts"], true],
      [["packages/shared/src/orders/create.ts"], true],
      [["bun.lock"], true],
      [["apps/app/tests/unit/calculator.test.ts"], false],
      [["apps/app/tests/ui/navigation.spec.ts"], false],
      [["apps/app/src/server/modules/orders/create.ts"], false],
      [["apps/web/src/app/page.tsx"], false],
      [["apps/docs/app/doc/route.ts"], false],
      [["apps/status/src/app/page.tsx"], false],
    ];
    for (const [files, expected] of cases) {
      expect(
        needsLiveReleaseCheck({
          event: "push",
          ref: "refs/heads/main",
          changedFiles: files,
        }),
      ).toBe(expected);
    }
  });

  test("a pull request and an explicit target skip the live check", () => {
    expect(
      needsLiveReleaseCheck({
        event: "pull_request",
        ref: "refs/pull/7/merge",
        changedFiles: ["apps/app/src/main/App.tsx"],
      }),
    ).toBe(false);
    expect(
      needsLiveReleaseCheck({
        event: "workflow_dispatch",
        dispatchTarget: "native",
        ref: "refs/heads/main",
        changedFiles: null,
      }),
    ).toBe(false);
    expect(
      needsLiveReleaseCheck({
        event: "workflow_dispatch",
        dispatchTarget: "auto",
        ref: "refs/heads/main",
        changedFiles: ["apps/app/src/main/App.tsx"],
      }),
    ).toBe(true);
  });
});

describe("unknown change sets", () => {
  test("a force-push fallback validates and deploys everything", () => {
    const result = plan(null, { appVersion: "0.72", minAppVersion: "0.71" });
    expect(turboFilterOutput(result)).toBe("ALL");
    expect(result.formatFull).toBe(true);
    expect(result.changedFilesJson).toBe("[]");
    expect(result.notices).toEqual([
      "Changed files are unknown, so every validation and deploy lane runs.",
    ]);
    expect(lanes(result)).toEqual([
      "checks",
      "packages",
      "hooks",
      "ci",
      "web",
      "docs",
      "status",
      "app-tests",
      "app-browser",
      "app-build",
      "electron",
    ]);
    expect(deploys(result)).toEqual([
      "web",
      "app",
      "docs",
      "desktop",
      "android",
      "releases",
    ]);
    expect(result.isRelease).toBe(true);
  });

  test("a pull request fallback validates but never deploys", () => {
    const result = plan(null, {
      event: "pull_request",
      ref: "refs/pull/7/merge",
    });
    expect(result.runWeb).toBe(true);
    expect(result.runAppBrowser).toBe(true);
    expect(deploys(result)).toEqual([]);
    expect(result.isRelease).toBe(false);
    expect(result.notices).toEqual([]);
  });

  test("more than 200 files switch to a full format check", () => {
    const files = Array.from(
      { length: 201 },
      (_, index) => `apps/web/src/app/page-${index}.tsx`,
    );
    const result = plan(files);
    expect(result.formatFull).toBe(true);
    expect(result.changedFilesJson).toBe("[]");
  });

  test("200 files still use the per-file list", () => {
    const files = Array.from(
      { length: 200 },
      (_, index) => `apps/web/src/app/page-${index}.tsx`,
    );
    const result = plan(files);
    expect(result.formatFull).toBe(false);
    expect(JSON.parse(result.changedFilesJson)).toHaveLength(200);
  });
});

describe("workflow_dispatch targets", () => {
  test("every target returns its own plan on main", () => {
    const web = plan(null, {
      event: "workflow_dispatch",
      dispatchTarget: "web",
    });
    expect(lanes(web)).toEqual(["checks", "web"]);
    expect(deploys(web)).toEqual(["web"]);
    expect(web.turboFilters).toEqual([WEB_FILTER]);
    expect(web.changedFilesJson).toBe("[]");

    const docs = plan(null, {
      event: "workflow_dispatch",
      dispatchTarget: "docs",
    });
    expect(lanes(docs)).toEqual(["checks", "docs"]);
    expect(deploys(docs)).toEqual(["docs"]);

    const app = plan(null, {
      event: "workflow_dispatch",
      dispatchTarget: "app",
    });
    expect(lanes(app)).toEqual([
      "checks",
      "app-tests",
      "app-browser",
      "app-build",
    ]);
    expect(deploys(app)).toEqual(["app"]);
    expect(app.runElectronBuild).toBe(false);
    expect(app.isRelease).toBe(false);

    const desktop = plan(null, {
      event: "workflow_dispatch",
      dispatchTarget: "desktop",
    });
    expect(lanes(desktop)).toEqual([
      "checks",
      "app-tests",
      "app-build",
      "electron",
    ]);
    expect(deploys(desktop)).toEqual(["desktop"]);
    expect(desktop.isRelease).toBe(false);
    expect(desktop.publishReleases).toBe(false);

    const android = plan(null, {
      event: "workflow_dispatch",
      dispatchTarget: "android",
    });
    expect(lanes(android)).toEqual(["checks", "app-build"]);
    expect(deploys(android)).toEqual(["android"]);
    expect(android.turboFilters).toEqual([ANDROID_FILTER, APP_FILTER]);
    expect(android.isRelease).toBe(false);
  });

  test("native packages the shells without deploying web or docs", () => {
    const result = plan(null, {
      event: "workflow_dispatch",
      dispatchTarget: "native",
    });
    expect(result.isRelease).toBe(true);
    expect(result.runDesktop).toBe(true);
    expect(result.runAndroid).toBe(true);
    expect(result.publishReleases).toBe(true);
    expect(result.deployApp).toBe(true);
    expect(result.runWeb).toBe(false);
    expect(result.deployWeb).toBe(false);
    expect(result.runDocs).toBe(false);
    expect(result.deployDocs).toBe(false);
  });

  test("all releases and deploys every workspace", () => {
    const result = plan(null, {
      event: "workflow_dispatch",
      dispatchTarget: "all",
    });
    expect(result.isRelease).toBe(true);
    expect(result.runWeb).toBe(true);
    expect(result.deployWeb).toBe(true);
    expect(result.runDocs).toBe(true);
    expect(result.deployDocs).toBe(true);
    expect(result.runStatus).toBe(true);
    expect(turboFilterOutput(result)).toBe("ALL");
    expect(result.checkPackages).toBe(true);
    expect(result.checkCi).toBe(true);
    expect(result.checkHooks).toBe(true);
    expect(result.formatFull).toBe(true);
    expect(deploys(result)).toEqual([
      "web",
      "app",
      "docs",
      "desktop",
      "android",
      "releases",
    ]);
  });

  test("validate checks everything and deploys nothing", () => {
    for (const ref of ["refs/heads/main", "refs/heads/topic"]) {
      const result = plan(null, {
        event: "workflow_dispatch",
        dispatchTarget: "validate",
        ref,
      });
      expect(turboFilterOutput(result)).toBe("ALL");
      expect(result.checkPackages).toBe(true);
      expect(result.checkCi).toBe(true);
      expect(result.checkHooks).toBe(true);
      expect(result.formatFull).toBe(true);
      expect(result.runAppBrowser).toBe(true);
      expect(result.runElectronBuild).toBe(true);
      expect(deploys(result)).toEqual([]);
      expect(result.usesHandoffArtifacts).toBe(false);
    }
  });

  test("deploy and release targets require main", () => {
    for (const target of ["all", "native", "web", "app", "docs"] as const) {
      expect(() =>
        plan(null, {
          event: "workflow_dispatch",
          dispatchTarget: target,
          ref: "refs/heads/topic",
        }),
      ).toThrow("Deploy and release targets must run from main.");
    }
  });

  test("desktop and android may run from another branch", () => {
    for (const target of ["desktop", "android"] as const) {
      const result = plan(null, {
        event: "workflow_dispatch",
        dispatchTarget: target,
        ref: "refs/heads/topic",
      });
      expect(result.deployWeb).toBe(false);
      expect(result.publishReleases).toBe(false);
    }
  });

  test("auto uses the path rules", () => {
    const result = plan(["apps/web/src/app/page.tsx"], {
      event: "workflow_dispatch",
      dispatchTarget: "auto",
    });
    expect(lanes(result)).toEqual(["checks", "web"]);
    expect(deploys(result)).toEqual(["web"]);
  });

  test("a dispatch target is ignored for a push", () => {
    const result = plan(["apps/docs/app/doc/route.ts"], {
      dispatchTarget: "web",
    });
    expect(lanes(result)).toEqual(["checks", "docs"]);
    expect(deploys(result)).toEqual(["docs"]);
  });

  test("unknown targets and events fail loudly", () => {
    expect(() => parseDispatchTarget("everything")).toThrow(
      "DISPATCH_TARGET must be one of",
    );
    expect(parseDispatchTarget("")).toBe("auto");
    expect(() => parseEvent("schedule")).toThrow(
      "EVENT_NAME must be push, pull_request or workflow_dispatch",
    );
    expect(parseEvent(" push ")).toBe("push");
  });
});

describe("version and origin validation", () => {
  test("versions are compared numerically", () => {
    expect(compareVersions("0.71", "0.71")).toBe(0);
    expect(compareVersions("0.72", "0.71")).toBe(1);
    expect(compareVersions("0.70", "0.71")).toBe(-1);
    expect(compareVersions("0.9", "0.10")).toBe(-1);
    expect(compareVersions("0.100", "0.99")).toBe(1);
    expect(compareVersions("1.0", "0.99")).toBe(1);
  });

  test("versions must be two numeric parts", () => {
    expect(() => compareVersions("1.0.0", "0.71")).toThrow(
      "version must be two numeric parts (0.41), got '1.0.0'",
    );
  });

  test("an invalid app version fails the plan", () => {
    expect(() => plan(["README.md"], { appVersion: "v0.71" })).toThrow(
      "version must be two numeric parts",
    );
    expect(() => plan(["README.md"], { minAppVersion: "0.7.1" })).toThrow(
      "minAppVersion must be two numeric parts",
    );
  });

  test("the update floor may not sit above the version", () => {
    expect(() =>
      plan(["README.md"], { appVersion: "0.71", minAppVersion: "0.72" }),
    ).toThrow("minAppVersion (0.72) is above version (0.71)");
  });

  test("origins normalize to an HTTPS origin", () => {
    expect(normalizeAppOrigin("app.example.invalid")).toBe(
      "https://app.example.invalid",
    );
    expect(normalizeAppOrigin("https://app.example.invalid/")).toBe(
      "https://app.example.invalid",
    );
    expect(normalizeAppOrigin("https://app.example.invalid:8443")).toBe(
      "https://app.example.invalid:8443",
    );
    expect(normalizeAppOrigin("  ")).toBe("");
  });

  test("plain HTTP and paths are rejected", () => {
    expect(() => normalizeAppOrigin("http://app.example.invalid")).toThrow(
      "APP_URL must use HTTPS",
    );
    expect(() =>
      normalizeAppOrigin("https://app.example.invalid/path"),
    ).toThrow("APP_URL must be an HTTPS origin or bare hostname");
  });

  test("the plan reports the normalized origin", () => {
    const result = plan(["apps/web/src/app/page.tsx"], {
      appUrl: "app.example.invalid",
    });
    expect(result.appOrigin).toBe("https://app.example.invalid");
  });

  test("APP_URL is required when the plan deploys the app", () => {
    expect(() => plan(["apps/app/src/main/App.tsx"], { appUrl: "" })).toThrow(
      "Set the repository variable APP_URL",
    );
    expect(() =>
      plan(["apps/app/src/main/App.tsx"], {
        event: "pull_request",
        ref: "refs/pull/7/merge",
        appUrl: "",
      }),
    ).not.toThrow();
  });

  test("APP_URL is required for the live release check", () => {
    expect(() =>
      plan(["apps/android/app/src/main/AndroidManifest.xml"], {
        appUrl: "",
      }),
    ).toThrow("Set the repository variable APP_URL");
  });

  test("a website-only plan needs no APP_URL", () => {
    expect(plan(["apps/web/src/app/page.tsx"], { appUrl: "" }).deployWeb).toBe(
      true,
    );
  });
});

describe("upload and handoff flags", () => {
  test("a renderer upload follows the app deploy and native builds", () => {
    expect(plan(["apps/app/src/main/App.tsx"]).uploadAppRenderer).toBe(true);
    expect(plan(["apps/web/src/app/page.tsx"]).uploadAppRenderer).toBe(false);
    expect(
      plan(null, { event: "workflow_dispatch", dispatchTarget: "android" })
        .uploadAppRenderer,
    ).toBe(true);
  });

  test("only a desktop build uploads the Electron bundles", () => {
    expect(plan(["apps/app/electron/main.ts"]).uploadAppElectron).toBe(false);
    const desktop = plan(null, {
      event: "workflow_dispatch",
      dispatchTarget: "desktop",
    });
    expect(desktop.uploadAppElectron).toBe(true);
    expect(desktop.uploadAppRenderer).toBe(true);
    expect(desktop.usesHandoffArtifacts).toBe(true);
  });
});

describe("output rendering", () => {
  test("the output keys keep their documented order", () => {
    const result = plan(["apps/web/src/app/page.tsx"]);
    const outputs = planOutputs(result);
    expect(outputs.map(([key]) => key)).toEqual([
      "run_checks",
      "check_packages",
      "check_hooks",
      "check_ci",
      "format_full",
      "changed_files_json",
      "turbo_filters",
      "run_web",
      "run_docs",
      "run_status",
      "run_app_tests",
      "run_app_browser",
      "run_app_build",
      "run_electron_build",
      "upload_app_renderer",
      "upload_app_electron",
      "deploy_web",
      "deploy_app",
      "deploy_docs",
      "is_release",
      "run_desktop",
      "run_android",
      "publish_releases",
      "uses_handoff_artifacts",
      "app_origin",
      "app_version",
      "cache_key_checks",
      "cache_key_web",
      "cache_key_docs",
      "plan_summary",
    ]);
  });

  test("booleans render as true and false", () => {
    const outputs = new Map(planOutputs(plan(["apps/web/src/app/page.tsx"])));
    expect(outputs.get("run_checks")).toBe("true");
    expect(outputs.get("deploy_app")).toBe("false");
    expect(outputs.get("app_version")).toBe("0.71");
    expect(outputs.get("app_origin")).toBe("https://app.example.invalid");
    expect(outputs.get("cache_key_web")).toBe(CACHE_KEYS.web);
    expect(JSON.parse(outputs.get("changed_files_json") ?? "null")).toEqual([
      "apps/web/src/app/page.tsx",
    ]);
  });

  test("the summary names the event, lanes and deploys", () => {
    const result = plan(["apps/web/src/app/page.tsx"]);
    expect(result.summary).toContain("push on refs/heads/main");
    expect(result.summary).toContain("1 changed file");
    expect(result.summary).toContain("checks: typecheck, lint");
    expect(result.summary).toContain("lanes: web");
    expect(result.summary).toContain("deploy: web");
    expect(result.summary).toContain("release: no");
    expect(result.summary.includes("\n")).toBe(false);
    expect(result.stepSummary).toContain("### Pipeline plan");
    expect(result.stepSummary).toContain("`@kataria-syntex/web...`");
  });

  test("the step summary carries the notices", () => {
    const result = plan(["apps/app/src/main/App.tsx"]);
    expect(result.stepSummary).toContain("already live on R2");
  });

  test("outputs are appended to GITHUB_OUTPUT as single lines", () => {
    const directory = mkdtempSync(join(tmpdir(), "plan-pipeline-"));
    try {
      const file = join(directory, "output");
      writePlanOutputs(file, plan(["apps/web/src/app/page.tsx"]));
      writePlanOutputs(file, plan(["apps/docs/app/doc/route.ts"]));
      const lines = readFileSync(file, "utf8").trimEnd().split("\n");
      expect(lines).toHaveLength(60);
      expect(lines[0]).toBe("run_checks=true");
      expect(lines).toContain("deploy_docs=true");
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test("a multiline output value is refused", () => {
    const result = { ...plan(["README.md"]), summary: "first\nsecond" };
    const directory = mkdtempSync(join(tmpdir(), "plan-pipeline-"));
    try {
      expect(() => writePlanOutputs(join(directory, "output"), result)).toThrow(
        "Output plan_summary must be a single line.",
      );
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

describe("turbo filter output", () => {
  test("every pattern carries the --filter= flag the workflow splats", () => {
    const result = plan([
      "apps/web/src/app/page.tsx",
      "apps/docs/app/doc/route.ts",
    ]);
    expect(result.turboFilters).toEqual([DOCS_FILTER, WEB_FILTER]);
    expect(turboFilterOutput(result)).toBe(
      `--filter=${DOCS_FILTER} --filter=${WEB_FILTER}`,
    );
    // The workflow word-splits the output into Turbo's argument list, which
    // rejects a bare pattern as a missing task.
    expect(turboFilterOutput(result).split(" ")).toEqual([
      `--filter=${DOCS_FILTER}`,
      `--filter=${WEB_FILTER}`,
    ]);
  });

  test("the turbo_filters output is flags or ALL or empty", () => {
    const outputs = (files: string[]) =>
      new Map(planOutputs(plan(files))).get("turbo_filters");
    expect(outputs(["apps/web/src/app/page.tsx"])).toBe(
      `--filter=${WEB_FILTER}`,
    );
    expect(outputs(["turbo.json"])).toBe("ALL");
    expect(outputs(["README.md"])).toBe("");
  });

  test("a filtered plan still names the bare patterns in the summary", () => {
    const result = plan(["apps/web/src/app/page.tsx"]);
    expect(result.stepSummary).toContain(`Filters: \`${WEB_FILTER}\``);
    expect(result.stepSummary).not.toContain("--filter=");
  });
});

describe("cache keys", () => {
  test("hashes are 16 hex characters and stable", () => {
    const first = hashCacheKey(["abc", "def"]);
    expect(first).toMatch(/^[0-9a-f]{16}$/);
    expect(hashCacheKey(["abc", "def"])).toBe(first);
    expect(hashCacheKey(["abc", "deg"])).not.toBe(first);
  });

  test("the fallback uses the commit prefix", () => {
    const commit = "0123456789abcdef0123456789abcdef01234567";
    expect(fallbackCacheKey(commit)).toBe("0123456789abcdef");
    expect(fallbackCacheKey("")).toMatch(/^[0-9a-f]{16}$/);
    expect(fallbackCacheKey("")).toBe(fallbackCacheKey(""));
  });

  test("the check key covers every workspace", () => {
    expect(checksCacheKeyPaths(["app", "web"])).toEqual([
      "bun.lock",
      "turbo.json",
      "eslint.config.mjs",
      "packages",
      "apps/app",
      "apps/web",
    ]);
    expect(CACHE_KEY_PATHS.web).toContain("apps/web");
    expect(CACHE_KEY_PATHS.docs).toContain("apps/docs");
  });

  test("tree SHAs hash into a key per workspace", () => {
    const calls: string[] = [];
    const git: GitRunner = (args) => {
      calls.push(args.join(" "));
      if (args[0] !== "rev-parse") return { ok: false, stdout: "" };
      return { ok: true, stdout: `tree-${args[1] ?? ""}` };
    };
    const keys = computeCacheKeys(git, "abcdef0123456789abcdef", ["app"]);
    expect(keys.web).toBe(
      hashCacheKey(CACHE_KEY_PATHS.web.map((path) => `tree-HEAD:${path}`)),
    );
    expect(keys.docs).toBe(
      hashCacheKey(CACHE_KEY_PATHS.docs.map((path) => `tree-HEAD:${path}`)),
    );
    expect(calls).toContain("rev-parse HEAD:apps/app");
  });

  test("a git failure falls back to the commit prefix", () => {
    const git: GitRunner = () => ({ ok: false, stdout: "" });
    const keys = computeCacheKeys(git, "0123456789abcdef0123", ["app"]);
    expect(keys.checks).toBe("0123456789abcdef");
    expect(keys.web).toBe("0123456789abcdef");
  });

  test("the app manifest and workspace list are read from the repo", () => {
    const manifest = readAppManifest(REPO_ROOT);
    expect(manifest.version).toMatch(/^[0-9]+\.[0-9]+$/);
    expect(manifest.minAppVersion).toMatch(/^[0-9]+\.[0-9]+$/);
    expect(readAppDirectories(REPO_ROOT)).toContain("app");
    expect(readAppDirectories(join(REPO_ROOT, "missing"))).toEqual([]);
  });

  test("the workspace list comes from the committed tree", () => {
    const calls: string[] = [];
    const git: GitRunner = (args) => {
      calls.push(args.join(" "));
      if (args[0] === "ls-tree") {
        return { ok: true, stdout: "apps/web\napps/app\napps/docs\n" };
      }
      return { ok: true, stdout: `tree-${args[1] ?? ""}` };
    };
    expect(readAppDirectoriesFromGit(git)).toEqual(["app", "docs", "web"]);
    // The trailing slash is what makes git list the children of apps/ instead
    // of the apps tree itself.
    expect(calls).toEqual(["ls-tree --name-only HEAD apps/"]);
  });

  test("the real repository lists its workspaces and hashes a real check key", () => {
    // The fake runners above cannot catch a wrong `ls-tree` argument: `git
    // ls-tree HEAD apps` answers `apps` instead of failing, which turns every
    // `rev-parse HEAD:apps/apps` into an error and drops the check key to the
    // bare commit SHA. Only a real repository proves the key is tree-hashed.
    const git = createGitRunner(process.cwd());
    const appDirectories = readAppDirectoriesFromGit(git, () =>
      readAppDirectories(process.cwd()),
    );
    expect(appDirectories).toEqual(["android", "app", "docs", "status", "web"]);
    const keys = computeCacheKeys(git, "0123456789abcdef", appDirectories);
    expect(keys.checks).not.toBe("0123456789abcdef");
    expect(keys.checks).toMatch(/^[0-9a-f]{16}$/);
    expect(keys.web).not.toBe("0123456789abcdef");
    expect(keys.docs).not.toBe("0123456789abcdef");
  });

  test("an untracked apps directory never reaches the cache key", () => {
    const calls: string[] = [];
    const git: GitRunner = (args) => {
      calls.push(args.join(" "));
      if (args[0] === "ls-tree") {
        return { ok: true, stdout: "apps/app\napps/web\napps/docs\n" };
      }
      if (args[0] === "rev-parse") {
        // The clone tracks app, web and docs only; a stray local directory
        // under apps/ would fail here and drop every key to the commit SHA.
        if (args[1] === "HEAD:apps/ghost") return { ok: false, stdout: "" };
        return { ok: true, stdout: `tree-${args[1] ?? ""}` };
      }
      return { ok: false, stdout: "" };
    };
    const appDirectories = readAppDirectoriesFromGit(git, () => {
      throw new Error("the committed tree is authoritative");
    });
    expect(appDirectories).toEqual(["app", "docs", "web"]);
    const keys = computeCacheKeys(
      git,
      "abcdef0123456789abcdef",
      appDirectories,
    );
    expect(keys.checks).toBe(
      hashCacheKey(
        checksCacheKeyPaths(["app", "docs", "web"]).map(
          (path) => `tree-HEAD:${path}`,
        ),
      ),
    );
    expect(calls.some((call) => call.includes("apps/ghost"))).toBe(false);
  });

  test("a tree listing that fails falls back to the filesystem", () => {
    const fallback = () => ["app", "web"];
    const failing: GitRunner = () => ({ ok: false, stdout: "" });
    const empty: GitRunner = () => ({ ok: true, stdout: "" });
    expect(readAppDirectoriesFromGit(failing, fallback)).toEqual([
      "app",
      "web",
    ]);
    expect(readAppDirectoriesFromGit(empty, fallback)).toEqual(["app", "web"]);
    expect(readAppDirectoriesFromGit(empty)).toEqual([]);
  });
});

type GitResponses = Record<string, { ok: boolean; stdout?: string }>;

function fakeGit(responses: GitResponses): {
  git: GitRunner;
  calls: string[];
} {
  const calls: string[] = [];
  const git: GitRunner = (args) => {
    const call = args.join(" ");
    calls.push(call);
    const response = responses[call];
    if (response === undefined) return { ok: false, stdout: "" };
    return { ok: response.ok, stdout: response.stdout ?? "" };
  };
  return { git, calls };
}

describe("changed file resolution", () => {
  const before = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  const after = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

  test("a push diffs the previous commit", () => {
    const { git, calls } = fakeGit({
      [`cat-file -e ${before}^{commit}`]: { ok: true },
      [`merge-base --is-ancestor ${before} ${after}`]: { ok: true },
      [`diff --name-only -z ${before} ${after}`]: {
        ok: true,
        stdout: "apps/web/src/app/page.tsx\0README.md\0",
      },
    });
    const result = resolveChangedFiles(
      { event: "push", pushBefore: before, pushSha: after, prBaseSha: "" },
      git,
    );
    expect(result.changedFiles).toEqual([
      "apps/web/src/app/page.tsx",
      "README.md",
    ]);
    expect(result.notes).toEqual([]);
    expect(calls).toHaveLength(3);
  });

  test("null-delimited paths keep spaces, quotes and non-ASCII intact", () => {
    const paths = [
      "apps/app/Docs Template/readme.tsx",
      'apps/web/src/it\'s "quoted".tsx',
      "apps/docs/naïve notes.md",
    ];
    const { git, calls } = fakeGit({
      [`cat-file -e ${before}^{commit}`]: { ok: true },
      [`merge-base --is-ancestor ${before} ${after}`]: { ok: true },
      [`diff --name-only -z ${before} ${after}`]: {
        ok: true,
        // `-z` ends each path with NUL and quotes nothing, so these reach the
        // format step exactly as git stores them.
        stdout: paths.map((path) => `${path}\0`).join(""),
      },
    });
    const result = resolveChangedFiles(
      { event: "push", pushBefore: before, pushSha: after, prBaseSha: "" },
      git,
    );
    expect(result.changedFiles).toEqual(paths);
    expect(calls).toEqual([
      `cat-file -e ${before}^{commit}`,
      `merge-base --is-ancestor ${before} ${after}`,
      `diff --name-only -z ${before} ${after}`,
    ]);
  });

  test("an unknown, zero or empty base falls back to null", () => {
    const cases = ["", "0000000000000000000000000000000000000000"];
    for (const pushBefore of cases) {
      const { git } = fakeGit({});
      const result = resolveChangedFiles(
        { event: "push", pushBefore, pushSha: after, prBaseSha: "" },
        git,
      );
      expect(result.changedFiles).toBeNull();
      expect(result.notes).toHaveLength(1);
    }
  });

  test("a commit missing from the clone falls back to null", () => {
    const { git } = fakeGit({});
    const result = resolveChangedFiles(
      { event: "push", pushBefore: before, pushSha: after, prBaseSha: "" },
      git,
    );
    expect(result.changedFiles).toBeNull();
    expect(result.notes[0]).toContain("is not in this clone");
  });

  test("a force-push falls back to null", () => {
    const { git, calls } = fakeGit({
      [`cat-file -e ${before}^{commit}`]: { ok: true },
      [`merge-base --is-ancestor ${before} ${after}`]: { ok: false },
    });
    const result = resolveChangedFiles(
      { event: "push", pushBefore: before, pushSha: after, prBaseSha: "" },
      git,
    );
    expect(result.changedFiles).toBeNull();
    expect(result.notes[0]).toContain("force-push");
    expect(calls.some((call) => call.startsWith("diff"))).toBe(false);
  });

  test("a pull request diffs against the merge base", () => {
    const { git, calls } = fakeGit({
      [`cat-file -e ${before}^{commit}`]: { ok: true },
      [`merge-base ${before} ${after}`]: { ok: true, stdout: "cccc" },
      [`diff --name-only -z ${before}...${after}`]: {
        ok: true,
        stdout: "apps/docs/app/doc/route.ts\0",
      },
    });
    const result = resolveChangedFiles(
      {
        event: "pull_request",
        pushBefore: "",
        pushSha: after,
        prBaseSha: before,
      },
      git,
    );
    expect(result.changedFiles).toEqual(["apps/docs/app/doc/route.ts"]);
    expect(calls).toContain(`diff --name-only -z ${before}...${after}`);
  });

  test("a pull request without a merge base falls back to null", () => {
    const { git } = fakeGit({
      [`cat-file -e ${before}^{commit}`]: { ok: true },
      [`merge-base ${before} ${after}`]: { ok: false },
    });
    const result = resolveChangedFiles(
      {
        event: "pull_request",
        pushBefore: "",
        pushSha: after,
        prBaseSha: before,
      },
      git,
    );
    expect(result.changedFiles).toBeNull();
  });

  test("a manual auto run diffs HEAD against HEAD~1", () => {
    const { git, calls } = fakeGit({
      "cat-file -e HEAD~1^{commit}": { ok: true },
      "diff --name-only -z HEAD~1 HEAD": {
        ok: true,
        stdout: "apps/status/src/app/page.tsx\0",
      },
    });
    const result = resolveChangedFiles(
      {
        event: "workflow_dispatch",
        pushBefore: "",
        pushSha: after,
        prBaseSha: "",
      },
      git,
    );
    expect(result.changedFiles).toEqual(["apps/status/src/app/page.tsx"]);
    expect(calls).toContain("diff --name-only -z HEAD~1 HEAD");
  });

  test("a single-commit branch falls back to null", () => {
    const { git } = fakeGit({});
    const result = resolveChangedFiles(
      {
        event: "workflow_dispatch",
        pushBefore: "",
        pushSha: after,
        prBaseSha: "",
      },
      git,
    );
    expect(result.changedFiles).toBeNull();
    expect(result.notes[0]).toContain("single commit");
  });

  test("an explicit target needs no diff", () => {
    const { git, calls } = fakeGit({});
    const result = resolveChangedFiles(
      {
        event: "workflow_dispatch",
        dispatchTarget: "desktop",
        pushBefore: "",
        pushSha: after,
        prBaseSha: "",
      },
      git,
    );
    expect(result.changedFiles).toBeNull();
    expect(result.notes).toEqual([]);
    expect(calls).toEqual([]);
  });

  test("a failing diff falls back to null", () => {
    const { git } = fakeGit({
      [`cat-file -e ${before}^{commit}`]: { ok: true },
      [`merge-base --is-ancestor ${before} ${after}`]: { ok: true },
    });
    const result = resolveChangedFiles(
      { event: "push", pushBefore: before, pushSha: after, prBaseSha: "" },
      git,
    );
    expect(result.changedFiles).toBeNull();
    expect(result.notes[0]).toContain("git diff failed");
  });
});

describe("live release fetch", () => {
  const origin = "https://app.example.invalid";

  test("a 404 is the first release", async () => {
    const urls: string[] = [];
    const result = await fetchLiveRelease({
      origin,
      checkSha: "abc123",
      fetchImpl: async (url) => {
        urls.push(url);
        return new Response("missing", { status: 404 });
      },
    });
    expect(result).toEqual({ kind: "missing" });
    expect(urls).toEqual([
      `${origin}/releases/app/android/latest.json?check=abc123`,
    ]);
  });

  test("a 200 returns the live version", async () => {
    const result = await fetchLiveRelease({
      origin,
      checkSha: "abc123",
      fetchImpl: async () =>
        new Response(JSON.stringify({ version: "0.71" }), { status: 200 }),
    });
    expect(result).toEqual({ kind: "live", version: "0.71" });
  });

  test("the request sends no-cache and a timeout", async () => {
    let headers: Record<string, string> = {};
    await fetchLiveRelease({
      origin,
      checkSha: "abc123",
      fetchImpl: async (_url, init) => {
        headers = init.headers as Record<string, string>;
        expect(init.signal).toBeDefined();
        return new Response("{}", { status: 404 });
      },
    });
    expect(headers).toEqual({ "Cache-Control": "no-cache" });
  });

  test("a transient 5xx retries twice and then fails loudly", async () => {
    let calls = 0;
    const sleeps: number[] = [];
    await expect(
      fetchLiveRelease({
        origin,
        checkSha: "abc123",
        fetchImpl: async () => {
          calls += 1;
          return new Response("boom", { status: 500 });
        },
        sleep: async (milliseconds) => {
          sleeps.push(milliseconds);
        },
      }),
    ).rejects.toThrow("Live release check failed after 3 attempts (HTTP 500)");
    expect(calls).toBe(3);
    expect(sleeps).toEqual([2000, 2000]);
  });

  test("a network error retries and then fails loudly", async () => {
    let calls = 0;
    await expect(
      fetchLiveRelease({
        origin,
        checkSha: "abc123",
        fetchImpl: async () => {
          calls += 1;
          throw new Error("socket hang up");
        },
        sleep: async () => {},
      }),
    ).rejects.toThrow("Live release check failed after 3 attempts");
    expect(calls).toBe(3);
  });

  test("a retry that succeeds returns the live version", async () => {
    let calls = 0;
    const result = await fetchLiveRelease({
      origin,
      checkSha: "abc123",
      fetchImpl: async () => {
        calls += 1;
        if (calls === 1) return new Response("boom", { status: 503 });
        return new Response(JSON.stringify({ version: "0.72" }), {
          status: 200,
        });
      },
      sleep: async () => {},
    });
    expect(result).toEqual({ kind: "live", version: "0.72" });
    expect(calls).toBe(2);
  });

  test("a client error fails without retrying", async () => {
    let calls = 0;
    await expect(
      fetchLiveRelease({
        origin,
        checkSha: "abc123",
        fetchImpl: async () => {
          calls += 1;
          return new Response("forbidden", { status: 403 });
        },
        sleep: async () => {},
      }),
    ).rejects.toThrow("Live release check failed with HTTP 403.");
    expect(calls).toBe(1);
  });

  test("an invalid manifest fails loudly", async () => {
    await expect(
      fetchLiveRelease({
        origin,
        checkSha: "abc123",
        fetchImpl: async () =>
          new Response(JSON.stringify({ version: "1.0.0" }), { status: 200 }),
      }),
    ).rejects.toThrow("invalid version");
    await expect(
      fetchLiveRelease({
        origin,
        checkSha: "abc123",
        fetchImpl: async () => new Response("not json", { status: 200 }),
      }),
    ).rejects.toThrow("not valid JSON");
  });

  test("a missing origin fails before any request", async () => {
    await expect(
      fetchLiveRelease({
        origin: "",
        checkSha: "abc123",
        fetchImpl: async () => new Response("", { status: 404 }),
      }),
    ).rejects.toBeInstanceOf(PlanError);
  });
});

describe("planner entry point", () => {
  function endToEndGit(files: string[]) {
    const calls: string[] = [];
    const git: GitRunner = (args) => {
      calls.push(args.join(" "));
      if (args[0] === "diff") return { ok: true, stdout: files.join("\0") };
      if (args[0] === "rev-parse") return { ok: true, stdout: "0".repeat(40) };
      return { ok: true, stdout: "" };
    };
    return { git, calls };
  }

  /** A throwaway repo root carrying only the app manifest. */
  function manifestRoot(manifest: Record<string, unknown>): string {
    const directory = mkdtempSync(join(tmpdir(), "plan-pipeline-root-"));
    mkdirSync(join(directory, "apps/app"), { recursive: true });
    writeFileSync(
      join(directory, "apps/app/package.json"),
      JSON.stringify(manifest),
    );
    return directory;
  }

  test("an invalid manifest fails before the release check reaches R2", async () => {
    const directory = manifestRoot({
      version: "1.0.0",
      minAppVersion: "1.0.0",
    });
    try {
      let fetched = 0;
      const { git } = endToEndGit(["apps/app/src/main/App.tsx"]);
      await expect(
        runPlanner({
          env: {
            EVENT_NAME: "push",
            GITHUB_REF: "refs/heads/main",
            PUSH_BEFORE: "a".repeat(40),
            PUSH_SHA: "b".repeat(40),
            APP_URL: "app.example.invalid",
          },
          root: directory,
          git,
          fetchImpl: async () => {
            fetched += 1;
            return new Response("missing", { status: 404 });
          },
          log: () => {},
        }),
      ).rejects.toThrow("version must be two numeric parts");
      expect(fetched).toBe(0);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test("a floor above the version fails before the release check", async () => {
    const directory = manifestRoot({ version: "0.71", minAppVersion: "0.72" });
    try {
      let fetched = 0;
      const { git } = endToEndGit(["apps/app/src/main/App.tsx"]);
      await expect(
        runPlanner({
          env: {
            EVENT_NAME: "push",
            GITHUB_REF: "refs/heads/main",
            PUSH_BEFORE: "a".repeat(40),
            PUSH_SHA: "b".repeat(40),
            APP_URL: "app.example.invalid",
          },
          root: directory,
          git,
          fetchImpl: async () => {
            fetched += 1;
            return new Response("missing", { status: 404 });
          },
          log: () => {},
        }),
      ).rejects.toThrow("minAppVersion (0.72) is above version (0.71)");
      expect(fetched).toBe(0);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test("the planner reads the workspace list from the git tree", async () => {
    const { git, calls } = endToEndGit(["apps/web/src/app/page.tsx"]);
    await runPlanner({
      env: {
        EVENT_NAME: "push",
        GITHUB_REF: "refs/heads/main",
        PUSH_BEFORE: "a".repeat(40),
        PUSH_SHA: "b".repeat(40),
        APP_URL: "app.example.invalid",
      },
      root: REPO_ROOT,
      git,
      fetchImpl: async () => new Response("missing", { status: 404 }),
      log: () => {},
    });
    expect(calls).toContain("ls-tree --name-only HEAD apps/");
  });

  test("a main push writes outputs, the summary and a notice", async () => {
    const directory = mkdtempSync(join(tmpdir(), "plan-pipeline-"));
    try {
      const outputFile = join(directory, "output");
      const summaryFile = join(directory, "summary");
      const logs: string[] = [];
      const { git } = endToEndGit(["apps/app/src/main/App.tsx"]);
      const result = await runPlanner({
        env: {
          EVENT_NAME: "push",
          GITHUB_REF: "refs/heads/main",
          PUSH_BEFORE: "a".repeat(40),
          PUSH_SHA: "b".repeat(40),
          APP_URL: "app.example.invalid",
          GITHUB_OUTPUT: outputFile,
          GITHUB_STEP_SUMMARY: summaryFile,
        },
        root: REPO_ROOT,
        git,
        fetchImpl: async () =>
          new Response(JSON.stringify({ version: "0.71" }), { status: 200 }),
        log: (message) => {
          logs.push(message);
        },
      });
      expect(result.isRelease).toBe(false);
      expect(result.deployApp).toBe(true);
      expect(result.appOrigin).toBe("https://app.example.invalid");
      const outputs = readFileSync(outputFile, "utf8");
      expect(outputs).toContain("deploy_app=true\n");
      expect(outputs).toContain(
        `cache_key_web=${hashCacheKey(
          CACHE_KEY_PATHS.web.map(() => "0".repeat(40)),
        )}\n`,
      );
      expect(outputs).toContain("cache_key_checks=");
      expect(readFileSync(summaryFile, "utf8")).toContain("### Pipeline plan");
      expect(logs.some((line) => line.includes("already live on R2"))).toBe(
        true,
      );
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test("a first release skips the version comparison", async () => {
    const logs: string[] = [];
    const { git } = endToEndGit(["apps/app/src/main/App.tsx"]);
    const result = await runPlanner({
      env: {
        EVENT_NAME: "push",
        GITHUB_REF: "refs/heads/main",
        PUSH_BEFORE: "a".repeat(40),
        PUSH_SHA: "b".repeat(40),
        APP_URL: "app.example.invalid",
      },
      root: REPO_ROOT,
      git,
      fetchImpl: async () => new Response("missing", { status: 404 }),
      log: (message) => {
        logs.push(message);
      },
    });
    expect(result.isRelease).toBe(true);
    expect(
      logs.some((line) => line.includes("No live release found (404)")),
    ).toBe(true);
  });

  test("a pull request plan needs no network", async () => {
    const { git } = endToEndGit(["apps/web/src/app/page.tsx"]);
    const result = await runPlanner({
      env: {
        EVENT_NAME: "pull_request",
        GITHUB_REF: "refs/pull/7/merge",
        PR_BASE_SHA: "a".repeat(40),
        PUSH_SHA: "b".repeat(40),
      },
      root: REPO_ROOT,
      git,
      fetchImpl: async () => {
        throw new Error("the pull request path must not fetch");
      },
      log: () => {},
    });
    expect(result.runWeb).toBe(true);
    expect(result.deployWeb).toBe(false);
    expect(result.appOrigin).toBe("");
  });

  test("a downgrade stops the run with a plan error", async () => {
    const { git } = endToEndGit(["apps/app/src/main/App.tsx"]);
    await expect(
      runPlanner({
        env: {
          EVENT_NAME: "push",
          GITHUB_REF: "refs/heads/main",
          PUSH_BEFORE: "a".repeat(40),
          PUSH_SHA: "b".repeat(40),
          APP_URL: "app.example.invalid",
        },
        root: REPO_ROOT,
        git,
        fetchImpl: async () =>
          new Response(JSON.stringify({ version: "9.99" }), { status: 200 }),
        log: () => {},
      }),
    ).rejects.toThrow("refusing to publish a downgrade");
  });

  test("an unknown event stops the run", async () => {
    const { git } = endToEndGit([]);
    await expect(
      runPlanner({ env: { EVENT_NAME: "schedule" }, root: REPO_ROOT, git }),
    ).rejects.toThrow("EVENT_NAME must be push");
  });
});

describe("path classification details", () => {
  test("classifyPaths exposes the full fallback", () => {
    const effects = classifyPaths(null);
    expect(effects.allWorkspaces).toBe(true);
    expect(effects.needsR2Check).toBe(true);
    expect(effects.deployWeb).toBe(true);
    expect(effects.deployApp).toBe(true);
    expect(effects.deployDocs).toBe(true);
    expect(effects.formatFull).toBe(true);
  });

  test("classifyPaths sorts and deduplicates filters", () => {
    const effects = classifyPaths([
      "apps/app/src/main/App.tsx",
      "apps/web/src/app/page.tsx",
      "apps/app/src/main/shell.tsx",
    ]);
    expect(effects.turboFilters).toEqual([APP_FILTER, WEB_FILTER]);
  });

  test("a code change always runs checks", () => {
    expect(classifyPaths(["apps/docs/app/doc/route.ts"]).runChecks).toBe(true);
    expect(classifyPaths(["README.md"]).runChecks).toBe(true);
    expect(classifyPaths(["demos/a.html"]).runChecks).toBe(false);
  });
});
