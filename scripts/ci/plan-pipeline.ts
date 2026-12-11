/**
 * Plans the Pipeline lanes from the event and the changed files.
 *
 * The workflow asks this script what to run, so a push pays only for the lanes
 * its files touch. Routing lives in pure functions over the event, the changed
 * files and the live release version, so plan-pipeline.test.ts covers every
 * rule without git or network side effects.
 *
 * Usage: bun scripts/ci/plan-pipeline.ts
 *
 * Inputs (environment): EVENT_NAME, DISPATCH_TARGET, GITHUB_REF, PUSH_BEFORE,
 * PUSH_SHA, PR_BASE_SHA, APP_URL, GITHUB_OUTPUT, GITHUB_STEP_SUMMARY.
 *
 * Outputs (GITHUB_OUTPUT): see planOutputs(). `turbo_filters` is "ALL" when
 * every workspace must run, empty when no build or check lane runs, and
 * otherwise a space-separated list of `--filter=...` flags, ready to word-split
 * onto `bunx turbo run typecheck lint "${filters[@]}"`. The plan keeps the bare
 * patterns in `plan.turboFilters`, so the flags exist only in the output.
 * `changed_files_json` is the raw changed-file list, so the format step must
 * pass `--ignore-unknown` and skip paths that no longer exist: hook scripts,
 * TOML files and deleted files have no Prettier parser.
 *
 * A release compares apps/app/package.json version with the version published
 * at /releases/app/android/latest.json on R2. An equal version skips native
 * packaging without failing the push: AGENTS.md 4.0.1 keeps agent work from
 * bumping versions, so a routine push must not fail on an unchanged version.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { errorMessage } from "./script-utils";

export type PipelineEvent = "push" | "pull_request" | "workflow_dispatch";

export const DISPATCH_TARGETS = [
  "auto",
  "web",
  "app",
  "docs",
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

export type CacheKeyKind = "checks" | "web" | "docs";

export type PlanFlags = {
  runChecks: boolean;
  checkPackages: boolean;
  checkHooks: boolean;
  checkCi: boolean;
  formatFull: boolean;
  runWeb: boolean;
  runDocs: boolean;
  runStatus: boolean;
  runAppTests: boolean;
  runAppBrowser: boolean;
  runAppBuild: boolean;
  runElectronBuild: boolean;
  deployWeb: boolean;
  deployApp: boolean;
  deployDocs: boolean;
  isRelease: boolean;
  runDesktop: boolean;
  runAndroid: boolean;
  publishReleases: boolean;
};

export type PlanInput = {
  event: PipelineEvent;
  ref: string;
  /** Null means the base is unknown: validate and deploy everything. */
  changedFiles: string[] | null;
  appVersion: string;
  minAppVersion: string;
  /** vars.APP_URL: an HTTPS origin or a bare hostname. */
  appUrl: string;
  dispatchTarget?: DispatchTarget;
  liveRelease?: VersionedRelease;
  cacheKeys?: Record<CacheKeyKind, string>;
  /** R2 fallback for the cache keys when git cannot resolve the trees. */
  fallbackSha?: string;
};

export type PipelinePlan = PlanFlags & {
  event: PipelineEvent;
  dispatchTarget: DispatchTarget;
  ref: string;
  turboFilters: string[];
  allWorkspaces: boolean;
  changedFiles: string[] | null;
  changedFilesJson: string;
  appOrigin: string;
  appVersion: string;
  minAppVersion: string;
  cacheKeys: Record<CacheKeyKind, string>;
  uploadAppRenderer: boolean;
  uploadAppElectron: boolean;
  usesHandoffArtifacts: boolean;
  notices: string[];
  /** One line for GITHUB_OUTPUT and the job log. */
  summary: string;
  /** Markdown for GITHUB_STEP_SUMMARY. */
  stepSummary: string;
};

export type ChangeEffects = {
  runChecks: boolean;
  checkPackages: boolean;
  checkHooks: boolean;
  checkCi: boolean;
  formatFull: boolean;
  allWorkspaces: boolean;
  turboFilters: string[];
  runWeb: boolean;
  runDocs: boolean;
  runStatus: boolean;
  runAppTests: boolean;
  runAppBrowser: boolean;
  runAppBuild: boolean;
  runElectronBuild: boolean;
  deployWeb: boolean;
  deployApp: boolean;
  deployDocs: boolean;
  needsR2Check: boolean;
};

/** A failure worth a `::error::` line and a non-zero exit, never a crash dump. */
export class PlanError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PlanError";
  }
}

const WEB_FILTER = "@kataria-syntex/web...";
const DOCS_FILTER = "@kataria-syntex/docs...";
const STATUS_FILTER = "@kataria-syntex/status...";
const APP_FILTER = "@kataria-syntex/biz-app...";
const ANDROID_FILTER = "@kataria-syntex/android...";

/** Past this many files the per-file Prettier list costs more than a full run. */
const MAX_CHANGED_FILES = 200;

const VERSION_PATTERN = /^[0-9]+\.[0-9]+$/;
const ORIGIN_PATTERN = /^https:\/\/[A-Za-z0-9.-]+(:[0-9]+)?$/;

const PRETTIER_CONFIG_FILES = new Set([
  ".prettierrc",
  ".prettierrc.json",
  ".prettierignore",
]);

const DEPENDENCY_FILES = new Set(["package.json", "bun.lock"]);

/** Paths Prettier skips, plus the docs and licence files it never rewrites. */
const IGNORED_FILES = new Set([".gitignore", ".gitattributes", "LICENSE"]);
const IGNORED_DIRECTORIES = [
  "demos/",
  "design-compare/",
  "apps/web/design-compare/",
];

/** Dispatch targets that deploy or publish, so they need main. */
const MAIN_ONLY_TARGETS = new Set<DispatchTarget>([
  "all",
  "native",
  "web",
  "app",
  "docs",
]);

export const CACHE_KEY_PATHS: Record<
  Exclude<CacheKeyKind, "checks">,
  string[]
> = {
  web: [
    "bun.lock",
    "turbo.json",
    "packages/shared",
    "packages/tsconfig",
    "apps/web",
  ],
  docs: [
    "bun.lock",
    "turbo.json",
    "packages/shared",
    "packages/tsconfig",
    "apps/docs",
  ],
};

