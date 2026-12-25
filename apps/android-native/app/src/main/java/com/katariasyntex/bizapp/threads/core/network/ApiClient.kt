package com.katariasyntex.bizapp.threads.core.network

import com.katariasyntex.bizapp.threads.BuildConfig
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Response
import okhttp3.logging.HttpLoggingInterceptor
import retrofit2.HttpException
import retrofit2.Retrofit
import retrofit2.converter.kotlinx.serialization.asConverterFactory
import java.io.IOException
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.UUID
import java.util.concurrent.TimeUnit
import javax.inject.Inject
import javax.inject.Singleton

@Singleton
class SessionState @Inject constructor() {
    @Volatile
    var token: String? = null

    @Volatile
    var onUnauthorized: (() -> Unit)? = null

    private val _updateRequired = MutableStateFlow<String?>(null)
    val updateRequired: StateFlow<String?> = _updateRequired

    fun setUpdateRequired(minVersion: String?) {
        _updateRequired.value = minVersion?.takeIf { it.isNotBlank() } ?: "unknown"
    }

    fun clearUpdateRequired() {
        _updateRequired.value = null
    }
}

sealed interface ApiResult<out T> {
    data class Success<T>(val data: T) : ApiResult<T>
    data class Failure(
        val message: String,
        val code: String,
        val status: Int = 0,
        val minVersion: String? = null,
    ) : ApiResult<Nothing>
}

object ApiErrorMessages {
    const val NETWORK_ERROR = "Could not reach the server. Check your connection and try again."
    const val TIMEOUT = "The server took too long to respond. Try again."
    const val SERVER_ERROR = "Something went wrong on our side. Try again in a moment."

    private val messages = mapOf(
        "order_revision_conflict" to "This order changed. Reload it before saving your changes.",
        "invalid_order_transition" to "This order cannot move to that status. Reload it and check each line's status.",
        "operation_number_unavailable" to "This numbering series has run out. Ask the owner to check the numbering settings.",
        "operation_revision_changed" to "This entry changed. Reopen it before saving your changes.",
        "operation_challan_reason_required" to "Enter a reason for the amendment. The challan type and number stay the same.",
        "operation_job_work_unavailable" to "This job-work record or linked stock can no longer be changed.",
        "operation_conflict" to "This entry was already saved with different details. Check the saved entry before saving again.",
        "operation_expired" to "The earlier save can no longer be confirmed. Check the saved entry before saving again.",
        "master_name_taken" to "This name already exists in the master lists. Open that record or use another name.",
        "color_recipe_taken" to "A recipe already uses this denier and color. Open it or choose another color.",
        "color_recipe_master_binned" to "Restore the denier or color from the Recycle bin first, then restore this recipe.",
        "last_company_delete" to "Keep at least one active firm. Add another firm before deleting this one.",
        "invalid_request" to "Check the form fields and try again.",
        "invalid_identifier" to "Enter a valid mobile number or email address.",
        "not_found" to "This record could not be found. Refresh the list; it may have been deleted.",
        "forbidden" to "You can't do this action.",
        "unauthorized" to "Your session expired. Sign in again.",
        "invalid_code" to "That code was not accepted. Check it and try again.",
        "rate_limited" to "Too many attempts. Wait a moment and try again.",
        "auth_not_ready" to "Sign-in is not ready. Try again shortly.",
        "turnstile_required" to "Complete the browser security check.",
        "turnstile_failed" to "The browser security check expired. Try again.",
        "qr_code_invalid" to "That code is not valid or was already used.",
        "qr_code_expired" to "That code has expired. Request a new one.",
        "qr_code_mismatch" to "That code doesn't match. Check the other device's screen.",
        "qr_already_approved" to "This code was already approved. Check the other device; it may be signed in now.",
        "qr_rate_limited" to "Too many attempts. Wait a moment and try again.",
        "internal_server_error" to SERVER_ERROR,
        "update_required" to "This version is no longer supported. Update the app.",
    )

    fun messageFor(code: String): String = messages[code] ?: SERVER_ERROR
}

