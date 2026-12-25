package com.katariasyntex.bizapp.threads.feature.orders

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.katariasyntex.bizapp.threads.core.data.MastersRepository
import com.katariasyntex.bizapp.threads.core.data.OperationBodies
import com.katariasyntex.bizapp.threads.core.data.OrderInput
import com.katariasyntex.bizapp.threads.core.data.OrderLineInput
import com.katariasyntex.bizapp.threads.core.data.OrdersRepository
import com.katariasyntex.bizapp.threads.core.network.ApiResult
import com.katariasyntex.bizapp.threads.core.network.MasterRecordDto
import com.katariasyntex.bizapp.threads.core.network.OrderDuplicateMatchDto
import com.katariasyntex.bizapp.threads.core.network.OrderRecordDto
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
import java.util.UUID
import javax.inject.Inject

data class OrderLineDraft(
    val key: String,
    val id: String? = null,
    val denier: String = "",
    val colorId: String? = null,
    val colorName: String? = null,
    val jobWorkerId: String? = null,
    val jobWorkerName: String? = null,
    val kg: String = "",
    val cones: String = "",
    val notes: String = "",
    val status: String = "open",
)

data class OrderFormUiState(
    val loading: Boolean = false,
    val loadError: String? = null,
    val saving: Boolean = false,
    val saved: Boolean = false,
    val savedOrder: OrderRecordDto? = null,
    val orderId: String? = null,
    val orderNumber: Int? = null,
    val revision: Int = 1,
    val partyId: String? = null,
    val date: String = Formats.todayIso(),
    val dueDate: String = "",
    val deliveryLocationId: String? = null,
    val notes: String = "",
    val lines: List<OrderLineDraft> = emptyList(),
    val parties: List<MasterRecordDto> = emptyList(),
    val colors: List<MasterRecordDto> = emptyList(),
    val qualities: List<MasterRecordDto> = emptyList(),
    val savedPartyId: String? = null,
    val savedPartyName: String? = null,
    val savedLocationId: String? = null,
    val savedLocationAddress: String? = null,
    val errors: Map<String, String> = emptyMap(),
    val error: String? = null,
    val revisionConflict: Boolean = false,
    val duplicates: List<OrderDuplicateMatchDto> = emptyList(),
    val baseline: String = "",
    val dirty: Boolean = false,
) {
    val isNew: Boolean get() = orderId == null
}

object OrderFormRules {
    private val datePattern = Regex("^\\d{4}-\\d{2}-\\d{2}$")

    fun isValidDate(value: String): Boolean {
        if (!datePattern.matches(value)) return false
        return runCatching {
            val format = java.text.SimpleDateFormat("yyyy-MM-dd", java.util.Locale.US).apply { isLenient = false }
            format.parse(value) != null
        }.getOrDefault(false)
    }

    fun parseKgText(text: String): Double? {
        val trimmed = text.trim()
        if (trimmed.isEmpty()) return null
        val value = trimmed.toDoubleOrNull() ?: return Double.NaN
        return if (value.isFinite()) value else Double.NaN
    }

    fun parseConesText(text: String): Int? {
        val trimmed = text.trim()
        if (trimmed.isEmpty()) return null
        if (!Regex("^\\d+$").matches(trimmed)) return -1
        val value = trimmed.toLongOrNull() ?: return -1
        return if (value in 1..Int.MAX_VALUE) value.toInt() else -1
    }

    fun validateLine(line: OrderLineDraft): Map<String, String> {
        val errors = mutableMapOf<String, String>()
        val denier = line.denier.trim()
        if (denier.isEmpty() || denier.length > 60) errors["denier"] = "Choose a denier or quality"
        val kg = parseKgText(line.kg)
        if (kg != null) {
            if (kg.isNaN() || kg < 0.001 || kg > 100_000_000.0 || !Formats.hasAtMostThreeDecimals(kg)) {
                errors["targetKg"] = "Enter a valid weight above zero."
            }
        }
        val cones = parseConesText(line.cones)
        if (cones != null && cones <= 0) errors["targetCones"] = "Enter a whole number of cones."
        if (line.notes.trim().length > 500) errors["notes"] = "Note is too long."
        return errors
    }

