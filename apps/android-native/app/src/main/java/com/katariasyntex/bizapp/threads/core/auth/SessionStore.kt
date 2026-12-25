package com.katariasyntex.bizapp.threads.core.auth

import com.katariasyntex.bizapp.threads.core.network.ApiClient
import com.katariasyntex.bizapp.threads.core.network.ApiErrorMessages
import com.katariasyntex.bizapp.threads.core.network.ApiResult
import com.katariasyntex.bizapp.threads.core.network.AuthUserDto
import com.katariasyntex.bizapp.threads.core.network.DeviceInfoDto
import com.katariasyntex.bizapp.threads.core.network.LoginClaimRequest
import com.katariasyntex.bizapp.threads.core.network.LoginStartRequest
import com.katariasyntex.bizapp.threads.core.network.QrApproveRequest
import com.katariasyntex.bizapp.threads.core.network.QrApproveResponse
import com.katariasyntex.bizapp.threads.core.network.QrInfoResponse
import com.katariasyntex.bizapp.threads.core.network.QrStartRequest
import com.katariasyntex.bizapp.threads.core.network.QrStatusRequest
import com.katariasyntex.bizapp.threads.core.network.RevokeDeviceResponse
import com.katariasyntex.bizapp.threads.core.network.SessionState
import com.katariasyntex.bizapp.threads.core.network.ThreadsApi
import com.katariasyntex.bizapp.threads.core.util.base64UrlNoPad
import com.katariasyntex.bizapp.threads.di.ApplicationScope
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import java.security.SecureRandom
import java.util.UUID
import javax.inject.Inject
import javax.inject.Singleton

sealed interface SessionStatus {
    data object Loading : SessionStatus
    data class SignedOut(val endedReason: String? = null) : SessionStatus
    data class SignedIn(val user: AuthUserDto) : SessionStatus
}

data class LoginChallenge(
    val requestId: String,
    val claimSecret: String,
    val expiresAt: String,
    val ticket: String,
)

data class QrChallenge(
    val code: String,
    val claimSecret: String,
    val payload: String,
    val expiresAt: String,
    val ticket: String,
)

sealed interface QrPollResult {
    data object Pending : QrPollResult
    data object Expired : QrPollResult
    data object NotFound : QrPollResult
    data class Ok(val user: AuthUserDto) : QrPollResult
}

