/**
 * Plans the Pipeline lanes from the event and the changed files, so a push
 * pays only for the lanes its files touch. Routing is pure, so
 * plan-pipeline.test.ts covers it without git or the network.
 *
 * Usage: bun scripts/ci/plan-pipeline.ts
 *
 * Inputs (environment): EVENT_NAME, DISPATCH_TARGET, GITHUB_REF, PUSH_BEFORE,
 * PUSH_SHA, PR_BASE_SHA, APP_URL, GITHUB_OUTPUT, GITHUB_STEP_SUMMARY.
 * Outputs: see planOutputs().
 *
 * A release compares the version in apps/app/package.json with the one live
 * on R2. An equal version skips native packaging without failing the push.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { errorMessage } from "./script-utils";

const EVENT_NAMES = ["push", "pull_request", "workflow_dispatch"] as const;
export type PipelineEvent = (typeof EVENT_NAMES)[number];

export const DISPATCH_TARGETS = [
  "auto",
  "web",
  "app",
  "desktop",
  "android",
  "native",
  "all",
  "validate",
] as const;
export type DispatchTarget = (typeof DISPATCH_TARGETS)[number];

/** No live release (HTTP 404) or the version R2 serves for the app. */
export type VersionedRelease =
  { kind: "missing" } | { kind: "live"; version: string };

export type CacheKeys = { checks: string; web: string };

type Lane =
  | "runChecks"
  | "checkPackages"
  | "checkHooks"
  | "checkCi"
  | "formatFull"
  | "allWorkspaces"
  | "runWeb"
  | "runAppTests"
  | "runAppBrowser"
  | "runAppBuild"
  | "runElectronBuild"
  | "deployWeb"
  | "deployApp"
  | "isRelease"
  | "runDesktop"
  | "runAndroid"
  | "publishReleases"
  /** The push may be a release, so the live version has to be read. */
  | "needsR2Check"
  /** The Android shell itself changed, so a release needs a new APK. */
  | "nativeAndroid";

/** What the event and the changed paths ask for, before the branch decides
 *  what may deploy. */
type Draft = { on: Set<Lane>; filters: Set<string> };

export type PlanInput = {
  event: PipelineEvent;
  ref: string;
  /** Null means the base is unknown: validate and deploy everything. */
  changedFiles: string[] | null;
  appVersion: string;
  minAppVersion: string;
  /** vars.APP_URL: an HTTPS origin or a bare hostname. */
  appUrl: string;
  dispatchTarget: DispatchTarget;
  liveRelease?: VersionedRelease;
  cacheKeys: CacheKeys;
};

export type PipelinePlan = Omit<PlanInput, "appUrl" | "liveRelease"> & {
  on: ReadonlySet<Lane>;
  turboFilters: string[];
  appOrigin: string;
  notices: string[];
};

/** A failure worth a `::error::` line and a non-zero exit, never a crash dump. */
export class PlanError extends Error {
  override name = "PlanError";
}

const MAIN = "refs/heads/main";

const WEB = "@kataria-syntex/web...";
const APP = "@kataria-syntex/threads...";
const ANDROID = "@kataria-syntex/android...";

/** Past this many files the per-file Prettier list costs more than a full run. */
const MAX_CHANGED_FILES = 200;

const VERSION_PATTERN = /^[0-9]+\.[0-9]+$/;
const ORIGIN_PATTERN = /^https:\/\/[A-Za-z0-9.-]+(:[0-9]+)?$/;

// ── Routing ─────────────────────────────────────────────────────────────────

const IGNORED_FILES = [".gitignore", ".gitattributes", "LICENSE"];
const IGNORED_DIRECTORIES = ["design-compare/", "apps/web/design-compare/"];

/** The ignored paths as the workflow's `push` trigger lists them. YAML cannot
 *  import this, so the test compares the two. */
export const PUSH_IGNORE_PATHS = [
  "**/*.md",
  ...IGNORED_DIRECTORIES.map((directory) => `${directory}**`),
  ...IGNORED_FILES,
];

