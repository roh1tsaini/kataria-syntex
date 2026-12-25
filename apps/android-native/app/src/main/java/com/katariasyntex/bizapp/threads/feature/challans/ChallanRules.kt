package com.katariasyntex.bizapp.threads.feature.challans

import com.katariasyntex.bizapp.threads.core.network.ChallanDraftDto
import com.katariasyntex.bizapp.threads.core.network.ChallanRecordDto
import com.katariasyntex.bizapp.threads.core.network.TareItemSnapshotDto
import com.katariasyntex.bizapp.threads.core.util.Formats
import com.katariasyntex.bizapp.threads.core.util.JobWorkMath
import java.util.UUID

data class ChallanSort(val key: String, val direction: String, val label: String)

val CHALLAN_SORT_OPTIONS = listOf(
    ChallanSort("date", "desc", "Date: newest first"),
    ChallanSort("date", "asc", "Date: oldest first"),
    ChallanSort("challanNo", "asc", "Challan no: A to Z"),
    ChallanSort("challanNo", "desc", "Challan no: Z to A"),
    ChallanSort("partyName", "asc", "Party: A to Z"),
    ChallanSort("partyName", "desc", "Party: Z to A"),
    ChallanSort("netKg", "desc", "Net kg: high to low"),
    ChallanSort("netKg", "asc", "Net kg: low to high"),
)

data class ChallanFilter(
    val period: String = "all",
    val challanType: String? = null,
)

data class ChallanTypeItem(val value: String, val label: String, val series: String)

val CHALLAN_TYPE_ITEMS = listOf(
    ChallanTypeItem("delivery", "Delivery challan (DC1)", "DC1"),
    ChallanTypeItem("custom", "Custom challan", "CH1"),
)

data class ChallanRowDraft(
    val key: String = UUID.randomUUID().toString(),
    val boxNo: String = "",
    val lotNo: String = "",
    val denier: String = "",
    val colorId: String? = null,
    val colorLabel: String = "",
    val bags: String = "",
    val cones: String = "",
    val grossKg: String = "",
    val baseTareKg: String = "",
    val lessKg: String? = null,
)

data class ChallanRowMetrics(
    val bags: Int,
    val cones: Int,
    val grossKg: Double?,
    val lessKg: Double,
    val netKg: Double?,
    val negativeNet: Boolean,
    val breakdown: JobWorkMath.TareBreakdown,
)

object ChallanRules {
    const val LEGACY_RETURN_SERIES = "RT1"
    const val NONE_LOCATION = JobWorkMath.NONE_LOCATION
    val SERIES_PATTERN = Regex("^[A-Za-z0-9/-]{1,16}$")
    val RESERVED_SERIES_CODES: Set<String> = setOf("DC1", "JW1", "JWR", "RT1")

    fun typedKg(text: String): Double? {
        if (Formats.isTooPreciseWeight(text)) return null
        val value = JobWorkMath.parseNumberField(text) ?: return null
        if (value.isNaN()) return null
        return JobWorkMath.roundKg3(value)
    }

    fun parseWholeCount(text: String): Int? {
        val trimmed = text.trim()
        if (trimmed.isEmpty()) return null
        val value = JobWorkMath.parseNumberField(trimmed) ?: return -1
        if (value.isNaN() || !value.isFinite()) return -1
        if (value != Math.floor(value) || value < 0) return -1
        return value.toInt()
    }

    fun rowMetrics(row: ChallanRowDraft, tareItems: List<TareItemSnapshotDto>): ChallanRowMetrics {
        val rawBags = JobWorkMath.parseNumberField(row.bags)
        val bags = if (rawBags != null && !rawBags.isNaN() && rawBags == Math.floor(rawBags) && rawBags >= 0) rawBags.toInt() else 0
        val rawCones = JobWorkMath.parseNumberField(row.cones)
        val cones = if (rawCones != null && !rawCones.isNaN() && rawCones == Math.floor(rawCones) && rawCones >= 0) rawCones.toInt() else 0
        val grossKg = typedKg(row.grossKg)
        val lessKg: String? = if (row.lessKg != null) {
            if (row.lessKg.trim().isEmpty()) {
                ""
            } else {
                val typed = typedKg(row.lessKg)
                if (typed == null) "" else JobWorkMath.formatKgInput(typed)
            }
        } else {
            null
        }
        val breakdown = JobWorkMath.tareBreakdown(
            cones = row.cones,
            grossKg = grossKg?.let { JobWorkMath.formatKgInput(it) } ?: "0",
            baseTareKg = row.baseTareKg,
            lessKg = lessKg,
            tareItems = tareItems,
        )
        val netKg = if (grossKg != null) breakdown.netKg else null
        return ChallanRowMetrics(
            bags = bags,
            cones = cones,
            grossKg = grossKg,
            lessKg = breakdown.lessKg,
            netKg = netKg,
            negativeNet = netKg != null && netKg < 0,
            breakdown = breakdown,
        )
    }

