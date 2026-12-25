package com.katariasyntex.bizapp.threads.core.print

import java.util.Locale
import kotlin.math.roundToLong

object PrintFormat {
    fun escapeHtml(value: String?): String {
        val text = value ?: ""
        val builder = StringBuilder(text.length)
        for (char in text) {
            when (char) {
                '&' -> builder.append("&amp;")
                '<' -> builder.append("&lt;")
                '>' -> builder.append("&gt;")
                '"' -> builder.append("&quot;")
                '\'' -> builder.append("&#39;")
                else -> builder.append(char)
            }
        }
        return builder.toString()
    }

    fun printKg(value: Double?): String {
        if (value == null || !value.isFinite()) return ""
        val rounded = (value * 1000.0).roundToLong() / 1000.0 + 0.0
        return String.format(Locale.US, "%.3f", rounded)
    }

    private fun dateParts(iso: String): Triple<String, String, String>? {
        val match = Regex("^(\\d{4})-(\\d{2})-(\\d{2})").find(iso) ?: return null
        return Triple(match.groupValues[1], match.groupValues[2], match.groupValues[3])
    }

    fun printShortDate(iso: String): String {
        val parts = dateParts(iso) ?: return iso
        return "${parts.third}-${parts.second}-${parts.first}"
    }

    fun printLongDate(iso: String): String = printShortDate(iso)

    fun financialYearKey(iso: String): String {
        val parts = dateParts(iso) ?: return ""
        val year = parts.first.toIntOrNull() ?: return ""
        val month = parts.second.toIntOrNull() ?: return ""
        val start = if (month >= 4) year else year - 1
        return "$start-${((start + 1) % 100).toString().padStart(2, '0')}"
    }

    fun financialYearLabel(iso: String): String {
        val key = financialYearKey(iso)
        return if (key.isEmpty()) "" else "FY $key"
    }

    fun financialYearDisplay(label: String): String = label.replaceFirst("FY ", "FY\u00A0")

    fun printBoxNo(boxNo: String): String = boxNo.replace(Regex("^BOX-", RegexOption.IGNORE_CASE), "")

    fun packageCount(rows: List<Pair<String, Int?>>): Int {
        val boxes = mutableSetOf<String>()
        var bags = 0
        for ((boxNo, rowBags) in rows) {
            if (boxNo.isNotEmpty()) boxes.add(boxNo) else bags += rowBags ?: 0
        }
        return boxes.size + bags
    }

    fun boxCell(boxNo: String, bags: Int?): String {
        if (boxNo.isNotEmpty()) return boxNo
        if (bags != null && bags > 0) return "$bags ${if (bags == 1) "bag" else "bags"}"
        return ""
    }

    fun joinFilled(parts: List<String?>, separator: String): String =
        parts.map { it?.trim().orEmpty() }.filter { it.isNotEmpty() }.joinToString(separator)

    fun printDocumentShell(title: String, css: String, body: String): String =
        "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"color-scheme\" content=\"light\"><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'\"><title>${escapeHtml(title)}</title><style>*{box-sizing:border-box}html,body{margin:0;padding:0;color:CanvasText;background:Canvas}body{font-family:Arial,Helvetica,sans-serif;font-variant-numeric:tabular-nums;-webkit-text-size-adjust:none;text-size-adjust:none}p,h1,h2,h3{margin:0}$css</style></head><body>$body</body></html>"
}
