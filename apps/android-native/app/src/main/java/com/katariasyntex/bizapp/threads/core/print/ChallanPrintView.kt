package com.katariasyntex.bizapp.threads.core.print

import com.katariasyntex.bizapp.threads.core.network.ChallanRecordDto
import com.katariasyntex.bizapp.threads.core.network.ChallanRowDto
import com.katariasyntex.bizapp.threads.core.network.JobWorkSendRecordDto
import com.katariasyntex.bizapp.threads.core.network.JobWorkSendRowDto
import com.katariasyntex.bizapp.threads.core.network.MasterRecordDto
import com.katariasyntex.bizapp.threads.core.network.PartyLocationDto
import com.katariasyntex.bizapp.threads.core.network.TareItemSnapshotDto
import com.katariasyntex.bizapp.threads.core.util.JobWorkMath

data class ChallanPrintSources(
    val company: MasterRecordDto?,
    val companyName: String,
    val party: MasterRecordDto?,
    val colors: Map<String, MasterRecordDto>,
    val seriesTerms: String? = null,
)

data class JobWorkSendPrintSources(
    val company: MasterRecordDto?,
    val companyName: String,
    val jobWorker: MasterRecordDto?,
    val colors: Map<String, MasterRecordDto>,
    val seriesTerms: String? = null,
)

object ChallanPrintView {
    fun firmFromMaster(company: MasterRecordDto?, fallbackName: String): PrintFirm {
        val record = company?.takeIf { it.kind == "company" }
        return PrintFirm(
            name = record?.name?.takeIf { it.isNotBlank() } ?: fallbackName,
            address = record?.address.orEmpty(),
            mobile = record?.phones?.joinToString(", ").orEmpty(),
            gstin = record?.gstin.orEmpty(),
            pan = record?.pan.orEmpty(),
            terms = "",
        )
    }

    fun partyFromMaster(party: MasterRecordDto?, savedName: String): PrintParty {
        val record = party?.takeIf { it.kind == "party" }
        return PrintParty(
            name = savedName.ifBlank { record?.name.orEmpty() },
            address = record?.address.orEmpty(),
            mobile = record?.mobile.orEmpty(),
            gstin = record?.gstin.orEmpty(),
        )
    }

    fun shadeText(colorId: String?, label: String, colors: Map<String, MasterRecordDto>): String {
        val saved = label.trim()
        val color = colorId?.let { colors[it] }
        if (color == null) return saved
        return saved.ifEmpty { color.name }
    }

    fun colorMap(records: List<MasterRecordDto>?): Map<String, MasterRecordDto> =
        records.orEmpty().filter { it.kind == "color" }.associateBy { it.id }

    fun savedPartyMaster(
        id: String,
        name: String,
        deliveryLocationId: String? = null,
        deliveryLocationLabel: String = "",
    ): MasterRecordDto = MasterRecordDto(
        id = id,
        kind = "party",
        name = name,
        locations = if (!deliveryLocationId.isNullOrBlank() && deliveryLocationLabel.isNotBlank()) {
            listOf(PartyLocationDto(id = deliveryLocationId, address = deliveryLocationLabel))
        } else {
            emptyList()
        },
    )

    private fun parseCount(value: String): Int? {
        val trimmed = value.trim()
        if (trimmed.isEmpty()) return null
        return trimmed.toIntOrNull()
    }

    private fun challanViewRows(
        rows: List<ChallanRowDto>,
        colors: Map<String, MasterRecordDto>,
        tareItems: List<TareItemSnapshotDto> = emptyList(),
    ): List<DeliveryChallanRow> = rows.map { row ->
        val weights = JobWorkMath.boxWeights(
            cones = row.cones,
            grossKg = row.grossKg,
            baseTareKg = row.baseTareKg,
            lessKg = row.lessKg,
            tareItems = tareItems,
        )
        DeliveryChallanRow(
            boxNo = if (row.boxNo.isNotEmpty()) PrintFormat.printBoxNo(row.boxNo) else "",
            bags = parseCount(row.bags),
            cheese = parseCount(row.cones),
            grossKg = weights.grossKg,
            lessKg = weights.lessKg,
            netKg = weights.netKg,
            denier = row.denier,
            color = shadeText(row.colorId, row.colorLabel, colors),
            lotNo = row.lotNo,
        )
    }

