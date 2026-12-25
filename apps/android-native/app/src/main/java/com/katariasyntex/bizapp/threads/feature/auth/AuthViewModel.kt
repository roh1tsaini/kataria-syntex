package com.katariasyntex.bizapp.threads.feature.auth

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.katariasyntex.bizapp.threads.core.auth.LoginChallenge
import com.katariasyntex.bizapp.threads.core.auth.SessionStore
import com.katariasyntex.bizapp.threads.core.network.ApiResult
import com.katariasyntex.bizapp.threads.core.util.Formats
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import javax.inject.Inject

data class AuthUiState(
    val identifier: String = "",
    val challenge: LoginChallenge? = null,
    val code: String = "",
    val busy: Boolean = false,
    val error: String? = null,
    val expired: Boolean = false,
    val now: Long = System.currentTimeMillis(),
)

@HiltViewModel
class AuthViewModel @Inject constructor(
    private val sessionStore: SessionStore,
) : ViewModel() {
    private val _state = MutableStateFlow(AuthUiState())
    val state: StateFlow<AuthUiState> = _state.asStateFlow()
    private var ticker: Job? = null

    fun onIdentifierChange(value: String) {
        _state.update { it.copy(identifier = value.take(200), error = null) }
    }

    fun onCodeChange(value: String) {
        _state.update { it.copy(code = value.filter { ch -> ch.isDigit() }.take(8), error = null) }
    }

    fun continueWithIdentifier() {
        val current = _state.value
        val identifier = current.identifier.trim()
        if (identifier.isEmpty() || current.busy) return
        viewModelScope.launch {
            _state.update { it.copy(busy = true, error = null) }
            when (val result = sessionStore.startLogin(identifier)) {
                is ApiResult.Success -> {
                    _state.update {
                        it.copy(
                            busy = false,
                            challenge = result.data,
                            code = "",
                            expired = false,
                            now = System.currentTimeMillis(),
                        )
                    }
                    startTicker()
                }
                is ApiResult.Failure -> _state.update { it.copy(busy = false, error = result.message) }
            }
        }
    }

    fun claim() {
        val current = _state.value
        val challenge = current.challenge ?: return
        if (current.busy || current.code.length != 8 || current.expired) return
        viewModelScope.launch {
            _state.update { it.copy(busy = true, error = null) }
            when (val result = sessionStore.claimLogin(challenge, current.code)) {
                is ApiResult.Success -> _state.update { it.copy(busy = false) }
                is ApiResult.Failure -> _state.update { it.copy(busy = false, error = result.message) }
            }
        }
    }

    fun resend() {
        val identifier = _state.value.identifier.trim()
        if (identifier.isEmpty() || _state.value.busy) return
        viewModelScope.launch {
            _state.update { it.copy(busy = true, error = null) }
            when (val result = sessionStore.startLogin(identifier)) {
                is ApiResult.Success -> {
                    _state.update {
                        it.copy(
                            busy = false,
                            challenge = result.data,
                            code = "",
                            expired = false,
                            now = System.currentTimeMillis(),
                        )
                    }
                    startTicker()
                }
                is ApiResult.Failure -> _state.update { it.copy(busy = false, error = result.message) }
            }
        }
    }

    fun startOver() {
        ticker?.cancel()
        _state.update {
            it.copy(challenge = null, code = "", error = null, expired = false)
        }
    }

    private fun startTicker() {
        ticker?.cancel()
        ticker = viewModelScope.launch {
            while (isActive) {
                val challenge = _state.value.challenge ?: break
                val expiresAt = Formats.parseDate(challenge.expiresAt)?.time
                val now = System.currentTimeMillis()
                val expired = expiresAt != null && now >= expiresAt
                _state.update { it.copy(now = now, expired = expired) }
                if (expired) break
                delay(1000)
            }
        }
    }
}
