import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { format, resolveConfig } from "prettier";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const sourcePath = resolve(root, "apps/app/spec.md");
const outputPath = resolve(root, "apps/app/spec.html");
const inventoryBoundary = "## Unreviewed implementation inventory";
const mermaidModule =
  "https://cdn.jsdelivr.net/npm/mermaid@12.3.0/dist/mermaid.esm.min.mjs";
const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const normalize = (value) => value.replaceAll("\r\n", "\n");
const slug = (value) =>
  value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\-_ ]/gu, "")
    .replaceAll(" ", "-");

async function main() {
  if (process.argv.slice(2).some((value) => value !== "--check")) {
    throw new Error(
      "Usage: bun --no-env-file scripts/build-app-reference.mjs [--check]",
    );
  }
  const source = normalize(await readFile(sourcePath, "utf8"));
  const boundary = source.indexOf(inventoryBoundary);
  if (boundary < 0 || source.indexOf(inventoryBoundary, boundary + 1) >= 0) {
    throw new Error("Expected one unreviewed-inventory boundary in spec.md.");
  }
  const reference = source.slice(0, boundary).trimEnd();
  const sourceHash = sha256(reference);
  const generatorHash = sha256(
    normalize(await readFile(fileURLToPath(import.meta.url), "utf8")),
  );

  if (process.argv.includes("--check")) {
    const saved = normalize(await readFile(outputPath, "utf8"));
    const metadata = saved.match(
      /^<!-- source-sha256: ([a-f0-9]{64}) -->\n<!-- generator-sha256: ([a-f0-9]{64}) -->\n<!-- body-sha256: ([a-f0-9]{64}) -->\n/,
    );
    if (
      !metadata ||
      metadata[1] !== sourceHash ||
      metadata[2] !== generatorHash ||
      metadata[3] !== sha256(saved.slice(metadata[0].length))
    ) {
      throw new Error(
        "spec.html is stale or manually changed. Run bun --no-env-file scripts/build-app-reference.mjs",
      );
    }
    console.log(
      "spec.html matches spec.md and its generated content is unchanged.",
    );
    return;
  }

  const chunks = reference.split(/^### /m);
  const introduction = chunks.shift().replace(/^# [^\n]+\n/, "");
  const topics = chunks.map((chunk) => {
    const separator = chunk.indexOf("\n");
    const title = chunk.slice(0, separator).trim();
    const content = chunk.slice(separator + 1);
    const diagrams = [...content.matchAll(/^```mermaid\n([\s\S]*?)^```/gm)].map(
      (match) => ({ source: match[1].trim(), svg: "" }),
    );
    const rules = content.replace(/^```mermaid\n[\s\S]*?^```/gm, "");
    return {
      title,
      id: slug(title),
      rules: Bun.markdown.html(
        title === "Reading guide" ? introduction + rules : rules,
      ),
      diagrams,
    };
  });
  if (!topics.length) throw new Error("No reference topics found.");
  const diagrams = topics.flatMap((topic) => topic.diagrams);
  if (!diagrams.length) throw new Error("No Mermaid diagrams found.");

  // Only generation needs Mermaid's pinned module and the existing test browser.
  // The generated reference embeds SVG and never loads scripts from the network.
  const require = createRequire(resolve(root, "apps/app/package.json"));
  const { chromium } = require("@playwright/test");
  const browser = await chromium.launch({ headless: true });
  let rendered;
  try {
    const page = await browser.newPage();
    await page.setContent("<!doctype html><html><body></body></html>");
    rendered = await page.evaluate(
      async ({ sources, moduleUrl }) => {
        const { default: mermaid } = await import(moduleUrl);
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: "strict",
          theme: "neutral",
          layout: "dagre",
          fontFamily: "Arial, sans-serif",
          htmlLabels: false,
          flowchart: {
            htmlLabels: false,
            useMaxWidth: false,
            nodeSpacing: 24,
            rankSpacing: 32,
            padding: 12,
          },
        });
        const results = [];
        for (let index = 0; index < sources.length; index++) {
          const result = await mermaid.render(
            `reference_${index}`,
            sources[index],
          );
          results.push(result.svg);
        }
        return results;
      },
      {
        sources: diagrams.map((diagram) => diagram.source),
        moduleUrl: mermaidModule,
      },
    );
  } finally {
    await browser.close();
  }
  for (let index = 0; index < diagrams.length; index++) {
    if (!rendered[index]) throw new Error("A Mermaid diagram did not render.");
    diagrams[index].svg = rendered[index];
  }

  const data = JSON.stringify(topics).replaceAll("<", "\\u003c");
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Business app reference</title>
<style>
:root { color-scheme: light dark; --background: #fff; --foreground: #1c2026; --muted: #555e6a; --card: #fafbfd; --border: #d2d8e0; --primary: #3b5191; --code: #f1f3f6; }
@media (prefers-color-scheme: dark) { :root { --background: #13171e; --foreground: #e5e8ee; --muted: #a2acbc; --card: #1b212b; --border: #424d5e; --primary: #9fb3ee; --code: #181c24; } }
* { box-sizing: border-box; }
body { margin: 0; padding: 24px; background: var(--background); color: var(--foreground); font: 15px/1.6 system-ui, sans-serif; }
main { max-width: 960px; margin: auto; }
h1 { font-size: 26px; margin: 0 0 4px; }
h2 { font-size: 21px; margin: 20px 0 10px; }
h3 { font-size: 17px; }
a { color: var(--primary); }
p { margin: 8px 0; }
li { margin: 7px 0; }
header p, #status, .hint { color: var(--muted); font-size: 13px; }
.toolbar { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; margin: 18px 0; }
select, button { color: inherit; background: var(--card); border: 1px solid var(--border); border-radius: 8px; padding: 9px; font: inherit; }
select { flex: 1; min-width: 0; max-width: 100%; }
.zoom { display: flex; align-items: center; gap: 8px; font-size: 13px; }
.zoom input { width: 100px; accent-color: var(--primary); }
:focus-visible { outline: 2px solid var(--primary); outline-offset: 3px; }
.diagram { overflow: auto; background: var(--card); border: 1px solid var(--border); border-radius: 10px; padding: 16px; margin: 12px 0; }
.diagram svg { display: block; height: auto !important; max-width: none !important; }
.diagram svg .node rect, .diagram svg .node polygon, .diagram svg .node ellipse, .diagram svg .node circle, .diagram svg .cluster rect { fill: var(--card) !important; stroke: var(--border) !important; filter: none !important; }
.diagram svg text, .diagram svg tspan { fill: var(--foreground) !important; }
.diagram svg .nodeLabel, .diagram svg .edgeLabel, .diagram svg .label, .diagram svg div, .diagram svg span, .diagram svg p { color: var(--foreground) !important; fill: var(--foreground) !important; }
.diagram svg .flowchart-link { stroke: var(--foreground) !important; }
.diagram svg marker path { fill: var(--foreground) !important; stroke: var(--foreground) !important; }
.diagram svg .edgeLabel rect { fill: var(--card) !important; }
details { border-bottom: 1px solid var(--border); padding: 12px 0; }
summary { cursor: pointer; font-weight: 600; }
pre { background: var(--code); padding: 16px; overflow: auto; border-radius: 8px; font-size: 12px; }
.rules { overflow-x: auto; }
table { width: 100%; border-collapse: collapse; margin: 12px 0; }
th, td { text-align: left; vertical-align: top; padding: 9px; border-bottom: 1px solid var(--border); }
@media (max-width: 480px) { body { padding: 14px; } h1 { font-size: 22px; } .zoom { width: 100%; } .diagram { padding: 10px; } th, td { font-size: 13px; } }
</style>
</head>
<body><main>
<header><h1>Business app reference</h1><p>Generated from <a href="spec.md">spec.md</a>. Edit the Markdown source; generation instructions are in the <a href="../../README.md#business-app-documentation">repo README</a>.</p></header>
<div class="toolbar"><label for="topic">Topic</label><select id="topic"></select><label class="zoom">Map zoom <input id="zoom" type="range" min="10" max="150" value="90"><output id="zoom-value">90%</output></label><button id="fit" type="button">Fit map</button></div>
<h2 id="title"></h2><p class="hint">Read the map, then expand its full rules and limits. Open, deferred and current-code items are labelled.</p>
<div id="maps"></div><details id="rules"><summary>Full topic rules, decisions and limits</summary><div class="rules" id="notes"></div></details><details><summary>Mermaid source</summary><div id="sources"></div></details><p id="status"></p>
<script type="application/json" id="doc-data">${data}</script>
<script>
const topics = JSON.parse(document.getElementById("doc-data").textContent);
const select = document.getElementById("topic"), maps = document.getElementById("maps"), zoom = document.getElementById("zoom");
for (const topic of topics) { const option = document.createElement("option"); option.value = topic.id; option.textContent = topic.title; select.append(option); }
function resizeMaps() { document.getElementById("zoom-value").textContent = zoom.value + "%"; for (const svg of maps.querySelectorAll("svg")) { svg.style.width = svg.viewBox.baseVal.width * Number(zoom.value) / 100 + "px"; } }
function show() { const topic = topics.find(value => value.id === select.value); document.getElementById("title").textContent = topic.title; document.getElementById("notes").innerHTML = topic.rules; maps.replaceChildren(); const sources = document.getElementById("sources"); sources.replaceChildren(); for (const diagram of topic.diagrams) { const box = document.createElement("div"); box.className = "diagram"; box.tabIndex = 0; box.setAttribute("aria-label", "Scrollable Mermaid map"); box.innerHTML = diagram.svg; maps.append(box); const pre = document.createElement("pre"); pre.textContent = diagram.source; sources.append(pre); } document.getElementById("rules").open = topic.diagrams.length === 0; resizeMaps(); }
function followHash() { const id = decodeURIComponent(location.hash.slice(1)); if (topics.some(topic => topic.id === id)) { select.value = id; show(); } }
select.addEventListener("change", () => { show(); history.replaceState(null, "", "#" + select.value); });
zoom.addEventListener("input", resizeMaps);
document.getElementById("fit").addEventListener("click", () => { const first = maps.querySelector("svg"); if (first) { zoom.value = String(Math.max(10, Math.min(150, Math.floor((first.parentElement.clientWidth - 32) / first.viewBox.baseVal.width * 100)))); resizeMaps(); } });
addEventListener("hashchange", followHash);
select.value = "app-structure-and-hosting"; show(); followHash();
document.getElementById("status").textContent = topics.reduce((count, topic) => count + topic.diagrams.length, 0) + " Mermaid maps. All rules and diagrams are embedded; this file works offline.";
window.__referenceReady = true;
</script>
</main></body></html>`;
  const body = await format(html, {
    ...(await resolveConfig(outputPath)),
    filepath: outputPath,
  });
  const metadata = `<!-- source-sha256: ${sourceHash} -->\n<!-- generator-sha256: ${generatorHash} -->\n<!-- body-sha256: ${sha256(body)} -->\n`;
  await writeFile(outputPath, metadata + body);
  console.log(
    `Generated apps/app/spec.html: ${topics.length} topics, ${diagrams.length} Mermaid maps. Opens offline.`,
  );
}

main().catch((error) => {
  console.error(
    error instanceof Error ? error.message : "Reference generation failed.",
  );
  process.exitCode = 1;
});
