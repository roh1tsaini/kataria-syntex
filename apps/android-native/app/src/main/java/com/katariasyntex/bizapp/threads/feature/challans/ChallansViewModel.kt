package com.katariasyntex.bizapp.threads.feature.challans

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.katariasyntex.bizapp.threads.core.data.ChallanQuery
import com.katariasyntex.bizapp.threads.core.data.ChallanRepository
import com.katariasyntex.bizapp.threads.core.network.ApiResult
import com.katariasyntex.bizapp.threads.core.network.ChallanDraftDto
import com.katariasyntex.bizapp.threads.core.network.ChallanRecordDto
import com.katariasyntex.bizapp.threads.core.network.ChallanSummaryDto
import com.katariasyntex.bizapp.threads.core.network.OperationCursorDto
import com.katariasyntex.bizapp.threads.core.print.PrintDocument
import com.katariasyntex.bizapp.threads.core.print.PrintService
import com.katariasyntex.bizapp.threads.feature.jobwork.JobWorkFilters
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

data class ChallansUiState(
    val loading: Boolean = true,
    val refreshing: Boolean = false,
    val loadingMore: Boolean = false,
    val records: List<ChallanRecordDto> = emptyList(),
    val summary: ChallanSummaryDto = ChallanSummaryDto(),
    val next: OperationCursorDto? = null,
    val search: String = "",
    val filter: ChallanFilter = ChallanFilter(),
    val sort: ChallanSort = CHALLAN_SORT_OPTIONS[0],
    val drafts: List<ChallanDraftDto> = emptyList(),
    val draftsLoading: Boolean = true,
    val draftsError: String? = null,
    val error: String? = null,
    val loadMoreError: String? = null,
    val fromCache: Boolean = false,
    val actionError: String? = null,
    val actionBusyId: String? = null,
    val printBusyId: String? = null,
    val printError: String? = null,
    val loaded: Boolean = false,
) {
    val hasActiveFilters: Boolean
        get() = filter.challanType != null || JobWorkFilters.periodActive(filter.period) || search.isNotBlank()
}

