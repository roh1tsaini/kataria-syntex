package com.katariasyntex.bizapp.threads.core.util

import com.katariasyntex.bizapp.threads.core.network.JobWorkReceiveRecordDto
import com.katariasyntex.bizapp.threads.core.network.JobWorkSendRecordDto
import com.katariasyntex.bizapp.threads.core.network.TareItemSnapshotDto
import java.util.Locale
import kotlin.math.roundToLong

object JobWorkMath {
    const val WEIGHT_PRECISION_ERROR = "Enter up to 3 decimal places (kg)."
    const val NONE_LOCATION = "__none__"

    fun roundKg3(value: Double): Double {
        if (!value.isFinite()) return 0.0
        return (value * 1000.0).roundToLong() / 1000.0 + 0.0
    }

    fun parseNumberField(text: String): Double? {
        val trimmed = text.trim()
        if (trimmed.isEmpty()) return null
        val parsed = trimmed.toDoubleOrNull() ?: return Double.NaN
        return if (parsed.isFinite()) parsed else Double.NaN
    }

    fun parseKg(value: String?): Double {
        if (value.isNullOrBlank()) return 0.0
        val kg = value.trim().toDoubleOrNull() ?: return 0.0
        return if (kg.isFinite()) roundKg3(kg) else 0.0
    }

    fun formatKgInput(value: Double?): String {
        if (value == null || !value.isFinite()) return ""
        val fixed = String.format(Locale.US, "%.3f", roundKg3(value))
        return fixed.replace(Regex("\\.?0+$"), "").ifEmpty { "0" }
    }

    fun foldSearch(value: String): String = value.lowercase(Locale.ROOT)

    fun financialYearKey(iso: String): String {
        val match = Regex("^(\\d{4})-(\\d{2})").find(iso) ?: return ""
        val year = match.groupValues[1].toInt()
        val month = match.groupValues[2].toInt()
        val start = if (month >= 4) year else year - 1
        return "$start-${((start + 1) % 100).toString().padStart(2, '0')}"
    }

    fun financialYearLabel(iso: String): String {
        val key = financialYearKey(iso)
        return if (key.isEmpty()) "" else "FY $key"
    }

    fun financialYearDisplay(label: String): String = label.replaceFirst("FY ", "FY\u00A0")

    fun formatOperationNumber(prefix: String, sequence: Int, suffix: String = ""): String {
        val head = prefix.trim()
        val separator = if (head.isNotEmpty() && !head.endsWith("-") && !head.endsWith("/")) "-" else ""
        return "$head$separator$sequence${suffix.trim()}"
    }

    fun tareItemFormulaKg(item: TareItemSnapshotDto, cones: Double): Double {
        if (item.appliesTo == "row") return roundKg3(item.weightKg)
        val safeCones = if (cones.isFinite() && cones > 0) cones else 0.0
        return roundKg3(safeCones * item.weightKg)
    }

    data class TareBreakdownItem(
        val id: String,
        val label: String,
        val weightKg: Double,
        val appliesTo: String,
        val totalKg: Double,
    )

    data class TareBreakdown(
        val mode: String,
        val cones: Double,
        val items: List<TareBreakdownItem>,
        val baseTareKg: Double,
        val formulaLessKg: Double,
        val lessKg: Double,
        val netKg: Double,
    )

    fun tareBreakdown(
        cones: String,
        grossKg: String,
        baseTareKg: String?,
        lessKg: String?,
        tareItems: List<TareItemSnapshotDto>,
    ): TareBreakdown {
        val gross = parseKg(grossKg)
        val coneCount = cones.trim().toDoubleOrNull()?.takeIf { it.isFinite() && it > 0 } ?: 0.0
        val items = tareItems.map { item ->
            TareBreakdownItem(
                id = item.id,
                label = item.label,
                weightKg = item.weightKg,
                appliesTo = item.appliesTo,
                totalKg = tareItemFormulaKg(item, coneCount),
            )
        }
        val base = roundKg3(parseKg(baseTareKg))
        val formula = roundKg3(items.sumOf { it.totalKg } + base)
        if (lessKg != null) {
            val less = parseKg(lessKg)
            return TareBreakdown(
                mode = "direct",
                cones = coneCount,
                items = items,
                baseTareKg = base,
                formulaLessKg = formula,
                lessKg = less,
                netKg = roundKg3(gross - less),
            )
        }
        return TareBreakdown(
            mode = if (formula > 0) "formula" else "zero",
            cones = coneCount,
            items = items,
            baseTareKg = base,
            formulaLessKg = formula,
            lessKg = formula,
            netKg = roundKg3(gross - formula),
        )
    }

    data class RowWeights(
        val grossKg: Double,
        val lessKg: Double,
        val cones: Double,
        val netKg: Double,
    )

