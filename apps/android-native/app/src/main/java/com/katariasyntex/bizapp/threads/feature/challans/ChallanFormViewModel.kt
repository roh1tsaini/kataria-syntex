package com.katariasyntex.bizapp.threads.feature.challans

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.katariasyntex.bizapp.threads.core.data.ChallanDraftFieldsInput
import com.katariasyntex.bizapp.threads.core.data.ChallanDraftRowInput
import com.katariasyntex.bizapp.threads.core.data.ChallanFieldsInput
import com.katariasyntex.bizapp.threads.core.data.ChallanRepository
import com.katariasyntex.bizapp.threads.core.data.ChallanRowInput
import com.katariasyntex.bizapp.threads.core.data.MastersRepository
import com.katariasyntex.bizapp.threads.core.data.OperationBodies
import com.katariasyntex.bizapp.threads.core.data.OrdersRepository
import com.katariasyntex.bizapp.threads.core.data.SeriesRepository
import com.katariasyntex.bizapp.threads.core.network.ApiResult
import com.katariasyntex.bizapp.threads.core.network.ChallanDraftDto
import com.katariasyntex.bizapp.threads.core.network.ChallanRecordDto
import com.katariasyntex.bizapp.threads.core.network.ChallanSeriesSettingDto
import com.katariasyntex.bizapp.threads.core.network.MasterRecordDto
import com.katariasyntex.bizapp.threads.core.network.OrderCursorDto
import com.katariasyntex.bizapp.threads.core.network.OrderOptionDto
import com.katariasyntex.bizapp.threads.core.network.PartyLocationDto
import com.katariasyntex.bizapp.threads.core.network.TareItemSnapshotDto
import com.katariasyntex.bizapp.threads.core.util.Formats
import com.katariasyntex.bizapp.threads.core.util.JobWorkMath
import com.katariasyntex.bizapp.threads.feature.orders.OrderFormRules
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

data class ChallanFormUiState(
    val loading: Boolean = false,
    val loadError: String? = null,
    val saving: Boolean = false,
    val draftSaving: Boolean = false,
    val savedId: String? = null,
    val printAfterSave: Boolean = false,
    val draftSaved: Boolean = false,
    val challanId: String? = null,
    val challanNo: String = "",
    val draftId: String? = null,
    val revision: Int = 1,
    val challanType: String = "delivery",
    val pickedSeries: String? = null,
    val customHeading: String = "",
    val customSeries: String = "CH1",
    val date: String = Formats.todayIso(),
    val partyId: String? = null,
    val deliveryLocationId: String = ChallanRules.NONE_LOCATION,
    val orderId: String? = null,
    val orderNo: String = "",
    val orderSearch: String = "",
    val remarks: String = "",
    val reason: String = "",
    val rows: List<ChallanRowDraft> = emptyList(),
    val tareItems: List<TareItemSnapshotDto> = emptyList(),
    val tareOptions: List<TareItemSnapshotDto> = emptyList(),
    val parties: List<MasterRecordDto> = emptyList(),
    val colors: List<MasterRecordDto> = emptyList(),
    val qualities: List<MasterRecordDto> = emptyList(),
    val customSeriesSettings: List<ChallanSeriesSettingDto> = emptyList(),
    val orderOptions: List<OrderOptionDto> = emptyList(),
    val orderOptionsNext: OrderCursorDto? = null,
    val orderOptionsLoading: Boolean = false,
    val savedPartyId: String? = null,
    val savedPartyName: String? = null,
    val savedLocationId: String? = null,
    val savedLocationLabel: String? = null,
    val originalSeriesCode: String? = null,
    val partyMastersLoaded: Boolean = false,
    val headerErrors: Map<String, String> = emptyMap(),
    val rowErrors: Map<String, Map<String, String>> = emptyMap(),
    val rowsError: String? = null,
    val error: String? = null,
    val baseline: String = "",
    val dirty: Boolean = false,
) {
    val isNew: Boolean get() = challanId == null
    val isEditingChallan: Boolean get() = challanId != null
    val isEditingDraft: Boolean get() = draftId != null
    val title: String
        get() = when {
            challanId != null -> "Edit challan $challanNo"
            draftId != null -> "Edit challan draft"
            else -> "New challan"
        }
}

