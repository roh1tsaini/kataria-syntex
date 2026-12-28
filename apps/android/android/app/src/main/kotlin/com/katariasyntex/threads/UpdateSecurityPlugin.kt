package com.katariasyntex.threads

import android.content.Context
import android.content.SharedPreferences
import android.util.Base64
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import org.json.JSONObject
import java.net.URI
import java.security.AlgorithmParameters
import java.security.KeyFactory
import java.security.PublicKey
import java.security.Signature
import java.security.interfaces.ECPublicKey
import java.security.spec.ECFieldFp
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECParameterSpec
import java.security.spec.X509EncodedKeySpec
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException

/**
 * Signed web-bundle metadata verification and ready-version tracking for the
 * manual CapacitorUpdater flow.
 *
 * The pinned P-256 SPKI public key and its key id come from the build
 * properties UPDATE_PUBLIC_KEY and UPDATE_KEY_ID. Missing or malformed key
 * material leaves the app booting and reports web updates unavailable instead
 * of failing startup. Verification runs off the UI thread and covers the
 * envelope schema, key id, ECDSA P-256 SHA-256 DER signature over the exact
 * UTF-8 payload string, payload fields, digest, size, safe version and the
 * Threads-<version>.zip bundle path, HTTPS bundle URL host and path, and the
 * highest ready web version stored natively. Key material is never logged.
 */
@CapacitorPlugin(name = "UpdateSecurity")
class UpdateSecurityPlugin : Plugin() {

    private companion object {
        const val PREFS_NAME = "threads_update_security"
        const val PREFS_HIGHEST_READY = "highest_ready_web_version"
        const val BUNDLE_PREFIX = "/releases/app/android/bundles/Threads-"
        const val MAX_ENVELOPE_CHARS = 16 * 1024
        const val MAX_PAYLOAD_CHARS = 8 * 1024
        const val MAX_VERSION_LENGTH = 40
        const val MAX_RELEASED_AT_LENGTH = 64
        const val MAX_BASE64_CHARS = 1024

        // Stable reject codes shared with the JS update adapter.
        const val CODE_INVALID_METADATA = "invalid_metadata"
        const val CODE_SIGNATURE_FAILED = "signature_failed"
        const val CODE_ROLLBACK_BLOCKED = "rollback_blocked"
        const val CODE_UPDATE_KEY_MISSING = "update_key_missing"
        const val CODE_HOST_MISMATCH = "host_mismatch"
        const val CODE_STORAGE_UNAVAILABLE = "update_storage_unavailable"
        const val CODE_SECURITY_FAILED = "update_security_failed"

        // One to four dot-separated numeric parts, no leading zeros, each
        // part up to nine digits. The same value must name the bundle zip.
        val VERSION_PATTERN = Regex("^(?:0|[1-9][0-9]{0,8})(?:\\.(?:0|[1-9][0-9]{0,8})){0,3}$")
        val SHA256_PATTERN = Regex("^[0-9a-f]{64}$")
        val BASE64_PATTERN = Regex("^[A-Za-z0-9+/]+={0,2}$")
        val ENVELOPE_KEYS = setOf("schema", "keyId", "payload", "signature")
        val PAYLOAD_KEYS = setOf(
            "schema",
            "version",
            "releasedAt",
            "bundle",
            "sha256",
            "size",
            "minNativeVersionCode",
        )
    }

    private class UpdateFailure(val code: String) : Exception(code)

    private val executor = Executors.newSingleThreadExecutor { task ->
        Thread(task, "UpdateSecurity").apply { isDaemon = true }
    }

    private val storageLock = Any()

    private var appContext: Context? = null

    private val configuredKeyId: String
        get() = BuildConfig.UPDATE_KEY_ID.trim()

    private val pinnedKey: PublicKey? by lazy(LazyThreadSafetyMode.SYNCHRONIZED) {
        loadPinnedKey()
    }

    private val releaseHost: String? by lazy {
        val raw = BuildConfig.APP_HOST.trim()
        if (raw.isEmpty()) return@lazy null
        try {
            val parsed = URI(if (raw.contains("://")) raw else "https://$raw")
            parsed.host?.lowercase()?.takeIf { it.isNotEmpty() }
        } catch (_: Exception) {
            null
        }
    }

