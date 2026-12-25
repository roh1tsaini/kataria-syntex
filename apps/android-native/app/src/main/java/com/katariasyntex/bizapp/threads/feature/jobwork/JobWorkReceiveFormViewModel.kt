package com.katariasyntex.bizapp.threads.feature.jobwork

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.katariasyntex.bizapp.threads.core.data.JobWorkQuery
import com.katariasyntex.bizapp.threads.core.data.JobWorkRepository
import com.katariasyntex.bizapp.threads.core.data.JobWorkReceiveFieldsInput
import com.katariasyntex.bizapp.threads.core.data.MastersRepository
import com.katariasyntex.bizapp.threads.core.data.OperationBodies
import com.katariasyntex.bizapp.threads.core.data.OrdersRepository
import com.katariasyntex.bizapp.threads.core.data.ReceiveRowInput
import com.katariasyntex.bizapp.threads.core.data.SendLinkInput
import com.katariasyntex.bizapp.threads.core.network.ApiResult
import com.katariasyntex.bizapp.threads.feature.orders.OrderFormRules
import com.katariasyntex.bizapp.threads.core.network.JobWorkReceiveRecordDto
import com.katariasyntex.bizapp.threads.core.network.JobWorkSendRecordDto
import com.katariasyntex.bizapp.threads.core.network.MasterRecordDto
import com.katariasyntex.bizapp.threads.core.network.OperationCursorDto
import com.katariasyntex.bizapp.threads.core.network.OrderCursorDto
import com.katariasyntex.bizapp.threads.core.network.OrderOptionDto
import com.katariasyntex.bizapp.threads.core.network.TareItemSnapshotDto
import com.katariasyntex.bizapp.threads.core.util.Formats
import com.katariasyntex.bizapp.threads.core.util.JobWorkMath
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

data class JobWorkReceiveFormUiState(
    val loading: Boolean = false,
    val loadError: String? = null,
    val saving: Boolean = false,
    val saved: Boolean = false,
    val receiveId: String? = null,
    val receiveNo: String = "",
    val revision: Int = 1,
    val date: String = Formats.todayIso(),
    val jobWorkerId: String? = null,
    val deliveryLocationId: String = JobWorkMath.NONE_LOCATION,
    val workerChallanNo: String = "",
    val orderId: String? = null,
    val orderNo: String = "",
    val sendLinks: List<SendLinkInput> = emptyList(),
    val closeLinkedSends: Boolean = false,
    val tareItems: List<TareItemSnapshotDto> = emptyList(),
    val remarks: String = "",
    val reason: String = "",
    val rows: List<ReceiveRowDraft> = emptyList(),
    val parties: List<MasterRecordDto> = emptyList(),
    val colors: List<MasterRecordDto> = emptyList(),
    val qualities: List<MasterRecordDto> = emptyList(),
    val tareOptions: List<TareItemSnapshotDto> = emptyList(),
    val orderOptions: List<OrderOptionDto> = emptyList(),
    val orderOptionsNext: OrderCursorDto? = null,
    val orderOptionsLoading: Boolean = false,
    val pendingSends: List<JobWorkSendRecordDto> = emptyList(),
    val pendingSendsNext: OperationCursorDto? = null,
    val pendingSendsLoading: Boolean = false,
    val pendingSendsError: String? = null,
    val linkedRecords: List<JobWorkSendRecordDto> = emptyList(),
    val linkedRecordsLoading: Boolean = false,
    val linkedRecordsError: Boolean = false,
    val savedWorkerId: String? = null,
    val savedWorkerName: String? = null,
    val savedLocationId: String? = null,
    val savedLocationLabel: String? = null,
    val savedReceiveTotalNetKg: Double? = null,
    val savedSendIds: List<String> = emptyList(),
    val initialSendId: String? = null,
    val headerErrors: Map<String, String> = emptyMap(),
    val rowErrors: Map<String, Map<String, String>> = emptyMap(),
    val rowsError: String? = null,
    val error: String? = null,
    val baseline: String = "",
    val dirty: Boolean = false,
    val pendingCloseConfirm: Double? = null,
) {
    val isNew: Boolean get() = receiveId == null
}