interface DeviceInfoProvider {
    fun fingerprint(): String
    fun label(): String
}

private fun isoNow(): String {
    val format = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US)
    format.timeZone = TimeZone.getTimeZone("UTC")
    return format.format(Date())
}

private class HeadersInterceptor(
    private val sessionState: SessionState,
    private val deviceInfo: DeviceInfoProvider,
) : Interceptor {
    override fun intercept(chain: Interceptor.Chain): Response {
        val original = chain.request()
        val builder = original.newBuilder()
            .header("X-App-Version", BuildConfig.APP_VERSION)
            .header("X-Platform", "android")
            .header("X-Device-Label", deviceInfo.label())
            .header("X-Device-Fingerprint", deviceInfo.fingerprint())
        sessionState.token?.let { builder.header("Authorization", "Bearer $it") }
        val method = original.method
        if (method == "POST" || method == "PUT" || method == "PATCH" || method == "DELETE") {
            if (original.header("X-Operation-Id") == null) {
                builder.header("X-Operation-Id", UUID.randomUUID().toString())
                builder.header("X-Operation-Created-At", isoNow())
            }
        }
        return chain.proceed(builder.build())
    }
}

private class RetryInterceptor(private val maxRetries: Int = 1) : Interceptor {
    override fun intercept(chain: Interceptor.Chain): Response {
        val request = chain.request()
        var lastError: IOException? = null
        for (attempt in 0..maxRetries) {
            try {
                return chain.proceed(request)
            } catch (error: IOException) {
                lastError = error
                if (attempt == maxRetries) break
            }
        }
        throw lastError ?: IOException("Request failed")
    }
}

@Singleton
class ApiClient @Inject constructor(
    private val sessionState: SessionState,
    deviceInfo: DeviceInfoProvider,
    val json: Json,
) {
    private val okHttp: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(20, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .writeTimeout(30, TimeUnit.SECONDS)
        .addInterceptor(HeadersInterceptor(sessionState, deviceInfo))
        .addInterceptor(RetryInterceptor())
        .apply {
            if (BuildConfig.DEBUG) {
                addInterceptor(
                    HttpLoggingInterceptor().apply {
                        level = HttpLoggingInterceptor.Level.BASIC
                        redactHeader("Authorization")
                    },
                )
            }
        }
        .build()

    @OptIn(ExperimentalSerializationApi::class)
    fun buildApi(baseUrl: String): ThreadsApi = Retrofit.Builder()
        .baseUrl(baseUrl.trimEnd('/') + "/")
        .client(okHttp)
        .addConverterFactory(json.asConverterFactory("application/json".toMediaType()))
        .build()
        .create(ThreadsApi::class.java)

    val api: ThreadsApi = buildApi(BuildConfig.API_BASE_URL)

    suspend fun <T> safeApiCall(
        handleUnauthorized: Boolean = true,
        block: suspend () -> T,
    ): ApiResult<T> {
        return try {
            ApiResult.Success(block())
        } catch (error: CancellationException) {
            throw error
        } catch (error: HttpException) {
            val raw = runCatching { error.response()?.errorBody()?.string() }.getOrNull()
            val body = raw?.let { runCatching { json.decodeFromString<ApiErrorBody>(it) }.getOrNull() }
            val code = body?.error ?: if (error.code() >= 500) "internal_server_error" else "invalid_request"
            if (error.code() == 426 || code == "update_required") {
                sessionState.setUpdateRequired(body?.minVersion)
            }
            if (error.code() == 401 && handleUnauthorized) {
                sessionState.onUnauthorized?.invoke()
            }
            ApiResult.Failure(ApiErrorMessages.messageFor(code), code, error.code(), body?.minVersion)
        } catch (error: IOException) {
            ApiResult.Failure(ApiErrorMessages.NETWORK_ERROR, "network_error")
        } catch (error: SerializationException) {
            ApiResult.Failure(ApiErrorMessages.SERVER_ERROR, "invalid_response")
        } catch (error: Exception) {
            ApiResult.Failure(ApiErrorMessages.SERVER_ERROR, "unknown")
        }
    }
}
