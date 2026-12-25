package com.katariasyntex.bizapp.threads.core.print

import com.katariasyntex.bizapp.threads.core.network.JobWorkReceiveRecordDto
import com.katariasyntex.bizapp.threads.core.network.MasterRecordDto
import com.katariasyntex.bizapp.threads.core.network.OrderRecordDto
import com.katariasyntex.bizapp.threads.core.util.Formats
import com.katariasyntex.bizapp.threads.core.util.JobWorkMath

data class SimpleDocumentSources(
    val company: MasterRecordDto?,
    val companyName: String,
    val party: MasterRecordDto?,
    val savedPartyName: String,
)

object SimpleDocumentsHtml {
    private const val CSS = "@page{size:A4 portrait;margin:0}\n" +
        ".sheet{padding:12mm 12mm 10mm;font-size:9pt;line-height:1.35;color:CanvasText}\n" +
        ".head{display:flex;justify-content:space-between;gap:8mm;border-bottom:0.4mm solid CanvasText;padding-bottom:3mm}\n" +
        ".firm-name{font:700 16pt/1.1 Georgia,\"Times New Roman\",serif}\n" +
        ".firm-meta{font-size:8pt;margin-top:1mm;white-space:pre-line}\n" +
        ".doc-title{text-align:right}\n" +
        ".doc-title h1{font:700 13pt/1.15 Georgia,\"Times New Roman\",serif}\n" +
        ".doc-title p{font-size:8.5pt;margin-top:0.8mm}\n" +
        ".party{margin-top:3mm;display:grid;grid-template-columns:1fr 1fr;gap:6mm}\n" +
        ".block-label{font-size:7pt;letter-spacing:0.04em;font-weight:700;margin-bottom:0.8mm}\n" +
        ".block-text{font-size:8.5pt;white-space:pre-line}\n" +
        ".facts{margin-top:3mm;display:grid;grid-template-columns:1fr 1fr;gap:1mm 6mm;font-size:8.5pt}\n" +
        ".facts div{display:flex;gap:2mm}\n" +
        ".facts dt{font-weight:700;white-space:nowrap}\n" +
        ".facts dd{margin:0}\n" +
        ".section-title{font-size:10pt;font-weight:700;margin-top:4mm}\n" +
        "table{width:100%;border-collapse:collapse;margin-top:2mm;font-size:8pt}\n" +
        "th,td{border:0.2mm solid CanvasText;padding:1mm 1.2mm;text-align:left;vertical-align:top;overflow-wrap:anywhere}\n" +
        "th{font-size:7pt;font-weight:700}\n" +
        "td.num,th.num{text-align:right}\n" +
        ".totals{margin-top:3mm;display:flex;justify-content:flex-end}\n" +
        ".totals table{width:72mm;margin-top:0}\n" +
        ".remarks{margin-top:3mm;font-size:8.5pt;white-space:pre-wrap}\n" +
        ".foot{margin-top:6mm;font-size:7pt;display:flex;justify-content:space-between}"

    private fun firmBlock(sources: SimpleDocumentSources): String {
        val firm = ChallanPrintView.firmFromMaster(sources.company, sources.companyName)
        val meta = listOfNotNull(
            firm.address.trim().takeIf { it.isNotEmpty() },
            firm.mobile.trim().takeIf { it.isNotEmpty() }?.let { "Contact No.: $it" },
            firm.gstin.trim().takeIf { it.isNotEmpty() }?.let { "GSTIN: $it" },
            firm.pan.trim().takeIf { it.isNotEmpty() }?.let { "PAN No.: $it" },
        ).joinToString("\n")
        return "<div><div class=\"firm-name\">${PrintFormat.escapeHtml(firm.name)}</div>" +
            (if (meta.isNotEmpty()) "<div class=\"firm-meta\">${PrintFormat.escapeHtml(meta)}</div>" else "") +
            "</div>"
    }

    private fun partyBlock(label: String, party: MasterRecordDto?, savedName: String): String {
        val record = party?.takeIf { it.kind == "party" }
        val name = savedName.ifBlank { record?.name.orEmpty() }
        val lines = listOfNotNull(
            name.takeIf { it.isNotBlank() },
            record?.address?.trim()?.takeIf { it.isNotEmpty() },
            record?.mobile?.trim()?.takeIf { it.isNotEmpty() }?.let { "Mobile: $it" },
            record?.gstin?.trim()?.takeIf { it.isNotEmpty() }?.let { "GSTIN: $it" },
        ).joinToString("\n")
        return "<div><div class=\"block-label\">${PrintFormat.escapeHtml(label)}</div><div class=\"block-text\">${PrintFormat.escapeHtml(lines)}</div></div>"
    }

