package com.katariasyntex.bizapp.threads.feature.home

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.katariasyntex.bizapp.threads.core.data.OrdersRepository
import com.katariasyntex.bizapp.threads.core.data.OverviewRepository
import com.katariasyntex.bizapp.threads.core.network.ApiResult
import com.katariasyntex.bizapp.threads.core.network.OrderRecordDto
import com.katariasyntex.bizapp.threads.core.network.OrderStatusRequest
import com.katariasyntex.bizapp.threads.core.network.OverviewResponse
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

enum class HomeView { List, Board }

data class HomeUiState(
    val loading: Boolean = true,
    val refreshing: Boolean = false,
    val overview: OverviewResponse? = null,
    val error: String? = null,
    val search: String = "",
    val view: HomeView = HomeView.List,
    val section: String = "all",
    val fromCache: Boolean = false,
    val statusOrder: OrderRecordDto? = null,
    val statusSaving: Boolean = false,
    val statusError: String? = null,
    val statusConflict: Boolean = false,
)

@HiltViewModel
class HomeViewModel @Inject constructor(
    private val overviewRepository: OverviewRepository,
    private val ordersRepository: OrdersRepository,
) : ViewModel() {
    private val _state = MutableStateFlow(HomeUiState())
    val state: StateFlow<HomeUiState> = _state.asStateFlow()
    private var loadedCompany: String? = null
    private var searchJob: Job? = null

    fun load(companyId: String?, force: Boolean = false) {
        if (companyId == null) {
            _state.update { it.copy(loading = false, overview = null, error = null) }
            return
        }
        if (!force && loadedCompany == companyId && _state.value.overview != null) return
        val switching = loadedCompany != null && loadedCompany != companyId
        loadedCompany = companyId
        viewModelScope.launch {
            if (_state.value.overview == null || switching) {
                val cached = overviewRepository.cached(companyId)
                if (cached != null) {
                    _state.update { it.copy(overview = cached, loading = false, fromCache = true) }
                } else if (switching) {
                    _state.update { it.copy(overview = null, loading = true, fromCache = false, error = null) }
                }
            }
            _state.update {
                it.copy(
                    loading = it.overview == null,
                    refreshing = force && it.overview != null,
                    error = null,
                )
            }
            when (val result = overviewRepository.fetch(companyId, _state.value.search)) {
                is ApiResult.Success -> _state.update {
                    it.copy(
                        overview = result.data,
                        loading = false,
                        refreshing = false,
                        error = null,
                        fromCache = false,
                    )
                }
                is ApiResult.Failure -> _state.update {
                    it.copy(
                        loading = false,
                        refreshing = false,
                        error = if (it.overview == null) result.message else null,
                    )
                }
            }
        }
    }

    fun refresh(companyId: String?) {
        load(companyId, force = true)
    }

    fun onResume(companyId: String?) {
        if (companyId != null && loadedCompany == companyId && _state.value.overview != null && !_state.value.loading) {
            load(companyId, force = true)
        }
    }

    fun onBackOnline(companyId: String?) {
        if (companyId != null && (_state.value.error != null || _state.value.fromCache)) {
            load(companyId, force = true)
        }
    }

    fun onSearchChange(companyId: String?, value: String) {
        _state.update { it.copy(search = value) }
        searchJob?.cancel()
        searchJob = viewModelScope.launch {
            delay(350)
            load(companyId, force = true)
        }
    }

    fun setView(view: HomeView) {
        _state.update { it.copy(view = view) }
    }

    fun setSection(section: String) {
        _state.update { it.copy(section = section) }
    }

    fun openStatusSheet(order: OrderRecordDto) {
        _state.update {
            it.copy(statusOrder = order, statusError = null, statusConflict = false)
        }
    }

    fun closeStatusSheet() {
        if (_state.value.statusSaving) return
        _state.update { it.copy(statusOrder = null, statusError = null, statusConflict = false) }
    }

    fun submitStatus(
        companyId: String,
        status: String,
        reason: String?,
        cancelScope: String?,
    ) {
        val order = _state.value.statusOrder ?: return
        if (_state.value.statusSaving) return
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
                is ApiResult.Success -> {
                    _state.update {
                        it.copy(
                            statusSaving = false,
                            statusOrder = null,
                            statusError = null,
                            statusConflict = false,
                        )
                    }
                    load(companyId, force = true)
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

    fun reloadStatusOrder(companyId: String) {
        val order = _state.value.statusOrder ?: return
        viewModelScope.launch {
            when (val result = ordersRepository.fetchDetail(order.id, companyId)) {
                is ApiResult.Success -> _state.update {
                    it.copy(statusOrder = result.data.order, statusConflict = false, statusError = null)
                }
                is ApiResult.Failure -> _state.update { it.copy(statusError = result.message) }
            }
        }
    }
}
