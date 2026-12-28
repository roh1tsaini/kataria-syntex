package com.katariasyntex.threads

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.security.KeyStore
import javax.crypto.AEADBadTagException
import javax.crypto.BadPaddingException
import javax.crypto.Cipher
import javax.crypto.IllegalBlockSizeException
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Session bearer token storage, encrypted at rest with a hardware-backed
 * Android Keystore key.
 *
 * The token IS the account: whoever holds it is signed in for 30 days, with no
 * password and no OTP. @capacitor/preferences wrote it into a plaintext
 * SharedPreferences XML file, which survives a device transfer, an adb dump on
 * a sideloaded debug build, and a rooted phone - and contradicted the
 * platform adapter's own docstring. The AES key here never leaves the
 * keystore (non-exportable, hardware-backed wherever the device has a TEE or
 * StrongBox), so a copied data file is ciphertext.
 *
 * Deliberately not androidx.security:security-crypto. That library is on an
 * alpha line and would add a dependency whose only job is the 60 lines below.
 * Raw KeyStore + AES/GCM is API 23+, stable forever, and has nothing to
 * upgrade or lock us into.
 *
 * One fixed slot, not a general key/value store - the session token is the
 * only secret this app holds, and a smaller surface cannot leak.
 */
@CapacitorPlugin(name = "SecureToken")
class SecureTokenPlugin : Plugin() {

    private companion object {
        const val KEY_ALIAS = "threads_session_key"
        const val PREFS_NAME = "threads_secure_token"
        const val PREFS_KEY = "session"
        const val GCM_TAG_BITS = 128
    }

    private val prefs
        get() = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    /**
     * The token this process already opened. Every API request carries the
     * token and a keystore decrypt costs real time, so it is read once and
     * kept until writeToken changes what the store holds.
     */
    private var cachedToken: String? = null

    /** True once the store has answered, so "nothing stored" is cached too
     *  instead of opening SharedPreferences and the keystore again for every
     *  request made while signed out. */
    private var cacheLoaded = false

    /**
     * The stored value can never be opened: it is not the shape this plugin
     * wrote, or its ciphertext is not this key's. Unlike a keystore or system
     * failure, retrying cannot help, so the value is worth deleting.
     */
    private class UnreadableTokenException : Exception()

    /**
     * The store itself could not be read (no keystore yet, an OS error, a
     * key the device has not finished unlocking). Unlike an unreadable
     * value this can clear on its own, so it is signalled to the caller as
     * `secure_store_unavailable` instead of resolving a token-less answer
     * the app would cache as signed out for the whole run.
     */
    private class SecureStoreUnavailableException(cause: Throwable) :
        Exception(cause)

    /**
     * Fetches the existing keystore key, minting one on first use.
     *
     * Synchronised because bootstrap reads the token while a sign-in may be
     * writing it: both run on the bridge executor, both can find no entry, and
     * AndroidKeyStore throws when the alias already exists. Unsynchronised, the
     * loser would hit a catch that either drops the stored token or rejects
     * the write - a silent sign-out with nothing to show for it.
     */
    @Synchronized
    private fun sessionKey(): SecretKey {
        val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (keyStore.getEntry(KEY_ALIAS, null) as? KeyStore.SecretKeyEntry)
            ?.let { return it.secretKey }
        val generator = KeyGenerator.getInstance(
            KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore"
        )
        generator.init(
            KeyGenParameterSpec.Builder(
                KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
            )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                // No per-read biometric gate: the session must be usable on
                // app launch without a prompt, and the threat being closed is
                // an at-rest file read, not a live unlocked-phone attacker.
                .setUserAuthenticationRequired(false)
                .build()
        )
        return try {
            generator.generateKey()
        } catch (e: Exception) {
            // Lost a race against another caller that minted the key first, so
            // re-read it rather than failing the operation.
            val existing = keyStore.getEntry(KEY_ALIAS, null)
                as? KeyStore.SecretKeyEntry
            existing?.secretKey ?: throw e
        }
    }