    private fun fact(label: String, value: String): String {
        if (value.isBlank()) return ""
        return "<div><dt>${PrintFormat.escapeHtml(label)}</dt><dd>${PrintFormat.escapeHtml(value)}</dd></div>"
    }

    fun orderHtml(record: OrderRecordDto, sources: SimpleDocumentSources): String {
        val deliveryAddress = record.deliveryLocationAddress?.takeIf { it.isNotBlank() }
            ?: record.deliveryLocationName?.takeIf { it.isNotBlank() }
            ?: ""
        val facts = listOf(
            fact("Order date", Formats.fmtDay(record.date)),
            fact("Due date", record.dueDate?.let { Formats.fmtDay(it) }.orEmpty()),
            fact("Status", Formats.orderStatusLabel(record.status)),
            fact("Delivery address", deliveryAddress),
            fact("Status reason", record.statusReason.orEmpty()),
            fact("Notes", record.notes.orEmpty()),
        ).joinToString("")
        val lines = record.lines.mapIndexed { index, line ->
            "<tr><td>${index + 1}</td><td>${PrintFormat.escapeHtml(line.denier)}</td><td>${PrintFormat.escapeHtml(line.colorName?.takeIf { it.isNotBlank() } ?: "Undyed")}</td><td>${PrintFormat.escapeHtml(line.jobWorkerName.orEmpty())}</td><td class=\"num\">${line.targetKg?.let { PrintFormat.printKg(it) } ?: ""}</td><td class=\"num\">${line.targetCones?.toString() ?: ""}</td><td>${PrintFormat.escapeHtml(line.notes.orEmpty())}</td><td>${PrintFormat.escapeHtml(Formats.orderStatusLabel(line.status))}</td></tr>"
        }.joinToString("")
        val progress = record.progress
        val progressHtml = if (progress == null) {
            ""
        } else {
            "<h2 class=\"section-title\">Progress</h2><table><thead><tr><th>Stage</th><th class=\"num\">Kg</th><th class=\"num\">Cones</th></tr></thead><tbody>" +
                "<tr><td>Ordered</td><td class=\"num\">${PrintFormat.printKg(progress.orderedKg)}</td><td class=\"num\">${progress.orderedCones}</td></tr>" +
                "<tr><td>Sent</td><td class=\"num\">${PrintFormat.printKg(progress.sentKg)}</td><td class=\"num\">${progress.sentCones}</td></tr>" +
                "<tr><td>Received</td><td class=\"num\">${PrintFormat.printKg(progress.receivedKg)}</td><td class=\"num\">${progress.receivedCones}</td></tr>" +
                "<tr><td>Dispatched</td><td class=\"num\">${PrintFormat.printKg(progress.dispatchedKg)}</td><td class=\"num\">${progress.dispatchedCones}</td></tr>" +
                "</tbody></table>"
        }
        val body = "<div class=\"sheet\">" +
            "<div class=\"head\">${firmBlock(sources)}<div class=\"doc-title\"><h1>Order</h1><p>${PrintFormat.escapeHtml(Formats.formatOrderNumber(record.number))} \u00B7 ${PrintFormat.escapeHtml(Formats.fmtDay(record.date))}</p></div></div>" +
            "<div class=\"party\">${partyBlock("Party", sources.party, record.partyName)}${partyBlock("Delivery", sources.party, record.partyName)}</div>" +
            "<div class=\"facts\">$facts</div>" +
            "<h2 class=\"section-title\">Items</h2><table><thead><tr><th>Sr.</th><th>Denier / quality</th><th>Color</th><th>Job worker</th><th class=\"num\">Target kg</th><th class=\"num\">Target cones</th><th>Notes</th><th>Status</th></tr></thead><tbody>$lines</tbody></table>" +
            progressHtml +
            "<div class=\"foot\"><span>Order ${PrintFormat.escapeHtml(Formats.formatOrderNumber(record.number))}</span><span>threads.</span></div>" +
            "</div>"
        return PrintFormat.printDocumentShell("Order ${Formats.formatOrderNumber(record.number)}", CSS, body)
    }