    private fun jobWorkRows(
        rows: List<JobWorkSendRowDto>,
        colors: Map<String, MasterRecordDto>,
    ): List<DeliveryChallanRow> = rows.map { row ->
        val weights = JobWorkMath.boxWeights(
            cones = row.cones,
            grossKg = row.grossKg,
            baseTareKg = "",
            lessKg = row.lessKg,
            tareItems = emptyList(),
        )
        DeliveryChallanRow(
            boxNo = if (row.boxNo.isNotEmpty()) PrintFormat.printBoxNo(row.boxNo) else "",
            bags = parseCount(row.bags),
            cheese = parseCount(row.cones),
            grossKg = weights.grossKg,
            lessKg = weights.lessKg,
            netKg = weights.netKg,
            denier = row.denier,
            color = shadeText(row.colorId, row.colorLabel, colors),
            lotNo = row.lotNo,
        )
    }

    fun challanTitle(record: ChallanRecordDto): String = when (record.challanType) {
        "delivery" -> "Delivery Challan"
        "custom" -> record.customHeading?.takeIf { it.isNotBlank() } ?: "Challan"
        else -> "Challan"
    }

    private fun resolveDeliveryAt(
        deliveryLocationId: String?,
        deliveryLocationLabel: String,
        party: MasterRecordDto?,
    ): DeliveryAt? {
        val location = if (!deliveryLocationId.isNullOrBlank()) {
            party?.locations?.firstOrNull { it.id == deliveryLocationId }
        } else {
            null
        }
        if (location != null) return DeliveryAt(location.address)
        if (deliveryLocationLabel.isNotBlank()) return DeliveryAt(deliveryLocationLabel)
        return null
    }

    fun deliveryChallanView(
        record: ChallanRecordDto,
        sources: ChallanPrintSources,
        triplicate: Boolean = false,
    ): DeliveryChallanView {
        val party = sources.party?.takeIf { it.kind == "party" }
        val copies = if (triplicate) {
            listOf(ChallanCopy.Original, ChallanCopy.Duplicate, ChallanCopy.Triplicate)
        } else {
            listOf(ChallanCopy.Original, ChallanCopy.Duplicate)
        }
        val firm = firmFromMaster(sources.company, sources.companyName).copy(
            terms = sources.seriesTerms?.trim().orEmpty(),
        )
        return DeliveryChallanView(
            title = challanTitle(record),
            number = record.challanNo,
            date = record.date,
            financialYear = record.financialYear.ifBlank { PrintFormat.financialYearLabel(record.date) },
            firm = firm,
            party = partyFromMaster(party, record.partyName),
            deliveryAt = resolveDeliveryAt(record.deliveryLocationId, record.deliveryLocationLabel, party),
            orderNo = record.orderNo,
            remarks = record.remarks.orEmpty(),
            rows = challanViewRows(record.rows, sources.colors, record.tareItems),
            copies = copies,
        )
    }

    fun jobWorkSendView(
        record: JobWorkSendRecordDto,
        sources: JobWorkSendPrintSources,
        triplicate: Boolean = false,
    ): DeliveryChallanView {
        val jobWorker = sources.jobWorker?.takeIf { it.kind == "party" }
        val copies = if (triplicate) {
            listOf(ChallanCopy.Original, ChallanCopy.Duplicate, ChallanCopy.Triplicate)
        } else {
            listOf(ChallanCopy.Original, ChallanCopy.Duplicate)
        }
        val firm = firmFromMaster(sources.company, sources.companyName).copy(
            terms = sources.seriesTerms?.trim().orEmpty(),
        )
        return DeliveryChallanView(
            title = "Job Work Challan",
            number = record.sendNo,
            date = record.date,
            financialYear = record.financialYear.ifBlank { PrintFormat.financialYearLabel(record.date) },
            firm = firm,
            party = partyFromMaster(jobWorker, record.jobWorkerName),
            deliveryAt = resolveDeliveryAt(record.deliveryLocationId, record.deliveryLocationLabel, jobWorker),
            orderNo = record.orderNo,
            remarks = record.remarks.orEmpty(),
            rows = jobWorkRows(record.rows, sources.colors),
            copies = copies,
        )
    }
}
