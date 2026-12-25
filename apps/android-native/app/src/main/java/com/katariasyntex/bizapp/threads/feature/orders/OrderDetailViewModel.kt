package com.katariasyntex.bizapp.threads.feature.orders

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.katariasyntex.bizapp.threads.core.data.OrdersRepository
import com.katariasyntex.bizapp.threads.core.network.ApiResult
import com.katariasyntex.bizapp.threads.core.network.OrderLinkedRecordDto
import com.katariasyntex.bizapp.threads.core.network.OrderRecordDto
import com.katariasyntex.bizapp.threads.core.network.OrderStatusRequest
import com.katariasyntex.bizapp.threads.core.print.PrintDocument
import com.katariasyntex.bizapp.threads.core.print.PrintService
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

data class OrderDetailUiState(
    val loading: Boolean = true,
    val refreshing: Boolean = false,
    val order: OrderRecordDto? = null,
    val linkedRecords: List<OrderLinkedRecordDto> = emptyList(),
    val error: String? = null,
    val deleting: Boolean = false,
    val deleteError: String? = null,
    val deleted: Boolean = false,
    val statusOrder: OrderRecordDto? = null,
    val statusSaving: Boolean = false,
    val statusError: String? = null,
    val statusConflict: Boolean = false,
    val printBusy: Boolean = false,
    val printError: String? = null,
)

@HiltViewModel
class OrderDetailViewModel @Inject constructor(
    private val ordersRepository: OrdersRepository,
    private val printService: PrintService,
) : ViewModel() {
    private val _state = MutableStateFlow(OrderDetailUiState())
    val state: StateFlow<OrderDetailUiState> = _state.asStateFlow()
    private var loadedKey: String? = null

    fun load(orderId: String, companyId: String?) {
        if (companyId == null) return
        val key = "$orderId:$companyId"
        if (loadedKey == key && _state.value.order != null) return
        loadedKey = key
        viewModelScope.launch {
            val cached = ordersRepository.cachedDetail(orderId)
            if (cached != null && _state.value.order == null) {
                _state.update {
                    it.copy(
                        order = cached.order,
                        linkedRecords = cached.linkedRecords,
                        loading = false,
                    )
                }
            }
            fetch(orderId, companyId, showRefresh = false)
        }
    }

    private suspend fun fetch(orderId: String, companyId: String, showRefresh: Boolean) {
        _state.update {
            it.copy(
                loading = it.order == null,
                refreshing = showRefresh && it.order != null,
                error = null,
            )
        }
        when (val result = ordersRepository.fetchDetail(orderId, companyId)) {
            is ApiResult.Success -> _state.update {
                it.copy(
                    order = result.data.order,
                    linkedRecords = result.data.linkedRecords,
                    loading = false,
                    refreshing = false,
                    error = null,
                )
            }
            is ApiResult.Failure -> _state.update {
                it.copy(
                    loading = false,
                    refreshing = false,
                    error = if (it.order == null) result.message else null,
                )
            }
        }
    }

    fun refresh(orderId: String, companyId: String?) {
        if (companyId == null) return
        viewModelScope.launch { fetch(orderId, companyId, showRefresh = true) }
    }

    fun onResume(orderId: String, companyId: String?) {
        if (companyId != null && loadedKey == "$orderId:$companyId" && _state.value.order != null && !_state.value.loading) {
            refresh(orderId, companyId)
        }
    }

    fun onBackOnline(orderId: String, companyId: String?) {
        if (companyId != null && (_state.value.error != null || _state.value.order == null)) {
            refresh(orderId, companyId)
        }
    }

    fun openStatusSheet() {
        val order = _state.value.order ?: return
        _state.update { it.copy(statusOrder = order, statusError = null, statusConflict = false) }
    }

    fun closeStatusSheet() {
        if (_state.value.statusSaving) return
        _state.update { it.copy(statusOrder = null, statusError = null, statusConflict = false) }
    }

    fun submitStatus(orderId: String, companyId: String?, status: String, reason: String?, cancelScope: String?) {
        val order = _state.value.statusOrder ?: return
        if (companyId == null || _state.value.statusSaving) return
        viewModelScope.launch {
            _state.update { it.copy(statusSaving = true, statusError = null) }
            val result = ordersRepository.changeStatus(
                orderId = order.id,
                companyId = companyId,
                request = OrderStatusRequest(
                    target = "order",
                    status = status,
                    reason = reason?.trim()?.takeIf { it.isNotEmpty() },
                    revision = order.revision,
                    cancelScope = cancelScope,
                ),
            )
            when (result) {
                is ApiResult.Success -> _state.update {
                    it.copy(
                        statusSaving = false,
                        statusOrder = null,
                        statusError = null,
                        statusConflict = false,
                        order = result.data.order,
                        linkedRecords = result.data.linkedRecords.ifEmpty { it.linkedRecords },
                    )
                }
                is ApiResult.Failure -> _state.update {
                    it.copy(
                        statusSaving = false,
                        statusError = if (result.code == "order_revision_conflict") null else result.message,
                        statusConflict = result.code == "order_revision_conflict",
                    )
                }
            }
        }
    }

    fun reloadStatusOrder(orderId: String, companyId: String?) {
        if (companyId == null) return
        viewModelScope.launch {
            when (val result = ordersRepository.fetchDetail(orderId, companyId)) {
                is ApiResult.Success -> _state.update {
                    it.copy(
                        order = result.data.order,
                        linkedRecords = result.data.linkedRecords,
                        statusOrder = result.data.order,
                        statusConflict = false,
                        statusError = null,
                    )
                }
                is ApiResult.Failure -> _state.update { it.copy(statusError = result.message) }
            }
        }
    }

    fun deleteOrder(orderId: String, companyId: String?) {
        val order = _state.value.order ?: return
        if (companyId == null || _state.value.deleting) return
        viewModelScope.launch {
            _state.update { it.copy(deleting = true, deleteError = null) }
            when (val result = ordersRepository.deleteOrder(orderId, companyId, order.revision)) {
                is ApiResult.Success -> _state.update { it.copy(deleting = false, deleted = true) }
                is ApiResult.Failure -> _state.update { it.copy(deleting = false, deleteError = result.message) }
            }
        }
    }

    fun clearDeleteError() {
        _state.update { it.copy(deleteError = null) }
    }

    suspend fun buildPrintDocument(): PrintDocument? {
        val order = _state.value.order ?: return null
        _state.update { it.copy(printBusy = true, printError = null) }
        return try {
            val document = printService.orderDocument(order)
            _state.update { it.copy(printBusy = false) }
            document
        } catch (error: Exception) {
            _state.update {
                it.copy(
                    printBusy = false,
                    printError = "Could not prepare the order for printing. Try again.",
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
