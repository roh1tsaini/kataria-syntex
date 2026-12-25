package com.katariasyntex.bizapp.threads.feature.jobwork

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.katariasyntex.bizapp.threads.core.data.JobWorkRepository
import com.katariasyntex.bizapp.threads.core.network.ApiResult
import com.katariasyntex.bizapp.threads.core.network.JobWorkSendRecordDto
import com.katariasyntex.bizapp.threads.core.print.PrintDocument
import com.katariasyntex.bizapp.threads.core.print.PrintService
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

data class JobWorkSendDetailUiState(
    val loading: Boolean = true,
    val refreshing: Boolean = false,
    val record: JobWorkSendRecordDto? = null,
    val error: String? = null,
    val actionBusy: Boolean = false,
    val actionError: String? = null,
    val deleted: Boolean = false,
    val printBusy: Boolean = false,
    val printError: String? = null,
)

@HiltViewModel
class JobWorkSendDetailViewModel @Inject constructor(
    private val jobWorkRepository: JobWorkRepository,
    private val printService: PrintService,
) : ViewModel() {
    private val _state = MutableStateFlow(JobWorkSendDetailUiState())
    val state: StateFlow<JobWorkSendDetailUiState> = _state.asStateFlow()
    private var loadedKey: String? = null

    fun load(sendId: String, companyId: String?) {
        if (companyId == null) return
        val key = "$sendId:$companyId"
        if (loadedKey == key && _state.value.record != null) return
        loadedKey = key
        viewModelScope.launch {
            val cached = jobWorkRepository.cachedSendDetail(sendId)
            if (cached != null && _state.value.record == null) {
                _state.update { it.copy(record = cached.record, loading = false) }
            }
            fetch(sendId, companyId, showRefresh = false)
        }
    }

    private suspend fun fetch(sendId: String, companyId: String, showRefresh: Boolean) {
        _state.update {
            it.copy(
                loading = it.record == null,
                refreshing = showRefresh && it.record != null,
                error = null,
            )
        }
        when (val result = jobWorkRepository.fetchSendDetail(sendId, companyId)) {
            is ApiResult.Success -> _state.update {
                it.copy(
                    record = result.data.record,
                    loading = false,
                    refreshing = false,
                    error = null,
                )
            }
            is ApiResult.Failure -> _state.update {
                it.copy(
                    loading = false,
                    refreshing = false,
                    error = if (it.record == null) result.message else null,
                )
            }
        }
    }

    fun refresh(sendId: String, companyId: String?) {
        if (companyId == null) return
        viewModelScope.launch { fetch(sendId, companyId, showRefresh = true) }
    }

    fun onResume(sendId: String, companyId: String?) {
        if (companyId != null && loadedKey == "$sendId:$companyId" && _state.value.record != null && !_state.value.loading) {
            refresh(sendId, companyId)
        }
    }

    fun onBackOnline(sendId: String, companyId: String?) {
        if (companyId != null && (_state.value.error != null || _state.value.record == null)) {
            refresh(sendId, companyId)
        }
    }

    fun closeSend(sendId: String, companyId: String?, closed: Boolean) {
        val record = _state.value.record ?: return
        if (companyId == null || _state.value.actionBusy) return
        viewModelScope.launch {
            _state.update { it.copy(actionBusy = true, actionError = null) }
            when (val result = jobWorkRepository.closeSend(sendId, companyId, record.revision, closed)) {
                is ApiResult.Success -> {
                    _state.update { state ->
                        state.copy(
                            actionBusy = false,
                            record = state.record?.copy(closedManually = closed, revision = state.record.revision + 1),
                        )
                    }
                    refresh(sendId, companyId)
                }
                is ApiResult.Failure -> _state.update {
                    it.copy(actionBusy = false, actionError = result.message)
                }
            }
        }
    }

    fun deleteSend(sendId: String, companyId: String?) {
        val record = _state.value.record ?: return
        if (companyId == null || _state.value.actionBusy) return
        viewModelScope.launch {
            _state.update { it.copy(actionBusy = true, actionError = null) }
            when (val result = jobWorkRepository.deleteSend(sendId, companyId, record.revision)) {
                is ApiResult.Success -> _state.update { it.copy(actionBusy = false, deleted = true) }
                is ApiResult.Failure -> _state.update { it.copy(actionBusy = false, actionError = result.message) }
            }
        }
    }

    fun clearActionError() {
        _state.update { it.copy(actionError = null) }
    }

    suspend fun buildPrintDocument(): PrintDocument? {
        val record = _state.value.record ?: return null
        _state.update { it.copy(printBusy = true, printError = null) }
        return try {
            val document = printService.jobWorkSendDocument(record)
            _state.update { it.copy(printBusy = false) }
            document
        } catch (error: Exception) {
            _state.update {
                it.copy(
                    printBusy = false,
                    printError = "Could not prepare the Job Work Challan for printing. Try again.",
                )
            }
            null
        }
    }

    fun reportPrintError(message: String) {
        _state.update { it.copy(printBusy = false, printError = message) }
    }

    fun clearPrintError() {
        _state.update { it.copy(printError = null) }
    }
}