    private fun encrypt(plain: String): String {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, sessionKey())
        val cipherText = cipher.doFinal(plain.toByteArray(Charsets.UTF_8))
        // iv and ciphertext travel together: GCM needs both to open the value.
        return listOf(
            Base64.encodeToString(cipher.iv, Base64.NO_WRAP),
            Base64.encodeToString(cipherText, Base64.NO_WRAP)
        ).joinToString(".")
    }

    private fun decrypt(stored: String): String {
        val parts = stored.split(".", limit = 2)
        if (parts.size != 2) throw UnreadableTokenException()
        val iv = try {
            Base64.decode(parts[0], Base64.NO_WRAP)
        } catch (_: IllegalArgumentException) {
            throw UnreadableTokenException()
        }
        val cipherText = try {
            Base64.decode(parts[1], Base64.NO_WRAP)
        } catch (_: IllegalArgumentException) {
            throw UnreadableTokenException()
        }
        return try {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(
                Cipher.DECRYPT_MODE,
                sessionKey(),
                GCMParameterSpec(GCM_TAG_BITS, iv)
            )
            String(cipher.doFinal(cipherText), Charsets.UTF_8)
        } catch (_: AEADBadTagException) {
            // The GCM tag proves these bytes are not this key's ciphertext.
            throw UnreadableTokenException()
        } catch (_: BadPaddingException) {
            throw UnreadableTokenException()
        } catch (_: IllegalBlockSizeException) {
            throw UnreadableTokenException()
        } catch (_: IllegalArgumentException) {
            // An IV of the wrong size, or a value base64 could not decode.
            throw UnreadableTokenException()
        }
    }

    /**
     * The stored token, decrypted at most once per process.
     *
     * A value that can never open is deleted: it only makes the next read
     * repeat the same failure. Every other failure - no keystore, an OS error,
     * a key the device has not finished unlocking - leaves the stored value
     * alone, because deleting it there would sign the user out for a fault
     * that clears up on its own; it is thrown as
     * [SecureStoreUnavailableException] so the caller rejects and retries
     * next time instead of caching "signed out".
     */
    @Synchronized
    private fun cachedSessionToken(): String? {
        if (cacheLoaded) return cachedToken
        val stored = try {
            prefs.getString(PREFS_KEY, null)
        } catch (_: ClassCastException) {
            // A value of the wrong type can never become a token: it is
            // corruption, not a transient fault, so it is wiped like an
            // unreadable ciphertext and reads as signed out.
            prefs.edit().remove(PREFS_KEY).apply()
            cachedToken = null
            cacheLoaded = true
            return null
        } catch (e: Exception) {
            throw SecureStoreUnavailableException(e)
        }
        if (stored.isNullOrEmpty()) {
            cachedToken = null
            cacheLoaded = true
            return null
        }
        return try {
            val token = decrypt(stored)
            cachedToken = token
            cacheLoaded = true
            token
        } catch (_: UnreadableTokenException) {
            prefs.edit().remove(PREFS_KEY).apply()
            cachedToken = null
            cacheLoaded = true
            null
        } catch (e: Exception) {
            // Transient: cacheLoaded stays false and the stored value is
            // kept, so the next read retries instead of signing out.
            throw SecureStoreUnavailableException(e)
        }
    }

    /** Records what the store now holds, so the next read needs no decrypt. */
    @Synchronized
    private fun storeCached(token: String?) {
        cachedToken = token
        cacheLoaded = true
    }

    /**
     * Resolves with the stored token, or null when there is none to open.
     * A transient store failure rejects `secure_store_unavailable` instead
     * of resolving null, so the JS side retries on the next request;
     * permanent corruption still wipes and resolves null (see
     * [cachedSessionToken]).
     */
    @PluginMethod
    fun readToken(call: PluginCall) {
        execute {
            try {
                val result = JSObject()
                result.put("token", cachedSessionToken())
                call.resolve(result)
            } catch (_: Exception) {
                call.reject("secure_store_unavailable")
            }
        }
    }

    /**
     * Stores the token encrypted. An empty or missing value clears the slot,
     * which is what a sign-out sends.
     */
    @PluginMethod
    fun writeToken(call: PluginCall) {
        val token = call.getString("token")
        execute {
            try {
                if (token.isNullOrEmpty()) {
                    prefs.edit().remove(PREFS_KEY).apply()
                    storeCached(null)
                } else {
                    prefs.edit().putString(PREFS_KEY, encrypt(token)).apply()
                    storeCached(token)
                }
                call.resolve()
            } catch (_: Exception) {
                // No keystore, no key, no disk. Never fall back to writing the
                // token in the clear; the caller signs in again instead. The
                // store keeps what it held, so the memory copy is left alone.
                call.reject("secure_store_unavailable")
            }
        }
    }
}