    fun validateOrder(
        partyId: String?,
        date: String,
        dueDate: String,
        notes: String,
        lines: List<OrderLineDraft>,
    ): Map<String, String> {
        val errors = mutableMapOf<String, String>()
        if (partyId.isNullOrBlank()) errors["partyId"] = "Choose a party"
        if (!isValidDate(date)) errors["date"] = "Choose a valid order date."
        if (dueDate.isNotBlank()) {
            if (!isValidDate(dueDate)) {
                errors["dueDate"] = "Choose a valid delivery date."
            } else if (isValidDate(date) && dueDate < date) {
                errors["dueDate"] = "Delivery date cannot be earlier than the order date."
            }
        }
        if (notes.trim().length > 1000) errors["notes"] = "Note is too long."
        if (lines.isEmpty()) errors["lines"] = "Add at least one item."
        if (lines.size > 100) errors["lines"] = "Add at most 100 items."
        lines.forEachIndexed { index, line ->
            validateLine(line).forEach { (field, message) ->
                errors["lines.$index.$field"] = message
            }
        }
        return errors
    }

    fun findDuplicateMatches(
        lines: List<OrderLineDraft>,
        matches: List<OrderDuplicateMatchDto>,
    ): List<OrderDuplicateMatchDto> = matches.filter { match ->
        (match.status == "open" || match.status == "in_progress") &&
            lines.any { line ->
                line.denier.trim().lowercase() == match.denier.trim().lowercase() &&
                    (line.colorId ?: "") == (match.colorId ?: "")
            }
    }
}

