import { describe, expect, test } from "bun:test";
import {
  parseCupsAbilities,
  parseWindowsAbilities,
  printsOnPaper,
  stationPrinters,
  WINDOWS_ABILITIES_SCRIPT,
} from "./abilities";

/** Hundredths of an inch, as .NET gives them. */
const PAPERS = ["827x1169", "583x827", "850x1100", "850x1400", "1169x1654"];
const line = (changes: object) =>
  JSON.stringify({
    name: "Brother HL-L5100DN",
    isDefault: false,
    driver: "Brother HL-L5100DN series USB001",
    copies: 999,
    canDuplex: true,
    duplex: 1,
    canColor: false,
    color: false,
    papers: PAPERS,
    ...changes,
  });
const installed = (...names: string[]) =>
  names.map((name) => ({ name, displayName: name }));

describe("Windows", () => {
  test("sizes, two-sided, color and copies come from the computer", () => {
    const found = parseWindowsAbilities(
      `\uFEFF${line({})}\r\n${line({ name: "Color", canDuplex: false, duplex: -1, canColor: true, color: true, copies: 1 })}\r\n`,
    );
    expect(found.get("Brother HL-L5100DN")).toMatchObject({
      sheets: ["a5", "a4", "letter", "legal", "a3"],
      maxCopies: 99,
      twoSided: false,
      color: null,
    });
    expect(found.get("Color")).toMatchObject({
      maxCopies: 1,
      twoSided: null,
      color: true,
    });
  });

  test("the same printer added twice keeps both setups", () => {
    const found = parseWindowsAbilities(
      [line({}), line({ name: "Labels, tray 2", duplex: 2 })].join("\n"),
    );
    expect([...found.values()].map(({ twoSided }) => twoSided)).toEqual([
      false,
      true,
    ]);
  });

  test("a cut-off answer keeps the printers before it", () => {
    const found = parseWindowsAbilities(`${line({})}\n{"name":"Slow","pap`);
    expect([...found.keys()]).toEqual(["Brother HL-L5100DN"]);
    expect(parseWindowsAbilities("").size).toBe(0);
  });

  test("the script is one fixed text with no double quotes to escape", () => {
    expect(WINDOWS_ABILITIES_SCRIPT).not.toContain('"');
    expect(WINDOWS_ABILITIES_SCRIPT).not.toContain("\n");
    expect(WINDOWS_ABILITIES_SCRIPT).toContain("HKLM:\\SYSTEM\\");
  });
});

test("CUPS options are read, and what is missing is not offered", () => {
  expect(
    parseCupsAbilities(
      [
        "PageSize/Media Size: Letter *A4 A5 JISB5 B5 A4.Fullbleed",
        "Duplex/Double-Sided: None DuplexNoTumble *DuplexTumble",
        "ColorModel/Color Mode: *Gray RGB",
      ].join("\n"),
    ),
  ).toEqual({
    sheets: ["a5", "b5", "a4", "letter"],
    maxCopies: 99,
    twoSided: true,
    color: false,
  });
  expect(parseCupsAbilities("lpoptions: Unknown printer")).toEqual({
    sheets: null,
    maxCopies: 99,
    twoSided: null,
    color: null,
  });
});

describe("the list", () => {
  test("leaves out what does not print on paper", () => {
    for (const name of [
      "Microsoft Print to PDF",
      "Microsoft XPS Document Writer",
      "Send To OneNote 2016",
      "OneNote (Desktop)",
      "Fax",
      "Brother PC-FAX v.3.2",
      "CutePDF Writer",
      "PDF24",
      "Bullzip PDF Printer",
    ])
      expect([name, printsOnPaper(name)]).toEqual([name, false]);
    for (const name of [
      "Brother FAX-2840 Printer",
      "Canon iR-ADV C3520 XPS",
      "HP LaserJet Pro M404",
      "EPSON L3250 Series",
      "Labels, tray 2",
    ])
      expect([name, printsOnPaper(name)]).toEqual([name, true]);
  });

  test("a renamed PDF writer is known by its driver", () => {
    const facts = parseWindowsAbilities(
      line({ name: "Scans", driver: "Microsoft Print To PDF PORTPROMPT:" }),
    );
    expect(stationPrinters(installed("Scans"), facts)).toEqual([]);
  });

  test("the default comes first, and one nothing is known about stays", () => {
    const facts = parseWindowsAbilities(
      [
        line({ name: "Zebra labels", papers: ["400x600"] }),
        line({ name: "Main", isDefault: true }),
      ].join("\n"),
    );
    const list = stationPrinters(
      installed("Annexe", "Zebra labels", "Main"),
      facts,
    );
    expect(list.map(({ name }) => name)).toEqual(["Main", "Annexe"]);
    expect(list[1]).toMatchObject({ sheets: null, twoSided: null });
    expect(list[0]).not.toHaveProperty("driver");
  });
});