/** The check lane hashes every workspace, so one key covers the whole graph. */
export function checksCacheKeyPaths(appDirectories: string[]): string[] {
  return [
    "bun.lock",
    "turbo.json",
    "eslint.config.mjs",
    "packages",
    ...appDirectories.map((name) => `apps/${name}`),
  ];
}

export function hashCacheKey(treeShas: string[]): string {
  return createHash("sha256")
    .update(treeShas.join("\n"))
    .digest("hex")
    .slice(0, 16);
}

export function fallbackCacheKey(commit: string): string {
  const trimmed = commit.trim();
  if (trimmed.length >= 16) return trimmed.slice(0, 16);
  return hashCacheKey([trimmed === "" ? "no-commit" : trimmed]);
}

export function assertVersion(value: string, label: string): void {
  if (!VERSION_PATTERN.test(value)) {
    throw new PlanError(
      `${label} must be two numeric parts (0.41), got '${value}'`,
    );
  }
}

export function compareVersions(left: string, right: string): number {
  assertVersion(left, "version");
  assertVersion(right, "version");
  const [leftMajor, leftMinor] = left.split(".").map(Number);
  const [rightMajor, rightMinor] = right.split(".").map(Number);
  if (leftMajor !== rightMajor) return leftMajor < rightMajor ? -1 : 1;
  if (leftMinor !== rightMinor) return leftMinor < rightMinor ? -1 : 1;
  return 0;
}

/**
 * Accepts `https://host[:port]` or a bare host[:port] and returns the origin
 * the pipeline's URL checks expect. Plain HTTP and paths fail loudly.
 */
export function normalizeAppOrigin(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed === "") return "";
  if (/^http:\/\//i.test(trimmed)) {
    throw new PlanError("APP_URL must use HTTPS");
  }
  const host = trimmed.replace(/^https:\/\//i, "").replace(/\/+$/, "");
  const origin = `https://${host}`;
  if (!ORIGIN_PATTERN.test(origin)) {
    throw new PlanError("APP_URL must be an HTTPS origin or bare hostname");
  }
  return origin;
}

export function isIgnoredPath(path: string): boolean {
  if (IGNORED_FILES.has(path)) return true;
  if (path.endsWith(".md")) return true;
  return IGNORED_DIRECTORIES.some(
    (directory) =>
      path === directory.slice(0, -1) || path.startsWith(directory),
  );
}

/**
 * The same paths in the shape the workflow's `push` trigger lists them. A YAML
 * trigger cannot import this, so plan-pipeline.test.ts compares the two and
 * fails when one side gains a path the other never learned.
 */
export function pushIgnorePaths(): string[] {
  return [
    "**/*.md",
    ...IGNORED_DIRECTORIES.map((directory) => `${directory}**`),
    ...IGNORED_FILES,
  ];
}

/** Ignored changes still need a format check when Prettier would read them. */
function isFormattableMarkdown(path: string): boolean {
  if (!path.endsWith(".md")) return false;
  return !IGNORED_DIRECTORIES.some((directory) => path.startsWith(directory));
}

type EffectsDraft = ChangeEffects & { filters: Set<string> };

function emptyEffects(): EffectsDraft {
  return {
    runChecks: false,
    checkPackages: false,
    checkHooks: false,
    checkCi: false,
    formatFull: false,
    allWorkspaces: false,
    turboFilters: [],
    runWeb: false,
    runDocs: false,
    runStatus: false,
    runAppTests: false,
    runAppBrowser: false,
    runAppBuild: false,
    runElectronBuild: false,
    deployWeb: false,
    deployApp: false,
    deployDocs: false,
    needsR2Check: false,
    filters: new Set<string>(),
  };
}

/**
 * Filters are sorted so a plan reads the same whatever order git lists the
 * changed files in.
 */
function finishEffects(draft: EffectsDraft): ChangeEffects {
  const { filters, ...effects } = draft;
  return { ...effects, turboFilters: [...filters].sort() };
}

function addFilters(draft: EffectsDraft, ...filters: string[]): void {
  for (const filter of filters) draft.filters.add(filter);
}

/** Unknown base: validate everything, deploy every Worker, check R2. */
function applyFullFallback(draft: EffectsDraft): void {
  draft.runChecks = true;
  draft.checkPackages = true;
  draft.checkHooks = true;
  draft.checkCi = true;
  draft.formatFull = true;
  draft.allWorkspaces = true;
  draft.runWeb = true;
  draft.runDocs = true;
  draft.runStatus = true;
  draft.runAppTests = true;
  draft.runAppBrowser = true;
  draft.runAppBuild = true;
  draft.runElectronBuild = true;
  draft.deployWeb = true;
  draft.deployApp = true;
  draft.deployDocs = true;
  draft.needsR2Check = true;
}

export function classifyPaths(changedFiles: string[] | null): ChangeEffects {
  const draft = emptyEffects();
  if (changedFiles === null) {
    applyFullFallback(draft);
    return finishEffects(draft);
  }
  let codeChanged = false;
  for (const file of changedFiles) {
    if (isIgnoredPath(file)) continue;
    codeChanged = true;
    applyPath(draft, file);
  }
  // A documentation-only change still runs Prettier on the changed files, and
  // the gate has nothing to wait for when even Prettier has no input.
  draft.runChecks =
    codeChanged || changedFiles.some((file) => isFormattableMarkdown(file));
  return finishEffects(draft);
}

