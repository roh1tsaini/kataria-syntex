import type { PrintFirm } from "./delivery-challan-html";
import {
  escapeHtml,
  joinFilled,
  printDocumentShell,
  printKg,
  printLongDate,
} from "./print-format";
import type { WorkerMonthlyHisab } from "./worker-reconciliation";

export type JobHisabPrintView = {
  hisab: WorkerMonthlyHisab;
  firm: PrintFirm;
  printedAt: string;
};

function signedPrintKg(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value))
    return "—";
  if (value === 0) return "0.000";
  return `${value > 0 ? "+" : ""}${printKg(value)}`;
}

function kgOrDash(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value))
    return "—";
  return printKg(value);
}

const CSS = `
  @page { size: A4 portrait; margin: 10mm; }
  body { font-size: 9pt; line-height: 1.35; }
  .sheet { width: 100%; }
  .masthead { border-bottom: 1.25pt solid CanvasText; padding-bottom: 2.5mm; margin-bottom: 3mm; display: flex; justify-content: space-between; align-items: flex-start; gap: 4mm; }
  .firm h1 { font-size: 14pt; letter-spacing: 0.02em; }
  .firm p { font-size: 8pt; margin-top: 0.6mm; white-space: pre-wrap; }
  .doc-meta { text-align: right; font-size: 8pt; white-space: nowrap; }
  .doc-meta strong { display: block; font-size: 10.5pt; letter-spacing: 0.03em; margin-bottom: 0.8mm; }
  .party-bar { border: 0.6pt solid CanvasText; padding: 2mm 2.5mm; margin-bottom: 3.5mm; display: flex; justify-content: space-between; gap: 4mm; font-size: 8.5pt; }
  .party-bar strong { font-size: 9.5pt; }
  h2 { font-size: 9.5pt; text-transform: uppercase; letter-spacing: 0.04em; margin: 3.5mm 0 1.5mm; }
  table { border-collapse: collapse; width: 100%; font-size: 8pt; margin-bottom: 2.5mm; }
  th, td { border: 0.5pt solid CanvasText; padding: 1.1mm 1.4mm; text-align: left; vertical-align: top; overflow-wrap: anywhere; }
  th { font-weight: bold; }
  th.num, td.num { text-align: right; white-space: nowrap; }
  tr { break-inside: avoid; }
  thead { display: table-header-group; }
  tfoot th, tfoot td { font-weight: bold; border-top: 1pt solid CanvasText; }
  .note { font-size: 8pt; margin-top: 1mm; }
  .comparison { border: 0.6pt solid CanvasText; padding: 2mm 2.5mm; margin-top: 2mm; break-inside: avoid; }
  .comparison-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 1.5mm 4mm; font-size: 8pt; margin-top: 1.5mm; }
  .signatures { margin-top: 9mm; display: flex; justify-content: space-between; font-size: 8.5pt; break-inside: avoid; }
  .signatures span { border-top: 0.5pt solid CanvasText; min-width: 45mm; padding-top: 1.2mm; text-align: center; }
`;

