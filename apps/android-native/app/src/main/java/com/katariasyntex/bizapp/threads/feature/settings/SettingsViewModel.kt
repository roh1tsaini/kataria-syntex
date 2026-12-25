package com.katariasyntex.bizapp.threads.feature.settings

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.katariasyntex.bizapp.threads.core.auth.SessionStore
import com.katariasyntex.bizapp.threads.core.network.ApiResult
import com.katariasyntex.bizapp.threads.core.network.DeviceInfoDto
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

data class SettingsUiState(
    val devices: List<DeviceInfoDto> = emptyList(),
    val devicesLoading: Boolean = true,
    val devicesError: String? = null,
    val revokingId: String? = null,
    val revokeError: String? = null,
)

@HiltViewModel
class SettingsViewModel @Inject constructor(
    private val sessionStore: SessionStore,
) : ViewModel() {
    private val _state = MutableStateFlow(SettingsUiState())
    val state: StateFlow<SettingsUiState> = _state.asStateFlow()

    fun loadDevices() {
        viewModelScope.launch {
            _state.update { it.copy(devicesLoading = true, devicesError = null) }
            when (val result = sessionStore.devices()) {
                is ApiResult.Success -> _state.update {
                    val ordered = result.data.sortedWith(
                        compareByDescending<DeviceInfoDto> { it.isCurrent }.thenByDescending { it.lastSeenAt ?: "" },
                    )
                    it.copy(devices = ordered, devicesLoading = false, devicesError = null)
                }
                is ApiResult.Failure -> _state.update {
                    it.copy(devicesLoading = false, devicesError = result.message)
                }
            }
        }
    }

    fun revoke(device: DeviceInfoDto) {
        if (_state.value.revokingId != null) return
        viewModelScope.launch {
            _state.update { it.copy(revokingId = device.id, revokeError = null) }
            when (val result = sessionStore.revokeDevice(device.id)) {
                is ApiResult.Success -> {
                    _state.update { it.copy(revokingId = null) }
                    loadDevices()
                }
                is ApiResult.Failure -> _state.update {
                    it.copy(revokingId = null, revokeError = result.message)
                }
            }
        }
    }

    fun clearRevokeError() {
        _state.update { it.copy(revokeError = null) }
    }

    fun signOut() {
        viewModelScope.launch { sessionStore.logout() }
    }
}