function applyPath(draft: EffectsDraft, file: string): void {
  if (PRETTIER_CONFIG_FILES.has(file)) {
    draft.formatFull = true;
    return;
  }
  if (file.startsWith(".husky/")) {
    draft.checkHooks = true;
    return;
  }
  // The root scripts folder is the CI toolchain, and the `checks` job lints
  // and tests it, so a change anywhere in it reruns those lanes.
  if (file.startsWith(".github/") || file.startsWith("scripts/")) {
    applyCiPath(draft, file);
    return;
  }
  if (file === "eslint.config.mjs") {
    // Lint configuration only: every workspace lints, nothing deploys.
    draft.allWorkspaces = true;
    draft.checkPackages = true;
    return;
  }
  if (file === "turbo.json" || file.startsWith("packages/tsconfig/")) {
    // Task graph and shared TypeScript settings reach every workspace build.
    draft.allWorkspaces = true;
    draft.runWeb = true;
    draft.runDocs = true;
    draft.runStatus = true;
    draft.runAppTests = true;
    draft.runAppBuild = true;
    draft.runElectronBuild = true;
    return;
  }
  if (DEPENDENCY_FILES.has(file)) {
    applyDependencyChange(draft);
    return;
  }
  if (file.startsWith("packages/shared/")) {
    applySharedPackageChange(draft);
    return;
  }
  if (file.startsWith("packages/app-core/")) {
    applyAppCoreChange(draft);
    return;
  }
  if (file.startsWith("packages/")) {
    // An unlisted shared package reaches the web, docs and app bundles alike.
    applySharedPackageChange(draft);
    return;
  }
  if (file.startsWith("apps/web/")) {
    draft.runWeb = true;
    draft.deployWeb = true;
    addFilters(draft, WEB_FILTER);
    return;
  }
  if (file.startsWith("apps/docs/")) {
    draft.runDocs = true;
    draft.deployDocs = true;
    addFilters(draft, DOCS_FILTER);
    return;
  }
  if (file.startsWith("apps/status/")) {
    // The status Worker has no deploy job in the pipeline yet.
    draft.runStatus = true;
    addFilters(draft, STATUS_FILTER);
    return;
  }
  if (file.startsWith("apps/android/")) {
    draft.needsR2Check = true;
    addFilters(draft, ANDROID_FILTER);
    return;
  }
  if (file.startsWith("apps/app/")) {
    applyAppPath(draft, file);
    return;
  }
  // Anything else at the root (bunfig.toml, lint-staged config) can reach any
  // workspace, so validate everything but deploy nothing.
  draft.allWorkspaces = true;
  draft.checkPackages = true;
  draft.runWeb = true;
  draft.runDocs = true;
  draft.runStatus = true;
  draft.runAppTests = true;
  draft.runAppBuild = true;
  draft.runElectronBuild = true;
}

function applyCiPath(draft: EffectsDraft, file: string): void {
  draft.checkCi = true;
  if (file === "scripts/ci/ensure-d1-database.ts") {
    // The website Worker creates its D1 database through this script.
    draft.runWeb = true;
    addFilters(draft, WEB_FILTER);
  }
  if (file === "scripts/ci/ensure-r2-bucket.ts") {
    // Both the release publish and the app deploy ensure the bucket.
    draft.runAppTests = true;
    addFilters(draft, APP_FILTER);
  }
  if (file.startsWith(".github/actions/setup-playwright/")) {
    draft.runWeb = true;
    draft.runAppBrowser = true;
    addFilters(draft, WEB_FILTER, APP_FILTER);
  }
  if (
    file === ".github/workflows/pipeline.yml" ||
    file.startsWith(".github/actions/setup-workspace/")
  ) {
    // The pipeline itself changed: prove every lane still builds, without
    // deploying unchanged Workers and without ten browser shards.
    draft.runWeb = true;
    draft.runDocs = true;
    draft.runStatus = true;
    draft.runAppTests = true;
    draft.runAppBuild = true;
    draft.runElectronBuild = true;
    addFilters(draft, WEB_FILTER, DOCS_FILTER, STATUS_FILTER, APP_FILTER);
  }
}

function applyDependencyChange(draft: EffectsDraft): void {
  draft.allWorkspaces = true;
  draft.checkPackages = true;
  draft.formatFull = true;
  draft.runWeb = true;
  draft.runDocs = true;
  draft.runStatus = true;
  draft.runAppTests = true;
  draft.runAppBrowser = true;
  draft.runAppBuild = true;
  draft.runElectronBuild = true;
  draft.deployWeb = true;
  draft.deployApp = true;
  draft.deployDocs = true;
  draft.needsR2Check = true;
}

function applySharedPackageChange(draft: EffectsDraft): void {
  draft.checkPackages = true;
  addFilters(draft, WEB_FILTER, DOCS_FILTER, APP_FILTER);
  draft.runWeb = true;
  draft.runDocs = true;
  draft.runAppTests = true;
  draft.runAppBrowser = true;
  draft.runAppBuild = true;
  draft.runElectronBuild = true;
  draft.deployWeb = true;
  draft.deployApp = true;
  draft.deployDocs = true;
  draft.needsR2Check = true;
}

/** app-core ships only into the business app, so web and docs stay untouched. */
function applyAppCoreChange(draft: EffectsDraft): void {
  draft.checkPackages = true;
  addFilters(draft, APP_FILTER);
  draft.runAppTests = true;
  draft.runAppBrowser = true;
  draft.runAppBuild = true;
  draft.runElectronBuild = true;
  draft.deployApp = true;
  draft.needsR2Check = true;
}

function applyAppPath(draft: EffectsDraft, file: string): void {
  addFilters(draft, APP_FILTER);
  if (file === "apps/app/eslint.config.mjs") {
    // Lint configuration only: the app lints, no bundle changes.
    return;
  }
  if (isAppTestPath(file)) {
    draft.runAppTests = true;
    return;
  }
  if (isAppBrowserPath(file)) {
    draft.runAppBrowser = true;
    return;
  }
  if (file.startsWith("apps/app/scripts/demo/")) {
    // The demo bundle feeds both the unit tests and the browser suite.
    draft.runAppTests = true;
    draft.runAppBrowser = true;
    return;
  }
  if (isAppElectronPath(file)) {
    draft.runAppTests = true;
    draft.runAppBuild = true;
    draft.runElectronBuild = true;
    draft.needsR2Check = true;
    return;
  }
  if (isAppServerPath(file)) {
    // Worker assets need the renderer build, but no browser shard.
    draft.runAppTests = true;
    draft.runAppBuild = true;
    draft.deployApp = true;
    if (isDocsContractPath(file)) {
      // The docs Worker binds the app Worker as a service.
      draft.runDocs = true;
      draft.deployDocs = true;
      addFilters(draft, DOCS_FILTER);
    }
    return;
  }
  if (file === "apps/app/scripts/publish-releases.ts") {
    draft.runAppTests = true;
    draft.needsR2Check = true;
    return;
  }
  draft.runAppTests = true;
  draft.runAppBrowser = true;
  draft.runAppBuild = true;
  draft.runElectronBuild = true;
  draft.deployApp = true;
  draft.needsR2Check = true;
}