/** A path ending in a slash covers everything below it. */
function covers(path: string, file: string): boolean {
  return path.endsWith("/") ? file.startsWith(path) : file === path;
}

const isScratch = (file: string) =>
  IGNORED_DIRECTORIES.some((directory) => covers(directory, `${file}/`));

const isIgnored = (file: string) =>
  file.endsWith(".md") || IGNORED_FILES.includes(file) || isScratch(file);

const APP_BUILDS: Lane[] = ["runAppTests", "runAppBuild", "runElectronBuild"];
const APP_ALL: Lane[] = [
  ...APP_BUILDS,
  "runAppBrowser",
  "deployApp",
  "needsR2Check",
];
const WEB_ALL: Lane[] = ["runWeb", "deployWeb"];
/** Lint, scripts, hooks and formatting of the whole repository. */
const CHECKS_ALL: Lane[] = [
  "checkPackages",
  "checkHooks",
  "checkCi",
  "formatFull",
  "allWorkspaces",
];
const EVERYTHING: Lane[] = [
  ...CHECKS_ALL,
  ...WEB_ALL,
  ...APP_ALL,
  "nativeAndroid",
];

type PathRule = [paths: string[], lanes: Lane[], filters?: string[]];

/** The first rule that covers a changed file decides its lanes. */
const PATH_RULES: PathRule[] = [
  [[".prettierrc", ".prettierrc.json", ".prettierignore"], ["formatFull"]],
  [[".husky/"], ["checkHooks"]],
  // The website Worker creates its D1 database through this script.
  [["scripts/ci/ensure-d1-database.ts"], ["checkCi", "runWeb"], [WEB]],
  // Both the release publish and the app deploy ensure the bucket.
  [["scripts/ci/ensure-r2-bucket.ts"], ["checkCi", "runAppTests"], [APP]],
  [
    [".github/actions/setup-playwright/"],
    ["checkCi", "runWeb", "runAppBrowser"],
    [WEB, APP],
  ],
  // The pipeline itself changed: prove every lane still builds, without
  // deploying unchanged Workers and without the browser shards.
  [
    [".github/workflows/pipeline.yml", ".github/actions/setup-workspace/"],
    ["checkCi", "runWeb", ...APP_BUILDS],
    [WEB, APP],
  ],
  [[".github/", "scripts/"], ["checkCi"]],
  [["eslint.config.mjs"], ["allWorkspaces", "checkPackages"]],
  [
    ["turbo.json", "packages/tsconfig/"],
    ["allWorkspaces", "runWeb", ...APP_BUILDS],
  ],
  [
    ["package.json", "bun.lock"],
    ["allWorkspaces", "checkPackages", "formatFull", ...WEB_ALL, ...APP_ALL],
  ],
  // app-core ships only into the business app, every other package into both.
  [["packages/app-core/"], ["checkPackages", ...APP_ALL], [APP]],
  [["packages/"], ["checkPackages", ...WEB_ALL, ...APP_ALL], [WEB, APP]],
  [["apps/web/"], WEB_ALL, [WEB]],
  [["apps/android/"], ["needsR2Check", "nativeAndroid"], [ANDROID]],
  [["apps/app/eslint.config.mjs"], [], [APP]],
  [["apps/app/tests/unit/", "apps/app/tests/api/"], ["runAppTests"], [APP]],
  [
    ["apps/app/tests/ui/", "apps/app/playwright.config.ts"],
    ["runAppBrowser"],
    [APP],
  ],
  // The Dev mode bundle feeds both the unit tests and the browser suite.
  [["apps/app/scripts/dev-mode/"], ["runAppTests", "runAppBrowser"], [APP]],
  [
    [
      "apps/app/electron/",
      "apps/app/electron-builder.yml",
      "apps/app/scripts/package-electron.ts",
      "apps/app/scripts/skip-node-modules.cjs",
      "apps/app/tsconfig.electron.json",
    ],
    [...APP_BUILDS, "needsR2Check"],
    [APP],
  ],
  // Worker assets need the renderer build, but no browser shard.
  [
    [
      "apps/app/src/server/",
      "apps/app/drizzle/",
      "apps/app/wrangler.jsonc",
      "apps/app/scripts/migrate-db.ts",
      "apps/app/tsconfig.server.json",
    ],
    ["runAppTests", "runAppBuild", "deployApp"],
    [APP],
  ],
  [
    ["apps/app/scripts/publish-releases.ts"],
    ["runAppTests", "needsR2Check"],
    [APP],
  ],
  [["apps/app/"], APP_ALL, [APP]],
];

