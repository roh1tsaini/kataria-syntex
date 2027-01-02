/**
 * The printers of this PC and what each can do. The list comes from Chromium,
 * the abilities from Windows PowerShell or CUPS in a process of their own, so a
 * slow printer never holds up the app. Nothing is ever changed on a printer.
 */
import type { WebContents } from "electron";
import { execFile } from "node:child_process";
import { join } from "node:path";
import type { StationPrinter } from "@kataria-syntex/shared/printing-core";
import {
  parseCupsAbilities,
  parseWindowsAbilities,
  stationPrinters,
  WINDOWS_ABILITIES_SCRIPT,
  type PrinterFacts,
} from "./abilities";

const WINDOWS_TIMEOUT_MS = 30_000;
const CUPS_TIMEOUT_MS = 5_000;
/** Settings of a printer change rarely; its name in the list, at once. */
export const FACTS_AGE_MS = 60 * 60_000;

/** What the program wrote, also when it ran out of time half way. */
function output(
  file: string,
  args: readonly string[],
  timeout: number,
): Promise<string> {
  return new Promise((resolve) => {
    execFile(
      file,
      args,
      {
        timeout,
        windowsHide: true,
        maxBuffer: 4 * 1024 * 1024,
        env: { ...process.env, LC_ALL: "C" },
      },
      (_error, text) => resolve(text),
    );
  });
}

async function readFacts(
  names: readonly string[],
): Promise<Map<string, PrinterFacts>> {
  if (process.platform === "win32")
    return parseWindowsAbilities(
      await output(
        join(
          process.env.SystemRoot ?? "C:\\Windows",
          "System32\\WindowsPowerShell\\v1.0\\powershell.exe",
        ),
        [
          "-NoLogo",
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          WINDOWS_ABILITIES_SCRIPT,
        ],
        WINDOWS_TIMEOUT_MS,
      ),
    );
  const chosen = /:\s*(\S+)/.exec(
    await output("lpstat", ["-d"], CUPS_TIMEOUT_MS),
  )?.[1];
  return new Map(
    await Promise.all(
      names.map(async (name): Promise<[string, PrinterFacts]> => [
        name,
        {
          ...parseCupsAbilities(
            await output("lpoptions", ["-p", name, "-l"], CUPS_TIMEOUT_MS),
          ),
          isDefault: name === chosen,
          driver: "",
        },
      ]),
    ),
  );
}

let held: { key: string; at: number; facts: Map<string, PrinterFacts> } | null =
  null;

/** Abilities older than `maxAge` are read again: none while a job waits, all
 *  of them when Settings opens. */
export async function readPrinters(
  contents: WebContents,
  maxAge: number,
): Promise<StationPrinter[]> {
  const installed = await contents.getPrintersAsync();
  if (installed.length === 0) return [];
  const names = installed.map(({ name }) => name).sort();
  const key = names.join("\n");
  if (held?.key !== key || Date.now() - held.at > maxAge)
    held = { key, at: Date.now(), facts: await readFacts(names) };
  return stationPrinters(installed, held.facts);
}