@HiltViewModel
class ChallansViewModel @Inject constructor(
    private val challanRepository: ChallanRepository,
    private val printService: PrintService,
) : ViewModel() {
    private val _state = MutableStateFlow(ChallansUiState())
    val state: StateFlow<ChallansUiState> = _state.asStateFlow()
    private var loadedCompany: String? = null
    private var searchJob: Job? = null

    fun load(companyId: String?) {
        if (companyId == null) {
            _state.update {
                it.copy(
                    loading = false,
                    records = emptyList(),
                    drafts = emptyList(),
                    error = null,
                    draftsError = null,
                    loaded = false,
                )
            }
            return
        }
        if (loadedCompany == companyId && _state.value.loaded) return
        val switching = loadedCompany != null && loadedCompany != companyId
        loadedCompany = companyId
        if (switching) {
            _state.update {
                it.copy(
                    records = emptyList(),
                    summary = ChallanSummaryDto(),
                    next = null,
                    drafts = emptyList(),
                    draftsLoading = true,
                    draftsError = null,
                    search = "",
                    filter = ChallanFilter(),
                    sort = CHALLAN_SORT_OPTIONS[0],
                    loading = true,
                    error = null,
                    loadMoreError = null,
                    fromCache = false,
                    loaded = false,
                )
            }
        }
        viewModelScope.launch {
            if (isDefaultQuery(companyId)) {
                val cached = challanRepository.cachedList(companyId)
                if (cached != null && _state.value.records.isEmpty()) {
                    _state.update {
                        it.copy(
                            records = cached.records,
                            summary = cached.summary,
                            next = cached.next,
                            loading = false,
                            fromCache = true,
                        )
                    }
                }
            }
            val cachedDrafts = challanRepository.cachedDrafts(companyId)
            if (cachedDrafts != null && _state.value.drafts.isEmpty()) {
                _state.update { it.copy(drafts = cachedDrafts, draftsLoading = false) }
            }
            fetchList(companyId, showRefresh = false)
            fetchDrafts(companyId)
        }
    }

    private fun query(companyId: String, cursor: OperationCursorDto? = null): ChallanQuery {
        val current = _state.value
        val bounds = JobWorkFilters.periodBounds(current.filter.period)
        return ChallanQuery(
            companyId = companyId,
            q = current.search.trim().takeIf { it.isNotEmpty() },
            first = bounds?.first,
            last = bounds?.last,
            challanType = current.filter.challanType,
            sort = current.sort.key,
            direction = current.sort.direction,
            cursor = cursor,
        )
    }

    private fun isDefaultQuery(companyId: String): Boolean {
        val query = query(companyId)
        return query.q == null && query.first == null && query.last == null &&
            query.challanType == null && query.sort == "date" && query.direction == "desc"
    }

    private suspend fun fetchList(companyId: String, showRefresh: Boolean) {
        _state.update {
            it.copy(
                loading = it.records.isEmpty() && !showRefresh,
                refreshing = showRefresh && it.records.isNotEmpty(),
                error = null,
                loadMoreError = null,
            )
        }
        when (val result = challanRepository.fetchList(query(companyId))) {
            is ApiResult.Success -> _state.update {
                it.copy(
                    records = result.data.records,
                    summary = result.data.summary,
                    next = result.data.next,
                    loading = false,
                    refreshing = false,
                    error = null,
                    fromCache = false,
                    loaded = true,
                )
            }
            is ApiResult.Failure -> _state.update {
                it.copy(
                    loading = false,
                    refreshing = false,
                    error = if (it.records.isEmpty()) result.message else null,
                    loaded = true,
                )
            }
        }
    }

    private suspend fun fetchDrafts(companyId: String) {
        _state.update { it.copy(draftsLoading = it.drafts.isEmpty(), draftsError = null) }
        when (val result = challanRepository.fetchDrafts(companyId, kind = "challan")) {
            is ApiResult.Success -> _state.update {
                it.copy(drafts = result.data, draftsLoading = false, draftsError = null)
            }
            is ApiResult.Failure -> _state.update {
                it.copy(draftsLoading = false, draftsError = result.message)
            }
        }
    }

    fun refresh(companyId: String?) {
        if (companyId == null) return
        loadedCompany = companyId
        viewModelScope.launch {
            fetchList(companyId, showRefresh = true)
            fetchDrafts(companyId)
        }
    }

    fun onResume(companyId: String?) {
        if (companyId != null && loadedCompany == companyId && _state.value.loaded && !_state.value.loading) {
            refresh(companyId)
        }
    }

    fun onBackOnline(companyId: String?) {
        if (companyId != null && (_state.value.error != null || _state.value.fromCache || _state.value.draftsError != null)) {
            refresh(companyId)
        }
    }

    fun onSearchChange(companyId: String?, value: String) {
        _state.update { it.copy(search = value) }
        searchJob?.cancel()
        searchJob = viewModelScope.launch {
            delay(350)
            if (companyId != null) {
                loadedCompany = companyId
                fetchList(companyId, showRefresh = false)
            }
        }
    }

    fun applyFilter(companyId: String?, filter: ChallanFilter, sort: ChallanSort) {
        if (companyId == null) return
        _state.update { it.copy(filter = filter, sort = sort) }
        loadedCompany = companyId
        viewModelScope.launch { fetchList(companyId, showRefresh = false) }
    }

    fun clearFilters(companyId: String?) {
        if (companyId == null) return
        searchJob?.cancel()
        _state.update {
            it.copy(
                search = "",
                filter = ChallanFilter(),
                sort = CHALLAN_SORT_OPTIONS[0],
            )
        }
        loadedCompany = companyId
        viewModelScope.launch { fetchList(companyId, showRefresh = false) }
    }

    fun loadMore(companyId: String?) {
        val current = _state.value
        if (companyId == null || current.loadingMore || current.loading) return
        val cursor = current.next ?: return
        viewModelScope.launch {
            _state.update { it.copy(loadingMore = true, loadMoreError = null) }
            when (val result = challanRepository.fetchList(query(companyId, cursor))) {
                is ApiResult.Success -> _state.update { state ->
                    val existing = state.records.map { it.id }.toSet()
                    state.copy(
                        records = state.records + result.data.records.filter { it.id !in existing },
                        summary = result.data.summary,
                        next = result.data.next,
                        loadingMore = false,
                        loadMoreError = null,
                    )
                }
                is ApiResult.Failure -> _state.update {
                    it.copy(loadingMore = false, loadMoreError = result.message)
                }
            }
        }
    }

    fun deleteChallan(companyId: String?, record: ChallanRecordDto) {
        if (companyId == null || _state.value.actionBusyId != null) return
        viewModelScope.launch {
            _state.update { it.copy(actionBusyId = record.id, actionError = null) }
            when (val result = challanRepository.deleteChallan(record.id, companyId, record.revision)) {
                is ApiResult.Success -> {
                    _state.update { state ->
                        state.copy(
                            actionBusyId = null,
                            records = state.records.filterNot { it.id == record.id },
                        )
                    }
                    refresh(companyId)
                }
                is ApiResult.Failure -> _state.update {
                    it.copy(actionBusyId = null, actionError = result.message)
                }
            }
        }
    }

    fun deleteDraft(companyId: String?, draft: ChallanDraftDto) {
        if (companyId == null || _state.value.actionBusyId != null) return
        viewModelScope.launch {
            _state.update { it.copy(actionBusyId = draft.id, actionError = null) }
            when (val result = challanRepository.deleteDraft(draft.id, companyId)) {
                is ApiResult.Success -> _state.update { state ->
                    state.copy(
                        actionBusyId = null,
                        drafts = state.drafts.filterNot { it.id == draft.id },
                    )
                }
                is ApiResult.Failure -> _state.update {
                    it.copy(actionBusyId = null, actionError = result.message)
                }
            }
        }
    }

    suspend fun buildPrintDocument(record: ChallanRecordDto, triplicate: Boolean): PrintDocument? {
        _state.update { it.copy(printBusyId = record.id, printError = null) }
        return try {
            val document = printService.challanDocument(record, triplicate)
            _state.update { it.copy(printBusyId = null) }
            document
        } catch (error: Exception) {
            _state.update {
                it.copy(
                    printBusyId = null,
                    printError = "Could not prepare the challan for printing. Try again.",
                )
            }
            null
        }
    }

    fun reportPrintError(message: String) {
        _state.update { it.copy(printBusyId = null, printError = message) }
    }

    fun clearPrintError() {
        _state.update { it.copy(printError = null) }
    }

    fun clearActionError() {
        _state.update { it.copy(actionError = null) }
    }
}