const APP_SOURCE_TEST = /^apps\/app\/src\/.*\.test\.tsx?$/;

/** Anything else at the root can reach any workspace, so it validates
 *  everything but deploys nothing. */
const UNKNOWN_PATH: PathRule = [
  [],
  ["allWorkspaces", "checkPackages", "runWeb", ...APP_BUILDS],
];

function ruleFor(file: string): PathRule {
  if (APP_SOURCE_TEST.test(file)) return [[], ["runAppTests"], [APP]];
  return (
    PATH_RULES.find(([paths]) => paths.some((path) => covers(path, file))) ??
    UNKNOWN_PATH
  );
}

function draftOf(lanes: Lane[], filters: string[] = []): Draft {
  return { on: new Set(lanes), filters: new Set(filters) };
}

export function classifyPaths(changedFiles: string[] | null): Draft {
  if (changedFiles === null) return draftOf(["runChecks", ...EVERYTHING]);
  const draft = draftOf([]);
  for (const file of changedFiles) {
    if (isIgnored(file)) {
      // Prettier still reads Markdown, except in the scratch folders.
      if (file.endsWith(".md") && !isScratch(file)) draft.on.add("runChecks");
      continue;
    }
    const [, lanes, filters = []] = ruleFor(file);
    draft.on.add("runChecks");
    for (const lane of lanes) draft.on.add(lane);
    for (const filter of filters) draft.filters.add(filter);
  }
  return draft;
}

/** What each manual target runs. `auto` follows the changed paths instead. */
const TARGETS: Record<
  Exclude<DispatchTarget, "auto">,
  [lanes: Lane[], filters?: string[]]
> = {
  web: [WEB_ALL, [WEB]],
  app: [["runAppTests", "runAppBrowser", "runAppBuild", "deployApp"], [APP]],
  desktop: [[...APP_BUILDS, "runDesktop"], [APP]],
  android: [
    ["runAppBuild", "runAndroid"],
    [ANDROID, APP],
  ],
  native: [["isRelease", "runAndroid"]],
  all: [["isRelease", "runAndroid", ...WEB_ALL, ...CHECKS_ALL]],
  validate: [[...CHECKS_ALL, "runWeb", ...APP_BUILDS, "runAppBrowser"]],
};

/** Targets that deploy or publish, so they need main. */
const MAIN_ONLY_TARGETS: DispatchTarget[] = ["all", "native", "web", "app"];

// ── Versions and origin ─────────────────────────────────────────────────────

function assertVersion(value: string, label: string): void {
  if (!VERSION_PATTERN.test(value))
    throw new PlanError(
      `${label} must be two numeric parts (0.41), got '${value}'`,
    );
}

/** Negative, zero or positive, comparing each part as a whole number. */
export function compareVersions(left: string, right: string): number {
  assertVersion(left, "version");
  assertVersion(right, "version");
  const [leftMajor = 0, leftMinor = 0] = left.split(".").map(Number);
  const [rightMajor = 0, rightMinor = 0] = right.split(".").map(Number);
  return leftMajor - rightMajor || leftMinor - rightMinor;
}

/** `https://host[:port]` or a bare host[:port] as an HTTPS origin. Plain HTTP
 *  and paths fail loudly. */
