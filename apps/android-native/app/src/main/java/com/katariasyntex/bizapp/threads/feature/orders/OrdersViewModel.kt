package com.katariasyntex.bizapp.threads.feature.orders

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.katariasyntex.bizapp.threads.core.data.MastersRepository
import com.katariasyntex.bizapp.threads.core.data.OrderQuery
import com.katariasyntex.bizapp.threads.core.data.OrdersRepository
import com.katariasyntex.bizapp.threads.core.network.ApiResult
import com.katariasyntex.bizapp.threads.core.network.MasterRecordDto
import com.katariasyntex.bizapp.threads.core.network.OrderCursorDto
import com.katariasyntex.bizapp.threads.core.network.OrderRecordDto
import com.katariasyntex.bizapp.threads.core.network.OrderSummaryDto
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

data class OrdersFilter(
    val status: String? = null,
    val partyId: String? = null,
    val denier: String? = null,
)

data class SortOption(val key: String, val direction: String, val label: String)

val ORDER_SORT_OPTIONS = listOf(
    SortOption("date", "desc", "Date: newest first"),
    SortOption("date", "asc", "Date: oldest first"),
    SortOption("due", "asc", "Due date: earliest first"),
    SortOption("due", "desc", "Due date: latest first"),
    SortOption("party", "asc", "Party: A to Z"),
    SortOption("party", "desc", "Party: Z to A"),
    SortOption("number", "asc", "Order number: A to Z"),
    SortOption("number", "desc", "Order number: Z to A"),
)

data class OrdersUiState(
    val loading: Boolean = true,
    val refreshing: Boolean = false,
    val loadingMore: Boolean = false,
    val orders: List<OrderRecordDto> = emptyList(),
    val summary: OrderSummaryDto = OrderSummaryDto(),
    val nextCursor: OrderCursorDto? = null,
    val error: String? = null,
    val loadMoreError: String? = null,
    val search: String = "",
    val filter: OrdersFilter = OrdersFilter(),
    val sort: SortOption = ORDER_SORT_OPTIONS[0],
    val parties: List<MasterRecordDto> = emptyList(),
    val qualities: List<MasterRecordDto> = emptyList(),
    val fromCache: Boolean = false,
) {
    val hasActiveFilters: Boolean
        get() = filter.status != null || filter.partyId != null || filter.denier != null || search.isNotBlank()
}

@HiltViewModel
class OrdersViewModel @Inject constructor(
    private val ordersRepository: OrdersRepository,
    private val mastersRepository: MastersRepository,
) : ViewModel() {
    private val _state = MutableStateFlow(OrdersUiState())
    val state: StateFlow<OrdersUiState> = _state.asStateFlow()
    private var loadedCompany: String? = null
    private var searchJob: Job? = null

    fun load(companyId: String?) {
        if (companyId == null) {
            _state.update { it.copy(loading = false, orders = emptyList(), error = null) }
            return
        }
        if (loadedCompany == companyId && _state.value.orders.isNotEmpty()) return
        val switching = loadedCompany != null && loadedCompany != companyId
        loadedCompany = companyId
        viewModelScope.launch {
            loadFilterOptions()
            val cached = ordersRepository.cachedList(companyId)
            if (cached != null && (switching || _state.value.orders.isEmpty())) {
                _state.update {
                    it.copy(
                        orders = cached.orders,
                        summary = cached.summary,
                        nextCursor = cached.nextCursor,
                        loading = false,
                        fromCache = true,
                    )
                }
            } else if (switching) {
                _state.update {
                    it.copy(
                        orders = emptyList(),
                        summary = OrderSummaryDto(),
                        nextCursor = null,
                        loading = true,
                        fromCache = false,
                        error = null,
                    )
                }
            }
            fetchFirstPage(companyId, showRefresh = false)
        }
    }

    private suspend fun loadFilterOptions() {
        val cachedParties = mastersRepository.cachedParties()
        if (cachedParties != null) _state.update { it.copy(parties = cachedParties) }
        val cachedQualities = mastersRepository.cachedQualities()
        if (cachedQualities != null) _state.update { it.copy(qualities = cachedQualities) }
        viewModelScope.launch {
            when (val result = mastersRepository.fetchParties()) {
                is ApiResult.Success -> _state.update { it.copy(parties = result.data) }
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

    private fun query(companyId: String, cursor: OrderCursorDto? = null): OrderQuery {
        val current = _state.value
        return OrderQuery(
            companyId = companyId,
            status = current.filter.status,
            partyId = current.filter.partyId,
            denier = current.filter.denier,
            q = current.search.trim().takeIf { it.isNotEmpty() },
            sort = current.sort.key,
            direction = current.sort.direction,
            cursor = cursor,
        )
    }

    private suspend fun fetchFirstPage(companyId: String, showRefresh: Boolean) {
        _state.update {
            it.copy(
                loading = it.orders.isEmpty(),
                refreshing = showRefresh && it.orders.isNotEmpty(),
                error = null,
                loadMoreError = null,
            )
        }
        when (val result = ordersRepository.fetchList(query(companyId))) {
            is ApiResult.Success -> _state.update {
                it.copy(
                    orders = result.data.orders,
                    summary = result.data.summary,
                    nextCursor = result.data.nextCursor,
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
                    error = if (it.orders.isEmpty()) result.message else null,
                )
            }
        }
    }

    fun refresh(companyId: String?) {
        if (companyId == null) return
        loadedCompany = companyId
        viewModelScope.launch { fetchFirstPage(companyId, showRefresh = true) }
    }

    fun onResume(companyId: String?) {
        if (companyId != null && loadedCompany == companyId && !_state.value.loading) {
            refresh(companyId)
        }
    }

    fun onBackOnline(companyId: String?) {
        if (companyId != null && (_state.value.error != null || _state.value.fromCache)) {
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
                fetchFirstPage(companyId, showRefresh = false)
            }
        }
    }

    fun setStatus(companyId: String?, status: String?) {
        if (companyId == null) return
        _state.update { it.copy(filter = it.filter.copy(status = status)) }
        loadedCompany = companyId
        viewModelScope.launch { fetchFirstPage(companyId, showRefresh = false) }
    }

    fun applyFilter(
        companyId: String?,
        status: String?,
        partyId: String?,
        denier: String?,
        sort: SortOption,
    ) {
        if (companyId == null) return
        _state.update {
            it.copy(
                filter = OrdersFilter(status = status, partyId = partyId, denier = denier),
                sort = sort,
            )
        }
        loadedCompany = companyId
        viewModelScope.launch { fetchFirstPage(companyId, showRefresh = false) }
    }

    fun clearFilters(companyId: String?) {
        if (companyId == null) return
        searchJob?.cancel()
        _state.update {
            it.copy(
                search = "",
                filter = OrdersFilter(),
                sort = ORDER_SORT_OPTIONS[0],
            )
        }
        loadedCompany = companyId
        viewModelScope.launch { fetchFirstPage(companyId, showRefresh = false) }
    }

    fun loadMore(companyId: String?) {
        val current = _state.value
        val cursor = current.nextCursor ?: return
        if (companyId == null || current.loadingMore || current.loading) return
        viewModelScope.launch {
            _state.update { it.copy(loadingMore = true, loadMoreError = null) }
            when (val result = ordersRepository.fetchList(query(companyId, cursor))) {
                is ApiResult.Success -> _state.update { state ->
                    val existingIds = state.orders.map { it.id }.toSet()
                    state.copy(
                        orders = state.orders + result.data.orders.filter { it.id !in existingIds },
                        summary = result.data.summary,
                        nextCursor = result.data.nextCursor,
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
