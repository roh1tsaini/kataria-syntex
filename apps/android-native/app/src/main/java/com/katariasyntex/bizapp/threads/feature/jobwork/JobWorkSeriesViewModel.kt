package com.katariasyntex.bizapp.threads.feature.jobwork

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.katariasyntex.bizapp.threads.core.data.OperationBodies
import com.katariasyntex.bizapp.threads.core.data.SeriesRepository
import com.katariasyntex.bizapp.threads.core.data.SeriesSettingInput
import com.katariasyntex.bizapp.threads.core.designsystem.PickerOption
import com.katariasyntex.bizapp.threads.core.network.ApiResult
import com.katariasyntex.bizapp.threads.core.network.ChallanSeriesSettingDto
import com.katariasyntex.bizapp.threads.core.util.Formats
import com.katariasyntex.bizapp.threads.core.util.JobWorkMath
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

data class SeriesRow(
    val series: String,
    val challanType: String?,
    val label: String,
    val terms: String,
    val prefix: String?,
    val suffix: String,
    val isCustom: Boolean,
    val resetOnFinancialYear: Boolean,
    val financialYear: String,
    val nextNumber: String,
)

data class PendingSeriesDraft(
    val code: String,
    val label: String,
    val challanType: String,
    val resetOnFinancialYear: Boolean,
    val terms: String,
    val prefix: String,
    val suffix: String,
)

data class AddSeriesDraft(
    val code: String = "",
    val label: String = "",
    val challanType: String = "custom",
    val resetOnFinancialYear: Boolean = false,
    val terms: String = "",
    val prefix: String = "",
    val suffix: String = "",
)

data class JobWorkSeriesUiState(
    val loading: Boolean = true,
    val refreshing: Boolean = false,
    val error: String? = null,
    val rows: List<SeriesRow> = emptyList(),
    val resetOverrides: Map<String, Boolean> = emptyMap(),
    val termsOverrides: Map<String, String> = emptyMap(),
    val prefixOverrides: Map<String, String> = emptyMap(),
    val suffixOverrides: Map<String, String> = emptyMap(),
    val pendingSeries: List<PendingSeriesDraft> = emptyList(),
    val selectedCode: String? = null,
    val adding: Boolean = false,
    val addDraft: AddSeriesDraft = AddSeriesDraft(),
    val addError: String? = null,
    val saving: Boolean = false,
    val saveError: String? = null,
    val savedNotice: String? = null,
)

object SeriesRules {
    const val MAX_PREFIX_LENGTH = 24
    const val MAX_SUFFIX_LENGTH = 24
    const val MAX_TERMS_LENGTH = 4000
    const val MAX_LABEL_LENGTH = 80
    const val MAX_CODE_LENGTH = 16
    const val LOAD_ERROR = "Could not load series settings. Check your connection."
    const val SAVE_ERROR = "Could not save challan series settings."
    const val SAVED_NOTICE = "Challan series saved"
    const val NO_COMPANY_NOTICE = "Pick a company to manage challan numbering."
    const val CODE_SHAPE_ERROR = "Use 1 to 16 uppercase letters, digits, slash or hyphen."
    const val CODE_RESERVED_ERROR = "This series code is reserved. Choose a custom code."
    const val CODE_DUPLICATE_ERROR = "This series code is already in the list."
    const val LABEL_REQUIRED_ERROR = "Enter a name or heading for this series."

    val RESERVED_CODES: Set<String> = setOf("DC1", "CH1", "JW1", "JWR", "RT1")
    val CODE_PATTERN = Regex("^[A-Z0-9/-]{1,16}$")
    val JOB_WORK_LABELS: Map<String, String> = mapOf(
        "JW1" to "Job Work Challan",
        "JWR" to "Job Work Receive",
    )
    val CHALLAN_TYPE_LABELS: Map<String, String> = mapOf(
        "delivery" to "Delivery",
        "custom" to "Custom",
    )

    fun displayLabel(row: SeriesRow): String = JOB_WORK_LABELS[row.series] ?: row.label

    fun challanTypeLabel(type: String?): String = CHALLAN_TYPE_LABELS[type] ?: "Custom"