export function normalizeAppOrigin(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed === "") return "";
  if (/^http:\/\//i.test(trimmed))
    throw new PlanError("APP_URL must use HTTPS");
  const host = trimmed.replace(/^https:\/\//i, "").replace(/\/+$/, "");
  const origin = `https://${host}`;
  if (!ORIGIN_PATTERN.test(origin))
    throw new PlanError("APP_URL must be an HTTPS origin or bare hostname");
  return origin;
}

// ── The plan ────────────────────────────────────────────────────────────────

/** Only main's own pushes and automatic runs can turn into a release. */
export function needsLiveReleaseCheck(
  input: Pick<PlanInput, "event" | "ref" | "changedFiles" | "dispatchTarget">,
): boolean {
  return (
    input.ref === MAIN &&
    (input.event === "push" ||
      (input.event === "workflow_dispatch" &&
        input.dispatchTarget === "auto")) &&
    classifyPaths(input.changedFiles).on.has("needsR2Check")
  );
}

/** Branch and manifest guards. The planner runs them before it touches the
 *  network, so a bad manifest fails in a second. */
function assertPlanInputs(
  input: Pick<
    PlanInput,
    "event" | "ref" | "appVersion" | "minAppVersion" | "dispatchTarget"
  >,
): void {
  const { event, ref, appVersion, minAppVersion, dispatchTarget } = input;
  if (
    event === "workflow_dispatch" &&
    MAIN_ONLY_TARGETS.includes(dispatchTarget) &&
    ref !== MAIN
  )
    throw new PlanError("Deploy and release targets must run from main.");
  assertVersion(appVersion, "version");
  assertVersion(minAppVersion, "minAppVersion");
  if (compareVersions(minAppVersion, appVersion) > 0)
    throw new PlanError(
      `minAppVersion (${minAppVersion}) is above version (${appVersion}). Bump version to the floor or above it.`,
    );
}

/** Marks the draft a release when the repository is ahead of R2. */
function applyLiveRelease(
  { on }: Draft,
  live: VersionedRelease,
  version: string,
): string[] {
  if (live.kind === "missing") {
    on.add("isRelease").add("runAndroid");
    return [
      "No live release found (404), so this triggers the initial native release.",
    ];
  }
  assertVersion(live.version, "live release version");
  const order = compareVersions(version, live.version);
  if (order < 0)
    throw new PlanError(
      `Live release v${live.version} is above repo version v${version}: refusing to publish a downgrade.`,
    );
  if (order > 0) {
    on.add("isRelease");
    return [];
  }
  return [
    `App version ${version} is already live on R2, so native packaging and web-bundle publication are skipped. Bump apps/app/package.json version to publish a release.`,
  ];
}

/** Every release publishes a web bundle and desktop installers. The APK is
 *  built only for a native Android change, the first release or an explicit
 *  target, so an ordinary release never waits for one. */
function applyRelease({ on, filters }: Draft): void {
  const lanes: Lane[] = [
    "runChecks",
    ...APP_BUILDS,
    "runAppBrowser",
    "runDesktop",
    "publishReleases",
    "deployApp",
  ];
  for (const lane of lanes) on.add(lane);
  filters.add(APP);
  if (on.has("nativeAndroid")) on.add("runAndroid");
  if (on.has("runAndroid")) filters.add(ANDROID);
}

export function computePlan(input: PlanInput): PipelinePlan {
  const { event, ref, changedFiles, dispatchTarget, appVersion } = input;
  assertPlanInputs(input);
  const appOrigin = normalizeAppOrigin(input.appUrl);

  const notices: string[] = [];
  let draft: Draft;
  if (event === "workflow_dispatch" && dispatchTarget !== "auto") {
    const [lanes, filters] = TARGETS[dispatchTarget];
    draft = draftOf(["runChecks", ...lanes], filters);
  } else {
    draft = classifyPaths(changedFiles);
    if (changedFiles === null && event === "push")
      notices.push(
        "Changed files are unknown, so every validation and deploy lane runs.",
      );
  }
  const { on, filters } = draft;

  const needsLive = needsLiveReleaseCheck(input);
  if (needsLive) {
    if (!input.liveRelease)
      throw new PlanError(
        "The live release version is required to plan this push.",
      );
    notices.push(...applyLiveRelease(draft, input.liveRelease, appVersion));
  }
  if (on.has("isRelease")) applyRelease(draft);
  if (ref !== MAIN || event === "pull_request") {
    on.delete("deployWeb");
    on.delete("deployApp");
    on.delete("publishReleases");
  }
  if (changedFiles !== null && changedFiles.length > MAX_CHANGED_FILES)
    on.add("formatFull");

  if (
    appOrigin === "" &&
    (needsLive ||
      on.has("deployApp") ||
      on.has("runDesktop") ||
      on.has("runAndroid"))
  )
    throw new PlanError(
      "Set the repository variable APP_URL (app FQDN, no trailing slash) before deploying or building native apps.",
    );

  return {
    event,
    ref,
    changedFiles,
    dispatchTarget,
    appVersion,
    minAppVersion: input.minAppVersion,
    cacheKeys: input.cacheKeys,
    on,
    // Sorted, so a plan reads the same whatever order git lists the files in.
    turboFilters: [...filters].sort(),
    appOrigin,
    notices,
  };
}

// ── Reports and outputs ─────────────────────────────────────────────────────

const list = (values: string[]) =>
  values.length > 0 ? values.join(", ") : "none";

function named(plan: PipelinePlan, names: [Lane, string][]): string {
  return list(names.filter(([lane]) => plan.on.has(lane)).map(([, n]) => n));
}

/** The plan in words, for the one-line log and the step summary. */
function describePlan(plan: PipelinePlan) {
  const { on, changedFiles } = plan;
  // Turbo runs only for a filtered or a full workspace list; a Markdown-only
  // pull request runs Prettier and nothing else.
  const checks: string[] = [];
  if (on.has("runChecks")) {
    if (on.has("allWorkspaces") || plan.turboFilters.length > 0)
      checks.push("typecheck", "lint");
    else if (!on.has("formatFull")) checks.push("format");
  }
  if (on.has("checkPackages")) checks.push("packages lint");
  if (on.has("checkHooks")) checks.push("hook scripts");
  if (on.has("checkCi")) checks.push("CI scripts");
  if (on.has("formatFull")) checks.push("full format");
  return {
    files:
      plan.event === "workflow_dispatch" && plan.dispatchTarget !== "auto"
        ? `${plan.dispatchTarget} target`
        : changedFiles === null
          ? "changed files unknown"
          : `${changedFiles.length} changed ${changedFiles.length === 1 ? "file" : "files"}`,
    checks: list(checks),
    lanes: named(plan, [
      ["runWeb", "web"],
      ["runAppTests", "app-tests"],
      ["runAppBrowser", "app-browser"],
      ["runAppBuild", "app-build"],
      ["runElectronBuild", "electron"],
    ]),
    deploys: named(plan, [
      ["deployWeb", "web"],
      ["deployApp", "app"],
      ["runDesktop", "desktop"],
      ["runAndroid", "android"],
      ["publishReleases", "releases"],
    ]),
    release: on.has("isRelease") ? `v${plan.appVersion}` : "no",
  };
}

/** One line, because GITHUB_OUTPUT takes no newlines. */
export function summarize(plan: PipelinePlan): string {
  const text = describePlan(plan);
  const event =
    plan.event === "workflow_dispatch"
      ? `workflow_dispatch(${plan.dispatchTarget})`
      : plan.event;
  return [
    `${event} on ${plan.ref}`,
    text.files,
    `checks: ${text.checks}`,
    `lanes: ${text.lanes}`,
    `deploy: ${text.deploys}`,
    `release: ${text.release}`,
  ].join(" · ");
}

export function renderStepSummary(plan: PipelinePlan): string {
  const text = describePlan(plan);
  const target =
    plan.event === "workflow_dispatch" ? ` (${plan.dispatchTarget})` : "";
  const filters = plan.on.has("allWorkspaces")
    ? "ALL"
    : plan.turboFilters.join(" ");
  const lines = [
    "### Pipeline plan",
    "",
    `\`${plan.event}${target}\` on \`${plan.ref}\` · ${text.files} · app \`${plan.appVersion}\` (floor \`${plan.minAppVersion}\`)`,
    "",
    `- Checks: ${text.checks}`,
    `- Lanes: ${text.lanes}`,
    `- Deploys: ${text.deploys}`,
    `- Release: ${text.release}`,
    `- Filters: ${filters === "" ? "none" : `\`${filters}\``}`,
  ];
  if (plan.appOrigin !== "") lines.push(`- App origin: \`${plan.appOrigin}\``);
  for (const notice of plan.notices) lines.push(`- Note: ${notice}`);
  return `${lines.join("\n")}\n`;
}

