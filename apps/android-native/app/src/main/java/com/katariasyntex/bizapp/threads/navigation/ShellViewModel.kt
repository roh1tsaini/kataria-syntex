package com.katariasyntex.bizapp.threads.navigation

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.katariasyntex.bizapp.threads.core.data.MastersRepository
import com.katariasyntex.bizapp.threads.core.data.SettingsRepository
import com.katariasyntex.bizapp.threads.core.network.ApiResult
import com.katariasyntex.bizapp.threads.core.network.MasterRecordDto
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import javax.inject.Inject

@HiltViewModel
class ShellViewModel @Inject constructor(
    private val mastersRepository: MastersRepository,
    private val settingsRepository: SettingsRepository,
) : ViewModel() {
    private val _companies = MutableStateFlow<List<MasterRecordDto>>(emptyList())
    val companies: StateFlow<List<MasterRecordDto>> = _companies
    private val _activeCompanyId = MutableStateFlow<String?>(null)
    val activeCompanyId: StateFlow<String?> = _activeCompanyId
    private val _loading = MutableStateFlow(true)
    val loading: StateFlow<Boolean> = _loading
    private val _error = MutableStateFlow<String?>(null)
    val error: StateFlow<String?> = _error

    init {
        load()
    }

    fun load() {
        viewModelScope.launch {
            _loading.value = true
            val cached = mastersRepository.cachedCompanies()
            if (cached != null) {
                _companies.value = cached
                resolveActive()
            }
            when (val result = mastersRepository.fetchCompanies()) {
                is ApiResult.Success -> {
                    _companies.value = result.data
                    _error.value = null
                    resolveActive()
                }
                is ApiResult.Failure -> {
                    if (_companies.value.isEmpty()) _error.value = result.message
                }
            }
            _loading.value = false
        }
    }

    private suspend fun resolveActive() {
        val stored = settingsRepository.settings.first().lastCompanyId
        val list = _companies.value
        val active = list.firstOrNull { it.id == stored } ?: list.firstOrNull()
        _activeCompanyId.value = active?.id
        if (active != null && active.id != stored) {
            settingsRepository.setLastCompany(active.id, active.name)
        }
    }

    fun selectCompany(company: MasterRecordDto) {
        viewModelScope.launch {
            settingsRepository.setLastCompany(company.id, company.name)
            _activeCompanyId.value = company.id
        }
    }
}
