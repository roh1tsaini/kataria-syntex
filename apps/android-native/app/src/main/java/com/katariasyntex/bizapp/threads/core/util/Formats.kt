package com.katariasyntex.bizapp.threads.core.util

import com.katariasyntex.bizapp.threads.core.network.OrderRecordDto
import java.text.DecimalFormat
import java.text.DecimalFormatSymbols
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import java.util.TimeZone

object Formats {
    private val dateOnlyPattern = Regex("^\\d{4}-\\d{2}-\\d{2}$")
    private val kgFormat = DecimalFormat("0.###", DecimalFormatSymbols(Locale.US))
    private val intFormat = DecimalFormat("0", DecimalFormatSymbols(Locale.US))

    fun parseDate(value: String?): Date? {
        if (value.isNullOrBlank()) return null
        val trimmed = value.trim()
        return runCatching {
            if (dateOnlyPattern.matches(trimmed)) {
                SimpleDateFormat("yyyy-MM-dd", Locale.US).apply {
                    isLenient = false
                }.parse(trimmed)
            } else {
                val normalized = if (trimmed.endsWith("Z")) trimmed else trimmed
                val patterns = listOf(
                    "yyyy-MM-dd'T'HH:mm:ss.SSSXXX",
                    "yyyy-MM-dd'T'HH:mm:ssXXX",
                    "yyyy-MM-dd'T'HH:mm:ss.SSS'Z'",
                    "yyyy-MM-dd'T'HH:mm:ss'Z'",
                )
                var parsed: Date? = null
                for (pattern in patterns) {
                    val format = SimpleDateFormat(pattern, Locale.US)
                    if (pattern.endsWith("'Z'")) format.timeZone = TimeZone.getTimeZone("UTC")
                    parsed = runCatching { format.parse(normalized) }.getOrNull()
                    if (parsed != null) break
                }
                parsed
            }
        }.getOrNull()
    }

    fun fmtDay(value: String?): String {
        val date = parseDate(value) ?: return value ?: ""
        return SimpleDateFormat("dd/MM/yyyy", Locale.US).format(date)
    }

    fun fmtDateTime(value: String?): String {
        val date = parseDate(value) ?: return value ?: "Unknown"
        val day = SimpleDateFormat("dd/MM/yyyy", Locale.US).format(date)
        val time = SimpleDateFormat("h:mm a", Locale.US).format(date).replace(Regex("\\s+"), " ").lowercase(Locale.US)
        return "$day, $time"
    }

    fun fmtRelative(value: String?, now: Long = System.currentTimeMillis(), freshLabel: String = "Active now"): String {
        val date = parseDate(value) ?: return "Unknown"
        val mins = ((now - date.time) / 60_000L).coerceAtLeast(0L)
        if (mins < 1) return freshLabel
        if (mins < 60) return "$mins min ago"
        val hrs = mins / 60
        if (hrs < 24) return "$hrs hr ago"
        if (hrs < 48) return "Yesterday"
        return fmtDay(value)
    }

    fun fmtKg(kg: Double): String {
        if (kg.isNaN() || kg.isInfinite()) return kg.toString()
        val raw = synchronized(kgFormat) { kgFormat.format(kg) }
        return groupIndian(raw)
    }

    fun fmtInt(value: Int): String {
        val raw = synchronized(intFormat) { intFormat.format(value) }
        return groupIndian(raw)
    }

    fun fmtCount(count: Int, one: String, many: String): String =
        "${fmtInt(count)}\u00A0${if (count == 1) one else many}"

    private fun groupIndian(raw: String): String {
        val negative = raw.startsWith("-")
        val body = if (negative) raw.substring(1) else raw
        val dot = body.indexOf('.')
        val intPart = if (dot >= 0) body.substring(0, dot) else body
        val fraction = if (dot >= 0) body.substring(dot) else ""
        val grouped = if (intPart.length <= 3) {
            intPart
        } else {
            val lastThree = intPart.takeLast(3)
            val rest = intPart.dropLast(3)
            val head = rest.reversed().chunked(2).map { it.reversed() }.reversed().joinToString(",")
            "$head,$lastThree"
        }
        return (if (negative) "-" else "") + grouped + fraction
    }