/** Every key the workflow reads. `turbo_filters` is "ALL", empty, or ready-made
 *  `--filter=` flags: the workflow word-splits it straight into Turbo, where a
 *  bare pattern would be read as a task name. */
export function planOutputs(plan: PipelinePlan): Record<string, string> {
  const { on, changedFiles } = plan;
  const flag = (...lanes: Lane[]) => String(lanes.some((l) => on.has(l)));
  return {
    run_checks: flag("runChecks"),
    check_packages: flag("checkPackages"),
    check_hooks: flag("checkHooks"),
    check_ci: flag("checkCi"),
    format_full: flag("formatFull"),
    changed_files_json:
      on.has("formatFull") || changedFiles === null
        ? "[]"
        : JSON.stringify(changedFiles),
    turbo_filters: on.has("allWorkspaces")
      ? "ALL"
      : plan.turboFilters.map((filter) => `--filter=${filter}`).join(" "),
    run_web: flag("runWeb"),
    run_app_tests: flag("runAppTests"),
    run_app_browser: flag("runAppBrowser"),
    run_app_build: flag("runAppBuild"),
    run_electron_build: flag("runElectronBuild"),
    upload_app_renderer: flag("deployApp", "runDesktop", "runAndroid"),
    upload_app_electron: flag("runDesktop"),
    deploy_web: flag("deployWeb"),
    deploy_app: flag("deployApp"),
    run_desktop: flag("runDesktop"),
    run_android: flag("runAndroid"),
    publish_releases: flag("publishReleases"),
    uses_handoff_artifacts: flag(
      "deployWeb",
      "deployApp",
      "runDesktop",
      "runAndroid",
    ),
    app_origin: plan.appOrigin,
    app_version: plan.appVersion,
    cache_key_checks: plan.cacheKeys.checks,
    cache_key_web: plan.cacheKeys.web,
    plan_summary: summarize(plan),
  };
}