export function jobHisabHtml(view: JobHisabPrintView): string {
  const { hisab, firm, printedAt } = view;
  const title = `Job Hisab — ${hisab.workerName} (${hisab.month})`;
  const partyMeta = joinFilled(
    [hisab.workerShortCode, hisab.workerCity],
    " · ",
  );
  const invoicesLine =
    hisab.dyerComparison.dyerInvoiceNos ||
    (hisab.detectedInvoices.length > 0
      ? hisab.detectedInvoices.join(", ")
      : "—");

  const qualityRows =
    hisab.qualities.length > 0
      ? hisab.qualities
          .map(
            (row) => `<tr>
              <td>${escapeHtml(row.quality)}</td>
              <td class="num">${signedPrintKg(row.openingKg)}</td>
              <td class="num">${printKg(row.outKg)}</td>
              <td class="num">${printKg(row.returnedKg)}</td>
              <td class="num">${printKg(row.gainKg)}</td>
              <td class="num">${printKg(row.shortageSettledKg)}</td>
              <td class="num">${printKg(row.surplusSettledKg)}</td>
              <td class="num">${signedPrintKg(row.closingKg)}</td>
              <td class="num">${kgOrDash(row.dyerClosingKg)}</td>
              <td class="num">${signedPrintKg(row.diffClosingKg)}</td>
            </tr>`,
          )
          .join("")
      : `<tr><td colspan="10">No quality activity recorded for ${escapeHtml(hisab.monthLabel)}.</td></tr>`;

  const comparison = hisab.dyerComparison;
  const hasComparison =
    comparison.dyerReportNo ||
    comparison.dyerInvoiceNos ||
    comparison.dyerOpeningKg !== null ||
    comparison.dyerOutKg !== null ||
    comparison.dyerReturnedKg !== null ||
    comparison.dyerOilKg !== null ||
    comparison.dyerGainKg !== null ||
    comparison.dyerShortageKg !== null ||
    comparison.dyerClosingKg !== null ||
    comparison.notes;

  const comparisonSection = hasComparison
    ? `<section class="comparison">
        <strong>Dyer report comparison (quantity only)</strong>
        <div class="comparison-grid">
          <div>Report / bill ref: ${escapeHtml(comparison.dyerReportNo ?? "—")}</div>
          <div>Dyer invoices: ${escapeHtml(comparison.dyerInvoiceNos ?? "—")}</div>
          <div>Oil / chemical (kg): ${kgOrDash(comparison.dyerOilKg)}</div>
          <div>Opening (dyer / diff): ${signedPrintKg(comparison.dyerOpeningKg)} / ${signedPrintKg(comparison.differences.openingKg)}</div>
          <div>Out (dyer / diff): ${kgOrDash(comparison.dyerOutKg)} / ${signedPrintKg(comparison.differences.outKg)}</div>
          <div>Returned (dyer / diff): ${kgOrDash(comparison.dyerReturnedKg)} / ${signedPrintKg(comparison.differences.returnedKg)}</div>
          <div>Gain yarn (dyer / diff): ${kgOrDash(comparison.dyerGainKg)} / ${signedPrintKg(comparison.differences.gainKg)}</div>
          <div>Shortage (dyer / diff): ${kgOrDash(comparison.dyerShortageKg)} / ${signedPrintKg(comparison.differences.shortageKg)}</div>
          <div>Closing (dyer / diff): ${signedPrintKg(comparison.dyerClosingKg)} / ${signedPrintKg(comparison.differences.closingKg)}</div>
        </div>
        ${comparison.notes ? `<p class="note">Notes: ${escapeHtml(comparison.notes)}</p>` : ""}
      </section>`
    : "";

  const sendsSection = `
    <h2>Our sends (${hisab.sends.length})</h2>
    <table>
      <thead>
        <tr>
          <th>Date</th>
          <th>Challan no.</th>
          <th>Quality</th>
          <th>Source lot</th>
          <th class="num">Sent net kg</th>
          <th class="num">Allowance kg</th>
          <th class="num">Expected kg</th>
          <th class="num">Pending kg</th>
        </tr>
      </thead>
      <tbody>
        ${
          hisab.sends.length > 0
            ? hisab.sends
                .map(
                  (send) => `<tr>
                    <td>${escapeHtml(printLongDate(send.date))}</td>
                    <td>${escapeHtml(send.number)}</td>
                    <td>${escapeHtml(send.quality)}</td>
                    <td>${escapeHtml(send.lotNo ?? "—")}</td>
                    <td class="num">${printKg(send.netKg)}</td>
                    <td class="num">${kgOrDash(send.allowanceKg)}</td>
                    <td class="num">${printKg(send.expectedReturnKg)}</td>
                    <td class="num">${send.closed ? "Closed" : printKg(send.pendingKg)}</td>
                  </tr>`,
                )
                .join("")
            : `<tr><td colspan="8">No sends in ${escapeHtml(hisab.monthLabel)}.</td></tr>`
        }
      </tbody>
      <tfoot>
        <tr>
          <th colspan="4">Total sends</th>
          <th class="num">${printKg(hisab.totals.outKg)}</th>
          <th class="num">${printKg(hisab.totals.allowanceKg)}</th>
          <th class="num">${printKg(hisab.totals.outKg + hisab.totals.allowanceKg)}</th>
          <th class="num"></th>
        </tr>
      </tfoot>
    </table>
  `;

  const returnsSection = `
    <h2>Dyer returns (${hisab.returns.length})</h2>
    <table>
      <thead>
        <tr>
          <th>Date</th>
          <th>Dyer challan</th>
          <th>Dyer invoice</th>
          <th>Quality</th>
          <th>Shade / lot</th>
          <th>Our sends</th>
          <th class="num">Returned kg</th>
          <th class="num">Gain yarn kg</th>
        </tr>
      </thead>
      <tbody>
        ${
          hisab.returns.length > 0
            ? hisab.returns
                .map(
                  (ret) => `<tr>
                    <td>${escapeHtml(printLongDate(ret.date))}</td>
                    <td>${escapeHtml(ret.challanNo ?? "—")}</td>
                    <td>${escapeHtml(ret.workerInvoiceNo ?? "—")}</td>
                    <td>${escapeHtml(ret.quality)}</td>
                    <td>${escapeHtml(joinFilled([ret.shadeLabel, ret.lotNo], " · ") || "—")}</td>
                    <td>${escapeHtml(ret.sendNumbers.join(", ") || "Needs matching")}</td>
                    <td class="num">${ret.netKg === null ? "Unweighed" : printKg(ret.netKg)}</td>
                    <td class="num">${kgOrDash(ret.gainKg)}</td>
                  </tr>`,
                )
                .join("")
            : `<tr><td colspan="8">No returns in ${escapeHtml(hisab.monthLabel)}.</td></tr>`
        }
      </tbody>
      <tfoot>
        <tr>
          <th colspan="6">Total returns${hisab.totals.unweighedReturnCount > 0 ? ` (${hisab.totals.unweighedReturnCount} unweighed)` : ""}</th>
          <th class="num">${printKg(hisab.totals.returnedKg)}</th>
          <th class="num">${printKg(hisab.totals.gainKg)}</th>
        </tr>
      </tfoot>
    </table>
  `;

  const activeSettlements = hisab.settlements.filter(
    (item) => item.status === "active",
  );
  const settlementsSection =
    activeSettlements.length > 0
      ? `
        <h2>Monthly shortage and surplus settlements (${activeSettlements.length})</h2>
        <table>
          <thead>
            <tr>
              <th>Recorded</th>
              <th>Quality</th>
              <th>Shade</th>
              <th>Type</th>
              <th class="num">Kg</th>
              <th>Notes</th>
            </tr>
          </thead>
          <tbody>
            ${activeSettlements
              .map(
                (item) => `<tr>
                  <td>${escapeHtml(printLongDate(item.updatedAt.slice(0, 10)))}</td>
                  <td>${escapeHtml(item.quality)}</td>
                  <td>${escapeHtml(item.shadeLabel ?? "All shades")}</td>
                  <td>${escapeHtml(item.kind === "shortage" ? "Goods shortage" : "Surplus gain")}</td>
                  <td class="num">${printKg(item.kg)}</td>
                  <td>${escapeHtml(item.notes ?? "—")}</td>
                </tr>`,
              )
              .join("")}
          </tbody>
        </table>
      `
      : "";

  const body = `<main class="sheet">
    <header class="masthead">
      <div class="firm">
        <h1>${escapeHtml(firm.name)}</h1>
        ${firm.address ? `<p>${escapeHtml(firm.address)}</p>` : ""}
        <p>${escapeHtml(joinFilled([firm.gstin ? `GSTIN: ${firm.gstin}` : "", firm.pan ? `PAN: ${firm.pan}` : "", firm.mobile ? `Mobile: ${firm.mobile}` : ""], " · "))}</p>
      </div>
      <div class="doc-meta">
        <strong>PARTY WISE JOB REPORT</strong>
        <div>Month: ${escapeHtml(hisab.monthLabel)} (${escapeHtml(hisab.month)})</div>
        <div>Printed: ${escapeHtml(printLongDate(printedAt.slice(0, 10)))}</div>
      </div>
    </header>

    <section class="party-bar">
      <div>
        <strong>${escapeHtml(hisab.workerName)}</strong>${partyMeta ? ` · ${escapeHtml(partyMeta)}` : ""}<br>
        GSTIN: ${escapeHtml(hisab.workerGstin || "—")}
      </div>
      <div style="text-align:right">
        <div>Dyer challans: ${escapeHtml(hisab.detectedChallans.join(", ") || "—")}</div>
        <div>Dyer invoices: ${escapeHtml(invoicesLine)}</div>
      </div>
    </section>

    <h2>Quality summary (kg)</h2>
    <table>
      <thead>
        <tr>
          <th>Quality</th>
          <th class="num">Opening</th>
          <th class="num">Out</th>
          <th class="num">Returned</th>
          <th class="num">Gain yarn</th>
          <th class="num">Shortage</th>
          <th class="num">Surplus</th>
          <th class="num">Closing</th>
          <th class="num">Dyer closing</th>
          <th class="num">Diff</th>
        </tr>
      </thead>
      <tbody>${qualityRows}</tbody>
      <tfoot>
        <tr>
          <th>Total</th>
          <th class="num">${signedPrintKg(hisab.totals.openingKg)}</th>
          <th class="num">${printKg(hisab.totals.outKg)}</th>
          <th class="num">${printKg(hisab.totals.returnedKg)}</th>
          <th class="num">${printKg(hisab.totals.gainKg)}</th>
          <th class="num">${printKg(hisab.totals.shortageSettledKg)}</th>
          <th class="num">${printKg(hisab.totals.surplusSettledKg)}</th>
          <th class="num">${signedPrintKg(hisab.totals.closingKg)}</th>
          <th class="num">${kgOrDash(hisab.dyerComparison.dyerClosingKg)}</th>
          <th class="num">${signedPrintKg(hisab.dyerComparison.differences.closingKg)}</th>
        </tr>
      </tfoot>
    </table>
    <p class="note">Balance identity: Closing = Opening + Out + Gain yarn + Surplus settled − Returned − Shortage settled (quantity only; positive Closing stays at worker).</p>

    ${comparisonSection}
    ${sendsSection}
    ${returnsSection}
    ${settlementsSection}

    <footer class="signatures">
      <span>Prepared by</span>
      <span>Checked / Settled by</span>
      <span>Dyer signature / stamp</span>
    </footer>
  </main>`;

  return printDocumentShell(title, CSS, body);
}
