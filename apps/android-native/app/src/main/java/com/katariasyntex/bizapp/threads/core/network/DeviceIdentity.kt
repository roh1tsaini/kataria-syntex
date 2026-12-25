package com.katariasyntex.bizapp.threads.core.network

import android.content.Context
import android.os.Build
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import com.katariasyntex.bizapp.threads.core.util.base64UrlNoPad
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.flow.first
import java.security.SecureRandom
import javax.inject.Inject
import javax.inject.Singleton

private val KEY_FINGERPRINT = stringPreferencesKey("device_fingerprint")
private val FINGERPRINT_PATTERN = Regex("^[A-Za-z0-9_-]{16,64}$")

@Singleton
class DeviceIdentity @Inject constructor(
    @ApplicationContext private val context: Context,
    private val dataStore: DataStore<Preferences>,
) : DeviceInfoProvider {
    @Volatile
    private var fingerprintValue: String = ""

    @Volatile
    private var labelValue: String = "Android phone"

    suspend fun ensureLoaded() {
        if (fingerprintValue.isNotEmpty()) return
        val prefs = dataStore.data.first()
        var stored = prefs[KEY_FINGERPRINT]
        if (stored == null || !FINGERPRINT_PATTERN.matches(stored)) {
            stored = generateFingerprint()
            dataStore.edit { it[KEY_FINGERPRINT] = stored }
        }
        fingerprintValue = stored
        labelValue = buildLabel()
    }

    override fun fingerprint(): String = fingerprintValue.ifEmpty { "threads-android-install" }

    override fun label(): String = labelValue

    private fun generateFingerprint(): String {
        val bytes = ByteArray(24)
        SecureRandom().nextBytes(bytes)
        return base64UrlNoPad(bytes)
    }

    private fun buildLabel(): String {
        val manufacturer = Build.MANUFACTURER?.trim().orEmpty()
        val model = Build.MODEL?.trim().orEmpty()
        val combined = listOf(manufacturer, model).filter { it.isNotEmpty() }.joinToString(" ")
        val cleaned = combined.replace(Regex("[\\u0000-\\u001f\\u007f]"), " ").trim()
        return cleaned.ifEmpty { "Android phone" }.take(100)
    }
}
