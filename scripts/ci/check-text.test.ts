import { afterAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  EM_DASH,
  checkTrackedFiles,
  isBinary,
  isPrivateEnvPath,
  listTrackedFiles,
  runCheck,
} from "./check-text";

const BASE = "/tmp/opencode/guard-text";

/** A throwaway git repository holding the given tracked files. */
function createRepo(files: Record<string, string | Uint8Array>): string {
  mkdirSync(BASE, { recursive: true });
  const root = mkdtempSync(join(BASE, "repo-"));
  for (const [path, content] of Object.entries(files)) {
    const target = join(root, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  execFileSync("git", ["init", "--quiet"], { cwd: root });
  // --force tracks the secret fixtures a real repository ignores.
  execFileSync("git", ["add", "--all", "--force"], { cwd: root });
  return root;
}

/** Runs one case against a fresh repository and removes it afterwards. */
function withRepo(
  files: Record<string, string | Uint8Array>,
  run: (root: string) => void,
): void {
  const root = createRepo(files);
  try {
    run(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

afterAll(() => {
  rmSync(BASE, { recursive: true, force: true });
});

describe("the banned character", () => {
  test("is U+2014", () => {
    expect(EM_DASH).toHaveLength(1);
    expect(EM_DASH.codePointAt(0)).toBe(0x2014);
  });
});

describe("a clean tree", () => {
  test("passes and reports the file count", () => {
    withRepo(
      {
        "notes.ts": 'const label = "plain text";\n',
        "docs.md": "# Notes\n\nPlain prose.\n",
      },
      (root) => {
        const summary = checkTrackedFiles({ root });
        expect(summary.findings).toEqual([]);
        expect(summary.checked).toBe(2);
        expect(summary.report[0]).toContain("No em dash (U+2014)");
        expect(runCheck({ root, log: () => undefined })).toBe(0);
      },
    );
  });
});

describe("a text file with the character", () => {
  test("fails with its path and line number", () => {
    const source = `const label = "one ${EM_DASH} two";\n`;
    const column = source.indexOf(EM_DASH) + 1;
    withRepo({ "src/notes.ts": source }, (root) => {
      const summary = checkTrackedFiles({ root });
      expect(summary.findings).toHaveLength(1);
      expect(summary.findings[0]?.path).toBe("src/notes.ts");
      expect(summary.findings[0]?.line).toBe(1);
      expect(summary.findings[0]?.column).toBe(column);
      expect(summary.findings[0]?.excerpt).toContain(EM_DASH);
      expect(summary.report[0]).toStartWith(`src/notes.ts:1:${column}:`);
      expect(summary.report.at(-1)).toContain("Use the \\u2014 escape");
    });
  });

  test("reports every occurrence, including a second line", () => {
    withRepo(
      {
        "prose.md": `First ${EM_DASH} line.\nSecond line.\nThird ${EM_DASH} line.\n`,
      },
      (root) => {
        const summary = checkTrackedFiles({ root });
        expect(summary.findings.map((finding) => finding.line)).toEqual([1, 3]);
        expect(summary.report.at(-3)).toContain("2 times in 1 file");
      },
    );
  });

  test("makes the entry point exit with 1", () => {
    withRepo({ "app.ts": `const dash = "${EM_DASH}";\n` }, (root) => {
      const lines: string[] = [];
      const code = runCheck({ root, log: (line) => lines.push(line) });
      expect(code).toBe(1);
      expect(lines[0]).toStartWith("app.ts:1:");
      expect(lines.join("\n")).toContain("Rewrite each one with a comma");
    });
  });
});

describe("a binary file", () => {
  test("is skipped even when its bytes contain the character", () => {
    withRepo(
      {
        // A NUL byte in the first 8000 bytes is git's binary rule.
        "art/logo.png": Uint8Array.from([0x89, 0x50, 0x00, 0xe2, 0x80, 0x94]),
        "notes.ts": 'const label = "plain text";\n',
      },
      (root) => {
        const summary = checkTrackedFiles({ root });
        expect(summary.findings).toEqual([]);
        expect(summary.skippedBinary).toEqual(["art/logo.png"]);
        expect(summary.checked).toBe(1);
        expect(runCheck({ root, log: () => undefined })).toBe(0);
      },
    );
  });

  test("keeps the em dash bytes after the 8000-byte window as text", () => {
    const late = new Uint8Array(8005);
    late.fill(0x61);
    late[8001] = 0;
    late.set([0xe2, 0x80, 0x94], 8002);
    expect(isBinary(late)).toBe(false);
    const early = new Uint8Array(8000);
    early.fill(0x61);
    early[7999] = 0;
    expect(isBinary(early)).toBe(true);
    withRepo({ "long.txt": late }, (root) => {
      expect(checkTrackedFiles({ root }).findings).toHaveLength(1);
    });
  });
});

describe("a source file with only the escape sequence", () => {
  test("passes, because the characters are a backslash and digits", () => {
    withRepo(
      {
        "src/escape.ts": 'const escaped = "\\u2014";\n',
        "src/check.ts": 'export const EM_DASH = "\\u2014";\n',
      },
      (root) => {
        const summary = checkTrackedFiles({ root });
        expect(summary.findings).toEqual([]);
        expect(summary.checked).toBe(2);
      },
    );
  });
});

describe("secret files", () => {
  test("are tracked but never read or reported", () => {
    withRepo(
      {
        ".env.local": `API_TOKEN=${EM_DASH}\n`,
        "apps/app/.dev.vars": `SECRET=${EM_DASH}\n`,
        "notes.ts": 'const label = "plain text";\n',
      },
      (root) => {
        expect(listTrackedFiles(root)).toContain(".env.local");
        const summary = checkTrackedFiles({ root });
        expect(summary.findings).toEqual([]);
        expect(summary.skippedPrivate).toEqual([
          ".env.local",
          "apps/app/.dev.vars",
        ]);
        expect(summary.checked).toBe(1);
        expect(isPrivateEnvPath("apps/web/.env.production")).toBe(true);
        expect(isPrivateEnvPath("apps/web/.dev.vars.local")).toBe(true);
        expect(isPrivateEnvPath("apps/web/.envrc.md")).toBe(true);
        expect(isPrivateEnvPath("docs/environment.ts")).toBe(false);
      },
    );
  });
});

describe("tracked files", () => {
  test("ignore an untracked file", () => {
    const root = createRepo({ "notes.ts": 'const label = "plain text";\n' });
    try {
      writeFileSync(join(root, "scratch.md"), `Untracked ${EM_DASH} line.\n`);
      const summary = checkTrackedFiles({ root });
      expect(summary.findings).toEqual([]);
      expect(summary.checked).toBe(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
