import { expect, test } from "bun:test";
import { contactCard, vCardText } from "@/content/links";
import { site } from "@/content/site";

type Property = { name: string; params: string[]; value: string };

/** Minimal vCard 3.0 reader: one property per line, CRLF separated. */
function parseCard(card: string): Property[] {
  return card.split("\r\n").map((line) => {
    const [head = "", ...tail] = line.split(":");
    const [name = "", ...params] = head.split(";");
    return { name, params, value: tail.join(":") };
  });
}

test("the contact card is valid vCard 3.0 with its required name fields", () => {
  const properties = parseCard(contactCard);
  const value = (name: string) =>
    properties.find((property) => property.name === name)?.value;

  expect(properties[0]?.name).toBe("BEGIN");
  expect(properties[0]?.value).toBe("VCARD");
  expect(properties.at(-1)?.name).toBe("END");
  expect(properties.at(-1)?.value).toBe("VCARD");
  expect(value("VERSION")).toBe("3.0");

  // `N` is required; it carries five semicolon separated parts.
  const structured = properties.find((property) => property.name === "N");
  expect(structured).toBeDefined();
  const parts = structured?.value.split(";") ?? [];
  expect(parts).toHaveLength(5);
  expect(parts[0]).toBe(site.name);
  expect(value("FN")).toBe(site.name);
  expect(value("ORG")).toBe(site.name);
  expect(value("TEL")).toBe(site.contact.phoneHref);
  expect(value("EMAIL")).toBe(site.contact.email);
  expect(value("URL")).toBe(site.url);
  expect(value("ADR")?.split(";")).toHaveLength(7);

  // Line endings are CRLF only, as the format requires.
  expect(contactCard).not.toMatch(/[^\r]\n/);
  expect(contactCard.startsWith("BEGIN:VCARD\r\n")).toBe(true);
  expect(contactCard.endsWith("END:VCARD")).toBe(true);
});

test("vCard text escapes separators, backslashes and newlines", () => {
  expect(vCardText("Kataria, Syntex; Surat")).toBe(
    "Kataria\\, Syntex\\; Surat",
  );
  expect(vCardText("a\\b")).toBe("a\\\\b");
  expect(vCardText("first\nsecond")).toBe("first\\nsecond");
});
