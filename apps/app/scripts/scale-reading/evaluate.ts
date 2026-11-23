import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { createServer } from "vite";
import type { ScaleReadResult } from "../../src/main/lib/scale-reading";

type EvaluationRow = {
  group: string;
  name: string;
  expected: string | null;
  result: ScaleReadResult;
  ms: number;
};

const server = await createServer({
  configFile: false,
  envDir: false,
  optimizeDeps: { noDiscovery: true, include: [] },
  root: fileURLToPath(new URL("../../", import.meta.url)),
  server: { host: "127.0.0.1", port: 0, watch: null },
  plugins: [
    {
      name: "scale-reading-evaluation",
      transform(source, id) {
        if (
          !process.argv.includes("--learned") ||
          !id.split("?")[0].endsWith("/scale-reading/reader-worker.ts")
        )
          return;
        const call = "recognizeScale(raster)";
        if (!source.includes(call))
          throw new Error("The scale worker call site changed");
        return (
          'import { rescueDigit } from "/scripts/scale-reading/digit-classifier.ts";\n' +
          source.replace(call, "recognizeScale(raster, rescueDigit)")
        );
      },
      configureServer(vite) {
        vite.middlewares.use("/scale-evaluation", (_req, res) => {
          res.setHeader("Content-Type", "text/html; charset=utf-8");
          res.end("<!doctype html><title>Scale reader evaluation</title>");
        });
      },
    },
  ],
});
await server.listen();
try {
  const origin = server.resolvedUrls?.local[0];
  if (!origin) throw new Error("Evaluation server did not start");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const session = await page.context().newCDPSession(page);
    await page.exposeFunction("startScaleMeasurement", async (rate: number) => {
      await session.send("Emulation.setCPUThrottlingRate", { rate });
      await page.context().setOffline(true);
    });
    const development = process.argv.includes("--development-set");
    for (const rate of development ? [1] : [1, 4]) {
      await page.context().setOffline(false);
      await session.send("Emulation.setCPUThrottlingRate", { rate: 1 });
      await page.goto(new URL("/scale-evaluation", origin).href);
      const rows: EvaluationRow[] = await page.evaluate(
        async ({ rate, development }) => {
          const entry = "/src/main/lib/scale-reading/index.ts";
          const casesModule = "/scripts/scale-reading/evaluation-cases.ts";
          const {
            loadScaleReader,
          }: typeof import("../../src/main/lib/scale-reading") = await import(
            entry
          );
          const { prepareCases }: typeof import("./evaluation-cases") =
            await import(casesModule);
          const cases = await prepareCases(development);
          const reader = await loadScaleReader();
          try {
            const sample = cases.find(
              (item) => item.group === "guide" && item.name === "wide",
            );
            if (sample?.region) {
              const { width, height } = sample.frame;
              const canvas = document.createElement("canvas");
              canvas.width = width;
              canvas.height = height;
              const offscreen = new OffscreenCanvas(width, height);
              const context = canvas.getContext("2d");
              const offscreenContext = offscreen.getContext("2d");
              if (!context || !offscreenContext)
                throw new Error("Canvas 2D is unavailable");
              context.drawImage(sample.frame, 0, 0);
              offscreenContext.drawImage(sample.frame, 0, 0);
              for (const frame of [
                sample.frame,
                canvas,
                offscreen,
                context.getImageData(0, 0, width, height),
              ]) {
                const result = await reader.read(frame, {
                  region: sample.region,
                });
                if (
                  result.status !== "read" ||
                  result.reading.text !== sample.expected
                ) {
                  throw new Error(
                    "A supported frame input did not read the smoke fixture",
                  );
                }
              }
            }
            // Load the worker and warm both paths before measuring.
            for (const entry of cases.slice(0, 6))
              await reader.read(entry.frame, { region: entry.region });
            await window.startScaleMeasurement(rate);
            const results = [];
            for (const { frame, region, ...entry } of cases) {
              const start = performance.now();
              const result = await reader.read(frame, { region });
              results.push({ ...entry, result, ms: performance.now() - start });
            }
            return results;
          } finally {
            reader.dispose();
          }
        },
        { rate, development },
      );
      console.log(
        `Chromium ${browser.version()} | ${rate}x tab CPU throttling`,
      );
      printResults(rows, rate === 1);
      if (rows.some(isWrong)) process.exitCode = 1;
      if (rate === 1) {
        if (!rows.some((row) => row.result.status === "read")) {
          throw new Error(
            "No frames were read. Check that Chromium loaded the recognition worker.",
          );
        }
      }
    }
  } finally {
    await browser.close();
  }
} finally {
  await server.close();
}

function isWrong({ expected, result }: EvaluationRow) {
  return result.status === "read" && result.reading.text !== expected;
}

function printResults(rows: EvaluationRow[], details: boolean) {
  const report = rows.map(({ group, name, expected, result, ms }) => ({
    group,
    name,
    expected: expected ?? "reject",
    got: result.status === "read" ? result.reading.text : "-",
    confidence:
      result.status === "read" ? result.reading.confidence.toFixed(3) : "-",
    status: result.status,
    ms: ms.toFixed(1),
  }));
  if (details) {
    console.table(
      report.filter(
        (row) =>
          process.argv.includes("--details") ||
          ["whole", "guide"].includes(row.group),
      ),
    );
    const wrong = rows.filter(isWrong);
    if (wrong.length)
      console.table(
        report.filter((row) =>
          wrong.some(
            (failure) =>
              failure.name === row.name && failure.group === row.group,
          ),
        ),
      );
  }
  console.table(
    [...new Set(rows.map((row) => row.group))].map((group) => {
      const batch = rows.filter((row) => row.group === group);
      const wrong = batch.filter(isWrong).length;
      const abstained = batch.filter(
        ({ result }) => result.status !== "read",
      ).length;
      const ms = batch.map((row) => row.ms).sort((a, b) => a - b);
      const percent = (n: number) =>
        `${n}/${batch.length} (${((100 * n) / batch.length).toFixed(1)}%)`;
      return {
        group,
        exact:
          group === "clipped"
            ? "n/a"
            : percent(batch.length - wrong - abstained),
        wrong: percent(wrong),
        abstained: percent(abstained),
        medianMs: ms[Math.floor(ms.length / 2)].toFixed(1),
        p95Ms: ms[Math.ceil(ms.length * 0.95) - 1].toFixed(1),
      };
    }),
  );
}

declare global {
  interface Window {
    startScaleMeasurement(rate: number): Promise<void>;
  }
}