    fun formatOrderNumber(number: Int): String = "ORD-$number"

    fun orderStatusLabel(status: String): String = when (status) {
        "open" -> "Open"
        "in_progress" -> "In progress"
        "completed" -> "Completed"
        "cancelled" -> "Cancelled"
        else -> status.replaceFirstChar { it.uppercase() }
    }

    fun orderLineSummary(order: OrderRecordDto): String {
        val line = order.lines.firstOrNull() ?: return "No items"
        val facts = buildList {
            add(line.denier)
            add(line.colorName?.takeIf { it.isNotBlank() } ?: "Undyed")
            line.targetKg?.let { add("Target about ${fmtKg(it)}\u00A0kg") }
            line.targetCones?.let { add("Target ${it}\u00A0cones") }
        }.joinToString("\u00A0· ")
        return if (order.lines.size > 1) "${order.lines.size}\u00A0items\u00A0· $facts" else facts
    }

    fun orderPendingKg(order: OrderRecordDto): Double {
        val progress = order.progress
        val orderedKg = progress?.orderedKg ?: order.lines.sumOf { it.targetKg ?: 0.0 }
        val dispatchedKg = progress?.dispatchedKg ?: 0.0
        return roundKg((orderedKg - dispatchedKg).coerceAtLeast(0.0))
    }

    fun challanTypeLabel(type: String): String = when (type) {
        "delivery" -> "Delivery challan"
        "custom" -> "Custom challan"
        else -> type.replaceFirstChar { it.uppercase() }
    }

    fun devicePlatformLabel(platform: String?): String = when (platform) {
        "web" -> "Web browser"
        "android" -> "Android app"
        "desktop" -> "Desktop app"
        else -> "App"
    }

    fun roundKg(value: Double): Double = Math.round(value * 1000.0) / 1000.0 + 0.0

    fun formatKgInput(value: Double?): String {
        if (value == null || !value.isFinite()) return ""
        val fixed = String.format(Locale.US, "%.3f", roundKg(value))
        return fixed.replace(Regex("\\.?0+$"), "").ifEmpty { "0" }
    }

    fun parseKg(text: String?): Double {
        if (text.isNullOrBlank()) return 0.0
        val value = text.trim().toDoubleOrNull() ?: return 0.0
        return if (value.isFinite()) roundKg(value) else 0.0
    }

    fun hasAtMostThreeDecimals(value: Double): Boolean = value == roundKg(value)

    fun isTooPreciseWeight(text: String): Boolean {
        val raw = text.trim()
        if (raw.isEmpty()) return false
        if (Regex("^[+-]?(\\d+\\.?\\d*|\\.\\d+)[eE][+-]?\\d+$").matches(raw)) return true
        val match = Regex("^[+-]?(\\d*)(?:\\.(\\d*))?$").find(raw) ?: return false
        val fraction = (match.groupValues.getOrNull(2) ?: "").trimEnd('0')
        return fraction.length > 3
    }

    fun todayIso(): String {
        val calendar = Calendar.getInstance()
        val format = SimpleDateFormat("yyyy-MM-dd", Locale.US)
        return format.format(calendar.time)
    }

    fun isoDayToUtcMillis(iso: String?): Long? {
        if (iso.isNullOrBlank() || !dateOnlyPattern.matches(iso.trim())) return null
        val parts = iso.trim().split("-")
        val calendar = Calendar.getInstance(TimeZone.getTimeZone("UTC"), Locale.US)
        calendar.clear()
        calendar.set(parts[0].toInt(), parts[1].toInt() - 1, parts[2].toInt(), 0, 0, 0)
        return calendar.timeInMillis
    }

    fun utcMillisToIsoDay(millis: Long): String {
        val format = SimpleDateFormat("yyyy-MM-dd", Locale.US)
        format.timeZone = TimeZone.getTimeZone("UTC")
        return format.format(Date(millis))
    }
}
