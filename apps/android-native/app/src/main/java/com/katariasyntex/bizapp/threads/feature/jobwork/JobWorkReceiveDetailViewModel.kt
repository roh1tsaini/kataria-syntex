package com.katariasyntex.bizapp.threads.feature.jobwork

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.katariasyntex.bizapp.threads.core.data.JobWorkRepository
import com.katariasyntex.bizapp.threads.core.network.ApiResult
import com.katariasyntex.bizapp.threads.core.network.JobWorkReceiveRecordDto
import com.katariasyntex.bizapp.threads.core.print.PrintDocument
import com.katariasyntex.bizapp.threads.core.print.PrintService
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

data class JobWorkReceiveDetailUiState(
    val loading: Boolean = true,
    val refreshing: Boolean = false,
    val record: JobWorkReceiveRecordDto? = null,
    val linkedSendSentKg: Double? = null,
    val linkedSendCumulativeReceivedKg: Double? = null,
    val error: String? = null,
    val actionBusy: Boolean = false,
    val actionError: String? = null,
    val deleted: Boolean = false,
    val printBusy: Boolean = false,
    val printError: String? = null,
)

@HiltViewModel
class JobWorkReceiveDetailViewModel @Inject constructor(
    private val jobWorkRepository: JobWorkRepository,
    private val printService: PrintService,
) : ViewModel() {
    private val _state = MutableStateFlow(JobWorkReceiveDetailUiState())
    val state: StateFlow<JobWorkReceiveDetailUiState> = _state.asStateFlow()
    private var loadedKey: String? = null

    fun load(receiveId: String, companyId: String?) {
        if (companyId == null) return
        val key = "$receiveId:$companyId"
        if (loadedKey == key && _state.value.record != null) return
        loadedKey = key
        viewModelScope.launch {
            val cached = jobWorkRepository.cachedReceiveDetail(receiveId)
            if (cached != null && _state.value.record == null) {
                _state.update {
                    it.copy(
                        record = cached.record,
                        linkedSendSentKg = cached.linkedSendSentKg,
                        linkedSendCumulativeReceivedKg = cached.linkedSendCumulativeReceivedKg,
                        loading = false,
                    )
                }
            }
            fetch(receiveId, companyId, showRefresh = false)
        }
    }

    private suspend fun fetch(receiveId: String, companyId: String, showRefresh: Boolean) {
        _state.update {
            it.copy(
                loading = it.record == null,
                refreshing = showRefresh && it.record != null,
                error = null,
            )
        }
        when (val result = jobWorkRepository.fetchReceiveDetail(receiveId, companyId)) {
            is ApiResult.Success -> _state.update {
                it.copy(
                    record = result.data.record,
                    linkedSendSentKg = result.data.linkedSendSentKg,
                    linkedSendCumulativeReceivedKg = result.data.linkedSendCumulativeReceivedKg,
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

    fun refresh(receiveId: String, companyId: String?) {
        if (companyId == null) return
        viewModelScope.launch { fetch(receiveId, companyId, showRefresh = true) }
    }

    fun onResume(receiveId: String, companyId: String?) {
        if (companyId != null && loadedKey == "$receiveId:$companyId" && _state.value.record != null && !_state.value.loading) {
            refresh(receiveId, companyId)
        }
    }

    fun onBackOnline(receiveId: String, companyId: String?) {
        if (companyId != null && (_state.value.error != null || _state.value.record == null)) {
            refresh(receiveId, companyId)
        }
    }

    fun deleteReceive(receiveId: String, companyId: String?) {
        val record = _state.value.record ?: return
        if (companyId == null || _state.value.actionBusy) return
        viewModelScope.launch {
            _state.update { it.copy(actionBusy = true, actionError = null) }
            when (val result = jobWorkRepository.deleteReceive(receiveId, companyId, record.revision)) {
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
            val document = printService.receiveDocument(record)
            _state.update { it.copy(printBusy = false) }
            document
        } catch (error: Exception) {
            _state.update {
                it.copy(
                    printBusy = false,
                    printError = "Could not prepare the receive for printing. Try again.",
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