function isAppTestPath(file: string): boolean {
  if (file.startsWith("apps/app/tests/unit/")) return true;
  if (file.startsWith("apps/app/tests/api/")) return true;
  return /^apps\/app\/src\/.*\.test\.tsx?$/.test(file);
}

function isAppBrowserPath(file: string): boolean {
  return (
    file.startsWith("apps/app/tests/ui/") ||
    file === "apps/app/playwright.config.ts"
  );
}

function isAppElectronPath(file: string): boolean {
  return (
    file.startsWith("apps/app/electron/") ||
    file === "apps/app/scripts/package-electron.ts" ||
    file === "apps/app/tsconfig.electron.json"
  );
}

function isAppServerPath(file: string): boolean {
  return (
    file.startsWith("apps/app/src/server/") ||
    file.startsWith("apps/app/drizzle/") ||
    file === "apps/app/wrangler.jsonc" ||
    file === "apps/app/scripts/migrate-db.ts" ||
    file === "apps/app/tsconfig.server.json"
  );
}

function isDocsContractPath(file: string): boolean {
  return (
    file === "apps/app/src/server/worker.ts" ||
    file.startsWith("apps/app/src/server/modules/shared-documents")
  );
}

type PlanDraft = PlanFlags & {
  filters: Set<string>;
  allWorkspaces: boolean;
  needsR2Check: boolean;
};

function emptyPlan(): PlanDraft {
  return {
    runChecks: false,
    checkPackages: false,
    checkHooks: false,
    checkCi: false,
    formatFull: false,
    runWeb: false,
    runDocs: false,
    runStatus: false,
    runAppTests: false,
    runAppBrowser: false,
    runAppBuild: false,
    runElectronBuild: false,
    deployWeb: false,
    deployApp: false,
    deployDocs: false,
    isRelease: false,
    runDesktop: false,
    runAndroid: false,
    publishReleases: false,
    filters: new Set<string>(),
    allWorkspaces: false,
    needsR2Check: false,
  };
}

function planFlags(draft: PlanDraft): PlanFlags {
  return {
    runChecks: draft.runChecks,
    checkPackages: draft.checkPackages,
    checkHooks: draft.checkHooks,
    checkCi: draft.checkCi,
    formatFull: draft.formatFull,
    runWeb: draft.runWeb,
    runDocs: draft.runDocs,
    runStatus: draft.runStatus,
    runAppTests: draft.runAppTests,
    runAppBrowser: draft.runAppBrowser,
    runAppBuild: draft.runAppBuild,
    runElectronBuild: draft.runElectronBuild,
    deployWeb: draft.deployWeb,
    deployApp: draft.deployApp,
    deployDocs: draft.deployDocs,
    isRelease: draft.isRelease,
    runDesktop: draft.runDesktop,
    runAndroid: draft.runAndroid,
    publishReleases: draft.publishReleases,
  };
}

function applyEffects(draft: PlanDraft, effects: ChangeEffects): void {
  draft.runChecks = effects.runChecks;
  draft.checkPackages = effects.checkPackages;
  draft.checkHooks = effects.checkHooks;
  draft.checkCi = effects.checkCi;
  draft.formatFull = effects.formatFull;
  draft.runWeb = effects.runWeb;
  draft.runDocs = effects.runDocs;
  draft.runStatus = effects.runStatus;
  draft.runAppTests = effects.runAppTests;
  draft.runAppBrowser = effects.runAppBrowser;
  draft.runAppBuild = effects.runAppBuild;
  draft.runElectronBuild = effects.runElectronBuild;
  draft.deployWeb = effects.deployWeb;
  draft.deployApp = effects.deployApp;
  draft.deployDocs = effects.deployDocs;
  draft.needsR2Check = effects.needsR2Check;
  draft.allWorkspaces = effects.allWorkspaces;
  for (const filter of effects.turboFilters) draft.filters.add(filter);
}

/** Release pushes package the desktop and Android apps from one version. */
function applyRelease(draft: PlanDraft): void {
  draft.runChecks = true;
  draft.runAppTests = true;
  draft.runAppBrowser = true;
  draft.runAppBuild = true;
  draft.runElectronBuild = true;
  draft.runDesktop = true;
  draft.runAndroid = true;
  draft.publishReleases = true;
  draft.deployApp = true;
  draft.filters.add(APP_FILTER);
  draft.filters.add(ANDROID_FILTER);
}

function applyDispatchTarget(draft: PlanDraft, target: DispatchTarget): void {
  draft.runChecks = true;
  switch (target) {
    case "auto":
      return;
    case "web":
      draft.runWeb = true;
      draft.deployWeb = true;
      draft.filters.add(WEB_FILTER);
      return;
    case "docs":
      draft.runDocs = true;
      draft.deployDocs = true;
      draft.filters.add(DOCS_FILTER);
      return;
    case "app":
      draft.runAppTests = true;
      draft.runAppBrowser = true;
      draft.runAppBuild = true;
      draft.deployApp = true;
      draft.filters.add(APP_FILTER);
      return;
    case "desktop":
      draft.runAppTests = true;
      draft.runAppBuild = true;
      draft.runElectronBuild = true;
      draft.runDesktop = true;
      draft.filters.add(APP_FILTER);
      return;
    case "android":
      draft.runAppBuild = true;
      draft.runAndroid = true;
      draft.filters.add(ANDROID_FILTER);
      draft.filters.add(APP_FILTER);
      return;
    case "native":
      draft.isRelease = true;
      return;
    case "all":
      draft.isRelease = true;
      draft.runWeb = true;
      draft.deployWeb = true;
      draft.runDocs = true;
      draft.deployDocs = true;
      draft.runStatus = true;
      draft.allWorkspaces = true;
      draft.checkPackages = true;
      draft.checkCi = true;
      draft.checkHooks = true;
      draft.formatFull = true;
      return;
    case "validate":
      draft.allWorkspaces = true;
      draft.checkPackages = true;
      draft.checkCi = true;
      draft.checkHooks = true;
      draft.formatFull = true;
      draft.runWeb = true;
      draft.runDocs = true;
      draft.runStatus = true;
      draft.runAppTests = true;
      draft.runAppBrowser = true;
      draft.runAppBuild = true;
      draft.runElectronBuild = true;
      return;
  }
}

