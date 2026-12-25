package com.katariasyntex.bizapp.threads.core.print

import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToLong

enum class ChallanCopy(val label: String) {
    Original("Original"),
    Duplicate("Duplicate"),
    Triplicate("Triplicate"),
}

data class PrintFirm(
    val name: String,
    val address: String,
    val mobile: String,
    val gstin: String,
    val pan: String,
    val terms: String,
)

data class PrintParty(
    val name: String,
    val address: String,
    val mobile: String,
    val gstin: String,
)

data class DeliveryChallanRow(
    val boxNo: String,
    val bags: Int?,
    val cheese: Int?,
    val grossKg: Double,
    val lessKg: Double,
    val netKg: Double,
    val denier: String,
    val color: String,
    val lotNo: String,
)

data class DeliveryAt(val address: String)

data class DeliveryChallanView(
    val title: String,
    val number: String,
    val date: String,
    val financialYear: String,
    val firm: PrintFirm,
    val party: PrintParty,
    val deliveryAt: DeliveryAt?,
    val orderNo: String? = null,
    val remarks: String,
    val rows: List<DeliveryChallanRow>,
    val copies: List<ChallanCopy>,
)

data class DeliveryChallanTotals(
    val boxes: Int,
    val cheese: Int,
    val grossKg: Double,
    val lessKg: Double,
    val netKg: Double,
)

object DeliveryChallanHtml {
    private const val ROW_LINE_MM = 2.55
    private const val ROW_PADDING_MM = 0.8

    private fun round3(value: Double): Double = (value * 1000.0).roundToLong() / 1000.0 + 0.0

    fun challanTotals(rows: List<DeliveryChallanRow>): DeliveryChallanTotals {
        var cheese = 0
        var grossKg = 0.0
        var lessKg = 0.0
        var netKg = 0.0
        for (row in rows) {
            cheese += row.cheese ?: 0
            grossKg = round3(grossKg + row.grossKg)
            lessKg = round3(lessKg + row.lessKg)
            netKg = round3(netKg + row.netKg)
        }
        return DeliveryChallanTotals(
            boxes = PrintFormat.packageCount(rows.map { it.boxNo to it.bags }),
            cheese = cheese,
            grossKg = grossKg,
            lessKg = lessKg,
            netKg = netKg,
        )
    }

    private fun wrapText(text: String, perLine: Int): List<String> {
        val wrapped = mutableListOf<String>()
        for (paragraph in text.trim().split(Regex("\\r?\\n"))) {
            var line = ""
            for (word0 in paragraph.split(Regex("\\s+")).filter { it.isNotEmpty() }) {
                var word = word0
                if (line.isNotEmpty() && line.length + word.length + 1 > perLine) {
                    wrapped.add(line)
                    line = ""
                }
                while (word.length > perLine) {
                    wrapped.add(word.substring(0, perLine))
                    word = word.substring(perLine)
                }
                line = if (line.isNotEmpty()) "$line $word" else word
            }
            wrapped.add(line)
        }
        return wrapped
    }

    private fun lines(text: String, perLine: Int): Int = wrapText(text, perLine).size

    private fun rowLines(row: DeliveryChallanRow): Int = maxOf(
        lines(row.denier, 16),
        lines(row.color, 12),
        lines(row.lotNo, 6),
        lines(PrintFormat.boxCell(row.boxNo, row.bags), 6),
    )

    fun challanRowHeightMm(row: DeliveryChallanRow): Double = ROW_PADDING_MM + rowLines(row) * ROW_LINE_MM

    private fun challanExtras(view: DeliveryChallanView): List<Pair<String, String>> =
        listOf("Order No." to (view.orderNo ?: "")).filter { it.second.trim().isNotEmpty() }