    fun withJobWorkRows(settings: List<ChallanSeriesSettingDto>): List<SeriesRow> {
        val rows = settings.map { dto ->
            SeriesRow(
                series = dto.series,
                challanType = dto.challanType,
                label = dto.label,
                terms = dto.terms,
                prefix = dto.prefix,
                suffix = dto.suffix,
                isCustom = dto.isCustom,
                resetOnFinancialYear = dto.resetOnFinancialYear,
                financialYear = dto.financialYear,
                nextNumber = dto.nextNumber,
            )
        }.toMutableList()
        val financialYear = rows.firstOrNull()?.financialYear.orEmpty()
        listOf("JW1", "JWR").forEach { code ->
            if (rows.none { it.series == code }) {
                rows.add(
                    SeriesRow(
                        series = code,
                        challanType = "custom",
                        label = JOB_WORK_LABELS[code].orEmpty(),
                        terms = "",
                        prefix = code,
                        suffix = "",
                        isCustom = false,
                        resetOnFinancialYear = false,
                        financialYear = financialYear,
                        nextNumber = "$code-1",
                    ),
                )
            }
        }
        return rows
    }

    fun validateNewSeries(code: String, label: String, existingCodes: Set<String>): String? {
        if (!CODE_PATTERN.matches(code)) return CODE_SHAPE_ERROR
        if (RESERVED_CODES.contains(code)) return CODE_RESERVED_ERROR
        if (existingCodes.contains(code)) return CODE_DUPLICATE_ERROR
        if (label.trim().isEmpty()) return LABEL_REQUIRED_ERROR
        return null
    }
}

fun JobWorkSeriesUiState.resetValue(row: SeriesRow): Boolean =
    resetOverrides[row.series] ?: row.resetOnFinancialYear

fun JobWorkSeriesUiState.termsValue(row: SeriesRow): String =
    termsOverrides[row.series] ?: row.terms

fun JobWorkSeriesUiState.originalPrefix(row: SeriesRow): String = row.prefix ?: row.series

fun JobWorkSeriesUiState.prefixValue(row: SeriesRow): String =
    prefixOverrides[row.series] ?: originalPrefix(row)

fun JobWorkSeriesUiState.suffixValue(row: SeriesRow): String =
    suffixOverrides[row.series] ?: row.suffix

fun JobWorkSeriesUiState.changedRows(): List<SeriesRow> = rows.filter { row ->
    resetValue(row) != row.resetOnFinancialYear ||
        termsValue(row) != row.terms ||
        prefixValue(row) != originalPrefix(row) ||
        suffixValue(row) != row.suffix
}

fun JobWorkSeriesUiState.hasChanges(): Boolean = changedRows().isNotEmpty() || pendingSeries.isNotEmpty()

fun JobWorkSeriesUiState.addDraftDirty(): Boolean =
    adding && (
        addDraft.code.isNotBlank() ||
            addDraft.label.isNotBlank() ||
            addDraft.prefix.isNotBlank() ||
            addDraft.suffix.isNotBlank() ||
            addDraft.terms.isNotBlank()
        )

fun JobWorkSeriesUiState.isDirty(): Boolean = hasChanges() || addDraftDirty()

fun JobWorkSeriesUiState.selectedRow(): SeriesRow? =
    rows.firstOrNull { it.series == selectedCode } ?: rows.firstOrNull()

fun JobWorkSeriesUiState.selectedPending(): PendingSeriesDraft? =
    pendingSeries.firstOrNull { it.code == selectedCode }

fun JobWorkSeriesUiState.existingCodes(): Set<String> =
    (rows.map { it.series } + pendingSeries.map { it.code }).toSet()

fun JobWorkSeriesUiState.seriesChoices(): List<PickerOption> = buildList {
    rows.forEach { row ->
        add(PickerOption(row.series, "${row.series} ${SeriesRules.displayLabel(row)}"))
    }
    pendingSeries.forEach { draft ->
        add(PickerOption(draft.code, "${draft.code} ${draft.label}"))
    }
}

fun JobWorkSeriesUiState.previewFor(row: SeriesRow): String {
    val currentPrefix = originalPrefix(row)
    val currentSuffix = row.suffix
    val sequence = JobWorkMath.sequenceFromNextNumber(row.nextNumber, currentPrefix, currentSuffix, row.series)
    return JobWorkMath.formatOperationNumber(prefixValue(row), sequence, suffixValue(row))
}