fun ChallanFormUiState.seriesCode(): String =
    ChallanRules.seriesCodeFor(challanType, pickedSeries, customSeries)

fun ChallanFormUiState.typeSelectValue(): String =
    if (pickedSeries != null && customSeriesSettings.any { it.series == pickedSeries }) {
        "series:$pickedSeries"
    } else {
        challanType
    }

fun ChallanFormUiState.typeItems(): List<Pair<String, String>> = buildList {
    CHALLAN_TYPE_ITEMS.forEach { add(it.value to it.label) }
    customSeriesSettings.forEach { setting ->
        add("series:${setting.series}" to "${setting.label} (${setting.series})")
    }
}

fun ChallanFormUiState.partyLocations(): List<PartyLocationDto> {
    val record = parties.firstOrNull { it.id == partyId && (it.kind == "party" || it.kind == null) }
    if (record != null && record.locations.isNotEmpty()) return record.locations
    if (
        savedLocationId != null &&
        !savedLocationLabel.isNullOrBlank() &&
        partyId == savedPartyId &&
        deliveryLocationId == savedLocationId
    ) {
        return listOf(PartyLocationDto(id = savedLocationId, address = savedLocationLabel))
    }
    return emptyList()
}

fun ChallanFormUiState.activeLocationId(): String {
    val locations = partyLocations()
    if (!partyMastersLoaded) return deliveryLocationId
    return if (locations.any { it.id == deliveryLocationId }) deliveryLocationId else ChallanRules.NONE_LOCATION
}

fun ChallanFormUiState.locationLabel(): String {
    val active = activeLocationId()
    val selected = partyLocations().firstOrNull { it.id == active }
    if (selected != null) return selected.address
    return if (active == savedLocationId) savedLocationLabel.orEmpty() else ""
}

fun ChallanFormUiState.tareOptionsWithSelected(): List<TareItemSnapshotDto> {
    val list = tareOptions.toMutableList()
    tareItems.forEach { item ->
        if (list.none { it.id == item.id }) list.add(item)
    }
    return list
}