    fun challanRowSpaceMm(view: DeliveryChallanView): Double {
        val firm = view.firm
        val party = view.party
        val firmLines =
            (if (firm.address.trim().isNotEmpty()) lines(firm.address, 48) else 0) +
                (if (firm.mobile.trim().isNotEmpty()) 1 else 0)
        val longFirm = firm.name.length > 40
        val nameLines = lines(firm.name, if (longFirm) 29 else 18)
        val mast = 7.4 + (nameLines - 1) * (if (longFirm) 3.8 else 5.6) + firmLines * 2.5
        val partyLines =
            lines(party.name, 30) * 3.3 +
                (if (party.address.trim().isNotEmpty()) lines(party.address, 48) * 2.5 else 0.0) +
                (if (party.mobile.trim().isNotEmpty() || party.gstin.trim().isNotEmpty()) 2.5 else 0.0)
        val partyBlock = max(14.2, 3 + partyLines)
        val deliveryAddress = view.deliveryAt?.address?.trim().orEmpty()
        val deliveryAt = if (deliveryAddress.isNotEmpty()) 2 + lines(deliveryAddress, 58) * 2.5 else 0.0
        val extraLines = challanExtras(view).map { (label, value) ->
            lines(value, max(10, 33 - label.length))
        }
        var extras = if (extraLines.isNotEmpty()) 1.6 else 0.0
        var index = 0
        while (index < extraLines.size) {
            extras += max(3.6, 2.8 * max(extraLines[index], extraLines.getOrElse(index + 1) { 0 }))
            index += 2
        }
        val remarks = min(8, lines(view.remarks.ifEmpty { " " }, 52))
        val bottom = max(18.5, 7 + remarks * 2.6)
        val signature = max(13.4, lines(firm.name, 19) * 3 + 4.0)
        val fixed = 3.4 + signature + 6.6 + 1.2 + 2
        return 140 - mast - partyBlock - deliveryAt - extras - bottom - fixed
    }

    fun paginateChallanRows(rows: List<DeliveryChallanRow>, spaceMm: Double): List<List<DeliveryChallanRow>> {
        val pages = mutableListOf<List<DeliveryChallanRow>>()
        var page = mutableListOf<DeliveryChallanRow>()
        var used = 0.0
        for (row in rows) {
            val need = challanRowHeightMm(row)
            if (page.isNotEmpty() && used + need > spaceMm) {
                pages.add(page)
                page = mutableListOf()
                used = 0.0
            }
            page.add(row)
            used += need
        }
        if (page.isNotEmpty() || pages.isEmpty()) pages.add(page)
        return pages
    }

    private data class Column(val label: String, val width: Double, val className: String? = null)

    private val COLUMNS = listOf(
        Column("Sr.", 4.0),
        Column("Box No.", 8.0),
        Column("Cones", 7.5),
        Column("Gross Wt.", 9.5, "num"),
        Column("Tare Wt.", 8.5, "num"),
        Column("Net Wt.", 9.5, "num"),
        Column("Denier", 24.0, "text"),
        Column("Color", 19.0, "text"),
        Column("Lot No.", 10.0),
    )

    private fun multiline(text: String): String =
        PrintFormat.escapeHtml(text.trim()).replace(Regex("\\s*\\n\\s*"), "<br>")

    private fun partyBlock(view: DeliveryChallanView): String {
        val party = view.party
        val mobile = party.mobile.trim()
        val gstin = party.gstin.trim()
        val contact = PrintFormat.joinFilled(
            listOf(
                if (mobile.isNotEmpty()) "Mobile: $mobile" else "",
                if (gstin.isNotEmpty()) "GSTIN: $gstin" else "",
            ),
            " \u00B7 ",
        )
        val address = if (party.address.isNotEmpty()) {
            "<p class=\"party-address\">${multiline(party.address)}</p>"
        } else {
            ""
        }
        val contactHtml = if (contact.isNotEmpty()) {
            "<p class=\"party-contact\">${PrintFormat.escapeHtml(contact)}</p>"
        } else {
            ""
        }
        return "<div class=\"party\"><span class=\"ms\">M/s,</span><strong class=\"party-name\">${PrintFormat.escapeHtml(party.name)}</strong>$address$contactHtml</div>"
    }

    private fun firmHeading(name: String): String =
        "<h1 class=\"firm${if (name.length > 40) " firm-long" else ""}\">${PrintFormat.escapeHtml(name)}</h1>"

