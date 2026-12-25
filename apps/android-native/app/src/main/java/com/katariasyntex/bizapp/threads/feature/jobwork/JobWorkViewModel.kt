package com.katariasyntex.bizapp.threads.feature.jobwork

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.katariasyntex.bizapp.threads.core.data.JobWorkQuery
import com.katariasyntex.bizapp.threads.core.data.JobWorkRepository
import com.katariasyntex.bizapp.threads.core.data.MastersRepository
import com.katariasyntex.bizapp.threads.core.network.ApiResult
import com.katariasyntex.bizapp.threads.core.network.JobWorkReceiveRecordDto
import com.katariasyntex.bizapp.threads.core.network.JobWorkReceiveSummaryDto
import com.katariasyntex.bizapp.threads.core.network.JobWorkSendRecordDto
import com.katariasyntex.bizapp.threads.core.network.JobWorkSendSummaryDto
import com.katariasyntex.bizapp.threads.core.network.MasterRecordDto
import com.katariasyntex.bizapp.threads.core.network.OperationCursorDto
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

data class JobWorkUiState(
    val tab: String = "sent",
    val loading: Boolean = true,
    val refreshing: Boolean = false,
    val loadingMore: Boolean = false,
    val sendRecords: List<JobWorkSendRecordDto> = emptyList(),
    val sendSummary: JobWorkSendSummaryDto = JobWorkSendSummaryDto(),
    val sendNext: OperationCursorDto? = null,
    val receiveRecords: List<JobWorkReceiveRecordDto> = emptyList(),
    val receiveSummary: JobWorkReceiveSummaryDto = JobWorkReceiveSummaryDto(),
    val receiveNext: OperationCursorDto? = null,
    val sendSearch: String = "",
    val sendFilter: JobWorkFilter = JobWorkFilter(),
    val sendSort: JobWorkSort = SEND_SORT_OPTIONS[0],
    val receiveSearch: String = "",
    val receiveFilter: JobWorkFilter = JobWorkFilter(),
    val receiveSort: JobWorkSort = RECEIVE_SORT_OPTIONS[0],
    val parties: List<MasterRecordDto> = emptyList(),
    val error: String? = null,
    val loadMoreError: String? = null,
    val fromCache: Boolean = false,
    val actionError: String? = null,
    val actionBusyId: String? = null,
    val loadedTabs: Set<String> = emptySet(),
) {
    val sendHasActiveFilters: Boolean
        get() = sendFilter.jobWorker != null || sendFilter.pendingOnly || JobWorkFilters.periodActive(sendFilter.period) || sendSearch.isNotBlank()

    val receiveHasActiveFilters: Boolean
        get() = receiveFilter.jobWorker != null || JobWorkFilters.periodActive(receiveFilter.period) || receiveSearch.isNotBlank()
}

