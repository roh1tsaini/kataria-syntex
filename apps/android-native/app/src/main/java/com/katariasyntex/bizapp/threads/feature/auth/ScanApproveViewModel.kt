package com.katariasyntex.bizapp.threads.feature.auth

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.katariasyntex.bizapp.threads.core.auth.SessionStore
import com.katariasyntex.bizapp.threads.core.network.ApiResult
import com.katariasyntex.bizapp.threads.core.network.QrApproveResponse
import com.katariasyntex.bizapp.threads.core.network.QrInfoResponse
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

enum class ScanStep { Choose, Code, Scanned }

data class ScanApproveUiState(
    val step: ScanStep = ScanStep.Choose,
    val scannerOpen: Boolean = false,
    val code: String = "",
    val scannedId: String? = null,
    val info: QrInfoResponse? = null,
    val infoLoading: Boolean = false,
    val infoError: String? = null,
    val suffix: String = "",
    val busy: Boolean = false,
    val error: String? = null,
    val approved: QrApproveResponse? = null,
)

private val UUID_PATTERN = Regex("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")

fun canonicalLoginCode(value: String): String {
    val alnum = value.replace(Regex("[^A-Z0-9]", RegexOption.IGNORE_CASE), "").uppercase().take(16)
    return alnum.chunked(4).joinToString("-")
}

fun extractRequestId(raw: String): String? {
    val trimmed = raw.trim()
    if (UUID_PATTERN.matches(trimmed)) return trimmed.lowercase()
    val path = runCatching { java.net.URI(trimmed).path }.getOrNull() ?: return null
    val segments = path.split('/').filter { it.isNotEmpty() }
    val scanIndex = segments.indexOf("scan")
    if (scanIndex >= 0 && scanIndex + 1 < segments.size) {
        val candidate = segments[scanIndex + 1]
        if (UUID_PATTERN.matches(candidate)) return candidate.lowercase()
    }
    return null
}

@HiltViewModel
class ScanApproveViewModel @Inject constructor(
    private val sessionStore: SessionStore,
) : ViewModel() {
    private val _state = MutableStateFlow(ScanApproveUiState())
    val state: StateFlow<ScanApproveUiState> = _state.asStateFlow()

    fun openScanner() {
        _state.update { it.copy(scannerOpen = true, error = null) }
    }

    fun closeScanner() {
        _state.update { it.copy(scannerOpen = false) }
    }

    fun chooseCode() {
        _state.update {
            it.copy(
                step = ScanStep.Code,
                scannerOpen = false,
                info = null,
                infoError = null,
                error = null,
                suffix = "",
            )
        }
    }

    fun onScanned(raw: String) {
        val id = extractRequestId(raw)
        if (id != null) {
            _state.update {
                it.copy(
                    step = ScanStep.Scanned,
                    scannerOpen = false,
                    scannedId = id,
                    suffix = "",
                    info = null,
                    infoError = null,
                    error = null,
                )
            }
            loadInfo(id = id, code = null)
            return
        }
        val code = canonicalLoginCode(raw)
        if (code.replace("-", "").length == 16) {
            _state.update {
                it.copy(
                    step = ScanStep.Code,
                    scannerOpen = false,
                    code = code,
                    scannedId = null,
                    info = null,
                    infoError = null,
                    error = null,
                )
            }
            loadInfo(id = null, code = code.replace("-", ""))
        } else {
            _state.update {
                it.copy(
                    scannerOpen = false,
                    error = "That QR code is not a threads. sign-in code.",
                )
            }
        }
    }

    fun onCodeChange(value: String) {
        val next = canonicalLoginCode(value)
        _state.update { it.copy(code = next, error = null) }
        if (next.replace("-", "").length == 16) {
            loadInfo(id = null, code = next.replace("-", ""))
        } else {
            _state.update { it.copy(info = null, infoError = null, infoLoading = false) }
        }
    }

    fun retryInfo() {
        val current = _state.value
        when (current.step) {
            ScanStep.Scanned -> current.scannedId?.let { loadInfo(id = it, code = null) }
            ScanStep.Code -> {
                val raw = current.code.replace("-", "")
                if (raw.length == 16) loadInfo(id = null, code = raw)
            }
            ScanStep.Choose -> Unit
        }
    }

    private fun loadInfo(id: String?, code: String?) {
        _state.update { it.copy(infoLoading = true, infoError = null, info = null) }
        viewModelScope.launch {
            when (val result = sessionStore.qrInfo(id, code)) {
                is ApiResult.Success -> _state.update { it.copy(info = result.data, infoLoading = false) }
                is ApiResult.Failure -> _state.update { it.copy(infoLoading = false, infoError = result.message) }
            }
        }
    }

    fun onSuffixChange(value: String) {
        _state.update { it.copy(suffix = value.filter { ch -> ch.isDigit() }.take(4), error = null) }
    }

    fun approve() {
        val current = _state.value
        if (current.busy || current.info?.status != "pending") return
        viewModelScope.launch {
            _state.update { it.copy(busy = true, error = null) }
            val result = if (current.step == ScanStep.Scanned && current.scannedId != null) {
                sessionStore.approveQr(current.scannedId, current.suffix)
            } else {
                sessionStore.approveQrByCode(current.code.replace("-", ""))
            }
            when (result) {
                is ApiResult.Success -> _state.update { it.copy(busy = false, approved = result.data) }
                is ApiResult.Failure -> _state.update { it.copy(busy = false, error = result.message) }
            }
        }
    }

    fun reset() {
        _state.value = ScanApproveUiState()
    }
}
