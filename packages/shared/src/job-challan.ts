import { fmtDay, fmtKg } from "./format";
import { jobSendExpectedReturnKg } from "./job-work-core";
import type { SharedJobChallan } from "./shared-documents";

const escape = (value: string | number | null) =>
  String(value ?? "—").replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ] ?? char,
  );

function challanTable(send: SharedJobChallan, perBatch: boolean) {
  const colors = [
    ...new Set(send.rows.map((row) => row.colorName ?? "Not planned")),
  ].join(", ");
  const measured = `<table><caption>Whole send</caption><thead><tr><th>Bags</th><th>Cheese</th><th>Gross kg</th><th>Less kg</th><th>Nett kg</th><th>Denier</th><th>Color</th><th>Source lot</th></tr></thead><tbody><tr><td>${send.bags}</td><td>${escape(send.cones)}</td><td>${fmtKg(send.grossKg)}</td><td>${fmtKg(send.lessKg)}</td><td>${fmtKg(send.netKg)}</td><td>${escape(send.denier)}</td><td>${escape(colors)}</td><td>${escape(send.lotNo)}</td></tr></tbody></table>`;
  if (!perBatch) return measured;
  const hasPlans = send.rows.some(
    (row) => row.plannedKg != null || row.deliveryPartyName,
  );
  const planned = send.rows
    .map(
      (row, index) =>
        `<tr><td>${index + 1}</td><td>${escape(row.cones)}</td><td>${escape(row.colorName ?? "Not planned")}</td>${hasPlans ? `<td>${row.plannedKg != null ? `${fmtKg(row.plannedKg)} kg` : "—"}</td><td>${escape(row.deliveryPartyName ?? null)}</td>` : ""}</tr>`,
    )
    .join("");
  return `${measured}<table><caption>Planned cone groups</caption><thead><tr><th>Group</th><th>Cheese</th><th>Color</th>${hasPlans ? "<th>Planned kg</th><th>Delivery</th>" : ""}</tr></thead><tbody>${planned}</tbody></table><p class="terms">Weights and bags are recorded for the whole send; individual groups have not been weighed separately.</p>`;
}

/** App-generated inline SVG, trusted as-is; the caption is fixed copy. */
function qrBlock(qrSvg: string | undefined) {
  return qrSvg
    ? `<figure class="qr">${qrSvg}<figcaption>Scan for electronic copy</figcaption></figure>`
    : "";
}

function challanCopy(
  send: SharedJobChallan,
  table: string,
  copy: string,
  qrSvg: string | undefined,
) {
  return `<section class="copy">
    <header><span>${copy}</span>${qrBlock(qrSvg)}<h1>${escape(send.companyName)}</h1>
      <p>${escape(send.companyAddress)}</p><p>GSTIN: ${escape(send.companyGstin)} · PAN: ${escape(send.companyPan)}</p><p>Mobile: ${escape(send.companyMobile)}</p>
    </header>
    <h2>Job-work send-out challan</h2>
    <div class="details"><p><strong>${escape(send.number)}</strong><br>Date: ${escape(fmtDay(send.date))}</p>
      <p><strong>To: ${escape(send.workerName)}</strong><br>${escape(send.workerAddress)}<br>GSTIN: ${escape(send.workerGstin)}</p>
    </div>
    <p>Owner: ${escape(send.ownerName)}${send.allowanceKg ? ` · Expected return (incl. +${fmtKg(send.allowanceKg)} kg allowance): ${fmtKg(jobSendExpectedReturnKg(send.netKg, send.allowanceKg))} kg` : ""}</p>${table}
    <p>Tube tare: ${send.tubeTare ? `${escape(send.tubeTare.name)} · ${send.tubeTare.grams} g each` : "—"}<br>Bag tare: ${send.bagTare ? `${escape(send.bagTare.name)} · ${send.bagTare.grams} g each` : "—"}${send.manualLess ? "<br>Less entered manually" : ""}</p>
    ${send.remarks ? `<p>Remarks: ${escape(send.remarks)}</p>` : ""}
    ${send.companyTerms ? `<p class="terms">${escape(send.companyTerms)}</p>` : ""}
    <footer><span>Issued by ${escape(send.byName)}</span><span>Receiver signature</span></footer>
  </section>`;
}

/**
 * Self-contained and script-free, with no remote fonts, assets or account credentials.
 * The same layout prints the paper challan and renders the shared electronic copy.
 * Inline SVG needs no CSP source of its own.
 */
export function jobChallanHtml(
  send: SharedJobChallan,
  perBatch: boolean,
  options?: { qrSvg?: string },
): string {
  const table = challanTable(send, perBatch);
  const qrSvg = options?.qrSvg;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="color-scheme" content="light">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
    <title>${escape(send.number)}</title><style>
      @page{size:A5;margin:8mm}*{box-sizing:border-box}
      body{margin:0;color:CanvasText;background:Canvas;font:10pt Arial,sans-serif;line-height:1.4}
      header{text-align:center;border-bottom:1pt solid CanvasText;padding-bottom:3mm}header:after{content:"";display:block;clear:both}header>span{float:right;font-size:8pt}
      h1{font-size:16pt;margin:0}h2{text-align:center;font-size:12pt;margin:3mm 0}
      p{margin:2mm 0;white-space:pre-wrap;overflow-wrap:anywhere}header p{margin:0}
      .qr{float:right;clear:right;width:22mm;margin:1mm 0 0 3mm;text-align:center}
      .qr svg{display:block;width:22mm;height:22mm}.qr figcaption{display:block;font-size:6pt;line-height:1.2}
      .details,footer{display:flex;justify-content:space-between;gap:3mm}.details>p{max-width:65%}
      table{border-collapse:collapse;width:100%;margin-top:3mm;table-layout:fixed;font-size:8pt}
      caption{text-align:left;font-weight:bold;padding-bottom:1mm}
      th,td{border:0.5pt solid CanvasText;padding:1mm;text-align:right;overflow-wrap:anywhere}
      th:nth-child(6),td:nth-child(6),th:nth-child(7),td:nth-child(7),th:nth-child(8),td:nth-child(8){text-align:left}
      th:nth-child(7){width:20%}th:first-child{width:8%}
      tr{break-inside:avoid}thead{display:table-header-group}tfoot{display:table-row-group}
      .terms{font-size:8pt}footer{padding-top:10mm;break-inside:avoid}.copy{break-after:page}.copy:last-child{break-after:auto}
    </style></head><body>${challanCopy(send, table, "Original", qrSvg)}${challanCopy(send, table, "Duplicate", qrSvg)}</body></html>`;
}
