package com.katariasyntex.bizapp.threads.feature.jobwork

import com.katariasyntex.bizapp.threads.core.network.TareItemSnapshotDto
import com.katariasyntex.bizapp.threads.core.util.Formats
import com.katariasyntex.bizapp.threads.core.util.JobWorkMath
import java.util.UUID

data class SendRowDraft(
    val key: String = UUID.randomUUID().toString(),
    val boxNo: String = "",
    val lotNo: String = "",
    val denier: String = "",
    val colorId: String? = null,
    val colorLabel: String = "",
    val bags: String = "",
    val cones: String = "",
    val grossKg: String = "",
    val lessKg: String = "",
)

data class ReceiveRowDraft(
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
    val isReject: Boolean = false,
    val rejectNote: String = "",
)

data class SendRowMetrics(
    val bags: Int,
    val cones: Int,
    val grossKg: Double?,
    val lessKg: Double,
    val netKg: Double?,
    val negativeNet: Boolean,
)

data class ReceiveRowMetrics(
    val cones: Int,
    val grossKg: Double?,
    val lessKg: Double,
    val netKg: Double?,
    val negativeNet: Boolean,
    val breakdown: JobWorkMath.TareBreakdown,
)

object JobWorkRules {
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

    fun sendRowMetrics(row: SendRowDraft): SendRowMetrics {
        val rawBags = JobWorkMath.parseNumberField(row.bags)
        val bags = if (rawBags != null && !rawBags.isNaN() && rawBags == Math.floor(rawBags) && rawBags >= 0) rawBags.toInt() else 0
        val rawCones = JobWorkMath.parseNumberField(row.cones)
        val cones = if (rawCones != null && !rawCones.isNaN() && rawCones == Math.floor(rawCones) && rawCones >= 0) rawCones.toInt() else 0
        val gross = typedKg(row.grossKg)
        val less = typedKg(row.lessKg)
        val weights = JobWorkMath.directRowWeights(
            gross?.let { JobWorkMath.formatKgInput(it) } ?: "",
            less?.let { JobWorkMath.formatKgInput(it) } ?: "",
        )
        val grossKg = if (gross == null) null else weights.grossKg
        val netKg = if (grossKg == null) null else weights.netKg
        return SendRowMetrics(
            bags = bags,
            cones = cones,
            grossKg = grossKg,
            lessKg = weights.lessKg,
            netKg = netKg,
            negativeNet = grossKg != null && netKg != null && netKg < 0,
        )
    }

    fun validateSendRow(row: SendRowDraft): Map<String, String> {
        val issues = mutableMapOf<String, String>()
        val metrics = sendRowMetrics(row)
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
        if (Formats.isTooPreciseWeight(row.lessKg)) {
            issues["lessKg"] = JobWorkMath.WEIGHT_PRECISION_ERROR
        } else {
            val rawLess = JobWorkMath.parseNumberField(row.lessKg)
            if (rawLess != null && (rawLess.isNaN() || rawLess < 0)) {
                issues["lessKg"] = "Enter zero or a valid tare weight."
            }
        }
        if (metrics.netKg != null && metrics.netKg <= 0) {
            issues["netKg"] = "Net weight must be above zero."
        }
        return issues
    }

    fun receiveRowMetrics(row: ReceiveRowDraft, tareItems: List<TareItemSnapshotDto>): ReceiveRowMetrics {
        val grossKg = typedKg(row.grossKg)
        val rawCones = JobWorkMath.parseNumberField(row.cones)
        val cones = if (rawCones != null && !rawCones.isNaN() && rawCones == Math.floor(rawCones) && rawCones >= 0) rawCones.toInt() else 0
        val breakdown = JobWorkMath.tareBreakdown(
            cones = row.cones,
            grossKg = row.grossKg,
            baseTareKg = row.baseTareKg,
            lessKg = row.lessKg,
            tareItems = tareItems,
        )
        val netKg = if (grossKg == null) null else breakdown.netKg
        return ReceiveRowMetrics(
            cones = cones,
            grossKg = grossKg,
            lessKg = breakdown.lessKg,
            netKg = netKg,
            negativeNet = grossKg != null && netKg != null && netKg < 0,
            breakdown = breakdown,
        )
    }

    fun tareInputValue(row: ReceiveRowDraft, breakdown: JobWorkMath.TareBreakdown): String {
        if (row.lessKg != null) return row.lessKg
        return if (breakdown.mode == "formula" && breakdown.formulaLessKg > 0) {
            JobWorkMath.formatKgInput(breakdown.formulaLessKg)
        } else {
            ""
        }
    }

    fun validateReceiveRow(row: ReceiveRowDraft, tareItems: List<TareItemSnapshotDto>): Map<String, String> {
        val issues = mutableMapOf<String, String>()
        if (row.denier.trim().isEmpty()) {
            issues["denier"] = "Choose a denier or quality."
        }
        val weights = receiveRowMetrics(row, tareItems)
        if (Formats.isTooPreciseWeight(row.grossKg)) {
            issues["grossKg"] = JobWorkMath.WEIGHT_PRECISION_ERROR
        } else if (weights.grossKg == null || weights.grossKg <= 0) {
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
        if (weights.grossKg != null && weights.netKg != null && weights.netKg <= 0) {
            issues["netKg"] = "Net weight must be above zero."
        }
        val cones = row.cones.trim()
        if (cones.isNotEmpty()) {
            val value = JobWorkMath.parseNumberField(cones)
            if (value == null || value.isNaN() || value != Math.floor(value) || value < 0) {
                issues["cones"] = "Enter a whole number of cones."
            }
        }
        val bags = row.bags.trim()
        if (bags.isNotEmpty()) {
            val value = JobWorkMath.parseNumberField(bags)
            if (value == null || value.isNaN() || value != Math.floor(value) || value < 0) {
                issues["bags"] = "Enter a whole number of bags."
            }
        }
        return issues
    }
}
