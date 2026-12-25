package com.katariasyntex.bizapp.threads.core.print

import com.katariasyntex.bizapp.threads.core.data.MastersRepository
import com.katariasyntex.bizapp.threads.core.data.SeriesRepository
import com.katariasyntex.bizapp.threads.core.network.ApiResult
import com.katariasyntex.bizapp.threads.core.network.ChallanRecordDto
import com.katariasyntex.bizapp.threads.core.network.JobWorkReceiveRecordDto
import com.katariasyntex.bizapp.threads.core.network.JobWorkSendRecordDto
import com.katariasyntex.bizapp.threads.core.network.MasterRecordDto
import com.katariasyntex.bizapp.threads.core.network.OrderRecordDto
import javax.inject.Inject
import javax.inject.Singleton

enum class PrintPaper {
    A5_LANDSCAPE,
    A4_PORTRAIT,
}

data class PrintDocument(
    val html: String,
    val title: String,
    val paper: PrintPaper,
    val fileName: String,
)

@Singleton
class PrintService @Inject constructor(
    private val mastersRepository: MastersRepository,
    private val seriesRepository: SeriesRepository,
) {
    private suspend fun loadMasters(kind: String): List<MasterRecordDto> {
        return when (val result = mastersRepository.fetchMasters(kind)) {
            is ApiResult.Success -> result.data
            is ApiResult.Failure -> mastersRepository.cachedMasters(kind).orEmpty()
        }
    }

    private suspend fun seriesTerms(companyId: String, seriesCode: String, date: String): String {
        val settings = when (val result = seriesRepository.fetchSettings(companyId, date)) {
            is ApiResult.Success -> result.data
            is ApiResult.Failure -> seriesRepository.cachedSettings(companyId).orEmpty()
        }
        return settings.firstOrNull { it.series == seriesCode }?.terms.orEmpty()
    }

    private fun safeFile(value: String): String =
        value.trim().replace(Regex("[^A-Za-z0-9._-]+"), "-").trim('-').ifEmpty { "document" }

    suspend fun challanDocument(record: ChallanRecordDto, triplicate: Boolean = false): PrintDocument {
        val companies = loadMasters("company")
        val parties = loadMasters("party")
        val colors = loadMasters("color")
        val terms = seriesTerms(record.companyId, record.seriesCode, record.date)
        val company = companies.firstOrNull { it.id == record.companyId }
        val party = parties.firstOrNull { it.id == record.partyId }
            ?: ChallanPrintView.savedPartyMaster(
                id = record.partyId,
                name = record.partyName,
                deliveryLocationId = record.deliveryLocationId,
                deliveryLocationLabel = record.deliveryLocationLabel,
            )
        val view = ChallanPrintView.deliveryChallanView(
            record = record,
            sources = ChallanPrintSources(
                company = company,
                companyName = company?.name.orEmpty(),
                party = party,
                colors = ChallanPrintView.colorMap(colors),
                seriesTerms = terms.ifBlank { null },
            ),
            triplicate = triplicate,
        )
        val html = DeliveryChallanHtml.deliveryChallanHtml(view)
        val title = "Challan ${record.challanNo}"
        return PrintDocument(
            html = html,
            title = title,
            paper = PrintPaper.A5_LANDSCAPE,
            fileName = "Challan-${safeFile(record.challanNo)}.pdf",
        )
    }

    suspend fun jobWorkSendDocument(record: JobWorkSendRecordDto): PrintDocument {
        val companies = loadMasters("company")
        val parties = loadMasters("party")
        val colors = loadMasters("color")
        val terms = seriesTerms(record.companyId, "JW1", record.date)
        val company = companies.firstOrNull { it.id == record.companyId }
        val jobWorker = parties.firstOrNull { it.id == record.jobWorkerId }
            ?: ChallanPrintView.savedPartyMaster(
                id = record.jobWorkerId,
                name = record.jobWorkerName,
                deliveryLocationId = record.deliveryLocationId,
                deliveryLocationLabel = record.deliveryLocationLabel,
            )
        val view = ChallanPrintView.jobWorkSendView(
            record = record,
            sources = JobWorkSendPrintSources(
                company = company,
                companyName = company?.name.orEmpty(),
                jobWorker = jobWorker,
                colors = ChallanPrintView.colorMap(colors),
                seriesTerms = terms.ifBlank { null },
            ),
        )
        val html = DeliveryChallanHtml.deliveryChallanHtml(view)
        val title = "Job Work Challan ${record.sendNo}"
        return PrintDocument(
            html = html,
            title = title,
            paper = PrintPaper.A5_LANDSCAPE,
            fileName = "Job-Work-Challan-${safeFile(record.sendNo)}.pdf",
        )
    }

    suspend fun orderDocument(record: OrderRecordDto): PrintDocument {
        val companies = loadMasters("company")
        val parties = loadMasters("party")
        val company = companies.firstOrNull { it.id == record.companyId }
        val party = parties.firstOrNull { it.id == record.partyId }
            ?: ChallanPrintView.savedPartyMaster(record.partyId, record.partyName)
        val html = SimpleDocumentsHtml.orderHtml(
            record = record,
            sources = SimpleDocumentSources(
                company = company,
                companyName = company?.name.orEmpty(),
                party = party,
                savedPartyName = record.partyName,
            ),
        )
        val title = "Order ${record.number}"
        return PrintDocument(
            html = html,
            title = title,
            paper = PrintPaper.A4_PORTRAIT,
            fileName = "Order-ORD-${record.number}.pdf",
        )
    }

    suspend fun receiveDocument(record: JobWorkReceiveRecordDto): PrintDocument {
        val companies = loadMasters("company")
        val parties = loadMasters("party")
        val company = companies.firstOrNull { it.id == record.companyId }
        val jobWorker = parties.firstOrNull { it.id == record.jobWorkerId }
            ?: ChallanPrintView.savedPartyMaster(
                id = record.jobWorkerId,
                name = record.jobWorkerName,
                deliveryLocationId = record.deliveryLocationId,
                deliveryLocationLabel = record.deliveryLocationLabel,
            )
        val html = SimpleDocumentsHtml.receiveHtml(
            record = record,
            sources = SimpleDocumentSources(
                company = company,
                companyName = company?.name.orEmpty(),
                party = jobWorker,
                savedPartyName = record.jobWorkerName,
            ),
        )
        val title = "Job Work Receive ${record.receiveNo}"
        return PrintDocument(
            html = html,
            title = title,
            paper = PrintPaper.A4_PORTRAIT,
            fileName = "Job-Work-Receive-${safeFile(record.receiveNo)}.pdf",
        )
    }
}
