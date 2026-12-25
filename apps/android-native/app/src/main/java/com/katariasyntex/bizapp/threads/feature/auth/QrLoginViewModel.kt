package com.katariasyntex.bizapp.threads.feature.auth

import androidx.compose.ui.graphics.ImageBitmap
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.katariasyntex.bizapp.threads.core.auth.QrChallenge
import com.katariasyntex.bizapp.threads.core.auth.QrPollResult
import com.katariasyntex.bizapp.threads.core.auth.SessionStore
import com.katariasyntex.bizapp.threads.core.data.ConnectivityObserver
import com.katariasyntex.bizapp.threads.core.network.ApiResult
import com.katariasyntex.bizapp.threads.core.util.Formats
import com.katariasyntex.bizapp.threads.core.util.QrCode
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import javax.inject.Inject

sealed interface QrUiState {
    data object Idle : QrUiState
    data object Starting : QrUiState
    data class Pending(val challenge: QrChallenge, val qr: ImageBitmap?) : QrUiState
    data class Expired(val challenge: QrChallenge, val qr: ImageBitmap?) : QrUiState
    data class NotFound(val challenge: QrChallenge, val qr: ImageBitmap?) : QrUiState
    data class Error(val message: String) : QrUiState
}

@HiltViewModel
class QrLoginViewModel @Inject constructor(
    private val sessionStore: SessionStore,
    private val connectivity: ConnectivityObserver,
) : ViewModel() {
    private val _state = MutableStateFlow<QrUiState>(QrUiState.Idle)
    val state: StateFlow<QrUiState> = _state.asStateFlow()
    private var pollJob: Job? = null
    private var active = true

    fun start() {
        val current = _state.value
        if (current is QrUiState.Starting || current is QrUiState.Pending) return
        pollJob?.cancel()
        viewModelScope.launch {
            _state.value = QrUiState.Starting
            when (val result = sessionStore.startQr()) {
                is ApiResult.Success -> {
                    val challenge = result.data
                    val qr = QrCode.generate(challenge.payload)
                    _state.value = QrUiState.Pending(challenge, qr)
                    poll(challenge, qr)
                }
                is ApiResult.Failure -> _state.value = QrUiState.Error(result.message)
            }
        }
    }

    private fun poll(challenge: QrChallenge, qr: ImageBitmap?) {
        pollJob?.cancel()
        pollJob = viewModelScope.launch {
            var delayMs = 4000L
            while (isActive) {
                delay(delayMs)
                if (!active || !connectivity.online.value) continue
                val expiresAt = Formats.parseDate(challenge.expiresAt)?.time
                if (expiresAt != null && System.currentTimeMillis() >= expiresAt) {
                    _state.value = QrUiState.Expired(challenge, qr)
                    break
                }
                when (val result = sessionStore.pollQr(challenge)) {
                    is ApiResult.Success -> {
                        delayMs = 4000L
                        when (val poll = result.data) {
                            is QrPollResult.Pending -> Unit
                            is QrPollResult.Ok -> {
                                _state.value = QrUiState.Idle
                                break
                            }
                            is QrPollResult.Expired -> {
                                _state.value = QrUiState.Expired(challenge, qr)
                                break
                            }
                            is QrPollResult.NotFound -> {
                                _state.value = QrUiState.NotFound(challenge, qr)
                                break
                            }
                        }
                    }
                    is ApiResult.Failure -> {
                        delayMs = (delayMs * 2).coerceAtMost(60000L)
                    }
                }
            }
        }
    }

    fun restart() {
        pollJob?.cancel()
        _state.value = QrUiState.Idle
        start()
    }

    fun setActive(value: Boolean) {
        active = value
    }

    override fun onCleared() {
        pollJob?.cancel()
    }
}