@Singleton
class SessionStore @Inject constructor(
    private val apiClient: ApiClient,
    private val api: ThreadsApi,
    private val tokenStore: TokenStore,
    private val sessionState: SessionState,
    @ApplicationScope private val scope: CoroutineScope,
) {
    private val _status = MutableStateFlow<SessionStatus>(SessionStatus.Loading)
    val status: StateFlow<SessionStatus> = _status
    private var bootstrapped = false

    init {
        sessionState.onUnauthorized = {
            scope.launch { handleUnauthorized() }
        }
    }

    suspend fun bootstrap() {
        if (bootstrapped) return
        bootstrapped = true
        val stored = tokenStore.load()
        if (stored == null) {
            sessionState.token = null
            _status.value = SessionStatus.SignedOut(null)
            return
        }
        sessionState.token = stored.token
        _status.value = SessionStatus.SignedIn(stored.user)
        when (val result = apiClient.safeApiCall { api.me() }) {
            is ApiResult.Success -> {
                val user = result.data.user
                tokenStore.save(StoredSession(stored.token, user))
                _status.value = SessionStatus.SignedIn(user)
            }
            is ApiResult.Failure -> {
                if (result.code == "unauthorized") handleUnauthorized()
            }
        }
    }

    private suspend fun handleUnauthorized() {
        tokenStore.clear()
        sessionState.token = null
        _status.value = SessionStatus.SignedOut("expired")
    }

    suspend fun startLogin(identifier: String): ApiResult<LoginChallenge> {
        val requestId = UUID.randomUUID().toString().lowercase()
        val claimSecret = randomClaimSecret()
        return when (
            val result = apiClient.safeApiCall(handleUnauthorized = false) {
                api.loginStart(LoginStartRequest(identifier.trim(), requestId, claimSecret))
            }
        ) {
            is ApiResult.Success -> ApiResult.Success(
                LoginChallenge(
                    requestId = result.data.requestId,
                    claimSecret = claimSecret,
                    expiresAt = result.data.expiresAt,
                    ticket = result.data.ticket,
                ),
            )
            is ApiResult.Failure -> result
        }
    }

    suspend fun claimLogin(challenge: LoginChallenge, code: String): ApiResult<AuthUserDto> {
        return when (
            val result = apiClient.safeApiCall(handleUnauthorized = false) {
                api.loginClaim(
                    LoginClaimRequest(
                        requestId = challenge.requestId,
                        claimSecret = challenge.claimSecret,
                        ticket = challenge.ticket,
                        code = code.trim(),
                    ),
                )
            }
        ) {
            is ApiResult.Success -> {
                val token = result.data.token
                tokenStore.save(StoredSession(token, result.data.user))
                sessionState.token = token
                _status.value = SessionStatus.SignedIn(result.data.user)
                ApiResult.Success(result.data.user)
            }
            is ApiResult.Failure -> result
        }
    }

    suspend fun startQr(): ApiResult<QrChallenge> {
        return when (
            val result = apiClient.safeApiCall(handleUnauthorized = false) {
                api.qrStart(QrStartRequest())
            }
        ) {
            is ApiResult.Success -> ApiResult.Success(
                QrChallenge(
                    code = result.data.code,
                    claimSecret = result.data.claimSecret,
                    payload = result.data.payload,
                    expiresAt = result.data.expiresAt,
                    ticket = result.data.ticket,
                ),
            )
            is ApiResult.Failure -> result
        }
    }

    suspend fun pollQr(challenge: QrChallenge): ApiResult<QrPollResult> {
        return when (
            val result = apiClient.safeApiCall(handleUnauthorized = false) {
                api.qrStatus(
                    QrStatusRequest(
                        code = challenge.code,
                        claimSecret = challenge.claimSecret,
                        ticket = challenge.ticket,
                    ),
                )
            }
        ) {
            is ApiResult.Success -> {
                val body = result.data
                when (body.status) {
                    "ok" -> {
                        val token = body.token
                        val user = body.user
                        if (token != null && user != null) {
                            tokenStore.save(StoredSession(token, user))
                            sessionState.token = token
                            _status.value = SessionStatus.SignedIn(user)
                            ApiResult.Success(QrPollResult.Ok(user))
                        } else {
                            ApiResult.Failure(ApiErrorMessages.SERVER_ERROR, "invalid_response")
                        }
                    }
                    "expired" -> ApiResult.Success(QrPollResult.Expired)
                    "not_found" -> ApiResult.Success(QrPollResult.NotFound)
                    else -> ApiResult.Success(QrPollResult.Pending)
                }
            }
            is ApiResult.Failure -> result
        }
    }

    suspend fun qrInfo(id: String?, code: String?): ApiResult<QrInfoResponse> =
        apiClient.safeApiCall { api.qrInfo(id, code) }

    suspend fun approveQr(id: String, suffix: String): ApiResult<QrApproveResponse> =
        apiClient.safeApiCall { api.qrApprove(QrApproveRequest(id = id, suffix = suffix)) }

    suspend fun approveQrByCode(code: String): ApiResult<QrApproveResponse> =
        apiClient.safeApiCall { api.qrApprove(QrApproveRequest(code = code)) }

    suspend fun devices(): ApiResult<List<DeviceInfoDto>> {
        return when (val result = apiClient.safeApiCall { api.devices() }) {
            is ApiResult.Success -> ApiResult.Success(result.data.devices)
            is ApiResult.Failure -> result
        }
    }

    suspend fun revokeDevice(id: String): ApiResult<RevokeDeviceResponse> {
        return when (val result = apiClient.safeApiCall { api.revokeDevice(id) }) {
            is ApiResult.Success -> {
                if (result.data.revokedCurrent) {
                    tokenStore.clear()
                    sessionState.token = null
                    _status.value = SessionStatus.SignedOut(null)
                }
                ApiResult.Success(result.data)
            }
            is ApiResult.Failure -> result
        }
    }

    suspend fun logout() {
        apiClient.safeApiCall(handleUnauthorized = false) { api.logout() }
        tokenStore.clear()
        sessionState.token = null
        _status.value = SessionStatus.SignedOut(null)
    }

    suspend fun refreshMe(): ApiResult<AuthUserDto> {
        return when (val result = apiClient.safeApiCall { api.me() }) {
            is ApiResult.Success -> {
                val user = result.data.user
                sessionState.token?.let { token ->
                    tokenStore.save(StoredSession(token, user))
                }
                _status.value = SessionStatus.SignedIn(user)
                ApiResult.Success(user)
            }
            is ApiResult.Failure -> result
        }
    }

    private fun randomClaimSecret(): String {
        val bytes = ByteArray(32)
        SecureRandom().nextBytes(bytes)
        return base64UrlNoPad(bytes)
    }
}