/** A live release makes the plan a native release. */
function applyLiveRelease(
  draft: PlanDraft,
  live: VersionedRelease,
  version: string,
  notices: string[],
): void {
  if (live.kind === "missing") {
    draft.isRelease = true;
    notices.push(
      "No live release found (404), so this triggers the initial native release.",
    );
    return;
  }
  assertVersion(live.version, "live release version");
  const order = compareVersions(version, live.version);
  if (order < 0) {
    throw new PlanError(
      `Live release v${live.version} is above repo version v${version}: refusing to publish a downgrade.`,
    );
  }
  if (order > 0) {
    draft.isRelease = true;
    return;
  }
  draft.isRelease = false;
  notices.push(
    `App version ${version} is already live on R2, so native desktop and Android packaging are skipped. Bump apps/app/package.json version to publish a native release.`,
  );
}

function canFetchLiveRelease(
  event: PipelineEvent,
  target: DispatchTarget,
  ref: string,
): boolean {
  if (ref !== "refs/heads/main") return false;
  if (event === "push") return true;
  return event === "workflow_dispatch" && target === "auto";
}

export function needsLiveReleaseCheck(input: {
  event: PipelineEvent;
  ref: string;
  changedFiles: string[] | null;
  dispatchTarget?: DispatchTarget;
}): boolean {
  const target = input.dispatchTarget ?? "auto";
  if (!canFetchLiveRelease(input.event, target, input.ref)) return false;
  return classifyPaths(input.changedFiles).needsR2Check;
}

/**
 * The workflow word-splits this straight into Turbo's argument list, so the
 * flags belong here: a bare `@kataria-syntex/web...` would reach Turbo as a
 * task name and fail with "Could not find task".
 */
export function turboFilterOutput(plan: PipelinePlan): string {
  if (plan.allWorkspaces) return "ALL";
  return plan.turboFilters.map((filter) => `--filter=${filter}`).join(" ");
}

/**
 * The branch and manifest guards, split out so the planner can apply them
 * before it touches the network: an invalid manifest must fail in a second,
 * not after a release check against R2.
 */
export function assertPlanInputs(input: {
  event: PipelineEvent;
  ref: string;
  appVersion: string;
  minAppVersion: string;
  dispatchTarget?: DispatchTarget;
}): void {
  const dispatchTarget = input.dispatchTarget ?? "auto";
  if (
    input.event === "workflow_dispatch" &&
    MAIN_ONLY_TARGETS.has(dispatchTarget)
  ) {
    if (input.ref !== "refs/heads/main") {
      throw new PlanError("Deploy and release targets must run from main.");
    }
  }
  assertVersion(input.appVersion, "version");
  assertVersion(input.minAppVersion, "minAppVersion");
  if (compareVersions(input.minAppVersion, input.appVersion) > 0) {
    throw new PlanError(
      `minAppVersion (${input.minAppVersion}) is above version (${input.appVersion}). Bump version to the floor or above it.`,
    );
  }
}

export function computePlan(input: PlanInput): PipelinePlan {
  const event = input.event;
  const dispatchTarget = input.dispatchTarget ?? "auto";
  const ref = input.ref;

  assertPlanInputs({
    event,
    ref,
    appVersion: input.appVersion,
    minAppVersion: input.minAppVersion,
    dispatchTarget,
  });
  const appOrigin = normalizeAppOrigin(input.appUrl);

  const isMain = ref === "refs/heads/main";
  const allowsDeploy =
    isMain && (event === "push" || event === "workflow_dispatch");
  const explicit = event === "workflow_dispatch" && dispatchTarget !== "auto";

  const draft = emptyPlan();
  if (explicit) applyDispatchTarget(draft, dispatchTarget);
  else applyEffects(draft, classifyPaths(input.changedFiles));

  const notices: string[] = [];
  if (!explicit && input.changedFiles === null && event === "push") {
    notices.push(
      "Changed files are unknown, so every validation and deploy lane runs.",
    );
  }

  const needsLive =
    canFetchLiveRelease(event, dispatchTarget, ref) && draft.needsR2Check;
  if (needsLive) {
    if (!input.liveRelease) {
      throw new PlanError(
        "The live release version is required to plan this push.",
      );
    }
    applyLiveRelease(draft, input.liveRelease, input.appVersion, notices);
  }
  if (draft.isRelease) applyRelease(draft);
  if (!allowsDeploy) {
    draft.deployWeb = false;
    draft.deployApp = false;
    draft.deployDocs = false;
    draft.publishReleases = false;
  }

  const requiresOrigin =
    draft.deployApp ||
    draft.runDesktop ||
    draft.runAndroid ||
    draft.publishReleases ||
    needsLive;
  if (requiresOrigin && appOrigin === "") {
    throw new PlanError(
      "Set the repository variable APP_URL (app FQDN, no trailing slash) before deploying or building native apps.",
    );
  }

  const changedFiles = input.changedFiles;
  const formatFull =
    draft.formatFull ||
    (changedFiles !== null && changedFiles.length > MAX_CHANGED_FILES);
  const changedFilesJson =
    !formatFull && changedFiles !== null && changedFiles.length > 0
      ? JSON.stringify(changedFiles)
      : "[]";
  const uploadAppRenderer =
    draft.deployApp || draft.runDesktop || draft.runAndroid;
  const uploadAppElectron = draft.runDesktop;

  const plan: PipelinePlan = {
    ...planFlags(draft),
    turboFilters: [...draft.filters].sort(),
    allWorkspaces: draft.allWorkspaces,
    event,
    dispatchTarget,
    ref,
    changedFiles,
    changedFilesJson,
    formatFull,
    appOrigin,
    appVersion: input.appVersion,
    minAppVersion: input.minAppVersion,
    cacheKeys: input.cacheKeys ?? {
      checks: fallbackCacheKey(input.fallbackSha ?? ""),
      web: fallbackCacheKey(input.fallbackSha ?? ""),
      docs: fallbackCacheKey(input.fallbackSha ?? ""),
    },
    uploadAppRenderer,
    uploadAppElectron,
    usesHandoffArtifacts:
      draft.deployWeb ||
      draft.deployDocs ||
      uploadAppRenderer ||
      uploadAppElectron,
    notices,
    summary: "",
    stepSummary: "",
  };
  plan.summary = summarize(plan);
  plan.stepSummary = renderStepSummary(plan);
  return plan;
}