    fun receiveHtml(record: JobWorkReceiveRecordDto, sources: SimpleDocumentSources): String {
        val financialYear = record.financialYear.ifBlank { JobWorkMath.financialYearLabel(record.date) }
        val facts = listOf(
            fact("Receive date", Formats.fmtDay(record.date)),
            fact("Financial year", financialYear),
            fact("Worker challan no", record.workerChallanNo),
            fact("Order", record.orderNo.orEmpty()),
            fact("Delivery address", record.deliveryLocationLabel),
            fact("Linked sends", record.sendLinks.joinToString(", ") { it.sendNo.ifBlank { it.sendId } }),
            fact("Tare items", record.tareItems.joinToString(", ") { "${it.label} ${Formats.fmtKg(it.weightKg)} kg" }),
            fact("Remarks", record.remarks.orEmpty()),
        ).joinToString("")
        val rows = record.rows.mapIndexed { index, row ->
            val weights = JobWorkMath.boxWeights(
                cones = row.cones,
                grossKg = row.grossKg,
                baseTareKg = row.baseTareKg,
                lessKg = row.lessKg,
                tareItems = record.tareItems,
            )
            val reject = if (row.isReject) {
                if (row.rejectNote.isNotBlank()) "Reject: ${row.rejectNote}" else "Reject"
            } else {
                ""
            }
            "<tr><td>${index + 1}</td><td>${PrintFormat.escapeHtml(row.boxNo)}</td><td>${PrintFormat.escapeHtml(row.lotNo)}</td><td>${PrintFormat.escapeHtml(row.denier)}</td><td>${PrintFormat.escapeHtml(row.colorLabel.ifBlank { "Undyed / Raw" })}</td><td class=\"num\">${PrintFormat.escapeHtml(row.bags)}</td><td class=\"num\">${PrintFormat.escapeHtml(row.cones)}</td><td class=\"num\">${PrintFormat.printKg(weights.grossKg)}</td><td class=\"num\">${PrintFormat.printKg(JobWorkMath.parseKg(row.baseTareKg))}</td><td class=\"num\">${PrintFormat.printKg(weights.lessKg)}</td><td class=\"num\">${PrintFormat.printKg(weights.netKg)}</td><td>${PrintFormat.escapeHtml(reject)}</td></tr>"
        }.joinToString("")
        val totals = "<div class=\"totals\"><table><tbody>" +
            "<tr><td>Total rows</td><td class=\"num\">${record.totalRows}</td></tr>" +
            "<tr><td>Good received</td><td class=\"num\">${PrintFormat.printKg(record.totalGoodKg)} kg</td></tr>" +
            "<tr><td>Reject</td><td class=\"num\">${PrintFormat.printKg(record.totalRejectKg)} kg</td></tr>" +
            "<tr><td>Total net</td><td class=\"num\">${PrintFormat.printKg(record.totalNetKg)} kg</td></tr>" +
            "<tr><td>Total gross</td><td class=\"num\">${PrintFormat.printKg(record.totalGrossKg)} kg</td></tr>" +
            "<tr><td>Total tare</td><td class=\"num\">${PrintFormat.printKg(record.totalLessKg)} kg</td></tr>" +
            "<tr><td>Total cones</td><td class=\"num\">${record.totalCones}</td></tr>" +
            "</tbody></table></div>"
        val body = "<div class=\"sheet\">" +
            "<div class=\"head\">${firmBlock(sources)}<div class=\"doc-title\"><h1>Job Work Receive</h1><p>${PrintFormat.escapeHtml(record.receiveNo)} \u00B7 ${PrintFormat.escapeHtml(Formats.fmtDay(record.date))}</p></div></div>" +
            "<div class=\"party\">${partyBlock("Job worker", sources.party, record.jobWorkerName)}${partyBlock("Delivery", sources.party, record.jobWorkerName)}</div>" +
            "<div class=\"facts\">$facts</div>" +
            "<h2 class=\"section-title\">Rows</h2><table><thead><tr><th>Sr.</th><th>Box No.</th><th>Lot No.</th><th>Denier</th><th>Color</th><th class=\"num\">Bags</th><th class=\"num\">Cones</th><th class=\"num\">Gross kg</th><th class=\"num\">Base tare</th><th class=\"num\">Tare kg</th><th class=\"num\">Net kg</th><th>Reject</th></tr></thead><tbody>$rows</tbody></table>" +
            totals +
            "<div class=\"foot\"><span>Job Work Receive ${PrintFormat.escapeHtml(record.receiveNo)}</span><span>threads.</span></div>" +
            "</div>"
        return PrintFormat.printDocumentShell("Job Work Receive ${record.receiveNo}", CSS, body)
    }
}
