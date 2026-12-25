package com.katariasyntex.bizapp.threads.feature.challans

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.katariasyntex.bizapp.threads.core.data.ChallanRepository
import com.katariasyntex.bizapp.threads.core.network.ApiResult
import com.katariasyntex.bizapp.threads.core.network.ChallanRecordDto
import com.katariasyntex.bizapp.threads.core.print.PrintDocument
import com.katariasyntex.bizapp.threads.core.print.PrintService
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

data class ChallanDetailUiState(
    val loading: Boolean = true,
    val refreshing: Boolean = false,
    val record: ChallanRecordDto? = null,
    val error: String? = null,
    val actionBusy: Boolean = false,
    val actionError: String? = null,
    val deleted: Boolean = false,
    val printBusy: Boolean = false,
    val printError: String? = null,
)

@HiltViewModel
class ChallanDetailViewModel @Inject constructor(
    private val challanRepository: ChallanRepository,
    private val printService: PrintService,
) : ViewModel() {
    private val _state = MutableStateFlow(ChallanDetailUiState())
    val state: StateFlow<ChallanDetailUiState> = _state.asStateFlow()
    private var loadedKey: String? = null

    fun load(challanId: String, companyId: String?) {
        if (companyId == null) return
        val key = "$challanId:$companyId"
        if (loadedKey == key && _state.value.record != null) return
        loadedKey = key
        viewModelScope.launch {
            val cached = challanRepository.cachedDetail(challanId)
            if (cached != null && _state.value.record == null) {
                _state.update { it.copy(record = cached.record, loading = false) }
            }
            fetch(challanId, companyId, showRefresh = false)
        }
    }

    private suspend fun fetch(challanId: String, companyId: String, showRefresh: Boolean) {
        _state.update {
            it.copy(
                loading = it.record == null,
                refreshing = showRefresh && it.record != null,
                error = null,
            )
        }
        when (val result = challanRepository.fetchDetail(challanId, companyId)) {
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

    fun refresh(challanId: String, companyId: String?) {
        if (companyId == null) return
        viewModelScope.launch { fetch(challanId, companyId, showRefresh = true) }
    }

    fun onResume(challanId: String, companyId: String?) {
        if (companyId != null && loadedKey == "$challanId:$companyId" && _state.value.record != null && !_state.value.loading) {
            refresh(challanId, companyId)
        }
    }

    fun onBackOnline(challanId: String, companyId: String?) {
        if (companyId != null && (_state.value.error != null || _state.value.record == null)) {
            refresh(challanId, companyId)
        }
    }

    fun deleteChallan(challanId: String, companyId: String?) {
        val record = _state.value.record ?: return
        if (companyId == null || _state.value.actionBusy) return
        viewModelScope.launch {
            _state.update { it.copy(actionBusy = true, actionError = null) }
            when (val result = challanRepository.deleteChallan(challanId, companyId, record.revision)) {
                is ApiResult.Success -> _state.update { it.copy(actionBusy = false, deleted = true) }
                is ApiResult.Failure -> _state.update { it.copy(actionBusy = false, actionError = result.message) }
            }
        }
    }

    suspend fun buildPrintDocument(triplicate: Boolean): PrintDocument? {
        val record = _state.value.record ?: return null
        _state.update { it.copy(printBusy = true, printError = null) }
        return try {
            val document = printService.challanDocument(record, triplicate)
            _state.update { it.copy(printBusy = false) }
            document
        } catch (error: Exception) {
            _state.update {
                it.copy(
                    printBusy = false,
                    printError = "Could not prepare the challan for printing. Try again.",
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

    fun clearActionError() {
        _state.update { it.copy(actionError = null) }
    }
}