function laneNames(plan: PipelinePlan): string[] {
  const names: string[] = [];
  if (plan.runWeb) names.push("web");
  if (plan.runDocs) names.push("docs");
  if (plan.runStatus) names.push("status");
  if (plan.runAppTests) names.push("app-tests");
  if (plan.runAppBrowser) names.push("app-browser");
  if (plan.runAppBuild) names.push("app-build");
  if (plan.runElectronBuild) names.push("electron");
  return names;
}

function deployNames(plan: PipelinePlan): string[] {
  const names: string[] = [];
  if (plan.deployWeb) names.push("web");
  if (plan.deployApp) names.push("app");
  if (plan.deployDocs) names.push("docs");
  if (plan.runDesktop) names.push("desktop");
  if (plan.runAndroid) names.push("android");
  if (plan.publishReleases) names.push("releases");
  return names;
}

function sum(plan: PipelinePlan): string[] {
  const names: string[] = [];
  // Turbo only runs for a filtered or a full workspace list; a Markdown-only
  // pull request runs Prettier and nothing else, so it must not claim
  // typecheck and lint.
  if (plan.runChecks) {
    if (plan.allWorkspaces || plan.turboFilters.length > 0) {
      names.push("typecheck", "lint");
    } else if (!plan.formatFull) {
      names.push("format");
    }
  }
  if (plan.checkPackages) names.push("packages lint");
  if (plan.checkHooks) names.push("hook scripts");
  if (plan.checkCi) names.push("CI scripts");
  if (plan.formatFull) names.push("full format");
  return names;
}

/** One line for GITHUB_OUTPUT: no newlines, the job log shows it as is. */
function fileLabel(plan: PipelinePlan): string {
  if (plan.event === "workflow_dispatch" && plan.dispatchTarget !== "auto") {
    return `${plan.dispatchTarget} target`;
  }
  if (plan.changedFiles === null) return "changed files unknown";
  const count = plan.changedFiles.length;
  return `${count} changed ${count === 1 ? "file" : "files"}`;
}

function summarize(plan: PipelinePlan): string {
  const eventLabel =
    plan.event === "workflow_dispatch"
      ? `workflow_dispatch(${plan.dispatchTarget})`
      : plan.event;
  return [
    `${eventLabel} on ${plan.ref}`,
    fileLabel(plan),
    `checks: ${list(sum(plan))}`,
    `lanes: ${list(laneNames(plan))}`,
    `deploy: ${list(deployNames(plan))}`,
    `release: ${plan.isRelease ? `v${plan.appVersion}` : "no"}`,
  ].join(" · ");
}

function renderStepSummary(plan: PipelinePlan): string {
  const target =
    plan.event === "workflow_dispatch" ? ` (${plan.dispatchTarget})` : "";
  const lines = [
    "### Pipeline plan",
    "",
    `\`${plan.event}${target}\` on \`${plan.ref}\` · ${fileLabel(plan)} · app \`${plan.appVersion}\` (floor \`${plan.minAppVersion}\`)`,
    "",
    `- Checks: ${list(sum(plan))}`,
    `- Lanes: ${list(laneNames(plan))}`,
    `- Deploys: ${list(deployNames(plan))}`,
    `- Release: ${plan.isRelease ? `v${plan.appVersion}` : "no"}`,
    `- Filters: ${filterLabel(plan)}`,
  ];
  if (plan.appOrigin !== "") lines.push(`- App origin: \`${plan.appOrigin}\``);
  for (const notice of plan.notices) lines.push(`- Note: ${notice}`);
  return `${lines.join("\n")}\n`;
}

function list(values: string[]): string {
  return values.length > 0 ? values.join(", ") : "none";
}

/** The summary names the patterns, not the CLI flags the output carries. */
function filterLabel(plan: PipelinePlan): string {
  if (plan.allWorkspaces) return "`ALL`";
  const filters = plan.turboFilters.join(" ");
  return filters === "" ? "none" : `\`${filters}\``;
}

function flag(value: boolean): string {
  return value ? "true" : "false";
}

/** Every key the workflow reads, in the order the plan documents them. */
export function planOutputs(plan: PipelinePlan): [string, string][] {
  return [
    ["run_checks", flag(plan.runChecks)],
    ["check_packages", flag(plan.checkPackages)],
    ["check_hooks", flag(plan.checkHooks)],
    ["check_ci", flag(plan.checkCi)],
    ["format_full", flag(plan.formatFull)],
    ["changed_files_json", plan.changedFilesJson],
    ["turbo_filters", turboFilterOutput(plan)],
    ["run_web", flag(plan.runWeb)],
    ["run_docs", flag(plan.runDocs)],
    ["run_status", flag(plan.runStatus)],
    ["run_app_tests", flag(plan.runAppTests)],
    ["run_app_browser", flag(plan.runAppBrowser)],
    ["run_app_build", flag(plan.runAppBuild)],
    ["run_electron_build", flag(plan.runElectronBuild)],
    ["upload_app_renderer", flag(plan.uploadAppRenderer)],
    ["upload_app_electron", flag(plan.uploadAppElectron)],
    ["deploy_web", flag(plan.deployWeb)],
    ["deploy_app", flag(plan.deployApp)],
    ["deploy_docs", flag(plan.deployDocs)],
    ["is_release", flag(plan.isRelease)],
    ["run_desktop", flag(plan.runDesktop)],
    ["run_android", flag(plan.runAndroid)],
    ["publish_releases", flag(plan.publishReleases)],
    ["uses_handoff_artifacts", flag(plan.usesHandoffArtifacts)],
    ["app_origin", plan.appOrigin],
    ["app_version", plan.appVersion],
    ["cache_key_checks", plan.cacheKeys.checks],
    ["cache_key_web", plan.cacheKeys.web],
    ["cache_key_docs", plan.cacheKeys.docs],
    ["plan_summary", plan.summary],
  ];
}