    fun tareInputValue(row: ChallanRowDraft, breakdown: JobWorkMath.TareBreakdown): String {
        if (row.lessKg != null) return row.lessKg
        return if (breakdown.mode == "formula" && breakdown.formulaLessKg > 0) {
            JobWorkMath.formatKgInput(breakdown.formulaLessKg)
        } else {
            ""
        }
    }

    fun validateRow(row: ChallanRowDraft, tareItems: List<TareItemSnapshotDto>): Map<String, String> {
        val issues = mutableMapOf<String, String>()
        val metrics = rowMetrics(row, tareItems)
        if (row.lotNo.trim().isEmpty() && row.boxNo.trim().isEmpty()) {
            issues["lotNo"] = "Enter a lot number or box number."
        }
        if (row.denier.trim().isEmpty()) {
            issues["denier"] = "Choose a denier or quality."
        }
        val rawBags = JobWorkMath.parseNumberField(row.bags)
        if (rawBags != null && (rawBags.isNaN() || rawBags != Math.floor(rawBags) || rawBags < 0)) {
            issues["bags"] = "Enter a whole number of bags."
        }
        val rawCones = JobWorkMath.parseNumberField(row.cones)
        if (rawCones != null && (rawCones.isNaN() || rawCones != Math.floor(rawCones) || rawCones < 0)) {
            issues["cones"] = "Enter a whole number of cones."
        }
        if (Formats.isTooPreciseWeight(row.grossKg)) {
            issues["grossKg"] = JobWorkMath.WEIGHT_PRECISION_ERROR
        } else if (metrics.grossKg == null || metrics.grossKg <= 0) {
            issues["grossKg"] = "Enter a gross weight of at least 0.001 kg."
        }
        if (Formats.isTooPreciseWeight(row.baseTareKg)) {
            issues["baseTareKg"] = JobWorkMath.WEIGHT_PRECISION_ERROR
        } else {
            val rawBase = JobWorkMath.parseNumberField(row.baseTareKg)
            if (rawBase != null && (rawBase.isNaN() || rawBase < 0)) {
                issues["baseTareKg"] = "Enter zero or a valid base tare weight."
            }
        }
        if (row.lessKg != null) {
            if (Formats.isTooPreciseWeight(row.lessKg)) {
                issues["lessKg"] = JobWorkMath.WEIGHT_PRECISION_ERROR
            } else {
                val rawLess = JobWorkMath.parseNumberField(row.lessKg)
                if (rawLess != null && (rawLess.isNaN() || rawLess < 0)) {
                    issues["lessKg"] = "Enter zero or a valid tare weight."
                }
            }
        }
        if (metrics.netKg != null && metrics.netKg <= 0) {
            issues["netKg"] = "Net weight must be above zero."
        }
        return issues
    }

    fun isBlankRow(row: ChallanRowDraft): Boolean = !(
        row.boxNo.trim().isNotEmpty() ||
            row.lotNo.trim().isNotEmpty() ||
            row.denier.trim().isNotEmpty() ||
            row.colorId != null ||
            row.bags.trim().isNotEmpty() ||
            row.cones.trim().isNotEmpty() ||
            row.grossKg.trim().isNotEmpty() ||
            row.baseTareKg.trim().isNotEmpty() ||
            !row.lessKg.isNullOrBlank()
        )

    fun challanTypeTitle(record: ChallanRecordDto): String {
        if (record.challanType == "custom" && !record.customHeading.isNullOrBlank()) {
            return "${record.customHeading} (CH1)"
        }
        return when (record.challanType) {
            "delivery" -> "Delivery challan (DC1)"
            "custom" -> "Custom challan"
            else -> "Challan"
        }
    }

    fun draftTitle(draft: ChallanDraftDto): String {
        if (draft.challanType == "job_work_send") return draft.jobWorkerName.ifBlank { "Job Work Challan draft" }
        if (draft.challanType == "custom") return draft.customHeading.ifBlank { draft.partyName }.ifBlank { "Custom challan draft" }
        return draft.partyName.ifBlank { "Delivery challan draft" }
    }

    fun draftTypeLabel(draft: ChallanDraftDto): String = when (draft.challanType) {
        "job_work_send" -> "Job Work Challan"
        "custom" -> "Custom challan"
        else -> "Delivery challan"
    }

    fun seriesCodeFor(challanType: String, pickedSeries: String?, customSeries: String): String =
        pickedSeries ?: if (challanType == "custom") {
            customSeries.trim().uppercase().ifEmpty { "CH1" }
        } else {
            "DC1"
        }
}