    private fun copyPage(
        view: DeliveryChallanView,
        copy: ChallanCopy,
        pageRows: List<DeliveryChallanRow>,
        firstSr: Int,
        pageIndex: Int,
        pageCount: Int,
        totals: DeliveryChallanTotals,
    ): String {
        val firm = view.firm
        val extras = challanExtras(view)
        val pageTotals = challanTotals(pageRows)
        val terms = if (firm.terms.trim().isNotEmpty()) {
            firm.terms.trim().split(Regex("\\r?\\n")).map { it.trim() }.filter { it.isNotEmpty() }
        } else {
            emptyList()
        }
        val firmGstin = firm.gstin.trim()
        val firmPan = firm.pan.trim()
        val registration = PrintFormat.joinFilled(
            listOf(
                if (firmGstin.isNotEmpty()) "GSTIN : ${PrintFormat.escapeHtml(firmGstin)}" else "",
                if (firmPan.isNotEmpty()) "PAN No. : ${PrintFormat.escapeHtml(firmPan)}" else "",
            ),
            "<br>",
        )
        var left = 0.0
        val guides = COLUMNS.dropLast(1).joinToString("") { column ->
            left += column.width
            "<i style=\"left:${formatNumber(left)}%\"></i>"
        }
        val body = pageRows.mapIndexed { index, row ->
            "<tr><td>${firstSr + index}</td><td>${PrintFormat.escapeHtml(PrintFormat.boxCell(row.boxNo, row.bags))}</td><td>${row.cheese ?: ""}</td><td class=\"num\">${PrintFormat.printKg(row.grossKg)}</td><td class=\"num\">${PrintFormat.printKg(row.lessKg)}</td><td class=\"num\">${PrintFormat.printKg(row.netKg)}</td><td class=\"text\">${PrintFormat.escapeHtml(row.denier)}</td><td class=\"text\">${PrintFormat.escapeHtml(row.color)}</td><td>${PrintFormat.escapeHtml(row.lotNo)}</td></tr>"
        }.joinToString("")
        val totalsRows = listOf(
            Triple("Total Box", totals.boxes.toString(), true),
            Triple("Total Cones", totals.cheese.toString(), true),
            Triple("Total Gross Wt.", PrintFormat.printKg(totals.grossKg), false),
            Triple("Total Tare Wt.", PrintFormat.printKg(totals.lessKg), false),
            Triple("Total Net Wt.", PrintFormat.printKg(totals.netKg), true),
        )
        val pageNote = if (pageCount > 1) {
            " \u00B7 This page: ${pageTotals.boxes} boxes \u00B7 Net ${PrintFormat.printKg(pageTotals.netKg)} kg"
        } else {
            ""
        }
        val firmMobile = firm.mobile.trim()
        val contact = if (firmMobile.isNotEmpty()) "Contact No.: ${PrintFormat.escapeHtml(firmMobile)}" else ""
        val deliveryAddress = view.deliveryAt?.address?.trim().orEmpty()
        val deliveryHeading = if (deliveryAddress.isNotEmpty()) {
            PrintFormat.escapeHtml(deliveryAddress.replace(Regex("\\s*\\n\\s*"), ", "))
        } else {
            ""
        }
        val firmAddressHtml = if (firm.address.isNotEmpty() || contact.isNotEmpty()) {
            "<p class=\"firm-address\">${PrintFormat.joinFilled(listOf(multiline(firm.address), contact), "<br>")}</p>"
        } else {
            ""
        }
        val deliveryHtml = if (deliveryHeading.isNotEmpty()) {
            "<div class=\"delivery-at\"><span>Delivery At:</span> $deliveryHeading</div>"
        } else {
            ""
        }
        val extrasHtml = if (extras.isNotEmpty()) {
            "<dl class=\"extras\">${extras.joinToString("") { (label, value) -> "<div><dt>${PrintFormat.escapeHtml(label)}:</dt><dd>${PrintFormat.escapeHtml(value)}</dd></div>" }}</dl>"
        } else {
            ""
        }
        val colgroup = COLUMNS.joinToString("") { "<col style=\"width:${formatNumber(it.width)}%\">" }
        val head = COLUMNS.joinToString("") { column ->
            val cls = if (column.className != null) " class=\"${column.className}\"" else ""
            "<th scope=\"col\"$cls>${column.label}</th>"
        }
        val totalsHtml = totalsRows.joinToString("") { (label, value, strong) ->
            val cls = if (strong) " class=\"strong\"" else ""
            "<span$cls>$label</span><b$cls>$value</b>"
        }
        val termsHtml = if (terms.isNotEmpty()) {
            "<div class=\"terms\"><b>Terms &amp; Conditions:</b><br>${terms.joinToString("<br>") { PrintFormat.escapeHtml(it) }}</div>"
        } else {
            ""
        }
        val registrationHtml = if (registration.isNotEmpty()) {
            "<p class=\"registration\">$registration</p>"
        } else {
            ""
        }
        return "<section class=\"copy\" data-copy=\"${copy.label}\">\n" +
            "<header class=\"mast\"><div class=\"doc-title\">${PrintFormat.escapeHtml(view.title)}</div><div class=\"copy-mark\">${copy.label.uppercase()}</div>${firmHeading(firm.name)}$firmAddressHtml</header>\n" +
            "<div class=\"frame\">\n" +
            "<div class=\"party-row\">${partyBlock(view)}<div class=\"number\"><span>Challan No.</span><b>${PrintFormat.escapeHtml(view.number)}</b><span>Date</span><b>${PrintFormat.escapeHtml(PrintFormat.printShortDate(view.date))}</b><span class=\"fy\">${PrintFormat.escapeHtml(view.financialYear)}</span></div></div>\n" +
            deliveryHtml + "\n" +
            extrasHtml + "\n" +
            "<div class=\"table-zone\"><div class=\"guides\" aria-hidden=\"true\">$guides</div><table class=\"lines\"><colgroup>$colgroup</colgroup><thead><tr>$head</tr></thead><tbody>$body</tbody></table></div>\n" +
            "<div class=\"bottom\"><div class=\"bottom-left\">$registrationHtml<p class=\"remarks\"><b>Remarks:</b> ${multiline(view.remarks)}</p></div><div class=\"totals\"><p class=\"totals-caption\">${if (pageCount > 1) "Challan totals \u00B7 all pages" else "Challan totals"} \u00B7 kg</p>$totalsHtml</div></div>\n" +
            "<div class=\"signs${if (terms.isNotEmpty()) " has-terms" else ""}\">$termsHtml<div class=\"receiver\">Receiver's Sign.</div><div class=\"authorised\"><strong>For ${PrintFormat.escapeHtml(firm.name)}</strong><span>AUTHORISED SIGNATORY</span></div></div>\n" +
            "</div>\n" +
            "<footer class=\"page-foot\"><span>Challan No. ${PrintFormat.escapeHtml(view.number)} \u00B7 ${copy.label}$pageNote</span><span>Page ${pageIndex + 1} of $pageCount</span></footer>\n" +
            "</section>"
    }