export function writePlanOutputs(path: string, plan: PipelinePlan): void {
  const lines = planOutputs(plan).map(([key, value]) => {
    if (value.includes("\n")) {
      throw new PlanError(`Output ${key} must be a single line.`);
    }
    return `${key}=${value}\n`;
  });
  appendFileSync(path, lines.join(""));
}

// ---------------------------------------------------------------------------
// Git, manifest and network edges. The logic above never needs these.
// ---------------------------------------------------------------------------

export type GitRunner = (args: string[]) => { ok: boolean; stdout: string };

export function createGitRunner(root: string): GitRunner {
  return (args) => {
    const result = spawnSync("git", args, { cwd: root, encoding: "utf8" });
    return {
      ok: !result.error && result.status === 0,
      stdout: result.stdout ?? "",
    };
  };
}

export type DiffInputs = {
  event: PipelineEvent;
  pushBefore: string;
  pushSha: string;
  prBaseSha: string;
  dispatchTarget?: DispatchTarget;
};

/**
 * `-z` separates paths with NUL, so git never C-quotes a name: a space, a
 * quote or a non-ASCII character reaches the format step exactly as it is.
 */
function splitNull(text: string): string[] {
  return text.split("\0").filter((path) => path !== "");
}

/**
 * Resolves the changed files, or null when the base cannot be trusted: a new
 * branch, a force-push or a rebase makes the previous commit the wrong base,
 * and a wrong list would skip lanes that must run.
 */
export function resolveChangedFiles(
  input: DiffInputs,
  git: GitRunner,
): { changedFiles: string[] | null; notes: string[] } {
  const target = input.dispatchTarget ?? "auto";
  if (input.event === "workflow_dispatch" && target !== "auto") {
    // An explicit target decides every lane, so no diff is needed.
    return { changedFiles: null, notes: [] };
  }
  const isCommit = (ref: string) =>
    git(["cat-file", "-e", `${ref}^{commit}`]).ok;
  const diffNames = (args: string[]) => {
    const result = git(["diff", "--name-only", "-z", ...args]);
    return result.ok ? splitNull(result.stdout) : null;
  };
  const unknown = (reason: string) => ({
    changedFiles: null,
    notes: [`${reason}. Falling back to every validation and deploy lane.`],
  });

  if (input.event === "push") {
    const before = input.pushBefore.trim();
    const after = input.pushSha.trim();
    if (before === "") return unknown("No previous commit in this push");
    if (/^0+$/.test(before)) return unknown("This push created the branch");
    if (!isCommit(before)) {
      return unknown(`Commit ${before.slice(0, 7)} is not in this clone`);
    }
    if (!git(["merge-base", "--is-ancestor", before, after]).ok) {
      return unknown("The previous commit is not an ancestor (force-push)");
    }
    const files = diffNames([before, after]);
    return files === null
      ? unknown("git diff failed")
      : { changedFiles: files, notes: [] };
  }

  if (input.event === "pull_request") {
    const base = input.prBaseSha.trim();
    const head = input.pushSha.trim();
    if (base === "") return unknown("No pull request base commit");
    if (!isCommit(base)) {
      return unknown(`Base commit ${base.slice(0, 7)} is not in this clone`);
    }
    if (!git(["merge-base", base, head]).ok) {
      return unknown("The pull request has no merge base");
    }
    // Three dots compare against the merge base, so unrelated changes on main
    // since the branch point never count as part of the pull request.
    const files = diffNames([`${base}...${head}`]);
    return files === null
      ? unknown("git diff failed")
      : { changedFiles: files, notes: [] };
  }

  if (!isCommit("HEAD~1")) {
    return unknown("The branch has a single commit");
  }
  const files = diffNames(["HEAD~1", "HEAD"]);
  return files === null
    ? unknown("git diff failed")
    : { changedFiles: files, notes: [] };
}

export const EVENT_NAMES = [
  "push",
  "pull_request",
  "workflow_dispatch",
] as const;

export function parseEvent(value: string): PipelineEvent {
  const wanted = value.trim();
  const match = EVENT_NAMES.find((event) => event === wanted);
  if (match === undefined) {
    throw new PlanError(
      `EVENT_NAME must be push, pull_request or workflow_dispatch, got '${value}'`,
    );
  }
  return match;
}

export function parseDispatchTarget(value: string): DispatchTarget {
  const trimmed = value.trim();
  const wanted = trimmed === "" ? "auto" : trimmed;
  const match = DISPATCH_TARGETS.find((target) => target === wanted);
  if (match !== undefined) return match;
  throw new PlanError(
    `DISPATCH_TARGET must be one of ${DISPATCH_TARGETS.join(", ")}, got '${value}'`,
  );
}

export function readAppManifest(root: string): {
  version: string;
  minAppVersion: string;
} {
  const text = readFileSync(join(root, "apps/app/package.json"), "utf8");
  const parsed: unknown = JSON.parse(text);
  if (parsed === null || typeof parsed !== "object") {
    throw new PlanError("apps/app/package.json is not a JSON object.");
  }
  const manifest = parsed as { version?: unknown; minAppVersion?: unknown };
  return {
    version: typeof manifest.version === "string" ? manifest.version : "",
    minAppVersion:
      typeof manifest.minAppVersion === "string"
        ? manifest.minAppVersion
        : "0.0",
  };
}

export function readAppDirectories(root: string): string[] {
  try {
    return readdirSync(join(root, "apps"), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
  } catch {
    return [];
  }
}

/**
 * The committed workspace list, so an untracked directory under apps/ cannot
 * enter the cache key: `rev-parse HEAD:apps/<untracked>` would fail and drop
 * every key to the commit SHA, which misses the cache on every push.
 *
 * The trailing slash matters: `ls-tree HEAD apps` lists the `apps` tree itself,
 * while `ls-tree HEAD apps/` lists its children, one line per workspace.
 */
export function readAppDirectoriesFromGit(
  git: GitRunner,
  fallback: () => string[] = () => [],
): string[] {
  const result = git(["ls-tree", "--name-only", "HEAD", "apps/"]);
  if (!result.ok) return fallback();
  const names = result.stdout
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "")
    .map((line) => line.slice(line.lastIndexOf("/") + 1));
  return names.length > 0 ? names.sort() : fallback();
}

