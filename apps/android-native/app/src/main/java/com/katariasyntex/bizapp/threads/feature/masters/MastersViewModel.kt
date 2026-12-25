package com.katariasyntex.bizapp.threads.feature.masters

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.katariasyntex.bizapp.threads.core.data.MastersRepository
import com.katariasyntex.bizapp.threads.core.network.ApiResult
import com.katariasyntex.bizapp.threads.core.network.MasterRecordDto
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

data class MasterKindInfo(
    val kind: String,
    val label: String,
    val singular: String,
    val emptyTitle: String,
    val searchPlaceholder: String,
    val addLabel: String,
)

val MASTER_KINDS = listOf(
    MasterKindInfo("company", "Companies", "company", "No companies yet", "Search companies", "Add company"),
    MasterKindInfo("party", "Parties", "party", "No parties yet", "Search parties", "Add party"),
    MasterKindInfo("color", "Color book", "color", "No colors yet", "Search colors", "Add color"),
    MasterKindInfo("quality", "Denier / quality", "denier / quality", "No denier or quality names yet", "Search denier or quality", "Add denier / quality"),
    MasterKindInfo("tare_item", "Tare items", "tare item", "No tare items yet", "Search tare items", "Add tare item"),
)

fun masterKindInfo(kind: String): MasterKindInfo =
    MASTER_KINDS.firstOrNull { it.kind == kind } ?: MASTER_KINDS[0]

data class MastersUiState(
    val kind: String = "company",
    val loading: Boolean = true,
    val refreshing: Boolean = false,
    val records: List<MasterRecordDto> = emptyList(),
    val error: String? = null,
    val search: String = "",
    val sortAscending: Boolean = true,
    val fromCache: Boolean = false,
)

@HiltViewModel
class MastersViewModel @Inject constructor(
    private val mastersRepository: MastersRepository,
) : ViewModel() {
    private val _state = MutableStateFlow(MastersUiState())
    val state: StateFlow<MastersUiState> = _state.asStateFlow()
    private var loadedKind: String? = null

    fun loadCurrent() {
        load(_state.value.kind, force = false)
    }

    fun selectKind(kind: String) {
        if (_state.value.kind == kind) return
        _state.update { it.copy(kind = kind, records = emptyList(), search = "", error = null, loading = true) }
        load(kind, force = true)
    }

    fun load(kind: String, force: Boolean) {
        if (!force && loadedKind == kind && _state.value.records.isNotEmpty()) return
        loadedKind = kind
        viewModelScope.launch {
            if (force || _state.value.records.isEmpty()) {
                val cached = mastersRepository.cachedMasters(kind)
                if (cached != null) {
                    _state.update {
                        if (it.kind == kind) it.copy(records = cached, loading = false, fromCache = true) else it
                    }
                }
            }
            _state.update {
                if (it.kind == kind) {
                    it.copy(
                        loading = it.records.isEmpty(),
                        refreshing = force && it.records.isNotEmpty(),
                        error = null,
                    )
                } else {
                    it
                }
            }
            when (val result = mastersRepository.fetchMasters(kind)) {
                is ApiResult.Success -> _state.update {
                    if (it.kind == kind) {
                        it.copy(
                            records = result.data,
                            loading = false,
                            refreshing = false,
                            error = null,
                            fromCache = false,
                        )
                    } else {
                        it
                    }
                }
                is ApiResult.Failure -> _state.update {
                    if (it.kind == kind) {
                        it.copy(
                            loading = false,
                            refreshing = false,
                            error = if (it.records.isEmpty()) result.message else null,
                        )
                    } else {
                        it
                    }
                }
            }
        }
    }

    fun refresh() {
        load(_state.value.kind, force = true)
    }

    fun onResume() {
        if (loadedKind != null && !_state.value.loading) {
            load(_state.value.kind, force = true)
        }
    }

    fun onBackOnline() {
        if (_state.value.error != null || _state.value.fromCache) {
            load(_state.value.kind, force = true)
        }
    }

    fun onSearchChange(value: String) {
        _state.update { it.copy(search = value) }
    }

    fun toggleSort() {
        _state.update { it.copy(sortAscending = !it.sortAscending) }
    }
}
