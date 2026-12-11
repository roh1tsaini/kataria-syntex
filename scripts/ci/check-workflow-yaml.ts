/**
 * Parses every workflow and composite action definition, because GitHub runs
 * them and one typo fails a job that a local edit never starts.
 *
 * Discovery reads the directories, so a new workflow or action is covered
 * without editing a list here.
 *
 * Usage: bun scripts/ci/check-workflow-yaml.ts [repository-root]
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fail } from "./script-utils";

const WORKFLOW_DIRECTORY = join(".github", "workflows");
const ACTION_DIRECTORY = join(".github", "actions");
const YAML_NAME = /\.ya?ml$/;
const ACTION_NAME = /^action\.ya?ml$/;

export type YamlCheck = {
  /** Files found, relative to the root, in a stable order. */
  files: string[];
  /** One line per file that does not parse. */
  errors: string[];
};

/** Workflow definitions live directly in `.github/workflows`. */
function workflowFiles(root: string): string[] {
  const directory = join(root, WORKFLOW_DIRECTORY);
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && YAML_NAME.test(entry.name))
    .map((entry) => join(WORKFLOW_DIRECTORY, entry.name));
}

/** Composite actions keep their definition at any depth below `.github/actions`. */
function actionFiles(root: string): string[] {
  const directory = join(root, ACTION_DIRECTORY);
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && ACTION_NAME.test(entry.name))
    .map((entry) =>
      join(
        ACTION_DIRECTORY,
        relative(directory, join(entry.parentPath, entry.name)),
      ),
    );
}

/** Every workflow and action file, relative to the root, sorted so output is stable. */
export function githubYamlFiles(root: string): string[] {
  return [...workflowFiles(root), ...actionFiles(root)].sort();
}

/** Discovers the definitions and parses each one with Bun's YAML parser. */
export function checkGithubYaml(root: string): YamlCheck {
  const files = githubYamlFiles(root);
  const errors: string[] = [];
  for (const file of files) {
    try {
      Bun.YAML.parse(readFileSync(join(root, file), "utf8"));
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      errors.push(`${file} does not parse as YAML: ${reason}`);
    }
  }
  return { files, errors };
}

function main(root: string): void {
  const { files, errors } = checkGithubYaml(root);
  if (errors.length > 0) fail(errors.join("\n"));
  for (const file of files) console.log(`${file} parses as YAML.`);
}

if (import.meta.main) main(process.argv[2] ?? process.cwd());