@HiltViewModel
class ChallanFormViewModel @Inject constructor(
    private val challanRepository: ChallanRepository,
    private val mastersRepository: MastersRepository,
    private val ordersRepository: OrdersRepository,
    private val seriesRepository: SeriesRepository,
) : ViewModel() {
    private val _state = MutableStateFlow(ChallanFormUiState())
    val state: StateFlow<ChallanFormUiState> = _state.asStateFlow()
    private var loadedKey: String? = null
    private var companyId: String? = null
    private var initialOrderId: String? = null
    private var orderSearchJob: Job? = null

    fun load(challanId: String?, draftId: String?, initialOrderId: String?, companyId: String?, startWithRow: Boolean) {
        val key = "${challanId ?: "new"}:${draftId ?: ""}:$companyId:$initialOrderId"
        if (loadedKey == key) return
        loadedKey = key
        this.companyId = companyId
        this.initialOrderId = initialOrderId
        _state.value = ChallanFormUiState(
            loading = challanId != null || draftId != null,
            challanId = challanId,
            draftId = draftId,
            orderId = if (challanId == null && draftId == null) initialOrderId else null,
            rows = if (challanId == null && draftId == null && startWithRow) listOf(ChallanRowDraft()) else emptyList(),
        )
        if (companyId == null) {
            _state.update { it.copy(loading = false, loadError = "Choose a company first.") }
            return
        }
        viewModelScope.launch {
            loadMasters(companyId)
            loadOrderOptions(companyId, reset = true)
            when {
                challanId != null -> {
                    val cached = challanRepository.cachedDetail(challanId)
                    if (cached != null) applyRecord(cached.record)
                    when (val result = challanRepository.fetchDetail(challanId, companyId)) {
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
                }
                draftId != null -> {
                    val cached = challanRepository.cachedDraft(draftId)
                    if (cached != null) applyDraft(cached)
                    when (val result = challanRepository.fetchDraft(draftId, companyId)) {
                        is ApiResult.Success -> {
                            applyDraft(result.data)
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
                }
                else -> {
                    _state.update { it.copy(loading = false) }
                    if (initialOrderId != null) {
                        when (val result = ordersRepository.fetchDetail(initialOrderId, companyId)) {
                            is ApiResult.Success -> {
                                val order = result.data.order
                                _state.update { current ->
                                    current.copy(
                                        orderNo = Formats.formatOrderNumber(order.number),
                                        partyId = current.partyId ?: order.partyId,
                                        orderOptions = listOf(
                                            OrderOptionDto(
                                                id = order.id,
                                                number = order.number,
                                                partyId = order.partyId,
                                                partyName = order.partyName,
                                            ),
                                        ) + current.orderOptions.filterNot { option -> option.id == order.id },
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
    }

    private suspend fun loadMasters(companyId: String) {
        mastersRepository.cachedMasters("party")?.let { parties ->
            _state.update { it.copy(parties = parties) }
        }
        mastersRepository.cachedMasters("color")?.let { colors ->
            _state.update { it.copy(colors = colors) }
        }
        mastersRepository.cachedQualities()?.let { qualities ->
            _state.update { it.copy(qualities = qualities) }
        }
        mastersRepository.cachedMasters("tare_item")?.let { tares ->
            _state.update { it.copy(tareOptions = tares.toTareOptions()) }
        }
        seriesRepository.cachedSettings(companyId)?.let { settings ->
            _state.update { it.copy(customSeriesSettings = settings.filter { row -> row.isCustom }) }
        }
        viewModelScope.launch {
            when (val result = mastersRepository.fetchMasters("party")) {
                is ApiResult.Success -> _state.update { it.copy(parties = result.data, partyMastersLoaded = true) }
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
        viewModelScope.launch {
            when (val result = seriesRepository.fetchSettings(companyId, Formats.todayIso())) {
                is ApiResult.Success -> _state.update { it.copy(customSeriesSettings = result.data.filter { row -> row.isCustom }) }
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

    private fun pickedSeriesFor(code: String): String? {
        if (code.isEmpty()) return null
        if (code == ChallanRules.LEGACY_RETURN_SERIES) return code
        return if (!ChallanRules.RESERVED_SERIES_CODES.contains(code)) code else null
    }

    private fun applyRecord(record: ChallanRecordDto) {
        val rows = record.rows.map { row ->
            ChallanRowDraft(
                key = row.key.ifBlank { UUID.randomUUID().toString() },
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
            )
        }
        _state.update {
            it.copy(
                challanId = record.id,
                challanNo = record.challanNo,
                revision = record.revision,
                challanType = if (record.challanType == "custom") "custom" else "delivery",
                pickedSeries = pickedSeriesFor(record.seriesCode),
                customHeading = record.customHeading.orEmpty(),
                customSeries = if (record.challanType == "custom") record.seriesCode.ifEmpty { "CH1" } else "CH1",
                date = record.date,
                partyId = record.partyId,
                deliveryLocationId = record.deliveryLocationId ?: ChallanRules.NONE_LOCATION,
                orderId = record.orderId,
                orderNo = record.orderNo.orEmpty(),
                remarks = record.remarks.orEmpty(),
                rows = rows,
                tareItems = record.tareItems,
                savedPartyId = record.partyId,
                savedPartyName = record.partyName,
                savedLocationId = record.deliveryLocationId,
                savedLocationLabel = record.deliveryLocationLabel,
                originalSeriesCode = record.seriesCode,
                loading = false,
                loadError = null,
            )
        }
        setBaseline()
    }

    private fun applyDraft(draft: ChallanDraftDto) {
        val rows = draft.rows.map { row ->
            ChallanRowDraft(
                key = row.key.ifBlank { UUID.randomUUID().toString() },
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
            )
        }
        _state.update {
            it.copy(
                draftId = draft.id,
                revision = draft.revision,
                challanType = if (draft.challanType == "custom") "custom" else "delivery",
                pickedSeries = pickedSeriesFor(draft.seriesCode),
                customHeading = draft.customHeading,
                customSeries = if (draft.challanType == "custom") draft.seriesCode.ifEmpty { "CH1" } else "CH1",
                date = draft.date,
                partyId = draft.partyId,
                deliveryLocationId = draft.deliveryLocationId ?: ChallanRules.NONE_LOCATION,
                orderId = draft.orderId,
                orderNo = draft.orderNo,
                remarks = draft.remarks,
                rows = rows,
                tareItems = draft.tareItems,
                savedPartyId = draft.partyId,
                savedPartyName = draft.partyName,
                savedLocationId = draft.deliveryLocationId,
                savedLocationLabel = draft.deliveryLocationLabel,
                originalSeriesCode = null,
                loading = false,
                loadError = null,
            )
        }
        setBaseline()
    }

    private fun snapshot(state: ChallanFormUiState): String = listOf(
        state.challanType,
        state.pickedSeries,
        state.customHeading,
        state.customSeries,
        state.date,
        state.partyId,
        state.orderId,
        state.deliveryLocationId,
        state.remarks,
        state.tareItems,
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

    fun onChallanTypeSelect(value: String) {
        if (value.startsWith("series:")) {
            val code = value.removePrefix("series:")
            val setting = _state.value.customSeriesSettings.firstOrNull { it.series == code } ?: return
            val nextType = setting.challanType ?: "custom"
            _state.update { current ->
                current.copy(
                    pickedSeries = code,
                    challanType = nextType,
                    customSeries = code,
                    customHeading = setting.label,
                    orderId = if (nextType == "custom") null else current.orderId,
                    orderNo = if (nextType == "custom") "" else current.orderNo,
                    headerErrors = current.headerErrors - "customHeading" - "customSeries",
                )
            }
        } else if (value == "delivery" || value == "custom") {
            _state.update { current ->
                current.copy(
                    pickedSeries = null,
                    challanType = value,
                    orderId = if (value == "custom") null else current.orderId,
                    orderNo = if (value == "custom") "" else current.orderNo,
                    headerErrors = current.headerErrors - "customHeading" - "customSeries",
                )
            }
        }
        updateDirty()
    }

    fun onCustomHeadingChange(value: String) {
        _state.update { it.copy(customHeading = value.take(80), headerErrors = it.headerErrors - "customHeading") }
        updateDirty()
    }

    fun onCustomSeriesChange(value: String) {
        _state.update { it.copy(customSeries = value.uppercase().take(16), headerErrors = it.headerErrors - "customSeries") }
        updateDirty()
    }

    fun onPartyChange(id: String?) {
        _state.update { current ->
            current.copy(
                partyId = id,
                deliveryLocationId = if (id != current.partyId) ChallanRules.NONE_LOCATION else current.deliveryLocationId,
                headerErrors = current.headerErrors - "partyId",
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
                orderNo = if (id == null) {
                    ""
                } else {
                    option?.takeIf { it.number > 0 }?.let { Formats.formatOrderNumber(it.number) } ?: current.orderNo
                },
                partyId = if (id != null && current.partyId == null && !option?.partyId.isNullOrBlank()) {
                    option?.partyId
                } else {
                    current.partyId
                },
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
            when (val result = ordersRepository.fetchOptions(company, q = current.orderSearch.takeIf { it.isNotBlank() }, cursor = cursor)) {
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
        _state.update { it.copy(orderOptionsLoading = true, orderSearch = q.orEmpty()) }
        when (val result = ordersRepository.fetchOptions(company, q = q?.trim()?.takeIf { it.isNotEmpty() })) {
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

    fun onRemarksChange(value: String) {
        _state.update { it.copy(remarks = value.take(500)) }
        updateDirty()
    }

    fun onReasonChange(value: String) {
        _state.update { it.copy(reason = value.take(1000), headerErrors = it.headerErrors - "reason") }
        updateDirty()
    }

    fun onTareItemsChange(items: List<TareItemSnapshotDto>) {
        _state.update { it.copy(tareItems = items) }
        updateDirty()
    }

    fun addRow(row: ChallanRowDraft = ChallanRowDraft()) {
        _state.update { current ->
            if (current.rows.size >= 100) current
            else current.copy(rows = current.rows + row, rowsError = null)
        }
        updateDirty()
    }

    fun updateRow(key: String, row: ChallanRowDraft) {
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

    private fun colorNameById(state: ChallanFormUiState): Map<String, String> {
        val map = mutableMapOf<String, String>()
        state.colors.filter { it.kind == "color" || it.kind == null }.forEach { map[it.id] = it.name }
        state.rows.forEach { row ->
            val colorId = row.colorId
            if (colorId != null && !map.containsKey(colorId) && row.colorLabel.isNotBlank()) {
                map[colorId] = row.colorLabel
            }
        }
        return map
    }

    fun save(printAfterSave: Boolean = false) {
        val current = _state.value
        val company = companyId
        if (company == null || current.saving || current.draftSaving) return
        val headerErrors = mutableMapOf<String, String>()
        if (current.isEditingChallan && current.reason.trim().isEmpty()) {
            headerErrors["reason"] = "Enter a reason for these changes."
        }
        if (!OrderFormRules.isValidDate(current.date)) {
            headerErrors["date"] = "Choose a valid challan date."
        }
        if (current.partyId == null) {
            headerErrors["partyId"] = "Choose a party."
        }
        if (current.challanType == "custom") {
            if (current.customHeading.trim().isEmpty()) {
                headerErrors["customHeading"] = "Enter a custom challan heading."
            }
            if (current.pickedSeries == null) {
                val normalized = current.customSeries.trim().uppercase()
                val legacyRt1 = normalized == ChallanRules.LEGACY_RETURN_SERIES &&
                    current.originalSeriesCode == ChallanRules.LEGACY_RETURN_SERIES
                if (!ChallanRules.SERIES_PATTERN.matches(normalized)) {
                    headerErrors["customSeries"] = "Use 1 to 16 letters, digits, slash or hyphen."
                } else if (ChallanRules.RESERVED_SERIES_CODES.contains(normalized) && !legacyRt1) {
                    headerErrors["customSeries"] = "This series code is reserved. Choose a custom code."
                }
            }
        }
        val rowErrors = mutableMapOf<String, Map<String, String>>()
        current.rows.forEach { row ->
            val issues = ChallanRules.validateRow(row, current.tareItems)
            if (issues.isNotEmpty()) rowErrors[row.key] = issues
        }
        val rowsError = if (current.rows.isEmpty()) "Add at least one item." else null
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
        val partyId = current.partyId ?: return
        val partyName = current.parties.firstOrNull { it.id == partyId }?.name
            ?: current.savedPartyName
            ?: "Party"
        val activeLocationId = current.activeLocationId()
        val locationLabel = current.locationLabel()
        val colorNames = colorNameById(current)
        val fields = ChallanFieldsInput(
            companyId = company,
            challanType = current.challanType,
            seriesCode = current.seriesCode(),
            customHeading = if (current.challanType == "custom") current.customHeading.trim() else "",
            date = current.date,
            partyId = partyId,
            partyName = partyName,
            orderId = if (current.challanType == "custom") null else current.orderId,
            orderNo = if (current.challanType == "custom") "" else if (current.orderId != null) current.orderNo else "",
            deliveryLocationId = activeLocationId.takeIf { it != ChallanRules.NONE_LOCATION },
            deliveryLocationLabel = if (activeLocationId == ChallanRules.NONE_LOCATION) "" else locationLabel,
            tareItems = current.tareItems,
            remarks = current.remarks.trim(),
            rows = current.rows.map { row ->
                val colorLabel = if (row.colorId != null) {
                    colorNames[row.colorId] ?: row.colorLabel
                } else {
                    ""
                }
                ChallanRowInput(
                    key = row.key,
                    boxNo = row.boxNo.trim(),
                    lotNo = row.lotNo.trim(),
                    denier = row.denier.trim(),
                    colorId = row.colorId,
                    colorLabel = colorLabel,
                    bags = row.bags.trim(),
                    cones = row.cones.trim(),
                    grossKg = JobWorkMath.formatKgInput(ChallanRules.typedKg(row.grossKg) ?: 0.0),
                    baseTareKg = if (row.baseTareKg.trim().isEmpty()) "" else JobWorkMath.formatKgInput(ChallanRules.typedKg(row.baseTareKg) ?: 0.0),
                    lessKg = if (row.lessKg == null) {
                        null
                    } else if (row.lessKg.trim().isEmpty()) {
                        ""
                    } else {
                        JobWorkMath.formatKgInput(ChallanRules.typedKg(row.lessKg) ?: 0.0)
                    },
                )
            },
        )
        val body = OperationBodies.challanSaveBody(
            fields = fields,
            revision = if (current.isNew) null else current.revision,
            reason = current.reason,
            draftId = current.draftId,
        )
        viewModelScope.launch {
            _state.update { it.copy(saving = true, printAfterSave = printAfterSave, error = null) }
            when (val result = challanRepository.saveChallan(current.challanId, company, body)) {
                is ApiResult.Success -> _state.update {
                    it.copy(
                        saving = false,
                        savedId = result.data.id,
                        printAfterSave = printAfterSave,
                        error = null,
                    )
                }
                is ApiResult.Failure -> _state.update {
                    it.copy(saving = false, error = result.message)
                }
            }
        }
    }

    fun saveDraft() {
        val current = _state.value
        val company = companyId
        if (company == null || current.saving || current.draftSaving || current.isEditingChallan) return
        val partyName = current.parties.firstOrNull { it.id == current.partyId }?.name
            ?: current.savedPartyName
            ?: ""
        val activeLocationId = current.activeLocationId()
        val locationLabel = current.locationLabel()
        val colorNames = colorNameById(current)
        val fields = ChallanDraftFieldsInput(
            companyId = company,
            challanType = current.challanType,
            seriesCode = current.seriesCode(),
            customHeading = current.customHeading.trim(),
            date = current.date,
            partyId = current.partyId,
            partyName = partyName,
            orderId = if (current.challanType == "custom") null else current.orderId,
            orderNo = if (current.challanType == "custom") "" else if (current.orderId != null) current.orderNo else "",
            deliveryLocationId = activeLocationId.takeIf { it != ChallanRules.NONE_LOCATION },
            deliveryLocationLabel = if (activeLocationId == ChallanRules.NONE_LOCATION) "" else locationLabel,
            tareItems = current.tareItems,
            remarks = current.remarks.trim(),
            rows = current.rows.map { row ->
                val colorLabel = if (row.colorId != null) {
                    colorNames[row.colorId] ?: row.colorLabel
                } else {
                    ""
                }
                ChallanDraftRowInput(
                    key = row.key,
                    boxNo = row.boxNo.trim(),
                    lotNo = row.lotNo.trim(),
                    denier = row.denier.trim(),
                    colorId = row.colorId,
                    colorLabel = colorLabel,
                    bags = row.bags.trim(),
                    cones = row.cones.trim(),
                    grossKg = row.grossKg.trim(),
                    baseTareKg = row.baseTareKg.trim(),
                    lessKg = row.lessKg,
                )
            },
        )
        val body = OperationBodies.challanDraftBody(
            fields = fields,
            revision = if (current.draftId != null) current.revision else null,
        )
        viewModelScope.launch {
            _state.update { it.copy(draftSaving = true, error = null) }
            when (val result = challanRepository.saveDraft(current.draftId, company, body)) {
                is ApiResult.Success -> _state.update {
                    it.copy(draftSaving = false, draftSaved = true, error = null)
                }
                is ApiResult.Failure -> _state.update {
                    it.copy(draftSaving = false, error = result.message)
                }
            }
        }
    }

    fun retryLoad() {
        val current = _state.value
        loadedKey = null
        load(current.challanId, current.draftId, initialOrderId, companyId, startWithRow = current.rows.isNotEmpty())
    }
}