    private fun formatNumber(value: Double): String {
        if (value == value.toLong().toDouble()) return value.toLong().toString()
        return value.toString()
    }

    private const val CSS = "@page{size:A5 landscape;margin:0}\n" +
        ".sheet{width:210mm;height:148mm;display:grid;grid-template-columns:105mm 105mm;overflow:hidden;break-after:page;page-break-after:always}\n" +
        ".sheet:last-child{break-after:auto;page-break-after:auto}\n" +
        ".copy{width:105mm;height:148mm;padding:4.5mm 4.5mm 3.5mm;display:flex;flex-direction:column;font-size:6.5pt;line-height:1.25;overflow:hidden}\n" +
        ".copy+.copy,.copy+.blank{border-left:0.2mm dashed CanvasText}\n" +
        ".mast{position:relative;text-align:center;padding:0 17mm 1.5mm;flex-shrink:0}\n" +
        ".doc-title{position:absolute;left:0;top:0;width:17mm;text-align:left;font:700 6.5pt/1.25 Georgia,\"Times New Roman\",serif}\n" +
        ".copy-mark{position:absolute;right:0;top:0;border:0.3mm solid CanvasText;padding:0.4mm 1mm;font-size:5.5pt;font-weight:700;letter-spacing:0.04em}\n" +
        ".firm{font:700 15pt/1.05 Georgia,\"Times New Roman\",serif;letter-spacing:-0.02em;overflow-wrap:anywhere}\n" +
        ".firm-long{font-size:10pt}\n" +
        ".firm-address{font-size:5.5pt;line-height:1.3;margin-top:0.6mm}\n" +
        ".frame{flex:1;min-height:0;display:flex;flex-direction:column;border:0.3mm solid CanvasText;border-radius:0.8mm}\n" +
        ".party-row{display:grid;grid-template-columns:1fr 30mm;border-bottom:0.25mm solid CanvasText;flex-shrink:0}\n" +
        ".party{padding:1.2mm 1.5mm;min-height:11mm;overflow-wrap:anywhere}\n" +
        ".party .ms{margin-right:1mm}\n" +
        ".party-name{font-size:7.5pt}\n" +
        ".party-address,.party-contact{font-size:6pt;margin-top:0.4mm}\n" +
        ".number{border-left:0.25mm solid CanvasText;padding:1.2mm 1.5mm;display:grid;grid-template-columns:auto 1fr;gap:0.4mm 1.5mm;align-items:baseline;align-content:start}\n" +
        ".number b{font-size:8.5pt;text-align:right;overflow-wrap:anywhere}\n" +
        ".number .fy{grid-column:1/-1;text-align:right;font-weight:700;font-size:6pt}\n" +
        ".delivery-at{padding:0.8mm 1.5mm;border-bottom:0.25mm solid CanvasText;font-size:6pt;overflow-wrap:anywhere;flex-shrink:0}\n" +
        ".extras{display:grid;grid-template-columns:1fr 1fr;margin:0;padding:0.6mm 1.5mm;column-gap:3mm;border-bottom:0.25mm solid CanvasText;font-size:6pt;flex-shrink:0}\n" +
        ".extras div{display:flex;gap:1mm;min-height:3.3mm;align-items:baseline}\n" +
        ".extras dt{white-space:nowrap}\n" +
        ".extras dd{margin:0;flex:1;font-weight:700;border-bottom:0.15mm dotted CanvasText;overflow-wrap:anywhere}\n" +
        ".table-zone{flex:1;min-height:0;position:relative}\n" +
        ".guides{position:absolute;inset:0;pointer-events:none}\n" +
        ".guides i{position:absolute;top:0;bottom:0;border-left:0.2mm solid CanvasText}\n" +
        ".lines{width:100%;border-collapse:collapse;table-layout:fixed;font-size:6pt;line-height:2.55mm;position:relative}\n" +
        ".lines th{font-size:5.5pt;line-height:1.15;font-weight:700;padding:0.6mm 0.3mm;height:6mm;border-bottom:0.4mm solid CanvasText;text-align:center;vertical-align:middle}\n" +
        ".lines td{padding:0.4mm 0.6mm;text-align:center;vertical-align:top;overflow-wrap:anywhere}\n" +
        ".lines .num{text-align:right}\n" +
        ".lines .text{text-align:left}\n" +
        ".bottom{display:grid;grid-template-columns:1fr 38mm;border-top:0.25mm solid CanvasText;flex-shrink:0}\n" +
        ".bottom-left{padding:1mm 1.5mm;display:flex;flex-direction:column;gap:0.8mm;position:relative;min-width:0}\n" +
        ".registration{font-weight:700}\n" +
        ".remarks,.terms{overflow-wrap:anywhere}\n" +
        ".totals{border-left:0.25mm solid CanvasText;padding:0.8mm 1.5mm;display:grid;grid-template-columns:1fr auto;gap:0.2mm 1.5mm;align-content:start}\n" +
        ".totals-caption{grid-column:1/-1;font-size:5.5pt;font-weight:700}\n" +
        ".totals b{text-align:right;font-weight:400}\n" +
        ".totals .strong{font-weight:700}\n" +
        ".signs{display:grid;grid-template-columns:1fr 31mm;gap:1.5mm;border-top:0.25mm solid CanvasText;padding:0.8mm 1.5mm;min-height:12mm;font-size:5.8pt;line-height:1.3;flex-shrink:0}\n" +
        ".signs.has-terms{grid-template-columns:1fr 17mm 31mm}\n" +
        ".receiver{align-self:end;text-align:center}\n" +
        ".authorised{display:flex;flex-direction:column;justify-content:space-between;text-align:right}\n" +
        ".authorised strong{font:700 7pt/1.15 Georgia,\"Times New Roman\",serif;overflow-wrap:anywhere}\n" +
        ".authorised span{font-size:5.5pt}\n" +
        ".page-foot{display:flex;justify-content:space-between;gap:2mm;font-size:5.3pt;padding-top:0.7mm;flex-shrink:0}\n" +
        ".blank{width:105mm;height:148mm}\n" +
        ".appendix-title{font-size:10pt;margin:3mm 0}\n" +
        ".appendix-text{font-size:8pt;line-height:3.5mm;white-space:pre-wrap;overflow-wrap:anywhere}\n" +
        ".appendix .page-foot{margin-top:auto}"