    override fun load() {
        val ctx: Context? = context
        if (ctx != null) appContext = ctx.applicationContext ?: ctx
    }

    override fun handleOnDestroy() {
        executor.shutdown()
    }

    private fun prefs(): SharedPreferences? {
        return appContext?.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    }

    /**
     * Verifies a signed envelope for a full HTTPS bundle URL. Resolves with
     * the parsed payload fields when the signature, metadata, URL and
     * anti-rollback checks pass.
     */
    @PluginMethod
    fun verifyWebBundle(call: PluginCall) {
        val envelope = call.getString("envelope")
        val url = call.getString("url")
        runAsync(call) {
            val result = verifyEnvelope(envelope, url)
            call.resolve(result)
        }
    }

    /**
     * Records the highest web bundle version that has reported boot readiness.
     * A merely downloaded bundle must not call this until its page starts.
     */
    @PluginMethod
    fun markWebBundleReady(call: PluginCall) {
        val version = call.getString("version")
        runAsync(call) {
            if (version.isNullOrEmpty() || !isValidVersion(version)) {
                throw UpdateFailure(CODE_INVALID_METADATA)
            }
            val highest = persistHighestReady(version)
            val result = JSObject()
            result.put("highestReadyVersion", highest)
            call.resolve(result)
        }
    }

    private fun runAsync(call: PluginCall, task: () -> Unit) {
        try {
            executor.execute {
                try {
                    task()
                } catch (e: UpdateFailure) {
                    call.reject(e.code)
                } catch (_: Exception) {
                    call.reject(CODE_SECURITY_FAILED)
                }
            }
        } catch (_: RejectedExecutionException) {
            call.reject(CODE_SECURITY_FAILED)
        }
    }

    private fun verifyEnvelope(envelope: String?, url: String?): JSObject {
        val key = requirePinnedKey()
        if (envelope.isNullOrEmpty() || envelope.length > MAX_ENVELOPE_CHARS) {
            throw UpdateFailure(CODE_INVALID_METADATA)
        }
        if (url.isNullOrEmpty()) throw UpdateFailure(CODE_INVALID_METADATA)

        val envelopeObject = try {
            JSONObject(envelope)
        } catch (_: Exception) {
            throw UpdateFailure(CODE_INVALID_METADATA)
        }
        if (!hasExactKeys(envelopeObject, ENVELOPE_KEYS)) {
            throw UpdateFailure(CODE_INVALID_METADATA)
        }
        if (strictInt(envelopeObject, "schema") != 1) {
            throw UpdateFailure(CODE_INVALID_METADATA)
        }
        val keyId = strictString(envelopeObject, "keyId") ?: throw UpdateFailure(CODE_INVALID_METADATA)
        if (keyId != configuredKeyId) throw UpdateFailure(CODE_INVALID_METADATA)

        val payloadString = strictString(envelopeObject, "payload")
            ?: throw UpdateFailure(CODE_INVALID_METADATA)
        if (payloadString.isEmpty() || payloadString.length > MAX_PAYLOAD_CHARS) {
            throw UpdateFailure(CODE_INVALID_METADATA)
        }
        val signatureText = strictString(envelopeObject, "signature")
            ?: throw UpdateFailure(CODE_INVALID_METADATA)
        val signature = decodeBase64Strict(signatureText) ?: throw UpdateFailure(CODE_SIGNATURE_FAILED)
        if (!verifySignature(key, payloadString, signature)) {
            throw UpdateFailure(CODE_SIGNATURE_FAILED)
        }

        val payload = try {
            JSONObject(payloadString)
        } catch (_: Exception) {
            throw UpdateFailure(CODE_INVALID_METADATA)
        }
        if (!hasExactKeys(payload, PAYLOAD_KEYS)) {
            throw UpdateFailure(CODE_INVALID_METADATA)
        }
        if (strictInt(payload, "schema") != 1) {
            throw UpdateFailure(CODE_INVALID_METADATA)
        }
        val version = strictString(payload, "version") ?: throw UpdateFailure(CODE_INVALID_METADATA)
        if (!isValidVersion(version)) throw UpdateFailure(CODE_INVALID_METADATA)

        val releasedAt = strictString(payload, "releasedAt")
            ?: throw UpdateFailure(CODE_INVALID_METADATA)
        if (!isValidReleasedAt(releasedAt)) throw UpdateFailure(CODE_INVALID_METADATA)

        val bundle = strictString(payload, "bundle") ?: throw UpdateFailure(CODE_INVALID_METADATA)
        if (bundle != "$BUNDLE_PREFIX$version.zip") {
            throw UpdateFailure(CODE_INVALID_METADATA)
        }

        val sha256 = strictString(payload, "sha256") ?: throw UpdateFailure(CODE_INVALID_METADATA)
        if (!SHA256_PATTERN.matches(sha256)) throw UpdateFailure(CODE_INVALID_METADATA)

        val size = strictLong(payload, "size") ?: throw UpdateFailure(CODE_INVALID_METADATA)
        if (size <= 0) throw UpdateFailure(CODE_INVALID_METADATA)

        val minNative = strictLong(payload, "minNativeVersionCode")
            ?: throw UpdateFailure(CODE_INVALID_METADATA)
        if (minNative <= 0 || minNative > Int.MAX_VALUE.toLong()) {
            throw UpdateFailure(CODE_INVALID_METADATA)
        }

        validateBundleUrl(url, bundle)

        val highest = highestReadyVersion()
        // The current ready release must verify again on every routine check.
        // Only an older signed release is a rollback.
        if (highest != null && compareVersions(version, highest) < 0) {
            throw UpdateFailure(CODE_ROLLBACK_BLOCKED)
        }

        return JSObject().apply {
            put("schema", 1)
            put("version", version)
            put("releasedAt", releasedAt)
            put("bundle", bundle)
            put("sha256", sha256)
            put("size", size)
            put("minNativeVersionCode", minNative)
        }
    }

