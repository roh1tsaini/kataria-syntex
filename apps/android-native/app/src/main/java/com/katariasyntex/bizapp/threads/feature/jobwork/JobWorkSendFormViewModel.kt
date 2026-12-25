package com.katariasyntex.bizapp.threads.feature.jobwork

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.katariasyntex.bizapp.threads.core.data.JobWorkRepository
import com.katariasyntex.bizapp.threads.core.data.MastersRepository
import com.katariasyntex.bizapp.threads.core.data.OperationBodies
import com.katariasyntex.bizapp.threads.core.data.OrdersRepository
import com.katariasyntex.bizapp.threads.core.data.SendRowInput
import com.katariasyntex.bizapp.threads.core.data.JobWorkSendFieldsInput
import com.katariasyntex.bizapp.threads.core.network.ApiResult
import com.katariasyntex.bizapp.threads.feature.orders.OrderFormRules
import com.katariasyntex.bizapp.threads.core.network.JobWorkSendRecordDto
import com.katariasyntex.bizapp.threads.core.network.MasterRecordDto
import com.katariasyntex.bizapp.threads.core.network.OrderCursorDto
import com.katariasyntex.bizapp.threads.core.network.OrderOptionDto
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

data class JobWorkSendFormUiState(
    val loading: Boolean = false,
    val loadError: String? = null,
    val saving: Boolean = false,
    val saved: Boolean = false,
    val sendId: String? = null,
    val sendNo: String = "",
    val revision: Int = 1,
    val date: String = Formats.todayIso(),
    val dueDate: String = "",
    val jobWorkerId: String? = null,
    val deliveryLocationId: String = JobWorkMath.NONE_LOCATION,
    val orderId: String? = null,
    val orderNo: String = "",
    val remarks: String = "",
    val reason: String = "",
    val closedManually: Boolean = false,
    val rows: List<SendRowDraft> = emptyList(),
    val parties: List<MasterRecordDto> = emptyList(),
    val colors: List<MasterRecordDto> = emptyList(),
    val qualities: List<MasterRecordDto> = emptyList(),
    val orderOptions: List<OrderOptionDto> = emptyList(),
    val orderOptionsNext: OrderCursorDto? = null,
    val orderOptionsLoading: Boolean = false,
    val savedWorkerId: String? = null,
    val savedWorkerName: String? = null,
    val savedLocationId: String? = null,
    val savedLocationLabel: String? = null,
    val headerErrors: Map<String, String> = emptyMap(),
    val rowErrors: Map<String, Map<String, String>> = emptyMap(),
    val rowsError: String? = null,
    val error: String? = null,
    val baseline: String = "",
    val dirty: Boolean = false,
) {
    val isNew: Boolean get() = sendId == null
}