fun JobWorkSeriesUiState.previewFor(draft: PendingSeriesDraft): String =
    JobWorkMath.formatOperationNumber(draft.prefix, 1, draft.suffix)

@HiltViewModel
class JobWorkSeriesViewModel @Inject constructor(
    private val seriesRepository: SeriesRepository,
) : ViewModel() {
    private val _state = MutableStateFlow(JobWorkSeriesUiState())
    val state: StateFlow<JobWorkSeriesUiState> = _state.asStateFlow()
    private var loadedCompany: String? = null

    fun load(companyId: String?) {
        if (companyId == null) {
            _state.update { it.copy(loading = false, rows = emptyList(), error = null) }
            return
        }
        if (loadedCompany == companyId && _state.value.rows.isNotEmpty()) return
        loadedCompany = companyId
        viewModelScope.launch {
            val cached = seriesRepository.cachedSettings(companyId)
            if (cached != null) {
                _state.update { it.withRows(SeriesRules.withJobWorkRows(cached)).copy(loading = false) }
            }
            fetch(companyId, showRefresh = false)
        }
    }

    fun refresh(companyId: String?) {
        if (companyId == null) return
        viewModelScope.launch { fetch(companyId, showRefresh = true) }
    }

    fun onResume(companyId: String?) {
        if (companyId != null && loadedCompany == companyId && _state.value.rows.isNotEmpty() && !_state.value.loading) {
            refresh(companyId)
        }
    }

    fun onBackOnline(companyId: String?) {
        if (companyId != null && (_state.value.error != null || _state.value.rows.isEmpty())) {
            refresh(companyId)
        }
    }

    private suspend fun fetch(companyId: String, showRefresh: Boolean) {
        _state.update {
            it.copy(
                loading = it.rows.isEmpty(),
                refreshing = showRefresh && it.rows.isNotEmpty(),
                error = null,
            )
        }
        when (val result = seriesRepository.fetchSettings(companyId, Formats.todayIso())) {
            is ApiResult.Success -> _state.update {
                it.withRows(SeriesRules.withJobWorkRows(result.data))
                    .copy(loading = false, refreshing = false, error = null)
            }
            is ApiResult.Failure -> _state.update {
                it.copy(
                    loading = false,
                    refreshing = false,
                    error = if (it.rows.isEmpty()) SeriesRules.LOAD_ERROR else null,
                )
            }
        }
    }

    fun selectSeries(code: String) {
        _state.update { it.copy(selectedCode = code, adding = false, addError = null, savedNotice = null) }
    }

    fun beginAdd() {
        _state.update {
            it.copy(
                adding = true,
                addDraft = AddSeriesDraft(),
                addError = null,
                savedNotice = null,
            )
        }
    }

    fun cancelAdd() {
        _state.update { it.copy(adding = false, addDraft = AddSeriesDraft(), addError = null) }
    }

    fun updateAddDraft(transform: (AddSeriesDraft) -> AddSeriesDraft) {
        _state.update {
            it.copy(addDraft = transform(it.addDraft), addError = null, savedNotice = null)
        }
    }

    fun addSeries() {
        val current = _state.value
        val code = current.addDraft.code.trim().uppercase()
        val error = SeriesRules.validateNewSeries(code, current.addDraft.label, current.existingCodes())
        if (error != null) {
            _state.update { it.copy(addError = error) }
            return
        }
        val draft = current.addDraft
        val pending = PendingSeriesDraft(
            code = code,
            label = draft.label.trim(),
            challanType = draft.challanType,
            resetOnFinancialYear = draft.resetOnFinancialYear,
            terms = draft.terms,
            prefix = draft.prefix.trim(),
            suffix = draft.suffix.trim(),
        )
        _state.update {
            it.copy(
                pendingSeries = it.pendingSeries + pending,
                selectedCode = code,
                adding = false,
                addDraft = AddSeriesDraft(),
                addError = null,
                savedNotice = null,
            )
        }
    }

    fun removePending(code: String) {
        _state.update { state ->
            val remaining = state.pendingSeries.filterNot { it.code == code }
            val nextSelected = if (state.selectedCode == code) {
                state.rows.firstOrNull()?.series
            } else {
                state.selectedCode
            }
            state.copy(pendingSeries = remaining, selectedCode = nextSelected, savedNotice = null)
        }
    }

    fun updatePending(code: String, transform: (PendingSeriesDraft) -> PendingSeriesDraft) {
        _state.update { state ->
            state.copy(
                pendingSeries = state.pendingSeries.map { draft ->
                    if (draft.code == code) transform(draft) else draft
                },
                savedNotice = null,
            )
        }
    }

    fun setReset(series: String, value: Boolean) {
        _state.update {
            it.copy(resetOverrides = it.resetOverrides + (series to value), savedNotice = null)
        }
    }

    fun setTerms(series: String, value: String) {
        _state.update {
            it.copy(termsOverrides = it.termsOverrides + (series to value.take(SeriesRules.MAX_TERMS_LENGTH)), savedNotice = null)
        }
    }

    fun setPrefix(series: String, value: String) {
        _state.update {
            it.copy(prefixOverrides = it.prefixOverrides + (series to value.take(SeriesRules.MAX_PREFIX_LENGTH)), savedNotice = null)
        }
    }

    fun setSuffix(series: String, value: String) {
        _state.update {
            it.copy(suffixOverrides = it.suffixOverrides + (series to value.take(SeriesRules.MAX_SUFFIX_LENGTH)), savedNotice = null)
        }
    }

    fun save(companyId: String?) {
        val current = _state.value
        if (current.saving || companyId == null || !current.hasChanges()) return
        val changed = current.changedRows().map { row ->
            val originalPrefix = current.originalPrefix(row)
            val prefix = current.prefixValue(row)
            SeriesSettingInput(
                series = row.series,
                resetOnFinancialYear = current.resetValue(row),
                label = if (row.isCustom) row.label else "",
                challanType = if (row.isCustom) row.challanType else null,
                terms = current.termsValue(row),
                prefix = if (prefix != originalPrefix) prefix.trim() else null,
                suffix = current.suffixValue(row).trim(),
            )
        }
        val added = current.pendingSeries.map { draft ->
            SeriesSettingInput(
                series = draft.code,
                resetOnFinancialYear = draft.resetOnFinancialYear,
                label = draft.label,
                challanType = draft.challanType,
                terms = draft.terms,
                prefix = draft.prefix.trim(),
                suffix = draft.suffix.trim(),
            )
        }
        val payload = changed + added
        viewModelScope.launch {
            _state.update { it.copy(saving = true, saveError = null, savedNotice = null) }
            val body = OperationBodies.seriesSettingsBody(companyId, payload)
            when (val result = seriesRepository.saveSettings(companyId, body)) {
                is ApiResult.Success -> _state.update { state ->
                    state.withRows(SeriesRules.withJobWorkRows(result.data))
                        .copy(
                            saving = false,
                            saveError = null,
                            savedNotice = SeriesRules.SAVED_NOTICE,
                            resetOverrides = emptyMap(),
                            termsOverrides = emptyMap(),
                            prefixOverrides = emptyMap(),
                            suffixOverrides = emptyMap(),
                            pendingSeries = emptyList(),
                            adding = false,
                            addDraft = AddSeriesDraft(),
                            addError = null,
                        )
                }
                is ApiResult.Failure -> _state.update {
                    it.copy(
                        saving = false,
                        saveError = result.message.ifBlank { SeriesRules.SAVE_ERROR },
                    )
                }
            }
        }
    }

    fun clearSaveError() {
        _state.update { it.copy(saveError = null) }
    }

    fun clearSavedNotice() {
        _state.update { it.copy(savedNotice = null) }
    }

    private fun JobWorkSeriesUiState.withRows(newRows: List<SeriesRow>): JobWorkSeriesUiState {
        val codes = (newRows.map { it.series } + pendingSeries.map { it.code }).toSet()
        val nextSelected = selectedCode?.takeIf { codes.contains(it) } ?: newRows.firstOrNull()?.series
        return copy(rows = newRows, selectedCode = nextSelected)
    }
}
