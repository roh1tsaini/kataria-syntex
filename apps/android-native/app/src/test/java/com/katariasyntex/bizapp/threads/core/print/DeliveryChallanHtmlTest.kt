package com.katariasyntex.bizapp.threads.core.print

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class DeliveryChallanHtmlTest {
    private fun row(
        boxNo: String = "BOX-1",
        bags: Int? = 2,
        cheese: Int? = 10,
        grossKg: Double = 10.5,
        lessKg: Double = 0.5,
        netKg: Double = 10.0,
        denier: String = "150/48",
        color: String = "Maroon",
        lotNo: String = "L-1",
    ) = DeliveryChallanRow(
        boxNo = boxNo,
        bags = bags,
        cheese = cheese,
        grossKg = grossKg,
        lessKg = lessKg,
        netKg = netKg,
        denier = denier,
        color = color,
        lotNo = lotNo,
    )

    private fun view(
        rows: List<DeliveryChallanRow> = listOf(row()),
        copies: List<ChallanCopy> = listOf(ChallanCopy.Original, ChallanCopy.Duplicate),
        partyName: String = "Shah Textiles",
        remarks: String = "Deliver by evening.",
        orderNo: String? = "ORD-2",
        terms: String = "Goods once sold are not returnable.",
    ) = DeliveryChallanView(
        title = "Delivery Challan",
        number = "DC1-2",
        date = "2026-12-25",
        financialYear = "FY 2026-27",
        firm = PrintFirm(
            name = "Kataria Syntex",
            address = "Plot 4, Sachin GIDC, Surat",
            mobile = "+919876543210",
            gstin = "24ABCDE1234F1Z5",
            pan = "ABCDE1234F",
            terms = terms,
        ),
        party = PrintParty(
            name = partyName,
            address = "Shah Textiles, Surat",
            mobile = "+919876543220",
            gstin = "24ABCDE1234F1Z5",
        ),
        deliveryAt = DeliveryAt("Plot 12, GIDC"),
        orderNo = orderNo,
        remarks = remarks,
        rows = rows,
        copies = copies,
    )

    @Test
    fun challanTotalsSumsRowsAndCountsPackages() {
        val totals = DeliveryChallanHtml.challanTotals(
            listOf(
                row(boxNo = "BOX-1", bags = 2, cheese = 10, grossKg = 10.5, lessKg = 0.5, netKg = 10.0),
                row(boxNo = "BOX-2", bags = 1, cheese = 5, grossKg = 5.25, lessKg = 0.25, netKg = 5.0),
            ),
        )
        assertEquals(2, totals.boxes)
        assertEquals(15, totals.cheese)
        assertEquals(15.75, totals.grossKg, 0.0)
        assertEquals(0.75, totals.lessKg, 0.0)
        assertEquals(15.0, totals.netKg, 0.0)
    }

    @Test
    fun paginateChallanRowsSplitsByAvailableSpace() {
        val rows = listOf(row(), row(), row())
        val pages = DeliveryChallanHtml.paginateChallanRows(rows, 10.0)
        assertEquals(2, pages.size)
        assertEquals(2, pages[0].size)
        assertEquals(1, pages[1].size)
        val empty = DeliveryChallanHtml.paginateChallanRows(emptyList(), 10.0)
        assertEquals(1, empty.size)
        assertTrue(empty[0].isEmpty())
    }

    @Test
    fun deliveryChallanHtmlRendersBothCopiesAndTotals() {
        val html = DeliveryChallanHtml.deliveryChallanHtml(view())
        assertTrue(html.contains("Delivery Challan"))
        assertTrue(html.contains("DC1-2"))
        assertTrue(html.contains("Shah Textiles"))
        assertTrue(html.contains("Plot 12, GIDC"))
        assertTrue(html.contains("ORD-2"))
        assertTrue(html.contains("ORIGINAL"))
        assertTrue(html.contains("DUPLICATE"))
        assertTrue(!html.contains("TRIPLICATE"))
        assertTrue(html.contains("Total Net Wt."))
        assertTrue(html.contains("10.000"))
        assertTrue(html.contains("Goods once sold are not returnable."))
        assertTrue(html.contains("Page 1 of 1"))
        assertTrue(html.contains("data-copy=\"Original\""))
        assertTrue(html.contains("data-copy=\"Duplicate\""))
    }

    @Test
    fun deliveryChallanHtmlAddsTriplicateCopy() {
        val html = DeliveryChallanHtml.deliveryChallanHtml(
            view(copies = listOf(ChallanCopy.Original, ChallanCopy.Duplicate, ChallanCopy.Triplicate)),
        )
        assertTrue(html.contains("TRIPLICATE"))
        assertTrue(html.contains("data-copy=\"Triplicate\""))
    }

    @Test
    fun deliveryChallanHtmlEscapesPartyNameAndRemarks() {
        val html = DeliveryChallanHtml.deliveryChallanHtml(
            view(partyName = "Shah & Sons <Unit 2>", remarks = "Use <b>care</b> & call"),
        )
        assertTrue(html.contains("Shah &amp; Sons &lt;Unit 2&gt;"))
        assertTrue(html.contains("Use &lt;b&gt;care&lt;/b&gt; &amp; call"))
        assertTrue(!html.contains("<b>care</b>"))
    }

    @Test
    fun deliveryChallanHtmlPaginatesManyRows() {
        val rows = (1..80).map { index -> row(boxNo = "BOX-$index", lotNo = "L-$index") }
        val html = DeliveryChallanHtml.deliveryChallanHtml(view(rows = rows))
        assertTrue(html.contains("Page 1 of"))
        assertTrue(html.contains("Page 2 of"))
        assertTrue(html.contains("Challan totals \u00B7 all pages"))
        assertTrue(html.contains("This page:"))
    }

    @Test
    fun deliveryChallanHtmlAddsContinuationPagesForLongRemarks() {
        val longRemarks = (1..30).joinToString("\n") { "Line $it of a long delivery note that needs a continuation page." }
        val html = DeliveryChallanHtml.deliveryChallanHtml(view(remarks = longRemarks))
        assertTrue(html.contains("See continuation pages."))
        assertTrue(html.contains("Challan continuation"))
        assertTrue(html.contains("Remarks"))
    }
}
