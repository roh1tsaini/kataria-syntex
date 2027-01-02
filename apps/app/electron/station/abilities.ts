/**
 * What each printer can do, read from what the computer itself reports. Pure,
 * so the tests cover it. Nothing here knows a brand: an ability that could not
 * be read is left out, never guessed.
 */
import {
  MAX_PRINT_COPIES,
  SHEETS,
  SHEET_SIZES,
  type SheetSize,
  type StationPrinter,
} from "@kataria-syntex/shared/printing-core";

export type Abilities = Pick<
  StationPrinter,
  "sheets" | "maxCopies" | "twoSided" | "color"
>;

/** What the computer says about one printer entry. */
export type PrinterFacts = Abilities & {
  isDefault: boolean;
  /** Its driver and port, which tell a PDF writer under any name. */
  driver: string;
};

const UNKNOWN_ABILITIES: Abilities = {
  sheets: null,
  maxCopies: MAX_PRINT_COPIES,
  twoSided: null,
  color: null,
};

/** Printers that make a file, a fax or a note instead of paper. A real fax
 *  machine that also prints has a model number there, such as FAX-2840. */
const NOT_PAPER =
  /\bpdf|pdf\b|onenote|document writer|image writer|\bfax\b(?![- ]?\d)|portprompt|shrfax/i;

export const printsOnPaper = (...words: readonly string[]) =>
  !words.some((word) => NOT_PAPER.test(word));

/** Windows gives hundredths of an inch, rounded, so a near match is the size. */
function sheetOf(width: number, height: number): SheetSize | null {
  const mm = (value: number) => value * 0.254;
  return (
    SHEET_SIZES.find(
      (size) =>
        Math.abs(SHEETS[size].width - mm(width)) < 1.5 &&
        Math.abs(SHEETS[size].height - mm(height)) < 1.5,
    ) ?? null
  );
}

const inOrder = (found: ReadonlySet<SheetSize>) =>
  SHEET_SIZES.filter((size) => found.has(size));

/**
 * Asks .NET, which every Windows has, about every installed printer. One line
 * of JSON for each, so a printer that hangs only costs those after it. The text
 * is fixed: no name or other word from outside is ever put into it.
 */
export const WINDOWS_ABILITIES_SCRIPT = [
  "$ErrorActionPreference='Stop'",
  "[Console]::OutputEncoding=New-Object System.Text.UTF8Encoding $false",
  "Add-Type -AssemblyName System.Drawing",
  "foreach($name in [System.Drawing.Printing.PrinterSettings]::InstalledPrinters){try{" +
    "$s=New-Object System.Drawing.Printing.PrinterSettings;$s.PrinterName=$name;" +
    "$driver='';try{$key=Get-ItemProperty -LiteralPath ('HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Print\\Printers\\'+$name);" +
    "$driver=[string]$key.'Printer Driver'+' '+[string]$key.Port}catch{};" +
    "if($s.IsValid){[Console]::WriteLine((ConvertTo-Json -Compress -InputObject @{" +
    "name=$name;isDefault=$s.IsDefaultPrinter;driver=$driver;copies=$s.MaximumCopies;" +
    "canDuplex=$s.CanDuplex;duplex=[int]$s.Duplex;" +
    "canColor=$s.SupportsColor;color=$s.DefaultPageSettings.Color;" +
    "papers=@($s.PaperSizes|ForEach-Object{[string]$_.Width+'x'+[string]$_.Height})}))}" +
    "}catch{}}",
].join(";");

export function parseWindowsAbilities(
  output: string,
): Map<string, PrinterFacts> {
  const found = new Map<string, PrinterFacts>();
  for (const line of output.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      continue;
    }
    if (value === null || typeof value !== "object") continue;
    const {
      name,
      isDefault,
      driver,
      copies,
      canDuplex,
      duplex,
      canColor,
      color,
      papers,
    } = value as Record<string, unknown>;
    if (typeof name !== "string") continue;
    const sheets = new Set<SheetSize>();
    if (Array.isArray(papers))
      for (const paper of papers) {
        const size = /^(\d+)x(\d+)$/.exec(String(paper));
        const sheet = size && sheetOf(Number(size[1]), Number(size[2]));
        if (sheet) sheets.add(sheet);
      }
    found.set(name, {
      isDefault: isDefault === true,
      driver: typeof driver === "string" ? driver : "",
      sheets:
        Array.isArray(papers) && papers.length > 0 ? inOrder(sheets) : null,
      maxCopies:
        typeof copies === "number" && copies >= 1
          ? Math.min(Math.floor(copies), MAX_PRINT_COPIES)
          : 1,
      // 2 and 3 are the two ways to turn the sheet.
      twoSided: canDuplex === true ? duplex === 2 || duplex === 3 : null,
      color: canColor === true ? color === true : null,
    });
  }
  return found;
}

const CUPS_SHEETS: Record<string, SheetSize> = {
  a3: "a3",
  a4: "a4",
  a5: "a5",
  b4: "b4",
  jisb4: "b4",
  b5: "b5",
  jisb5: "b5",
  letter: "letter",
  legal: "legal",
};

/** `lpoptions -l`: one option a line, its choices, and a star on today's. */
export function parseCupsAbilities(output: string): Abilities {
  const options = new Map<string, { choices: string[]; now: string }>();
  for (const line of output.split("\n")) {
    const match = /^([^/:\s]+)(?:\/[^:]*)?:\s*(.*)$/.exec(line);
    if (!match) continue;
    const words = match[2].split(/\s+/).filter(Boolean);
    options.set(match[1].toLowerCase(), {
      choices: words.map((word) => word.replace(/^\*/, "")),
      now: words.find((word) => word.startsWith("*"))?.slice(1) ?? "",
    });
  }
  const sheets = new Set<SheetSize>();
  const papers = options.get("pagesize");
  for (const paper of papers?.choices ?? []) {
    const sheet = CUPS_SHEETS[paper.toLowerCase()];
    if (sheet) sheets.add(sheet);
  }
  const sides = options.get("duplex");
  const colors = options.get("colormodel");
  const gray = (word: string) => /gr[ae]y|black|mono/i.test(word);
  return {
    sheets: papers ? inOrder(sheets) : null,
    // CUPS makes the copies itself, whatever the printer can do.
    maxCopies: MAX_PRINT_COPIES,
    twoSided: sides?.choices.some((choice) => /tumble/i.test(choice))
      ? /tumble/i.test(sides.now)
      : null,
    color:
      colors && colors.choices.some((choice) => !gray(choice))
        ? !gray(colors.now)
        : null,
  };
}

/** The printers to offer. One whose sizes are known and none of them fits a
 *  challan, such as a ticket printer, is left out. */
export function stationPrinters(
  installed: readonly { name: string; displayName: string }[],
  facts: ReadonlyMap<string, PrinterFacts>,
): StationPrinter[] {
  return installed
    .filter(({ name, displayName }) =>
      printsOnPaper(name, displayName, facts.get(name)?.driver ?? ""),
    )
    .map(({ name, displayName }) => {
      const { driver: _driver, ...known } = facts.get(name) ?? {
        ...UNKNOWN_ABILITIES,
        isDefault: false,
        driver: "",
      };
      return { name, label: displayName.trim() || name, ...known };
    })
    .filter(({ sheets }) => sheets === null || sheets.length > 0)
    .sort(
      (a, b) =>
        Number(b.isDefault) - Number(a.isDefault) ||
        a.label.localeCompare(b.label),
    )
    .slice(0, 40);
}