    private fun requirePinnedKey(): PublicKey {
        if (configuredKeyId.isEmpty()) throw UpdateFailure(CODE_UPDATE_KEY_MISSING)
        return pinnedKey ?: throw UpdateFailure(CODE_UPDATE_KEY_MISSING)
    }

    private fun loadPinnedKey(): PublicKey? {
        if (configuredKeyId.isEmpty()) return null
        val encoded = BuildConfig.UPDATE_PUBLIC_KEY
            .replace("-----BEGIN PUBLIC KEY-----", "")
            .replace("-----END PUBLIC KEY-----", "")
            .replace("\\n", "")
            .replace("\\r", "")
            .filterNot { it.isWhitespace() }
        if (encoded.isEmpty()) return null
        return try {
            val bytes = decodeBase64Strict(encoded) ?: return null
            val key = KeyFactory.getInstance("EC").generatePublic(X509EncodedKeySpec(bytes))
            if (isP256(key)) key else null
        } catch (_: Exception) {
            null
        }
    }

    private fun isP256(key: PublicKey): Boolean {
        val ecKey = key as? ECPublicKey ?: return false
        val params = ecKey.params
        val field = params.curve.field as? ECFieldFp ?: return false
        if (field.fieldSize != 256) return false
        return try {
            val algorithmParameters = AlgorithmParameters.getInstance("EC")
            algorithmParameters.init(ECGenParameterSpec("secp256r1"))
            val expected = algorithmParameters.getParameterSpec(ECParameterSpec::class.java)
            val expectedField = expected.curve.field as? ECFieldFp ?: return false
            field.p == expectedField.p &&
                params.curve.a == expected.curve.a &&
                params.curve.b == expected.curve.b &&
                params.generator.affineX == expected.generator.affineX &&
                params.generator.affineY == expected.generator.affineY &&
                params.order == expected.order &&
                params.cofactor == expected.cofactor
        } catch (_: Exception) {
            false
        }
    }

    private fun verifySignature(key: PublicKey, payload: String, signature: ByteArray): Boolean {
        return try {
            val verifier = Signature.getInstance("SHA256withECDSA")
            verifier.initVerify(key)
            verifier.update(payload.toByteArray(Charsets.UTF_8))
            verifier.verify(signature)
        } catch (_: Exception) {
            false
        }
    }