/** GITHUB_OUTPUT is one `key=value` a line, so a value with a newline could
 *  add a key of its own. */
export function formatOutputs(outputs: Record<string, string>): string {
  return Object.entries(outputs)
    .map(([key, value]) => {
      if (value.includes("\n"))
        throw new PlanError(`Output ${key} must be a single line.`);
      return `${key}=${value}\n`;
    })
    .join("");
}

// ── Git, manifest and network edges ─────────────────────────────────────────

export type GitRunner = (args: string[]) => { ok: boolean; stdout: string };

export function createGitRunner(root: string): GitRunner {
  return (args) => {
    const result = spawnSync("git", args, { cwd: root, encoding: "utf8" });
    return { ok: result.status === 0, stdout: result.stdout ?? "" };
  };
}

/** The changed files, or null when the base cannot be trusted: after a new
 *  branch, a force-push or a rebase the previous commit is the wrong base, and
 *  a wrong list would skip lanes that must run. */
export function resolveChangedFiles(
  input: {
    event: PipelineEvent;
    dispatchTarget: DispatchTarget;
    pushBefore: string;
    pushSha: string;
    prBaseSha: string;
  },
  git: GitRunner,
): { changedFiles: string[] | null; notes: string[] } {
  const { event, pushSha: head } = input;
  // An explicit target decides every lane, so no diff is needed.
  if (event === "workflow_dispatch" && input.dispatchTarget !== "auto")
    return { changedFiles: null, notes: [] };

  const isCommit = (ref: string) =>
    git(["cat-file", "-e", `${ref}^{commit}`]).ok;
  const unknown = (reason: string) => ({
    changedFiles: null,
    notes: [`${reason}. Falling back to every validation and deploy lane.`],
  });
  const diff = (...range: string[]) => {
    // `-z` separates paths with NUL, so git never quotes an unusual name.
    const result = git(["diff", "--name-only", "-z", ...range]);
    return result.ok
      ? { changedFiles: result.stdout.split("\0").filter(Boolean), notes: [] }
      : unknown("git diff failed");
  };

  if (event === "push") {
    const before = input.pushBefore;
    if (before === "") return unknown("No previous commit in this push");
    if (/^0+$/.test(before)) return unknown("This push created the branch");
    if (!isCommit(before))
      return unknown(`Commit ${before.slice(0, 7)} is not in this clone`);
    if (!git(["merge-base", "--is-ancestor", before, head]).ok)
      return unknown("The previous commit is not an ancestor (force-push)");
    return diff(before, head);
  }
  if (event === "pull_request") {
    const base = input.prBaseSha;
    if (base === "") return unknown("No pull request base commit");
    if (!isCommit(base))
      return unknown(`Base commit ${base.slice(0, 7)} is not in this clone`);
    if (!git(["merge-base", base, head]).ok)
      return unknown("The pull request has no merge base");
    // Three dots compare against the merge base, so changes on main since the
    // branch point never count as part of the pull request.
    return diff(`${base}...${head}`);
  }
  return isCommit("HEAD~1")
    ? diff("HEAD~1", "HEAD")
    : unknown("The branch has a single commit");
}

