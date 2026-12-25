package com.katariasyntex.bizapp.threads.feature.jobwork

import com.katariasyntex.bizapp.threads.core.util.Formats
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Locale

data class JobWorkSort(val key: String, val direction: String, val label: String)

val SEND_SORT_OPTIONS = listOf(
    JobWorkSort("date", "desc", "Date: newest first"),
    JobWorkSort("date", "asc", "Date: oldest first"),
    JobWorkSort("sendNo", "asc", "Challan no: A to Z"),
    JobWorkSort("sendNo", "desc", "Challan no: Z to A"),
    JobWorkSort("jobWorkerName", "asc", "Job worker: A to Z"),
    JobWorkSort("jobWorkerName", "desc", "Job worker: Z to A"),
    JobWorkSort("netKg", "desc", "Net kg: high to low"),
    JobWorkSort("netKg", "asc", "Net kg: low to high"),
)

val RECEIVE_SORT_OPTIONS = listOf(
    JobWorkSort("date", "desc", "Received date: newest first"),
    JobWorkSort("date", "asc", "Received date: oldest first"),
    JobWorkSort("receiveNo", "asc", "Receive no: A to Z"),
    JobWorkSort("receiveNo", "desc", "Receive no: Z to A"),
    JobWorkSort("jobWorkerName", "asc", "Received from: A to Z"),
    JobWorkSort("jobWorkerName", "desc", "Received from: Z to A"),
    JobWorkSort("netKg", "desc", "Net kg received: high to low"),
    JobWorkSort("netKg", "asc", "Net kg received: low to high"),
)

data class JobWorkFilter(
    val period: String = "all",
    val jobWorker: String? = null,
    val pendingOnly: Boolean = false,
)

object JobWorkFilters {
    val PERIOD_OPTIONS = listOf(
        "all" to "Any date",
        "today" to "Today",
        "week" to "Last 7 days",
        "month" to "Last 30 days",
        "this-month" to "This month",
        "custom" to "Custom range",
    )

    data class PeriodBounds(val first: String?, val last: String?)

    private fun dayFormat(): SimpleDateFormat = SimpleDateFormat("yyyy-MM-dd", Locale.US)

    fun periodBounds(period: String, now: Calendar = Calendar.getInstance()): PeriodBounds? {
        if (period == "all") return null
        if (period.startsWith("custom:")) {
            val value = period.removePrefix("custom:")
            val separator = value.indexOf(':')
            if (separator < 0) return PeriodBounds(null, null)
            return PeriodBounds(
                first = value.substring(0, separator).takeIf { it.isNotBlank() },
                last = value.substring(separator + 1).takeIf { it.isNotBlank() },
            )
        }
        val start = (now.clone() as Calendar)
        when (period) {
            "today" -> Unit
            "week" -> start.add(Calendar.DAY_OF_MONTH, -6)
            "month" -> start.add(Calendar.DAY_OF_MONTH, -29)
            "this-month" -> start.set(Calendar.DAY_OF_MONTH, 1)
            else -> return null
        }
        return PeriodBounds(
            first = dayFormat().format(start.time),
            last = dayFormat().format(now.time),
        )
    }

    fun periodActive(period: String): Boolean {
        if (period == "all") return false
        if (!period.startsWith("custom:")) return true
        val bounds = periodBounds(period)
        return bounds != null && (!bounds.first.isNullOrBlank() || !bounds.last.isNullOrBlank())
    }

    fun periodLabel(period: String): String {
        PERIOD_OPTIONS.firstOrNull { it.first == period }?.let { return it.second }
        if (period.startsWith("custom:")) {
            val bounds = periodBounds(period)
            val first = bounds?.first?.takeIf { it.isNotBlank() }?.let { Formats.fmtDay(it) } ?: "Any start"
            val last = bounds?.last?.takeIf { it.isNotBlank() }?.let { Formats.fmtDay(it) } ?: "Any end"
            return "$first to $last"
        }
        return period
    }

    fun customPeriod(first: String, last: String): String = "custom:$first:$last"
}
