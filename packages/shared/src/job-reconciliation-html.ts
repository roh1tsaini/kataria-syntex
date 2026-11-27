import type { PrintFirm } from "./delivery-challan-html";
import {
  escapeHtml,
  joinFilled,
  printDocumentShell,
  printKg,
  printLongDate,
} from "./print-format";
import type { WorkerMonthlyStatement } from "./worker-reconciliation";

export type JobReconciliationPrintView = {
  statement: WorkerMonthlyStatement;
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

export function jobReconciliationHtml(
  view: JobReconciliationPrintView,
): string {
  const { statement, firm, printedAt } = view;
  const title = `Job work reconciliation — ${statement.workerName} (${statement.month})`;
  const partyMeta = joinFilled(
    [statement.workerShortCode, statement.workerCity],
    " · ",
  );
  const invoicesLine =
    statement.dyerComparison.dyerInvoiceNos ||
    (statement.detectedInvoices.length > 0
      ? statement.detectedInvoices.join(", ")
      : "—");

  const qualityRows =
    statement.qualities.length > 0
      ? statement.qualities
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
      : `<tr><td colspan="10">No quality activity recorded for ${escapeHtml(statement.monthLabel)}.</td></tr>`;

  const comparison = statement.dyerComparison;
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
        <strong>Worker report comparison (weights only)</strong>
        <div class="comparison-grid">
          <div>Worker report No.: ${escapeHtml(comparison.dyerReportNo ?? "—")}</div>
          <div>Worker invoice No.: ${escapeHtml(comparison.dyerInvoiceNos ?? "—")}</div>
          <div>Oil / chemical (kg): ${kgOrDash(comparison.dyerOilKg)}</div>
          <div>Opening (worker / difference): ${signedPrintKg(comparison.dyerOpeningKg)} / ${signedPrintKg(comparison.differences.openingKg)}</div>
          <div>Out (worker / difference): ${kgOrDash(comparison.dyerOutKg)} / ${signedPrintKg(comparison.differences.outKg)}</div>
          <div>Returned (worker / difference): ${kgOrDash(comparison.dyerReturnedKg)} / ${signedPrintKg(comparison.differences.returnedKg)}</div>
          <div>Gain yarn (worker / difference): ${kgOrDash(comparison.dyerGainKg)} / ${signedPrintKg(comparison.differences.gainKg)}</div>
          <div>Shortage (worker / difference): ${kgOrDash(comparison.dyerShortageKg)} / ${signedPrintKg(comparison.differences.shortageKg)}</div>
          <div>Closing (worker / difference): ${signedPrintKg(comparison.dyerClosingKg)} / ${signedPrintKg(comparison.differences.closingKg)}</div>
        </div>
        ${comparison.notes ? `<p class="note">Notes: ${escapeHtml(comparison.notes)}</p>` : ""}
      </section>`
    : "";

  const sendsSection = `
    <h2>Sent to worker (${statement.sends.length})</h2>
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
          statement.sends.length > 0
            ? statement.sends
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
            : `<tr><td colspan="8">Nothing sent in ${escapeHtml(statement.monthLabel)}.</td></tr>`
        }
      </tbody>
      <tfoot>
        <tr>
          <th colspan="4">Total sent</th>
          <th class="num">${printKg(statement.totals.outKg)}</th>
          <th class="num">${printKg(statement.totals.allowanceKg)}</th>
          <th class="num">${printKg(statement.totals.outKg + statement.totals.allowanceKg)}</th>
          <th class="num"></th>
        </tr>
      </tfoot>
    </table>
  `;

  const returnsSection = `
    <h2>Returned by worker (${statement.returns.length})</h2>
    <table>
      <thead>
        <tr>
          <th>Date</th>
          <th>Worker challan</th>
          <th>Worker invoice</th>
          <th>Quality</th>
          <th>Shade / lot</th>
          <th>Our challans</th>
          <th class="num">Returned kg</th>
          <th class="num">Gain yarn kg</th>
        </tr>
      </thead>
      <tbody>
        ${
          statement.returns.length > 0
            ? statement.returns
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
            : `<tr><td colspan="8">No returns in ${escapeHtml(statement.monthLabel)}.</td></tr>`
        }
      </tbody>
      <tfoot>
        <tr>
          <th colspan="6">Total returns${statement.totals.unweighedReturnCount > 0 ? ` (${statement.totals.unweighedReturnCount} unweighed)` : ""}</th>
          <th class="num">${printKg(statement.totals.returnedKg)}</th>
          <th class="num">${printKg(statement.totals.gainKg)}</th>
        </tr>
      </tfoot>
    </table>
  `;

  const activeSettlements = statement.settlements.filter(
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
        <strong>JOB WORK RECONCILIATION</strong>
        <div>Month: ${escapeHtml(statement.monthLabel)} (${escapeHtml(statement.month)})</div>
        <div>Printed: ${escapeHtml(printLongDate(printedAt.slice(0, 10)))}</div>
      </div>
    </header>

    <section class="party-bar">
      <div>
        <strong>${escapeHtml(statement.workerName)}</strong>${partyMeta ? ` · ${escapeHtml(partyMeta)}` : ""}<br>
        GSTIN: ${escapeHtml(statement.workerGstin || "—")}
      </div>
      <div style="text-align:right">
        <div>Worker challans: ${escapeHtml(statement.detectedChallans.join(", ") || "—")}</div>
        <div>Worker invoices: ${escapeHtml(invoicesLine)}</div>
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
          <th class="num">Worker closing</th>
          <th class="num">Diff</th>
        </tr>
      </thead>
      <tbody>${qualityRows}</tbody>
      <tfoot>
        <tr>
          <th>Total</th>
          <th class="num">${signedPrintKg(statement.totals.openingKg)}</th>
          <th class="num">${printKg(statement.totals.outKg)}</th>
          <th class="num">${printKg(statement.totals.returnedKg)}</th>
          <th class="num">${printKg(statement.totals.gainKg)}</th>
          <th class="num">${printKg(statement.totals.shortageSettledKg)}</th>
          <th class="num">${printKg(statement.totals.surplusSettledKg)}</th>
          <th class="num">${signedPrintKg(statement.totals.closingKg)}</th>
          <th class="num">${kgOrDash(statement.dyerComparison.dyerClosingKg)}</th>
          <th class="num">${signedPrintKg(statement.dyerComparison.differences.closingKg)}</th>
        </tr>
      </tfoot>
    </table>
    <p class="note">Closing = Opening + Out + Gain yarn + Surplus settled − Returned − Shortage settled. Weights only, no prices. A positive closing balance is yarn still with the worker.</p>

    ${comparisonSection}
    ${sendsSection}
    ${returnsSection}
    ${settlementsSection}

    <footer class="signatures">
      <span>Prepared by</span>
      <span>Checked / Settled by</span>
      <span>Worker signature / stamp</span>
    </footer>
  </main>`;

  return printDocumentShell(title, CSS, body);
}