    fun boxWeights(
        cones: String,
        grossKg: String,
        baseTareKg: String?,
        lessKg: String?,
        tareItems: List<TareItemSnapshotDto>,
    ): RowWeights {
        val breakdown = tareBreakdown(cones, grossKg, baseTareKg, lessKg, tareItems)
        return RowWeights(
            grossKg = parseKg(grossKg),
            lessKg = breakdown.lessKg,
            cones = breakdown.cones,
            netKg = breakdown.netKg,
        )
    }

    fun directRowWeights(grossKg: String?, lessKg: String?): RowWeights {
        val gross = parseKg(grossKg)
        val less = parseKg(lessKg)
        return RowWeights(gross, less, 0.0, roundKg3(gross - less))
    }

    fun jobWorkSendPendingKg(record: JobWorkSendRecordDto): Double = roundKg3(
        maxOf(
            0.0,
            record.totalNetKg - ((record.receivedGoodKg ?: 0.0) + (record.receivedRejectKg ?: 0.0)),
        ),
    )

    data class SendStatus(val label: String, val tone: String)

    fun sendStatus(record: JobWorkSendRecordDto): SendStatus {
        if (record.closedManually) return SendStatus("Closed", "secondary")
        return when (record.pendingStatus) {
            "completed" -> SendStatus("Received", "success")
            "partial" -> SendStatus("Partial", "warning")
            else -> SendStatus("Pending", "info")
        }
    }

    fun jobWorkSendPendingWarning(pendingKg: Double, closing: Boolean): String =
        "${Formats.fmtKg(pendingKg)} kg is still pending. You can still ${if (closing) "close" else "reopen"} this Job Work Challan."

    fun isBlankSendRow(
        boxNo: String,
        lotNo: String,
        denier: String,
        colorId: String?,
        bags: String,
        cones: String,
        grossKg: String,
        lessKg: String,
    ): Boolean = !(
        boxNo.trim().isNotEmpty() ||
            lotNo.trim().isNotEmpty() ||
            denier.trim().isNotEmpty() ||
            colorId != null ||
            bags.trim().isNotEmpty() ||
            cones.trim().isNotEmpty() ||
            grossKg.trim().isNotEmpty() ||
            lessKg.trim().isNotEmpty()
        )

    fun isBlankReceiveRow(
        boxNo: String,
        lotNo: String,
        denier: String,
        colorId: String?,
        bags: String,
        cones: String,
        grossKg: String,
        baseTareKg: String,
        lessKg: String?,
        isReject: Boolean,
        rejectNote: String,
    ): Boolean = !(
        boxNo.trim().isNotEmpty() ||
            lotNo.trim().isNotEmpty() ||
            denier.trim().isNotEmpty() ||
            colorId != null ||
            bags.trim().isNotEmpty() ||
            cones.trim().isNotEmpty() ||
            grossKg.trim().isNotEmpty() ||
            baseTareKg.trim().isNotEmpty() ||
            !lessKg.isNullOrBlank() ||
            isReject ||
            rejectNote.trim().isNotEmpty()
        )

    fun receiveLinkedPendingKg(records: List<JobWorkSendRecordDto>): Double = roundKg3(
        records.sumOf { record ->
            maxOf(
                0.0,
                record.totalNetKg - ((record.receivedGoodKg ?: 0.0) + (record.receivedRejectKg ?: 0.0)),
            )
        },
    )

    fun receiveSavedCreditKg(
        initial: JobWorkReceiveRecordDto?,
        linkedRecords: List<JobWorkSendRecordDto>,
    ): Double {
        if (initial == null) return 0.0
        val savedSendIds = initial.sendLinks.map { it.sendId }.toSet()
        val kept = linkedRecords.sumOf { record ->
            if (record.id in savedSendIds) {
                (record.receivedGoodKg ?: 0.0) + (record.receivedRejectKg ?: 0.0)
            } else {
                0.0
            }
        }
        return roundKg3(minOf(initial.totalNetKg, kept))
    }

    fun sequenceFromNextNumber(nextNumber: String, prefix: String, suffix: String, series: String): Int {
        var middle = nextNumber.trim()
        val head = prefix.ifBlank { series }.trim()
        if (head.isNotEmpty()) {
            val separator = if (head.endsWith("-") || head.endsWith("/")) "" else "-"
            val leading = "$head$separator"
            if (middle.startsWith(leading)) middle = middle.removePrefix(leading)
        }
        val tail = suffix.trim()
        if (tail.isNotEmpty() && middle.endsWith(tail)) middle = middle.removeSuffix(tail)
        val sequence = middle.toIntOrNull()
        return if (sequence != null && sequence > 0) sequence else 1
    }
}