function oneOf<T extends string>(
  name: string,
  allowed: readonly T[],
  value: string,
): T {
  const match = allowed.find((option) => option === value);
  if (match === undefined)
    throw new PlanError(
      `${name} must be one of ${allowed.join(", ")}, got '${value}'`,
    );
  return match;
}

function readAppManifest(root: string): {
  appVersion: string;
  minAppVersion: string;
} {
  const { version = "", minAppVersion = "0.0" } = JSON.parse(
    readFileSync(join(root, "apps/app/package.json"), "utf8"),
  ) as { version?: string; minAppVersion?: string };
  return { appVersion: version, minAppVersion };
}

function shortHash(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 16);
}

/** One key per cached lane, from the committed trees it reads. When git cannot
 *  answer, the commit itself is the key, which only misses the cache. */
export function computeCacheKeys(git: GitRunner, commit: string): CacheKeys {
  const keyFor = (paths: string[]): string => {
    const trees = paths.map((path) => git(["rev-parse", `HEAD:${path}`]));
    return trees.every((tree) => tree.ok)
      ? shortHash(trees.map((tree) => tree.stdout.trim()).join("\n"))
      : commit.slice(0, 16).padEnd(16, "0");
  };
  // From the commit, not the disk: an untracked folder under apps/ has no tree
  // and would drop the key to the commit on every push.
  const apps = git(["ls-tree", "--name-only", "HEAD", "apps/"]).stdout;
  return {
    checks: keyFor([
      "bun.lock",
      "turbo.json",
      "eslint.config.mjs",
      "packages",
      ...apps.split("\n").filter(Boolean).sort(),
    ]),
    web: keyFor([
      "bun.lock",
      "turbo.json",
      "packages/shared",
      "packages/tsconfig",
      "apps/web",
    ]),
  };
}

export type Network = {
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  sleep: (milliseconds: number) => Promise<unknown>;
};

const FETCH_ATTEMPTS = 3;
const FETCH_TIMEOUT_MS = 10_000;
const FETCH_RETRY_MS = 2_000;

/** The published app version on R2. A 404 is a first release; a failure never
 *  falls through to "release", because publishing on a guess could push a
 *  downgrade. */
