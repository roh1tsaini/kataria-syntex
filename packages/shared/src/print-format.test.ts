import { describe, expect, test } from "bun:test";
import { escapeHtml, printDocumentShell, printText } from "./print-format";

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

  test("prints an empty value as a dash on the job challan cells", () => {
    expect(printText(null)).toBe("-");
    expect(printText(undefined)).toBe("-");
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

  test("keeps the job challan escaping identical to the shared escaper", () => {
    expect(printText(48)).toBe("48");
    expect(printText("Ravi Patel")).toBe("Ravi Patel");
    expect(printText(`Sachin & Sons <plot "4">'s`)).toBe(
      "Sachin &amp; Sons &lt;plot &quot;4&quot;&gt;&#39;s",
    );
  });
});