    private data class AdditionalDetails(val compact: DeliveryChallanView, val pages: List<String>)

    private fun additionalDetails(view: DeliveryChallanView): AdditionalDetails {
        val notes = mutableListOf<String>()
        val continuation = "See continuation pages."
        fun take(label: String, text: String, width: Int, maxLines: Int): String {
            if (lines(text, width) <= maxLines) return text
            notes.add(label)
            notes.addAll(wrapText(text, 46))
            notes.add("")
            return continuation
        }
        val deliveryAt = view.deliveryAt
        val deliveryAddress = deliveryAt?.address?.trim().orEmpty()
        val compact = view.copy(
            firm = view.firm.copy(
                address = take("Firm address", view.firm.address, 48, 5),
                terms = if (view.firm.terms.trim().isNotEmpty()) {
                    take("Terms & Conditions", view.firm.terms, 30, 4)
                } else {
                    ""
                },
            ),
            party = view.party.copy(
                address = take("Party address", view.party.address, 45, 5),
            ),
            deliveryAt = if (deliveryAt != null && deliveryAddress.isNotEmpty()) {
                DeliveryAt(take("Delivery address", deliveryAt.address, 58, 5))
            } else {
                null
            },
            remarks = take("Remarks", view.remarks, 40, 6),
        )
        val pages = mutableListOf<String>()
        var start = 0
        while (start < notes.size) {
            val end = min(start + 29, notes.size)
            pages.add(notes.subList(start, end).joinToString("\n").trimEnd())
            start += 29
        }
        return AdditionalDetails(compact, pages)
    }