@HiltViewModel
class JobWorkSendFormViewModel @Inject constructor(
    private val jobWorkRepository: JobWorkRepository,
    private val mastersRepository: MastersRepository,
    private val ordersRepository: OrdersRepository,
) : ViewModel() {
    private val _state = MutableStateFlow(JobWorkSendFormUiState())
    val state: StateFlow<JobWorkSendFormUiState> = _state.asStateFlow()
    private var loadedKey: String? = null
    private var companyId: String? = null
    private var orderSearchJob: Job? = null

    fun load(sendId: String?, initialOrderId: String?, companyId: String?, startWithRow: Boolean) {
        val key = "${sendId ?: "new"}:$companyId:$initialOrderId"
        if (loadedKey == key) return
        loadedKey = key
        this.companyId = companyId
        _state.value = JobWorkSendFormUiState(
            loading = sendId != null,
            sendId = sendId,
            orderId = initialOrderId,
            rows = if (sendId == null && startWithRow) listOf(SendRowDraft()) else emptyList(),
        )
        if (companyId == null) {
            _state.update { it.copy(loading = false, loadError = "Choose a company first.") }
            return
        }
        viewModelScope.launch {
            loadMasters()
            loadOrderOptions(companyId, reset = true)
            if (sendId != null) {
                val cached = jobWorkRepository.cachedSendDetail(sendId)
                if (cached != null) applyRecord(cached.record)
                when (val result = jobWorkRepository.fetchSendDetail(sendId, companyId)) {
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
                if (initialOrderId != null) {
                    when (val result = ordersRepository.fetchDetail(initialOrderId, companyId)) {
                        is ApiResult.Success -> {
                            val order = result.data.order
                            _state.update {
                                it.copy(
                                    orderNo = Formats.formatOrderNumber(order.number),
                                    orderOptions = listOf(
                                        OrderOptionDto(
                                            id = order.id,
                                            number = order.number,
                                            partyId = order.partyId,
                                            partyName = order.partyName,
                                        ),
                                    ) + it.orderOptions.filterNot { option -> option.id == order.id },
                                )
                            }
                        }
                        is ApiResult.Failure -> Unit
                    }
                }
                setBaseline()
            }
        }
    }

    private suspend fun loadMasters() {
        mastersRepository.cachedMasters("party")?.let { parties -> _state.update { it.copy(parties = parties) } }
        mastersRepository.cachedMasters("color")?.let { colors -> _state.update { it.copy(colors = colors) } }
        mastersRepository.cachedQualities()?.let { qualities -> _state.update { it.copy(qualities = qualities) } }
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
    }

    private fun applyRecord(record: JobWorkSendRecordDto) {
        val rows = record.rows.map { row ->
            SendRowDraft(
                key = row.key.ifBlank { java.util.UUID.randomUUID().toString() },
                boxNo = row.boxNo,
                lotNo = row.lotNo,
                denier = row.denier,
                colorId = row.colorId,
                colorLabel = row.colorLabel,
                bags = row.bags,
                cones = row.cones,
                grossKg = row.grossKg,
                lessKg = row.lessKg,
            )
        }
        _state.update {
            it.copy(
                sendId = record.id,
                sendNo = record.sendNo,
                revision = record.revision,
                date = record.date,
                dueDate = record.dueDate.orEmpty(),
                jobWorkerId = record.jobWorkerId,
                deliveryLocationId = record.deliveryLocationId ?: JobWorkMath.NONE_LOCATION,
                orderId = record.orderId,
                orderNo = record.orderNo.orEmpty(),
                remarks = record.remarks.orEmpty(),
                closedManually = record.closedManually,
                rows = rows,
                savedWorkerId = record.jobWorkerId,
                savedWorkerName = record.jobWorkerName,
                savedLocationId = record.deliveryLocationId,
                savedLocationLabel = record.deliveryLocationLabel,
                loading = false,
                loadError = null,
            )
        }
        setBaseline()
    }

    private fun snapshot(state: JobWorkSendFormUiState): String = listOf(
        state.date,
        state.dueDate,
        state.jobWorkerId,
        state.deliveryLocationId,
        state.orderId,
        state.orderNo,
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

    fun onDueDateChange(value: String) {
        _state.update { it.copy(dueDate = value, headerErrors = it.headerErrors - "dueDate") }
        updateDirty()
    }

    fun onJobWorkerChange(id: String?) {
        _state.update { current ->
            current.copy(
                jobWorkerId = id,
                deliveryLocationId = if (id != current.jobWorkerId) JobWorkMath.NONE_LOCATION else current.deliveryLocationId,
                headerErrors = current.headerErrors - "jobWorkerId",
            )
        }
        updateDirty()
    }

    fun onDeliveryLocationChange(id: String) {
        _state.update { it.copy(deliveryLocationId = id) }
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

    fun addRow(row: SendRowDraft = SendRowDraft()) {
        _state.update { current ->
            if (current.rows.size >= 100) current
            else current.copy(rows = current.rows + row, rowsError = null)
        }
        updateDirty()
    }

    fun updateRow(key: String, row: SendRowDraft) {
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

    fun save() {
        val current = _state.value
        val company = companyId
        if (company == null || current.saving) return
        val headerErrors = mutableMapOf<String, String>()
        if (!OrderFormRules.isValidDate(current.date)) {
            headerErrors["date"] = "Choose a valid send date."
        }
        if (current.dueDate.isNotBlank() && !OrderFormRules.isValidDate(current.dueDate)) {
            headerErrors["dueDate"] = "Choose a valid due date."
        }
        if (current.jobWorkerId == null) {
            headerErrors["jobWorkerId"] = "Choose a job worker."
        }
        val rowErrors = mutableMapOf<String, Map<String, String>>()
        current.rows.forEach { row ->
            val issues = JobWorkRules.validateSendRow(row)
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
        val fields = JobWorkSendFieldsInput(
            companyId = company,
            date = current.date,
            dueDate = current.dueDate.takeIf { it.isNotBlank() },
            jobWorkerId = workerId,
            jobWorkerName = workerName,
            orderId = current.orderId,
            orderNo = if (current.orderId != null) current.orderNo else "",
            deliveryLocationId = activeLocationId.takeIf { it != JobWorkMath.NONE_LOCATION },
            deliveryLocationLabel = if (activeLocationId == JobWorkMath.NONE_LOCATION) "" else locationLabel,
            remarks = current.remarks.trim(),
            closedManually = current.closedManually,
            rows = current.rows.map { row ->
                val colorLabel = if (row.colorId != null) {
                    colorOptions.firstOrNull { it.id == row.colorId }?.name ?: row.colorLabel
                } else {
                    ""
                }
                SendRowInput(
                    key = row.key,
                    boxNo = row.boxNo.trim(),
                    lotNo = row.lotNo.trim(),
                    denier = row.denier.trim(),
                    colorId = row.colorId,
                    colorLabel = colorLabel,
                    bags = row.bags.trim(),
                    cones = row.cones.trim(),
                    grossKg = JobWorkMath.formatKgInput(JobWorkRules.typedKg(row.grossKg) ?: 0.0),
                    lessKg = JobWorkMath.formatKgInput(JobWorkRules.typedKg(row.lessKg) ?: 0.0),
                )
            },
        )
        val body = OperationBodies.jobWorkSendSaveBody(
            fields = fields,
            revision = if (current.isNew) null else current.revision,
            reason = current.reason,
        )
        viewModelScope.launch {
            _state.update { it.copy(saving = true, error = null) }
            when (val result = jobWorkRepository.saveSend(current.sendId, company, body)) {
                is ApiResult.Success -> _state.update { it.copy(saving = false, saved = true, error = null) }
                is ApiResult.Failure -> _state.update { it.copy(saving = false, error = result.message) }
            }
        }
    }

    fun retryLoad() {
        val current = _state.value
        loadedKey = null
        load(current.sendId, current.orderId, companyId, startWithRow = current.rows.isNotEmpty())
    }
}
