package com.katariasyntex.bizapp.threads.core.print

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class PrintFormatTest {
    @Test
    fun escapeHtmlEscapesSpecialCharacters() {
        assertEquals("Shah &amp; Sons &lt;Unit 2&gt; &quot;A&quot; &#39;B&#39;", PrintFormat.escapeHtml("Shah & Sons <Unit 2> \"A\" 'B'"))
        assertEquals("", PrintFormat.escapeHtml(null))
        assertEquals("Plain text", PrintFormat.escapeHtml("Plain text"))
    }

    @Test
    fun printKgRoundsToThreeDecimals() {
        assertEquals("10.500", PrintFormat.printKg(10.5))
        assertEquals("0.000", PrintFormat.printKg(0.0))
        assertEquals("1.235", PrintFormat.printKg(1.2346))
        assertEquals("-0.500", PrintFormat.printKg(-0.5))
        assertEquals("", PrintFormat.printKg(null))
        assertEquals("", PrintFormat.printKg(Double.NaN))
        assertEquals("", PrintFormat.printKg(Double.POSITIVE_INFINITY))
    }

    @Test
    fun printShortDateFormatsIsoDates() {
        assertEquals("25-12-2026", PrintFormat.printShortDate("2026-12-25"))
        assertEquals("01-04-2026", PrintFormat.printShortDate("2026-04-01T10:00:00.000Z"))
        assertEquals("not-a-date", PrintFormat.printShortDate("not-a-date"))
    }

    @Test
    fun financialYearHelpersUseAprilStart() {
        assertEquals("2026-27", PrintFormat.financialYearKey("2026-04-01"))
        assertEquals("2025-26", PrintFormat.financialYearKey("2026-03-31"))
        assertEquals("FY 2026-27", PrintFormat.financialYearLabel("2026-12-25"))
        assertEquals("FY\u00A02026-27", PrintFormat.financialYearDisplay("FY 2026-27"))
        assertEquals("", PrintFormat.financialYearLabel("bad"))
    }

    @Test
    fun boxAndPackageHelpers() {
        assertEquals("12", PrintFormat.printBoxNo("BOX-12"))
        assertEquals("12", PrintFormat.printBoxNo("box-12"))
        assertEquals("B-1", PrintFormat.printBoxNo("B-1"))
        assertEquals(2, PrintFormat.packageCount(listOf("BOX-1" to 2, "BOX-1" to 2, "BOX-2" to 1)))
        assertEquals(5, PrintFormat.packageCount(listOf("" to 2, "" to 2, "BOX-1" to 1)))
        assertEquals("BOX-1", PrintFormat.boxCell("BOX-1", 2))
        assertEquals("1 bag", PrintFormat.boxCell("", 1))
        assertEquals("2 bags", PrintFormat.boxCell("", 2))
        assertEquals("", PrintFormat.boxCell("", 0))
        assertEquals("", PrintFormat.boxCell("", null))
    }

    @Test
    fun joinFilledDropsBlankParts() {
        assertEquals("GSTIN : 24ABC<br>PAN No. : ABCDE", PrintFormat.joinFilled(listOf("GSTIN : 24ABC", " ", null, "PAN No. : ABCDE"), "<br>"))
        assertEquals("", PrintFormat.joinFilled(listOf("", "  "), ", "))
    }

    @Test
    fun printDocumentShellEscapesTitleAndIncludesCss() {
        val html = PrintFormat.printDocumentShell("Challan <1>", ".x{color:red}", "<p>Body</p>")
        assertTrue(html.startsWith("<!doctype html>"))
        assertTrue(html.contains("<title>Challan &lt;1&gt;</title>"))
        assertTrue(html.contains(".x{color:red}"))
        assertTrue(html.contains("<body><p>Body</p></body>"))
    }
}