    private fun detailsPage(
        view: DeliveryChallanView,
        copy: ChallanCopy,
        details: String,
        pageNumber: Int,
        pageCount: Int,
    ): String = "<section class=\"copy appendix\" data-copy=\"${copy.label}\">\n" +
        "<header class=\"mast\"><p class=\"doc-title\">${PrintFormat.escapeHtml(view.title)}</p><div class=\"copy-mark\">${copy.label.uppercase()}</div>${firmHeading(view.firm.name)}</header>\n" +
        "<p>Challan No. <b>${PrintFormat.escapeHtml(view.number)}</b> \u00B7 ${PrintFormat.escapeHtml(view.financialYear)} \u00B7 ${PrintFormat.escapeHtml(PrintFormat.printShortDate(view.date))}</p>\n" +
        "<p>M/s, ${PrintFormat.escapeHtml(view.party.name)}</p>\n" +
        "<h2 class=\"appendix-title\">Challan continuation</h2>\n" +
        "<p class=\"appendix-text\">${PrintFormat.escapeHtml(details)}</p>\n" +
        "<footer class=\"page-foot\"><span>Challan No. ${PrintFormat.escapeHtml(view.number)} \u00B7 ${copy.label}</span><span>Page $pageNumber of $pageCount</span></footer>\n" +
        "</section>"

    fun deliveryChallanHtml(view: DeliveryChallanView): String {
        val rows = view.rows
        val totals = challanTotals(rows)
        val details = additionalDetails(view)
        val compact = details.compact
        val pages = paginateChallanRows(rows, challanRowSpaceMm(compact))
        val pageCount = pages.size + details.pages.size
        val paired = view.copies.filter { it != ChallanCopy.Triplicate }
        val extra = view.copies.contains(ChallanCopy.Triplicate)
        var firstSr = 1
        val sheets = mutableListOf<String>()
        fun appendSheets(render: (ChallanCopy) -> String) {
            val pairedHtml = paired.joinToString("") { render(it) }
            val blank = if (paired.size < 2) "<div class=\"blank\"></div>" else ""
            sheets.add("<div class=\"sheet\">$pairedHtml$blank</div>")
            if (extra) {
                sheets.add("<div class=\"sheet\">${render(ChallanCopy.Triplicate)}<div class=\"blank\"></div></div>")
            }
        }
        pages.forEachIndexed { index, pageRows ->
            appendSheets { copy ->
                copyPage(compact, copy, pageRows, firstSr, index, pageCount, totals)
            }
            firstSr += pageRows.size
        }
        details.pages.forEachIndexed { index, detailsText ->
            appendSheets { copy ->
                detailsPage(view, copy, detailsText, pages.size + index + 1, pageCount)
            }
        }
        return PrintFormat.printDocumentShell("Challan ${view.number}", CSS, sheets.joinToString(""))
    }
}