export async function fetchLiveRelease(
  origin: string,
  checkSha: string,
  network: Network,
): Promise<VersionedRelease> {
  if (origin === "")
    throw new PlanError("APP_URL is required to check the live release.");
  const url = `${origin}/releases/app/android/latest.json?check=${encodeURIComponent(checkSha)}`;
  let failure = "";
  for (let attempt = 1; attempt <= FETCH_ATTEMPTS; attempt += 1) {
    if (attempt > 1) await network.sleep(FETCH_RETRY_MS);
    let response: Response;
    try {
      response = await network.fetch(url, {
        headers: { "Cache-Control": "no-cache" },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
    } catch (error) {
      failure = `network error: ${errorMessage(error)}`;
      continue;
    }
    if (response.status === 404) return { kind: "missing" };
    if (response.status >= 500) {
      failure = `HTTP ${response.status}`;
      continue;
    }
    if (!response.ok)
      throw new PlanError(
        `Live release check failed with HTTP ${response.status}.`,
      );
    const body: unknown = await response.json().catch(() => {
      throw new PlanError("The live release manifest is not valid JSON.");
    });
    const version =
      body !== null && typeof body === "object" && "version" in body
        ? body.version
        : undefined;
    if (typeof version !== "string" || !VERSION_PATTERN.test(version))
      throw new PlanError(
        `The live release manifest has an invalid version (${String(version)}).`,
      );
    return { kind: "live", version };
  }
  throw new PlanError(
    `Live release check failed after ${FETCH_ATTEMPTS} attempts (${failure}).`,
  );
}

/** The CI entry point: resolve inputs, fetch the live version, write outputs. */
export async function runPlanner(options: {
  env: Record<string, string | undefined>;
  root: string;
  git: GitRunner;
  network: Network;
  log: (message: string) => void;
}): Promise<PipelinePlan> {
  const { root, git, log } = options;
  const env = (name: string) => (options.env[name] ?? "").trim();

  const event = oneOf("EVENT_NAME", EVENT_NAMES, env("EVENT_NAME"));
  const dispatchTarget = oneOf(
    "DISPATCH_TARGET",
    DISPATCH_TARGETS,
    env("DISPATCH_TARGET") || "auto",
  );
  const pushSha = env("PUSH_SHA");
  const appUrl = env("APP_URL");
  const { changedFiles, notes } = resolveChangedFiles(
    {
      event,
      dispatchTarget,
      pushBefore: env("PUSH_BEFORE"),
      pushSha,
      prBaseSha: env("PR_BASE_SHA"),
    },
    git,
  );
  notes.forEach(log);

  const input = {
    event,
    dispatchTarget,
    ref: env("GITHUB_REF"),
    changedFiles,
    appUrl,
    ...readAppManifest(root),
  };
  assertPlanInputs(input);
  const liveRelease = needsLiveReleaseCheck(input)
    ? await fetchLiveRelease(
        normalizeAppOrigin(appUrl),
        pushSha,
        options.network,
      )
    : undefined;
  const plan = computePlan({
    ...input,
    liveRelease,
    cacheKeys: computeCacheKeys(git, pushSha),
  });

  for (const notice of plan.notices) log(`::notice::${notice}`);
  log(summarize(plan));
  const outputPath = env("GITHUB_OUTPUT");
  if (outputPath !== "")
    appendFileSync(outputPath, formatOutputs(planOutputs(plan)));
  const summaryPath = env("GITHUB_STEP_SUMMARY");
  if (summaryPath !== "") appendFileSync(summaryPath, renderStepSummary(plan));
  return plan;
}

if (import.meta.main) {
  const root = process.cwd();
  try {
    await runPlanner({
      env: process.env,
      root,
      git: createGitRunner(root),
      network: { fetch, sleep: Bun.sleep },
      log: console.log,
    });
  } catch (error) {
    console.error(`::error::${errorMessage(error)}`);
    process.exit(1);
  }
}