@HiltViewModel
class OrderFormViewModel @Inject constructor(
    private val ordersRepository: OrdersRepository,
    private val mastersRepository: MastersRepository,
) : ViewModel() {
    private val _state = MutableStateFlow(OrderFormUiState())
    val state: StateFlow<OrderFormUiState> = _state.asStateFlow()
    private var loadedKey: String? = null
    private var companyId: String? = null
    private var duplicateJob: Job? = null
    private var rawMatches: List<OrderDuplicateMatchDto> = emptyList()

    fun load(orderId: String?, companyId: String?, startWithLine: Boolean) {
        val key = "${orderId ?: "new"}:$companyId"
        if (loadedKey == key) return
        loadedKey = key
        this.companyId = companyId
        _state.value = OrderFormUiState(
            loading = orderId != null,
            orderId = orderId,
            lines = if (orderId == null && startWithLine) listOf(newLineDraft()) else emptyList(),
        )
        if (companyId == null) {
            _state.update { it.copy(loading = false, loadError = "Choose a company first.") }
            return
        }
        viewModelScope.launch {
            loadMasters()
            if (orderId != null) {
                val cached = ordersRepository.cachedDetail(orderId)
                if (cached != null) {
                    applyOrder(cached.order, setBaseline = true)
                }
                when (val result = ordersRepository.fetchDetail(orderId, companyId)) {
                    is ApiResult.Success -> {
                        applyOrder(result.data.order, setBaseline = true)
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
            scheduleDuplicateCheck()
        }
    }

    private suspend fun loadMasters() {
        mastersRepository.cachedMasters("party")?.let { parties ->
            _state.update { it.copy(parties = parties) }
        }
        mastersRepository.cachedMasters("color")?.let { colors ->
            _state.update { it.copy(colors = colors) }
        }
        mastersRepository.cachedQualities()?.let { qualities ->
            _state.update { it.copy(qualities = qualities) }
        }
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

    private fun applyOrder(order: OrderRecordDto, setBaseline: Boolean) {
        val lines = order.lines.map { line ->
            OrderLineDraft(
                key = line.id.ifBlank { UUID.randomUUID().toString() },
                id = line.id.takeIf { it.isNotBlank() },
                denier = line.denier,
                colorId = line.colorId,
                colorName = line.colorName,
                jobWorkerId = line.jobWorkerId,
                jobWorkerName = line.jobWorkerName,
                kg = line.targetKg?.let { JobWorkMath.formatKgInput(it) } ?: "",
                cones = line.targetCones?.toString() ?: "",
                notes = line.notes.orEmpty(),
                status = line.status,
            )
        }
        _state.update {
            it.copy(
                orderId = order.id,
                orderNumber = order.number,
                revision = order.revision,
                partyId = order.partyId,
                date = order.date,
                dueDate = order.dueDate.orEmpty(),
                deliveryLocationId = order.deliveryLocationId,
                notes = order.notes.orEmpty(),
                lines = lines,
                savedPartyId = order.partyId,
                savedPartyName = order.partyName,
                savedLocationId = order.deliveryLocationId,
                savedLocationAddress = order.deliveryLocationAddress ?: order.deliveryLocationName,
                loading = false,
                loadError = null,
            )
        }
        if (setBaseline) setBaseline()
        scheduleDuplicateCheck()
    }

    private fun snapshot(state: OrderFormUiState): String = listOf(
        state.partyId,
        state.date,
        state.dueDate,
        state.deliveryLocationId,
        state.notes,
        state.lines,
    ).toString()

    private fun setBaseline() {
        _state.update { it.copy(baseline = snapshot(it), dirty = false) }
    }

    private fun updateDirty() {
        _state.update { it.copy(dirty = snapshot(it) != it.baseline) }
    }

    fun onPartyChange(id: String?) {
        _state.update { current ->
            val changed = id != current.partyId
            current.copy(
                partyId = id,
                deliveryLocationId = if (changed) null else current.deliveryLocationId,
                errors = current.errors - "partyId",
            )
        }
        updateDirty()
        scheduleDuplicateCheck()
    }

    fun onDateChange(value: String) {
        _state.update { it.copy(date = value, errors = it.errors - "date" - "dueDate") }
        updateDirty()
        scheduleDuplicateCheck()
    }

    fun onDueDateChange(value: String) {
        _state.update { it.copy(dueDate = value, errors = it.errors - "dueDate") }
        updateDirty()
    }

    fun onLocationChange(id: String?) {
        _state.update { it.copy(deliveryLocationId = id) }
        updateDirty()
    }

    fun onNotesChange(value: String) {
        _state.update { it.copy(notes = value.take(1000), errors = it.errors - "notes") }
        updateDirty()
    }

    fun addLine(line: OrderLineDraft = newLineDraft()) {
        _state.update { current ->
            if (current.lines.size >= 100) current
            else current.copy(lines = current.lines + line, errors = current.errors - "lines")
        }
        updateDirty()
        refreshDuplicates()
    }

    fun updateLine(key: String, line: OrderLineDraft) {
        _state.update { current ->
            current.copy(
                lines = current.lines.map { if (it.key == key) line else it },
                errors = current.errors.filterKeys { !it.startsWith("lines.") },
            )
        }
        updateDirty()
        refreshDuplicates()
    }

    fun removeLine(key: String) {
        _state.update { current ->
            val index = current.lines.indexOfFirst { it.key == key }
            if (index < 0) return@update current
            val nextLines = current.lines.filterNot { it.key == key }
            val nextErrors = current.errors.entries.mapNotNull { (field, message) ->
                val parts = field.split(".")
                if (parts.size >= 3 && parts[0] == "lines") {
                    val rowIndex = parts[1].toIntOrNull()
                    when {
                        rowIndex == null -> field to message
                        rowIndex == index -> null
                        rowIndex > index -> "lines.${rowIndex - 1}.${parts.drop(2).joinToString(".")}" to message
                        else -> field to message
                    }
                } else {
                    field to message
                }
            }.toMap()
            current.copy(lines = nextLines, errors = nextErrors)
        }
        updateDirty()
        refreshDuplicates()
    }

    fun clearError(vararg keys: String) {
        _state.update { current ->
            if (keys.none { it in current.errors }) current
            else current.copy(errors = current.errors - keys.toSet())
        }
    }

    private fun scheduleDuplicateCheck() {
        duplicateJob?.cancel()
        val current = _state.value
        val company = companyId
        val party = current.partyId
        if (company == null || party.isNullOrBlank() || !OrderFormRules.isValidDate(current.date)) {
            rawMatches = emptyList()
            _state.update { it.copy(duplicates = emptyList()) }
            return
        }
        duplicateJob = viewModelScope.launch {
            delay(250)
            when (
                val result = ordersRepository.checkDuplicates(
                    companyId = company,
                    partyId = party,
                    date = current.date,
                    exclude = current.orderId,
                )
            ) {
                is ApiResult.Success -> {
                    rawMatches = result.data
                    refreshDuplicates()
                }
                is ApiResult.Failure -> {
                    rawMatches = emptyList()
                    _state.update { it.copy(duplicates = emptyList()) }
                }
            }
        }
    }

    private fun refreshDuplicates() {
        _state.update { current ->
            current.copy(duplicates = OrderFormRules.findDuplicateMatches(current.lines, rawMatches))
        }
    }

    fun save() {
        val current = _state.value
        val company = companyId
        if (company == null || current.saving) return
        val errors = OrderFormRules.validateOrder(
            partyId = current.partyId,
            date = current.date,
            dueDate = current.dueDate,
            notes = current.notes,
            lines = current.lines,
        )
        if (errors.isNotEmpty()) {
            _state.update { it.copy(errors = errors, error = null) }
            return
        }
        val input = OrderInput(
            date = current.date,
            dueDate = current.dueDate.takeIf { it.isNotBlank() },
            partyId = current.partyId.orEmpty(),
            deliveryLocationId = current.deliveryLocationId,
            notes = current.notes.trim().takeIf { it.isNotEmpty() },
            lines = current.lines.map { line ->
                OrderLineInput(
                    id = line.id,
                    denier = line.denier.trim(),
                    colorId = line.colorId,
                    jobWorkerId = line.jobWorkerId,
                    targetKg = OrderFormRules.parseKgText(line.kg)?.takeIf { !it.isNaN() },
                    targetCones = OrderFormRules.parseConesText(line.cones)?.takeIf { it > 0 },
                    notes = line.notes.trim().takeIf { it.isNotEmpty() },
                )
            },
        )
        viewModelScope.launch {
            _state.update { it.copy(saving = true, error = null, revisionConflict = false) }
            val result = if (current.orderId == null) {
                ordersRepository.createOrder(company, OperationBodies.orderCreateBody(company, input))
            } else {
                ordersRepository.updateOrder(
                    orderId = current.orderId,
                    companyId = company,
                    body = OperationBodies.orderUpdateBody(input, current.revision),
                )
            }
            when (result) {
                is ApiResult.Success -> _state.update {
                    it.copy(
                        saving = false,
                        saved = true,
                        savedOrder = result.data.order,
                        revision = result.data.order.revision,
                        error = null,
                        revisionConflict = false,
                    )
                }
                is ApiResult.Failure -> _state.update {
                    it.copy(
                        saving = false,
                        error = if (result.code == "order_revision_conflict") null else result.message,
                        revisionConflict = result.code == "order_revision_conflict",
                    )
                }
            }
        }
    }

    fun reloadOrder() {
        val current = _state.value
        val company = companyId
        val orderId = current.orderId
        if (company == null || orderId == null || current.saving) return
        viewModelScope.launch {
            _state.update { it.copy(saving = true, error = null) }
            when (val result = ordersRepository.fetchDetail(orderId, company)) {
                is ApiResult.Success -> {
                    applyOrder(result.data.order, setBaseline = true)
                    _state.update {
                        it.copy(
                            saving = false,
                            errors = emptyMap(),
                            error = null,
                            revisionConflict = false,
                        )
                    }
                }
                is ApiResult.Failure -> _state.update {
                    it.copy(saving = false, error = result.message)
                }
            }
        }
    }

    fun retryLoad() {
        val current = _state.value
        loadedKey = null
        load(current.orderId, companyId, startWithLine = current.lines.isNotEmpty())
    }

    companion object {
        fun newLineDraft(
            workerId: String? = null,
            workerName: String? = null,
        ): OrderLineDraft = OrderLineDraft(
            key = UUID.randomUUID().toString(),
            jobWorkerId = workerId,
            jobWorkerName = workerName,
        )
    }
}