    private fun decodeBase64Strict(value: String): ByteArray? {
        if (value.isEmpty() || value.length > MAX_BASE64_CHARS) return null
        if (value.length % 4 != 0) return null
        if (!BASE64_PATTERN.matches(value)) return null
        return try {
            Base64.decode(value, Base64.DEFAULT)
        } catch (_: IllegalArgumentException) {
            null
        }
    }

    private fun hasExactKeys(obj: JSONObject, expected: Set<String>): Boolean {
        if (obj.length() != expected.size) return false
        val keys = obj.keys()
        while (keys.hasNext()) {
            if (keys.next() !in expected) return false
        }
        return true
    }

    private fun strictString(obj: JSONObject, key: String): String? {
        val raw = obj.opt(key) ?: return null
        return raw as? String
    }

    private fun strictInt(obj: JSONObject, key: String): Int? {
        val raw = obj.opt(key) ?: return null
        if (raw !is Int && raw !is Long) return null
        val value = (raw as Number).toLong()
        if (value < Int.MIN_VALUE || value > Int.MAX_VALUE) return null
        return value.toInt()
    }

    private fun strictLong(obj: JSONObject, key: String): Long? {
        val raw = obj.opt(key) ?: return null
        if (raw !is Int && raw !is Long) return null
        return (raw as Number).toLong()
    }

    private fun isValidVersion(value: String): Boolean {
        return value.length in 1..MAX_VERSION_LENGTH && VERSION_PATTERN.matches(value)
    }

    private fun isValidReleasedAt(value: String): Boolean {
        if (value.isBlank() || value.length > MAX_RELEASED_AT_LENGTH) return false
        return value.none { it < ' ' || it == '\u007f' }
    }

    private fun compareVersions(left: String, right: String): Int {
        val a = left.split('.').map { it.toLong() }
        val b = right.split('.').map { it.toLong() }
        val parts = maxOf(a.size, b.size)
        for (index in 0 until parts) {
            val av = a.getOrElse(index) { 0L }
            val bv = b.getOrElse(index) { 0L }
            if (av != bv) return if (av > bv) 1 else -1
        }
        return 0
    }

    private fun validateBundleUrl(url: String, bundle: String) {
        val uri = try {
            URI(url)
        } catch (_: Exception) {
            throw UpdateFailure(CODE_INVALID_METADATA)
        }
        if (!uri.isAbsolute || !uri.scheme.equals("https", ignoreCase = true)) {
            throw UpdateFailure(CODE_INVALID_METADATA)
        }
        if (uri.rawUserInfo != null) throw UpdateFailure(CODE_INVALID_METADATA)
        if (uri.port != -1 && uri.port != 443) throw UpdateFailure(CODE_INVALID_METADATA)
        if (uri.rawQuery != null || uri.rawFragment != null) {
            throw UpdateFailure(CODE_INVALID_METADATA)
        }
        val host = uri.host?.lowercase() ?: throw UpdateFailure(CODE_HOST_MISMATCH)
        val expectedHost = releaseHost ?: throw UpdateFailure(CODE_HOST_MISMATCH)
        if (host != expectedHost) throw UpdateFailure(CODE_HOST_MISMATCH)
        if (uri.rawPath != bundle) throw UpdateFailure(CODE_INVALID_METADATA)
    }

    private fun highestReadyVersion(): String? {
        val store = prefs() ?: throw UpdateFailure(CODE_STORAGE_UNAVAILABLE)
        return synchronized(storageLock) {
            val stored = try {
                store.getString(PREFS_HIGHEST_READY, null)
            } catch (_: ClassCastException) {
                null
            }
            stored?.takeIf { isValidVersion(it) }
        }
    }

    private fun persistHighestReady(version: String): String {
        val store = prefs() ?: throw UpdateFailure(CODE_STORAGE_UNAVAILABLE)
        return synchronized(storageLock) {
            val stored = try {
                store.getString(PREFS_HIGHEST_READY, null)
            } catch (_: ClassCastException) {
                null
            }
            val current = stored?.takeIf { isValidVersion(it) }
            if (current != null && compareVersions(version, current) <= 0) {
                return@synchronized current
            }
            val saved = try {
                store.edit().putString(PREFS_HIGHEST_READY, version).commit()
            } catch (_: Exception) {
                false
            }
            if (!saved) throw UpdateFailure(CODE_STORAGE_UNAVAILABLE)
            version
        }
    }
}