@HiltViewModel
class JobWorkReceiveFormViewModel @Inject constructor(
    private val jobWorkRepository: JobWorkRepository,
    private val mastersRepository: MastersRepository,
    private val ordersRepository: OrdersRepository,
) : ViewModel() {
    private val _state = MutableStateFlow(JobWorkReceiveFormUiState())
    val state: StateFlow<JobWorkReceiveFormUiState> = _state.asStateFlow()
    private var loadedKey: String? = null
    private var companyId: String? = null
    private var orderSearchJob: Job? = null
    private var appliedInitialSend = false

    fun load(receiveId: String?, initialSendId: String?, companyId: String?, startWithRow: Boolean) {
        val key = "${receiveId ?: "new"}:$companyId:$initialSendId"
        if (loadedKey == key) return
        loadedKey = key
        this.companyId = companyId
        appliedInitialSend = false
        _state.value = JobWorkReceiveFormUiState(
            loading = receiveId != null,
            receiveId = receiveId,
            initialSendId = initialSendId,
            sendLinks = if (receiveId == null && initialSendId != null) {
                listOf(SendLinkInput(sendId = initialSendId, sendNo = ""))
            } else {
                emptyList()
            },
            rows = if (receiveId == null && startWithRow) listOf(ReceiveRowDraft()) else emptyList(),
        )
        if (companyId == null) {
            _state.update { it.copy(loading = false, loadError = "Choose a company first.") }
            return
        }
        viewModelScope.launch {
            loadMasters()
            loadOrderOptions(companyId, reset = true)
            if (receiveId != null) {
                val cached = jobWorkRepository.cachedReceiveDetail(receiveId)
                if (cached != null) applyRecord(cached.record)
                when (val result = jobWorkRepository.fetchReceiveDetail(receiveId, companyId)) {
                    is ApiResult.Success -> {
                        applyRecord(result.data.record)
                        _state.update { it.copy(loading = false, loadError = null) }
                    }
                    is ApiResult.Failure -> {
                        if (cached == null) {
                            _state.update { it.copy(loading = false, loadError = result.message) }
                        } else {
                            _state.update { it.copy(loading = false) }
                        }
                    }
                }
            } else {
                _state.update { it.copy(loading = false) }
                setBaseline()
            }
            val current = _state.value
            if (current.jobWorkerId != null) loadPendingSends(companyId, current.jobWorkerId)
            if (current.sendLinks.isNotEmpty()) refreshLinkedRecords()
        }
    }

    private suspend fun loadMasters() {
        mastersRepository.cachedMasters("party")?.let { parties -> _state.update { it.copy(parties = parties) } }
        mastersRepository.cachedMasters("color")?.let { colors -> _state.update { it.copy(colors = colors) } }
        mastersRepository.cachedQualities()?.let { qualities -> _state.update { it.copy(qualities = qualities) } }
        mastersRepository.cachedMasters("tare_item")?.let { tares -> _state.update { it.copy(tareOptions = tares.toTareOptions()) } }
        viewModelScope.launch {
            when (val result = mastersRepository.fetchMasters("party")) {
                is ApiResult.Success -> _state.update { it.copy(parties = result.data) }
                is ApiResult.Failure -> Unit
            }
        }
        viewModelScope.launch {
            when (val result = mastersRepository.fetchMasters("color")) {
                is ApiResult.Success -> _state.update { it.copy(colors = result.data) }
                is ApiResult.Failure -> Unit
            }
        }
        viewModelScope.launch {
            when (val result = mastersRepository.fetchQualities()) {
                is ApiResult.Success -> _state.update { it.copy(qualities = result.data) }
                is ApiResult.Failure -> Unit
            }
        }
        viewModelScope.launch {
            when (val result = mastersRepository.fetchMasters("tare_item")) {
                is ApiResult.Success -> _state.update { it.copy(tareOptions = result.data.toTareOptions()) }
                is ApiResult.Failure -> Unit
            }
        }
    }

    private fun List<MasterRecordDto>.toTareOptions(): List<TareItemSnapshotDto> = mapNotNull { record ->
        if (record.kind != null && record.kind != "tare_item") return@mapNotNull null
        TareItemSnapshotDto(
            id = record.id,
            label = record.name,
            weightKg = record.weightKg ?: 0.0,
            appliesTo = record.appliesTo ?: "cone",
        )
    }

    private fun applyRecord(record: JobWorkReceiveRecordDto) {
        val rows = record.rows.map { row ->
            ReceiveRowDraft(
                key = row.key.ifBlank { java.util.UUID.randomUUID().toString() },
                boxNo = row.boxNo,
                lotNo = row.lotNo,
                denier = row.denier,
                colorId = row.colorId,
                colorLabel = row.colorLabel,
                bags = row.bags,
                cones = row.cones,
                grossKg = row.grossKg,
                baseTareKg = row.baseTareKg,
                lessKg = row.lessKg,
                isReject = row.isReject,
                rejectNote = row.rejectNote,
            )
        }
        _state.update {
            it.copy(
                receiveId = record.id,
                receiveNo = record.receiveNo,
                revision = record.revision,
                date = record.date,
                jobWorkerId = record.jobWorkerId,
                deliveryLocationId = record.deliveryLocationId ?: JobWorkMath.NONE_LOCATION,
                workerChallanNo = record.workerChallanNo,
                orderId = record.orderId,
                orderNo = record.orderNo.orEmpty(),
                sendLinks = record.sendLinks.map { link -> SendLinkInput(link.sendId, link.sendNo) },
                closeLinkedSends = record.closeLinkedSends,
                tareItems = record.tareItems,
                remarks = record.remarks.orEmpty(),
                rows = rows,
                savedWorkerId = record.jobWorkerId,
                savedWorkerName = record.jobWorkerName,
                savedLocationId = record.deliveryLocationId,
                savedLocationLabel = record.deliveryLocationLabel,
                savedReceiveTotalNetKg = record.totalNetKg,
                savedSendIds = record.sendLinks.map { it.sendId },
                loading = false,
                loadError = null,
            )
        }
        setBaseline()
    }

    private fun snapshot(state: JobWorkReceiveFormUiState): String = listOf(
        state.date,
        state.jobWorkerId,
        state.deliveryLocationId,
        state.workerChallanNo,
        state.orderId,
        state.orderNo,
        state.sendLinks,
        state.closeLinkedSends,
        state.tareItems,
        state.remarks,
        state.rows,
        state.reason,
    ).toString()

    private fun setBaseline() {
        _state.update { it.copy(baseline = snapshot(it), dirty = false) }
    }

    private fun updateDirty() {
        _state.update { it.copy(dirty = snapshot(it) != it.baseline) }
    }

    fun onDateChange(value: String) {
        _state.update { it.copy(date = value, headerErrors = it.headerErrors - "date") }
        updateDirty()
    }

    fun onJobWorkerChange(id: String?) {
        val changed = id != _state.value.jobWorkerId
        _state.update { current ->
            current.copy(
                jobWorkerId = id,
                deliveryLocationId = if (changed) JobWorkMath.NONE_LOCATION else current.deliveryLocationId,
                headerErrors = current.headerErrors - "jobWorkerId",
                pendingSends = if (changed) emptyList() else current.pendingSends,
                pendingSendsNext = if (changed) null else current.pendingSendsNext,
                pendingSendsError = if (changed) null else current.pendingSendsError,
            )
        }
        updateDirty()
        val company = companyId
        if (changed && company != null && id != null) {
            viewModelScope.launch { loadPendingSends(company, id) }
        }
    }

    fun onDeliveryLocationChange(id: String) {
        _state.update { it.copy(deliveryLocationId = id) }
        updateDirty()
    }

    fun onWorkerChallanNoChange(value: String) {
        _state.update { it.copy(workerChallanNo = value.take(60)) }
        updateDirty()
    }

    fun onOrderChange(id: String?) {
        _state.update { current ->
            val option = current.orderOptions.firstOrNull { it.id == id }
            current.copy(
                orderId = id,
                orderNo = if (id == null) "" else option?.let { Formats.formatOrderNumber(it.number) } ?: current.orderNo,
            )
        }
        updateDirty()
    }

    fun onRemarksChange(value: String) {
        _state.update { it.copy(remarks = value.take(1000)) }
        updateDirty()
    }

    fun onReasonChange(value: String) {
        _state.update { it.copy(reason = value.take(1000)) }
        updateDirty()
    }

    fun onCloseLinkedSendsChange(value: Boolean) {
        _state.update { it.copy(closeLinkedSends = value) }
        updateDirty()
    }

    fun onTareItemsChange(items: List<TareItemSnapshotDto>) {
        _state.update { it.copy(tareItems = items) }
        updateDirty()
    }

    fun addRow(row: ReceiveRowDraft = ReceiveRowDraft()) {
        _state.update { current ->
            if (current.rows.size >= 100) current
            else current.copy(rows = current.rows + row, rowsError = null)
        }
        updateDirty()
    }

    fun updateRow(key: String, row: ReceiveRowDraft) {
        _state.update { current ->
            current.copy(
                rows = current.rows.map { if (it.key == key) row else it },
                rowErrors = current.rowErrors - key,
            )
        }
        updateDirty()
    }

    fun removeRow(key: String) {
        _state.update { current ->
            current.copy(
                rows = current.rows.filterNot { it.key == key },
                rowErrors = current.rowErrors - key,
            )
        }
        updateDirty()
    }

    fun toggleSendLink(send: JobWorkSendRecordDto) {
        val current = _state.value
        val linked = current.sendLinks.any { it.sendId == send.id }
        if (linked) {
            _state.update { state ->
                state.copy(
                    sendLinks = state.sendLinks.filterNot { it.sendId == send.id },
                    linkedRecords = state.linkedRecords.filterNot { it.id == send.id },
                )
            }
        } else {
            _state.update { state ->
                state.copy(
                    sendLinks = state.sendLinks + SendLinkInput(send.id, send.sendNo),
                    linkedRecords = (state.linkedRecords.filterNot { it.id == send.id } + send),
                )
            }
            applySendDefaults(send)
            val company = companyId
            if (company != null) {
                viewModelScope.launch {
                    when (val result = jobWorkRepository.fetchSendDetail(send.id, company)) {
                        is ApiResult.Success -> _state.update { state ->
                            state.copy(
                                linkedRecords = state.linkedRecords.map { record ->
                                    if (record.id == send.id) result.data.record else record
                                },
                            )
                        }
                        is ApiResult.Failure -> Unit
                    }
                }
            }
        }
        updateDirty()
    }

    private fun applySendDefaults(send: JobWorkSendRecordDto) {
        _state.update { state ->
            var next = state
            if (next.jobWorkerId == null) {
                next = next.copy(jobWorkerId = send.jobWorkerId)
            }
            if (next.orderId == null && send.orderId != null) {
                next = next.copy(orderId = send.orderId, orderNo = send.orderNo.orEmpty())
            }
            val first = send.rows.firstOrNull()
            if (first != null) {
                if (next.rows.isEmpty()) {
                    next = next.copy(
                        rows = listOf(
                            ReceiveRowDraft(
                                lotNo = first.lotNo,
                                denier = first.denier,
                                colorId = first.colorId,
                                colorLabel = first.colorLabel,
                            ),
                        ),
                        rowsError = null,
                    )
                } else if (next.rows.size == 1) {
                    val row = next.rows[0]
                    val blank = JobWorkMath.isBlankReceiveRow(
                        row.boxNo, row.lotNo, row.denier, row.colorId, row.bags, row.cones,
                        row.grossKg, row.baseTareKg, row.lessKg, row.isReject, row.rejectNote,
                    )
                    if (blank) {
                        next = next.copy(
                            rows = listOf(
                                row.copy(
                                    lotNo = row.lotNo.ifBlank { first.lotNo },
                                    denier = row.denier.ifBlank { first.denier },
                                    colorId = row.colorId ?: first.colorId,
                                    colorLabel = row.colorLabel.ifBlank { first.colorLabel },
                                ),
                            ),
                        )
                    }
                }
            }
            next
        }
    }

    private fun refreshLinkedRecords() {
        val company = companyId ?: return
        val links = _state.value.sendLinks
        if (links.isEmpty()) {
            _state.update { it.copy(linkedRecords = emptyList(), linkedRecordsLoading = false, linkedRecordsError = false) }
            return
        }
        viewModelScope.launch {
            _state.update { it.copy(linkedRecordsLoading = true, linkedRecordsError = false) }
            var error = false
            val fetched = mutableListOf<JobWorkSendRecordDto>()
            links.forEach { link ->
                when (val result = jobWorkRepository.fetchSendDetail(link.sendId, company)) {
                    is ApiResult.Success -> fetched.add(result.data.record)
                    is ApiResult.Failure -> error = true
                }
            }
            _state.update { state ->
                val merged = state.linkedRecords.toMutableList()
                fetched.forEach { record ->
                    val index = merged.indexOfFirst { it.id == record.id }
                    if (index >= 0) merged[index] = record else merged.add(record)
                }
                val linkIds = state.sendLinks.map { it.sendId }.toSet()
                state.copy(
                    linkedRecords = merged.filter { it.id in linkIds },
                    linkedRecordsLoading = false,
                    linkedRecordsError = error,
                )
            }
            val initialSend = _state.value.initialSendId
            if (!appliedInitialSend && initialSend != null) {
                val record = _state.value.linkedRecords.firstOrNull { it.id == initialSend }
                if (record != null) {
                    appliedInitialSend = true
                    applySendDefaults(record)
                    _state.update { state ->
                        state.copy(
                            sendLinks = state.sendLinks.map { link ->
                                if (link.sendId == record.id && link.sendNo.isBlank()) link.copy(sendNo = record.sendNo) else link
                            },
                        )
                    }
                    setBaseline()
                }
            }
        }
    }

    private suspend fun loadPendingSends(company: String, jobWorkerId: String) {
        _state.update { it.copy(pendingSendsLoading = true, pendingSendsError = null) }
        when (
            val result = jobWorkRepository.fetchSendList(
                JobWorkQuery(
                    companyId = company,
                    jobWorker = jobWorkerId,
                    pendingOnly = true,
                    sort = "date",
                    direction = "desc",
                ),
            )
        ) {
            is ApiResult.Success -> _state.update {
                it.copy(
                    pendingSends = result.data.records,
                    pendingSendsNext = result.data.next,
                    pendingSendsLoading = false,
                    pendingSendsError = null,
                )
            }
            is ApiResult.Failure -> _state.update {
                it.copy(pendingSendsLoading = false, pendingSendsError = result.message)
            }
        }
    }

    fun loadMorePendingSends() {
        val company = companyId ?: return
        val current = _state.value
        val worker = current.jobWorkerId ?: return
        val cursor = current.pendingSendsNext ?: return
        if (current.pendingSendsLoading) return
        viewModelScope.launch {
            _state.update { it.copy(pendingSendsLoading = true) }
            when (
                val result = jobWorkRepository.fetchSendList(
                    JobWorkQuery(
                        companyId = company,
                        jobWorker = worker,
                        pendingOnly = true,
                        sort = "date",
                        direction = "desc",
                        cursor = cursor,
                    ),
                )
            ) {
                is ApiResult.Success -> _state.update { state ->
                    val existing = state.pendingSends.map { it.id }.toSet()
                    state.copy(
                        pendingSends = state.pendingSends + result.data.records.filter { it.id !in existing },
                        pendingSendsNext = result.data.next,
                        pendingSendsLoading = false,
                    )
                }
                is ApiResult.Failure -> _state.update {
                    it.copy(pendingSendsLoading = false, pendingSendsError = result.message)
                }
            }
        }
    }

    fun onOrderSearchChange(query: String) {
        orderSearchJob?.cancel()
        val company = companyId ?: return
        orderSearchJob = viewModelScope.launch {
            delay(300)
            loadOrderOptions(company, reset = true, q = query)
        }
    }

    fun loadMoreOrderOptions() {
        val company = companyId ?: return
        val current = _state.value
        val cursor = current.orderOptionsNext ?: return
        if (current.orderOptionsLoading) return
        viewModelScope.launch {
            _state.update { it.copy(orderOptionsLoading = true) }
            when (val result = ordersRepository.fetchOptions(company, q = null, cursor = cursor)) {
                is ApiResult.Success -> _state.update { state ->
                    val existing = state.orderOptions.map { it.id }.toSet()
                    state.copy(
                        orderOptions = state.orderOptions + result.data.orders.filter { it.id !in existing },
                        orderOptionsNext = result.data.nextCursor,
                        orderOptionsLoading = false,
                    )
                }
                is ApiResult.Failure -> _state.update { it.copy(orderOptionsLoading = false) }
            }
        }
    }

    private suspend fun loadOrderOptions(company: String, reset: Boolean, q: String? = null) {
        _state.update { it.copy(orderOptionsLoading = true) }
        when (val result = ordersRepository.fetchOptions(company, q = q)) {
            is ApiResult.Success -> _state.update { state ->
                val selected = state.orderId
                val selectedOption = state.orderOptions.firstOrNull { it.id == selected }
                val base = if (reset) result.data.orders else state.orderOptions + result.data.orders
                val merged = if (selected != null && selectedOption != null && base.none { it.id == selected }) {
                    listOf(selectedOption) + base
                } else {
                    base
                }
                state.copy(
                    orderOptions = merged.distinctBy { it.id },
                    orderOptionsNext = result.data.nextCursor,
                    orderOptionsLoading = false,
                )
            }
            is ApiResult.Failure -> _state.update { it.copy(orderOptionsLoading = false) }
        }
    }

    private fun receiveTotals(state: JobWorkReceiveFormUiState): Triple<Double, Double, Double> {
        var good = 0.0
        var reject = 0.0
        state.rows.forEach { row ->
            val metrics = JobWorkRules.receiveRowMetrics(row, state.tareItems)
            if (metrics.grossKg == null || metrics.netKg == null) return@forEach
            if (row.isReject) reject += metrics.netKg else good += metrics.netKg
        }
        return Triple(JobWorkMath.roundKg3(good), JobWorkMath.roundKg3(reject), JobWorkMath.roundKg3(good + reject))
    }

    fun save(confirmedClose: Boolean = false) {
        val current = _state.value
        val company = companyId
        if (company == null || current.saving) return
        val headerErrors = mutableMapOf<String, String>()
        if (!OrderFormRules.isValidDate(current.date)) {
            headerErrors["date"] = "Choose a valid receive date."
        }
        if (current.jobWorkerId == null) {
            headerErrors["jobWorkerId"] = "Choose a job worker."
        }
        val rowErrors = mutableMapOf<String, Map<String, String>>()
        current.rows.forEach { row ->
            val issues = JobWorkRules.validateReceiveRow(row, current.tareItems)
            if (issues.isNotEmpty()) rowErrors[row.key] = issues
        }
        val rowsError = if (current.rows.isEmpty()) "Add at least one row." else null
        if (headerErrors.isNotEmpty() || rowErrors.isNotEmpty() || rowsError != null) {
            _state.update {
                it.copy(
                    headerErrors = headerErrors,
                    rowErrors = rowErrors,
                    rowsError = rowsError,
                    error = null,
                )
            }
            return
        }
        val linksSettled = current.sendLinks.isEmpty() ||
            (!current.linkedRecordsLoading && !current.linkedRecordsError &&
                current.sendLinks.all { link -> current.linkedRecords.any { it.id == link.sendId } })
        if (current.closeLinkedSends && current.sendLinks.isNotEmpty() && !linksSettled) {
            _state.update {
                it.copy(
                    error = if (it.linkedRecordsError) {
                        "Could not check pending weight. Try again before closing the linked Job Work Challans."
                    } else {
                        "Still checking pending weight. Wait for the linked sends to load, then save again."
                    },
                )
            }
            return
        }
        val (goodKg, rejectKg, netKg) = receiveTotals(current)
        val sentKg = JobWorkMath.roundKg3(current.linkedRecords.sumOf { it.totalNetKg })
        val linkedPendingKg = JobWorkMath.receiveLinkedPendingKg(current.linkedRecords)
        val savedCreditKg = if (current.savedReceiveTotalNetKg != null) {
            val savedIds = current.savedSendIds.toSet()
            val kept = current.linkedRecords.sumOf { record ->
                if (record.id in savedIds) {
                    (record.receivedGoodKg ?: 0.0) + (record.receivedRejectKg ?: 0.0)
                } else {
                    0.0
                }
            }
            JobWorkMath.roundKg3(minOf(current.savedReceiveTotalNetKg, kept))
        } else {
            0.0
        }
        val pendingBefore = JobWorkMath.roundKg3(linkedPendingKg + savedCreditKg)
        val stillPending = JobWorkMath.roundKg3(maxOf(0.0, pendingBefore - netKg))
        val closeWithPending = linksSettled && current.closeLinkedSends && current.sendLinks.isNotEmpty() && stillPending > 0
        if (closeWithPending && !confirmedClose) {
            _state.update { it.copy(pendingCloseConfirm = stillPending) }
            return
        }
        val workerId = current.jobWorkerId ?: return
        val workerName = current.parties.firstOrNull { it.id == workerId }?.name
            ?: current.savedWorkerName
            ?: ""
        val selectedWorker = current.parties.firstOrNull { it.id == workerId && (it.kind == "party" || it.kind == null) }
        val workerLocations = selectedWorker?.locations.orEmpty()
        val activeLocationId = if (
            workerLocations.isEmpty() ||
            workerLocations.any { it.id == current.deliveryLocationId }
        ) {
            current.deliveryLocationId
        } else {
            JobWorkMath.NONE_LOCATION
        }
        val locationLabel = workerLocations.firstOrNull { it.id == activeLocationId }?.address
            ?: if (activeLocationId == current.savedLocationId) current.savedLocationLabel.orEmpty() else ""
        val colorOptions = current.colors.filter { it.kind == "color" || it.kind == null }
        val fields = JobWorkReceiveFieldsInput(
            companyId = company,
            date = current.date,
            jobWorkerId = workerId,
            jobWorkerName = workerName,
            workerChallanNo = current.workerChallanNo.trim(),
            orderId = current.orderId,
            orderNo = if (current.orderId != null) current.orderNo else "",
            deliveryLocationId = activeLocationId.takeIf { it != JobWorkMath.NONE_LOCATION },
            deliveryLocationLabel = if (activeLocationId == JobWorkMath.NONE_LOCATION) "" else locationLabel,
            sendLinks = current.sendLinks.map { link ->
                SendLinkInput(
                    sendId = link.sendId,
                    sendNo = link.sendNo.ifBlank {
                        current.linkedRecords.firstOrNull { it.id == link.sendId }?.sendNo.orEmpty()
                    },
                )
            },
            closeLinkedSends = current.closeLinkedSends,
            tareItems = current.tareItems,
            remarks = current.remarks.trim(),
            rows = current.rows.map { row ->
                val colorLabel = if (row.colorId != null) {
                    colorOptions.firstOrNull { it.id == row.colorId }?.name ?: row.colorLabel
                } else {
                    row.colorLabel
                }
                ReceiveRowInput(
                    key = row.key,
                    boxNo = row.boxNo.trim(),
                    lotNo = row.lotNo.trim(),
                    denier = row.denier.trim(),
                    colorId = row.colorId,
                    colorLabel = colorLabel,
                    bags = row.bags.trim(),
                    cones = row.cones.trim(),
                    grossKg = JobWorkMath.formatKgInput(JobWorkRules.typedKg(row.grossKg) ?: 0.0),
                    baseTareKg = if (row.baseTareKg.trim().isEmpty()) "" else JobWorkMath.formatKgInput(JobWorkRules.typedKg(row.baseTareKg) ?: 0.0),
                    lessKg = when {
                        row.lessKg == null -> null
                        row.lessKg.trim().isEmpty() -> ""
                        else -> JobWorkMath.formatKgInput(JobWorkRules.typedKg(row.lessKg) ?: 0.0)
                    },
                    isReject = row.isReject,
                    rejectNote = row.rejectNote,
                )
            },
        )
        val body = OperationBodies.jobWorkReceiveSaveBody(
            fields = fields,
            revision = if (current.isNew) null else current.revision,
            reason = current.reason,
        )
        viewModelScope.launch {
            _state.update { it.copy(saving = true, error = null, pendingCloseConfirm = null) }
            when (val result = jobWorkRepository.saveReceive(current.receiveId, company, body)) {
                is ApiResult.Success -> _state.update { it.copy(saving = false, saved = true, error = null) }
                is ApiResult.Failure -> _state.update { it.copy(saving = false, error = result.message) }
            }
        }
    }

    fun confirmCloseAndSave() {
        save(confirmedClose = true)
    }

    fun dismissCloseConfirm() {
        _state.update { it.copy(pendingCloseConfirm = null) }
    }

    fun retryLoad() {
        val current = _state.value
        loadedKey = null
        load(current.receiveId, current.initialSendId, companyId, startWithRow = current.rows.isNotEmpty())
    }
}