@HiltViewModel
class JobWorkViewModel @Inject constructor(
    private val jobWorkRepository: JobWorkRepository,
    private val mastersRepository: MastersRepository,
) : ViewModel() {
    private val _state = MutableStateFlow(JobWorkUiState())
    val state: StateFlow<JobWorkUiState> = _state.asStateFlow()
    private var loadedCompany: String? = null
    private var searchJob: Job? = null

    fun load(companyId: String?) {
        if (companyId == null) {
            _state.update {
                it.copy(
                    loading = false,
                    sendRecords = emptyList(),
                    receiveRecords = emptyList(),
                    error = null,
                    loadedTabs = emptySet(),
                )
            }
            return
        }
        if (loadedCompany == companyId && _state.value.loadedTabs.isNotEmpty()) return
        val switching = loadedCompany != null && loadedCompany != companyId
        loadedCompany = companyId
        if (switching) {
            _state.update {
                it.copy(
                    sendRecords = emptyList(),
                    sendSummary = JobWorkSendSummaryDto(),
                    sendNext = null,
                    receiveRecords = emptyList(),
                    receiveSummary = JobWorkReceiveSummaryDto(),
                    receiveNext = null,
                    sendSearch = "",
                    sendFilter = JobWorkFilter(),
                    sendSort = SEND_SORT_OPTIONS[0],
                    receiveSearch = "",
                    receiveFilter = JobWorkFilter(),
                    receiveSort = RECEIVE_SORT_OPTIONS[0],
                    loading = true,
                    error = null,
                    loadedTabs = emptySet(),
                )
            }
        }
        viewModelScope.launch {
            loadParties()
            loadTab(companyId, _state.value.tab, showRefresh = false)
        }
    }

    private suspend fun loadParties() {
        mastersRepository.cachedParties()?.let { parties ->
            _state.update { it.copy(parties = parties) }
        }
        viewModelScope.launch {
            when (val result = mastersRepository.fetchParties()) {
                is ApiResult.Success -> _state.update { it.copy(parties = result.data) }
                is ApiResult.Failure -> Unit
            }
        }
    }

    fun selectTab(companyId: String?, tab: String) {
        if (_state.value.tab == tab) return
        _state.update { it.copy(tab = tab, error = null, loadMoreError = null) }
        if (companyId != null && tab !in _state.value.loadedTabs) {
            loadedCompany = companyId
            viewModelScope.launch { loadTab(companyId, tab, showRefresh = false) }
        }
    }

    private fun sendQuery(companyId: String, cursor: OperationCursorDto? = null): JobWorkQuery {
        val current = _state.value
        val bounds = JobWorkFilters.periodBounds(current.sendFilter.period)
        return JobWorkQuery(
            companyId = companyId,
            q = current.sendSearch.trim().takeIf { it.isNotEmpty() },
            first = bounds?.first,
            last = bounds?.last,
            jobWorker = current.sendFilter.jobWorker,
            pendingOnly = current.sendFilter.pendingOnly,
            sort = current.sendSort.key,
            direction = current.sendSort.direction,
            cursor = cursor,
        )
    }

    private fun receiveQuery(companyId: String, cursor: OperationCursorDto? = null): JobWorkQuery {
        val current = _state.value
        val bounds = JobWorkFilters.periodBounds(current.receiveFilter.period)
        return JobWorkQuery(
            companyId = companyId,
            q = current.receiveSearch.trim().takeIf { it.isNotEmpty() },
            first = bounds?.first,
            last = bounds?.last,
            jobWorker = current.receiveFilter.jobWorker,
            sort = current.receiveSort.key,
            direction = current.receiveSort.direction,
            cursor = cursor,
        )
    }

    private fun isDefaultSendQuery(companyId: String): Boolean {
        val query = sendQuery(companyId)
        return query.q == null && query.first == null && query.last == null &&
            query.jobWorker == null && !query.pendingOnly &&
            query.sort == "date" && query.direction == "desc"
    }

    private fun isDefaultReceiveQuery(companyId: String): Boolean {
        val query = receiveQuery(companyId)
        return query.q == null && query.first == null && query.last == null &&
            query.jobWorker == null && query.sort == "date" && query.direction == "desc"
    }

    private suspend fun loadTab(companyId: String, tab: String, showRefresh: Boolean) {
        if (tab == "sent") {
            val hasRecords = _state.value.sendRecords.isNotEmpty()
            if (!showRefresh && isDefaultSendQuery(companyId)) {
                val cached = jobWorkRepository.cachedSendList(companyId)
                if (cached != null && !hasRecords) {
                    _state.update {
                        it.copy(
                            sendRecords = cached.records,
                            sendSummary = cached.summary,
                            sendNext = cached.next,
                            loading = false,
                            fromCache = true,
                        )
                    }
                }
            }
            _state.update {
                it.copy(
                    loading = it.sendRecords.isEmpty() && !showRefresh,
                    refreshing = showRefresh && it.sendRecords.isNotEmpty(),
                    error = null,
                    loadMoreError = null,
                )
            }
            when (val result = jobWorkRepository.fetchSendList(sendQuery(companyId))) {
                is ApiResult.Success -> _state.update {
                    it.copy(
                        sendRecords = result.data.records,
                        sendSummary = result.data.summary,
                        sendNext = result.data.next,
                        loading = false,
                        refreshing = false,
                        error = null,
                        fromCache = false,
                        loadedTabs = it.loadedTabs + "sent",
                    )
                }
                is ApiResult.Failure -> _state.update {
                    it.copy(
                        loading = false,
                        refreshing = false,
                        error = if (it.sendRecords.isEmpty()) result.message else null,
                        loadedTabs = it.loadedTabs + "sent",
                    )
                }
            }
        } else {
            val hasRecords = _state.value.receiveRecords.isNotEmpty()
            if (!showRefresh && isDefaultReceiveQuery(companyId)) {
                val cached = jobWorkRepository.cachedReceiveList(companyId)
                if (cached != null && !hasRecords) {
                    _state.update {
                        it.copy(
                            receiveRecords = cached.records,
                            receiveSummary = cached.summary,
                            receiveNext = cached.next,
                            loading = false,
                            fromCache = true,
                        )
                    }
                }
            }
            _state.update {
                it.copy(
                    loading = it.receiveRecords.isEmpty() && !showRefresh,
                    refreshing = showRefresh && it.receiveRecords.isNotEmpty(),
                    error = null,
                    loadMoreError = null,
                )
            }
            when (val result = jobWorkRepository.fetchReceiveList(receiveQuery(companyId))) {
                is ApiResult.Success -> _state.update {
                    it.copy(
                        receiveRecords = result.data.records,
                        receiveSummary = result.data.summary,
                        receiveNext = result.data.next,
                        loading = false,
                        refreshing = false,
                        error = null,
                        fromCache = false,
                        loadedTabs = it.loadedTabs + "received",
                    )
                }
                is ApiResult.Failure -> _state.update {
                    it.copy(
                        loading = false,
                        refreshing = false,
                        error = if (it.receiveRecords.isEmpty()) result.message else null,
                        loadedTabs = it.loadedTabs + "received",
                    )
                }
            }
        }
    }

    fun refresh(companyId: String?) {
        if (companyId == null) return
        loadedCompany = companyId
        viewModelScope.launch { loadTab(companyId, _state.value.tab, showRefresh = true) }
    }

    fun onResume(companyId: String?) {
        if (companyId != null && loadedCompany == companyId && !_state.value.loading && _state.value.loadedTabs.isNotEmpty()) {
            refresh(companyId)
        }
    }

    fun onBackOnline(companyId: String?) {
        if (companyId != null && (_state.value.error != null || _state.value.fromCache)) {
            refresh(companyId)
        }
    }

    fun onSendSearchChange(companyId: String?, value: String) {
        _state.update { it.copy(sendSearch = value) }
        scheduleSearch(companyId)
    }

    fun onReceiveSearchChange(companyId: String?, value: String) {
        _state.update { it.copy(receiveSearch = value) }
        scheduleSearch(companyId)
    }

    private fun scheduleSearch(companyId: String?) {
        searchJob?.cancel()
        searchJob = viewModelScope.launch {
            delay(350)
            if (companyId != null) {
                loadedCompany = companyId
                loadTab(companyId, _state.value.tab, showRefresh = false)
            }
        }
    }

    fun applySendFilter(companyId: String?, filter: JobWorkFilter, sort: JobWorkSort) {
        if (companyId == null) return
        _state.update { it.copy(sendFilter = filter, sendSort = sort) }
        loadedCompany = companyId
        viewModelScope.launch { loadTab(companyId, "sent", showRefresh = false) }
    }

    fun applyReceiveFilter(companyId: String?, filter: JobWorkFilter, sort: JobWorkSort) {
        if (companyId == null) return
        _state.update { it.copy(receiveFilter = filter, receiveSort = sort) }
        loadedCompany = companyId
        viewModelScope.launch { loadTab(companyId, "received", showRefresh = false) }
    }

    fun clearSendFilters(companyId: String?) {
        if (companyId == null) return
        searchJob?.cancel()
        _state.update {
            it.copy(
                sendSearch = "",
                sendFilter = JobWorkFilter(),
                sendSort = SEND_SORT_OPTIONS[0],
            )
        }
        loadedCompany = companyId
        viewModelScope.launch { loadTab(companyId, "sent", showRefresh = false) }
    }

    fun clearReceiveFilters(companyId: String?) {
        if (companyId == null) return
        searchJob?.cancel()
        _state.update {
            it.copy(
                receiveSearch = "",
                receiveFilter = JobWorkFilter(),
                receiveSort = RECEIVE_SORT_OPTIONS[0],
            )
        }
        loadedCompany = companyId
        viewModelScope.launch { loadTab(companyId, "received", showRefresh = false) }
    }

    fun clearAll(companyId: String?) {
        if (_state.value.tab == "sent") clearSendFilters(companyId) else clearReceiveFilters(companyId)
    }

    fun loadMore(companyId: String?) {
        val current = _state.value
        if (companyId == null || current.loadingMore || current.loading) return
        if (current.tab == "sent") {
            val cursor = current.sendNext ?: return
            viewModelScope.launch {
                _state.update { it.copy(loadingMore = true, loadMoreError = null) }
                when (val result = jobWorkRepository.fetchSendList(sendQuery(companyId, cursor))) {
                    is ApiResult.Success -> _state.update { state ->
                        val existing = state.sendRecords.map { it.id }.toSet()
                        state.copy(
                            sendRecords = state.sendRecords + result.data.records.filter { it.id !in existing },
                            sendSummary = result.data.summary,
                            sendNext = result.data.next,
                            loadingMore = false,
                            loadMoreError = null,
                        )
                    }
                    is ApiResult.Failure -> _state.update {
                        it.copy(loadingMore = false, loadMoreError = result.message)
                    }
                }
            }
        } else {
            val cursor = current.receiveNext ?: return
            viewModelScope.launch {
                _state.update { it.copy(loadingMore = true, loadMoreError = null) }
                when (val result = jobWorkRepository.fetchReceiveList(receiveQuery(companyId, cursor))) {
                    is ApiResult.Success -> _state.update { state ->
                        val existing = state.receiveRecords.map { it.id }.toSet()
                        state.copy(
                            receiveRecords = state.receiveRecords + result.data.records.filter { it.id !in existing },
                            receiveSummary = result.data.summary,
                            receiveNext = result.data.next,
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
    }

    fun closeSend(companyId: String?, record: JobWorkSendRecordDto, closed: Boolean) {
        if (companyId == null || _state.value.actionBusyId != null) return
        viewModelScope.launch {
            _state.update { it.copy(actionBusyId = record.id, actionError = null) }
            when (val result = jobWorkRepository.closeSend(record.id, companyId, record.revision, closed)) {
                is ApiResult.Success -> {
                    _state.update { state ->
                        state.copy(
                            actionBusyId = null,
                            sendRecords = state.sendRecords.map { row ->
                                if (row.id == record.id) {
                                    row.copy(closedManually = closed, revision = row.revision + 1)
                                } else {
                                    row
                                }
                            },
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

    fun deleteSend(companyId: String?, record: JobWorkSendRecordDto) {
        if (companyId == null || _state.value.actionBusyId != null) return
        viewModelScope.launch {
            _state.update { it.copy(actionBusyId = record.id, actionError = null) }
            when (val result = jobWorkRepository.deleteSend(record.id, companyId, record.revision)) {
                is ApiResult.Success -> {
                    _state.update { state ->
                        state.copy(
                            actionBusyId = null,
                            sendRecords = state.sendRecords.filterNot { it.id == record.id },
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

    fun deleteReceive(companyId: String?, record: JobWorkReceiveRecordDto) {
        if (companyId == null || _state.value.actionBusyId != null) return
        viewModelScope.launch {
            _state.update { it.copy(actionBusyId = record.id, actionError = null) }
            when (val result = jobWorkRepository.deleteReceive(record.id, companyId, record.revision)) {
                is ApiResult.Success -> {
                    _state.update { state ->
                        state.copy(
                            actionBusyId = null,
                            receiveRecords = state.receiveRecords.filterNot { it.id == record.id },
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

    fun clearActionError() {
        _state.update { it.copy(actionError = null) }
    }
}
