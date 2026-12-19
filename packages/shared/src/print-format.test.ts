import { describe, expect, test } from "bun:test";
import { escapeHtml, printDocumentShell } from "./print-format";

describe("print escaping", () => {
  test("escapes every HTML-significant character in element and attribute text", () => {
    expect(escapeHtml(`<b>&"'</b>`)).toBe(
      "&lt;b&gt;&amp;&quot;&#39;&lt;/b&gt;",
    );
  });

  test("prints an empty value as nothing for the sales challan fields", () => {
    expect(escapeHtml(null)).toBe("");
    expect(escapeHtml(undefined)).toBe("");
    expect(escapeHtml("")).toBe("");
  });

  test("escapes the document title so no markup reaches the paper", () => {
    const html = printDocumentShell(
      'Challan <b>"10"</b> & co',
      "body{}",
      "<p>x</p>",
    );
    expect(html).not.toContain("<b>");
    expect(html).not.toContain("<co>");
    expect(html).toContain(
      "<title>Challan &lt;b&gt;&quot;10&quot;&lt;/b&gt; &amp; co</title>",
    );
  });
});