export function computeCacheKeys(
  git: GitRunner,
  commit: string,
  appDirectories: string[],
): Record<CacheKeyKind, string> {
  const fallback = fallbackCacheKey(commit);
  const keyFor = (paths: string[]): string => {
    const shas: string[] = [];
    for (const path of paths) {
      const result = git(["rev-parse", `HEAD:${path}`]);
      if (!result.ok) return fallback;
      shas.push(result.stdout.trim());
    }
    return hashCacheKey(shas);
  };
  return {
    checks: keyFor(checksCacheKeyPaths(appDirectories)),
    web: keyFor(CACHE_KEY_PATHS.web),
    docs: keyFor(CACHE_KEY_PATHS.docs),
  };
}

export type FetchImpl = (url: string, init: RequestInit) => Promise<Response>;
export type SleepImpl = (milliseconds: number) => Promise<void>;

export type LiveReleaseFetch = {
  origin: string;
  checkSha: string;
  fetchImpl?: FetchImpl;
  sleep?: SleepImpl;
  attempts?: number;
  timeoutMs?: number;
  retryDelayMs?: number;
};

/**
 * Reads the published app version from R2. A 404 is a first release; a
 * transient failure never falls through to "release", because publishing on a
 * guess could push a downgrade or package the wrong version.
 */
export async function fetchLiveRelease(
  options: LiveReleaseFetch,
): Promise<VersionedRelease> {
  if (options.origin === "") {
    throw new PlanError("APP_URL is required to check the live release.");
  }
  const fetchImpl = options.fetchImpl ?? fetch;
  const sleep =
    options.sleep ??
    ((milliseconds: number) =>
      new Promise<void>((resolve) => {
        setTimeout(resolve, milliseconds);
      }));
  const attempts = options.attempts ?? 3;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const retryDelayMs = options.retryDelayMs ?? 2_000;
  const url = `${options.origin}/releases/app/android/latest.json?check=${encodeURIComponent(options.checkSha)}`;
  let failure = "";

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    let response: Response;
    try {
      response = await fetchImpl(url, {
        headers: { "Cache-Control": "no-cache" },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      failure = `network error: ${errorMessage(error)}`;
      if (attempt < attempts) {
        await sleep(retryDelayMs);
        continue;
      }
      break;
    }
    if (response.status === 404) return { kind: "missing" };
    if (response.ok) {
      let body: unknown;
      try {
        body = await response.json();
      } catch {
        throw new PlanError("The live release manifest is not valid JSON.");
      }
      const version =
        body !== null && typeof body === "object"
          ? (body as { version?: unknown }).version
          : undefined;
      if (typeof version !== "string" || !VERSION_PATTERN.test(version)) {
        throw new PlanError(
          `The live release manifest has an invalid version (${String(version)}).`,
        );
      }
      return { kind: "live", version };
    }
    if (response.status >= 500) {
      failure = `HTTP ${response.status}`;
      if (attempt < attempts) {
        await sleep(retryDelayMs);
        continue;
      }
      break;
    }
    // Other client errors never recover by retrying.
    throw new PlanError(
      `Live release check failed with HTTP ${response.status}.`,
    );
  }
  throw new PlanError(
    `Live release check failed after ${attempts} attempts (${failure}).`,
  );
}

export type PlannerOptions = {
  env: Record<string, string | undefined>;
  root?: string;
  git?: GitRunner;
  fetchImpl?: FetchImpl;
  sleep?: SleepImpl;
  log?: (message: string) => void;
};

/** The CI entry point: resolve inputs, fetch the live version, write outputs. */
export async function runPlanner(
  options: PlannerOptions,
): Promise<PipelinePlan> {
  const env = options.env;
  const root = options.root ?? process.cwd();
  const git = options.git ?? createGitRunner(root);
  const log = options.log ?? ((message: string) => console.log(message));

  const event = parseEvent(env.EVENT_NAME ?? "");
  const dispatchTarget = parseDispatchTarget(env.DISPATCH_TARGET ?? "");
  const ref = (env.GITHUB_REF ?? "").trim();
  const pushSha = (env.PUSH_SHA ?? "").trim();
  const appUrl = env.APP_URL ?? "";

  const diff = resolveChangedFiles(
    {
      event,
      dispatchTarget,
      pushBefore: env.PUSH_BEFORE ?? "",
      pushSha,
      prBaseSha: env.PR_BASE_SHA ?? "",
    },
    git,
  );
  for (const note of diff.notes) log(note);

  const manifest = readAppManifest(root);
  // The branch and manifest guards run before the release check, so a bad
  // manifest or a target on the wrong branch fails in a second, not after
  // three retries against R2.
  assertPlanInputs({
    event,
    ref,
    appVersion: manifest.version,
    minAppVersion: manifest.minAppVersion,
    dispatchTarget,
  });

  let liveRelease: VersionedRelease | undefined;
  if (
    needsLiveReleaseCheck({
      event,
      dispatchTarget,
      ref,
      changedFiles: diff.changedFiles,
    })
  ) {
    liveRelease = await fetchLiveRelease({
      origin: normalizeAppOrigin(appUrl),
      checkSha: pushSha,
      fetchImpl: options.fetchImpl,
      sleep: options.sleep,
    });
  }

  const plan = computePlan({
    event,
    dispatchTarget,
    ref,
    changedFiles: diff.changedFiles,
    appVersion: manifest.version,
    minAppVersion: manifest.minAppVersion,
    appUrl,
    liveRelease,
    cacheKeys: computeCacheKeys(
      git,
      pushSha,
      readAppDirectoriesFromGit(git, () => readAppDirectories(root)),
    ),
  });

  for (const notice of plan.notices) log(`::notice::${notice}`);
  log(plan.summary);
  const outputPath = (env.GITHUB_OUTPUT ?? "").trim();
  if (outputPath !== "") writePlanOutputs(outputPath, plan);
  const summaryPath = (env.GITHUB_STEP_SUMMARY ?? "").trim();
  if (summaryPath !== "") appendFileSync(summaryPath, plan.stepSummary);
  return plan;
}

if (import.meta.main) {
  try {
    await runPlanner({ env: process.env });
  } catch (error) {
    console.error(`::error::${errorMessage(error)}`);
    process.exit(1);
  }
}
