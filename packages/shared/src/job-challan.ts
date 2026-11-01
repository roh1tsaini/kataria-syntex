import { fmtDay, fmtKg } from "./format";
import type { JobSend } from "./job-work";

const escape = (value: string | number | null) =>
  String(value ?? "—").replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ] ?? char,
  );

function challanTable(send: JobSend, perBatch: boolean) {
  const sourceRows = perBatch
    ? send.rows
    : [
        {
          cones: send.cones,
          kg: send.netKg,
          colorName: [
            ...new Set(send.rows.map((row) => row.colorName ?? "Not planned")),
          ].join(", "),
        },
      ];
  let netGrams = 0;
  let lessGrams = 0;
  let automaticLess = 0;
  const rows = sourceRows
    .map((row, index) => {
      netGrams += Math.round(row.kg * 1000);
      if (perBatch && "bags" in row && typeof row.bags === "number")
        automaticLess +=
          (row.cones ?? 0) * (send.tubeTare?.grams ?? 0) +
          row.bags * (send.bagTare?.grams ?? 0);
      const lessEnd =
        index === sourceRows.length - 1
          ? Math.round(send.lessKg * 1000)
          : !send.manualLess
            ? Math.round(automaticLess)
            : Math.round(
                (send.lessKg * 1000 * netGrams) / Math.round(send.netKg * 1000),
              );
      const less = (lessEnd - lessGrams) / 1000;
      lessGrams = lessEnd;
      const gross = Math.round((row.kg + less) * 1000) / 1000;
      return `<tr><td>${index + 1}</td><td>${escape(row.cones)}</td><td>${fmtKg(gross)}</td><td>${fmtKg(less)}</td><td>${fmtKg(row.kg)}</td><td>${escape(send.denier)}</td><td>${escape(row.colorName)}</td><td>${escape(send.lotNo)}</td></tr>`;
    })
    .join("");
  return `<table><thead><tr><th>Batch</th><th>Cheese</th><th>Gross kg</th><th>Less kg</th><th>Nett kg</th><th>Denier</th><th>Color</th><th>Source lot</th></tr></thead><tbody>${rows}</tbody><tfoot><tr><th>Total</th><td>${escape(send.cones)}</td><td>${fmtKg(send.grossKg)}</td><td>${fmtKg(send.lessKg)}</td><td>${fmtKg(send.netKg)}</td><td colspan="3">${send.bags} bags</td></tr></tfoot></table>`;
}

function challanCopy(send: JobSend, table: string, copy: string) {
  return `<section class="copy">
    <header><span>${copy}</span><h1>${escape(send.companyName)}</h1>
      <p>${escape(send.companyAddress)}</p><p>GSTIN: ${escape(send.companyGstin)} · PAN: ${escape(send.companyPan)}</p><p>Mobile: ${escape(send.companyMobile)}</p>
    </header>
    <h2>Job-work send-out challan</h2>
    <div class="details"><p><strong>${escape(send.number)}</strong><br>Date: ${escape(fmtDay(send.date))}</p>
      <p><strong>To: ${escape(send.workerName)}</strong><br>${escape(send.workerAddress)}<br>GSTIN: ${escape(send.workerGstin)}</p>
    </div>
    <p>Owner: ${escape(send.ownerName)}</p>${table}
    <p>Tube tare: ${send.tubeTare ? `${escape(send.tubeTare.name)} · ${send.tubeTare.grams} g each` : "—"}<br>Bag tare: ${send.bagTare ? `${escape(send.bagTare.name)} · ${send.bagTare.grams} g each` : "—"}${send.manualLess ? "<br>Less entered manually" : ""}</p>
    ${send.remarks ? `<p>Remarks: ${escape(send.remarks)}</p>` : ""}
    ${send.companyTerms ? `<p class="terms">${escape(send.companyTerms)}</p>` : ""}
    <footer><span>Issued by ${escape(send.byName)}</span><span>Receiver signature</span></footer>
  </section>`;
}

/** Self-contained and script-free, with no remote fonts, assets or account credentials. */
export function jobChallanHtml(send: JobSend, perBatch: boolean): string {
  const table =
    challanTable(send, perBatch) +
    (perBatch
      ? '<p class="terms">Dye-batch weights are allocated from the send totals.</p>'
      : "");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="color-scheme" content="light">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
    <title>${escape(send.number)}</title><style>
      @page{size:A5;margin:8mm}*{box-sizing:border-box}
      body{margin:0;color:CanvasText;background:Canvas;font:10pt Arial,sans-serif;line-height:1.4}
      header{text-align:center;border-bottom:1pt solid CanvasText;padding-bottom:3mm}header>span{float:right;font-size:8pt}
      h1{font-size:16pt;margin:0}h2{text-align:center;font-size:12pt;margin:3mm 0}
      p{margin:2mm 0;white-space:pre-wrap;overflow-wrap:anywhere}header p{margin:0}
      .details,footer{display:flex;justify-content:space-between;gap:3mm}.details>p{max-width:65%}
      table{border-collapse:collapse;width:100%;margin-top:3mm;table-layout:fixed;font-size:8pt}
      th,td{border:0.5pt solid CanvasText;padding:1mm;text-align:right;overflow-wrap:anywhere}
      th:nth-child(6),td:nth-child(6),th:nth-child(7),td:nth-child(7),th:nth-child(8),td:nth-child(8){text-align:left}
      th:nth-child(7){width:20%}th:first-child{width:8%}
      tr{break-inside:avoid}thead{display:table-header-group}tfoot{display:table-row-group}
      .terms{font-size:8pt}footer{padding-top:10mm;break-inside:avoid}.copy{break-after:page}.copy:last-child{break-after:auto}
    </style></head><body>${challanCopy(send, table, "Original")}${challanCopy(send, table, "Duplicate")}</body></html>`;
}
