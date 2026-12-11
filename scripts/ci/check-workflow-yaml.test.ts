import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkGithubYaml, githubYamlFiles } from "./check-workflow-yaml";

const REPO_ROOT = join(import.meta.dir, "../..");

const fixtures: string[] = [];

/** A throwaway repository root holding the given files. */
function fixture(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "ks-yaml-"));
  fixtures.push(root);
  for (const [path, contents] of Object.entries(files)) {
    const target = join(root, path);
    mkdirSync(join(target, ".."), { recursive: true });
    writeFileSync(target, contents);
  }
  return root;
}

afterEach(() => {
  for (const root of fixtures.splice(0)) rmSync(root, { recursive: true });
});

describe("workflow and action discovery", () => {
  test("covers this repository's workflows and actions", () => {
    const { files, errors } = checkGithubYaml(REPO_ROOT);
    expect(files).toContain(".github/workflows/pipeline.yml");
    expect(files).toContain(".github/actions/setup-workspace/action.yml");
    expect(files).toContain(".github/actions/setup-playwright/action.yml");
    expect(errors).toEqual([]);
  });

  test("finds a new workflow or action without editing a list", () => {
    const root = fixture({
      ".github/workflows/first.yml": "on: push\n",
      ".github/workflows/second.yaml": "on: push\n",
      ".github/workflows/notes.txt": "not yaml\n",
      ".github/actions/setup/action.yml": "name: setup\n",
      ".github/actions/nested/deep/action.yaml": "name: nested\n",
      ".github/actions/setup/README.md": "not an action\n",
    });
    expect(githubYamlFiles(root)).toEqual([
      ".github/actions/nested/deep/action.yaml",
      ".github/actions/setup/action.yml",
      ".github/workflows/first.yml",
      ".github/workflows/second.yaml",
    ]);
  });

  test("returns nothing when a repository has neither directory", () => {
    const root = fixture({ "README.md": "# empty\n" });
    expect(githubYamlFiles(root)).toEqual([]);
    expect(checkGithubYaml(root).errors).toEqual([]);
  });
});

describe("YAML parsing", () => {
  test("names the workflow that does not parse", () => {
    const root = fixture({
      ".github/workflows/broken.yml": "on: [push]\njobs: {a: {b: :}}\n",
      ".github/actions/setup/action.yml": "name: setup\n",
    });
    const { files, errors } = checkGithubYaml(root);
    expect(files).toHaveLength(2);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toStartWith(
      ".github/workflows/broken.yml does not parse as YAML",
    );
  });
});
