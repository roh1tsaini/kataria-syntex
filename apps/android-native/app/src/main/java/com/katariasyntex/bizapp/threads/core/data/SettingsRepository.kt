package com.katariasyntex.bizapp.threads.core.data

import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.intPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import javax.inject.Inject
import javax.inject.Singleton

enum class ThemeMode(val value: String, val label: String) {
    System("system", "System"),
    Light("light", "Light"),
    Dark("dark", "Dark");

    companion object {
        fun fromValue(value: String?): ThemeMode = entries.firstOrNull { it.value == value } ?: System
    }
}

data class AppSettings(
    val themeMode: ThemeMode = ThemeMode.System,
    val textSize: Int = DEFAULT_TEXT_SIZE,
    val lastCompanyId: String? = null,
    val lastCompanyName: String? = null,
) {
    companion object {
        const val DEFAULT_TEXT_SIZE = 16
        const val MIN_TEXT_SIZE = 12
        const val MAX_TEXT_SIZE = 20
    }
}

private val KEY_THEME_MODE = stringPreferencesKey("theme_mode")
private val KEY_TEXT_SIZE = intPreferencesKey("text_size")
private val KEY_LAST_COMPANY_ID = stringPreferencesKey("last_company_id")
private val KEY_LAST_COMPANY_NAME = stringPreferencesKey("last_company_name")

@Singleton
class SettingsRepository @Inject constructor(
    private val dataStore: DataStore<Preferences>,
) {
    val settings: Flow<AppSettings> = dataStore.data.map { prefs ->
        AppSettings(
            themeMode = ThemeMode.fromValue(prefs[KEY_THEME_MODE]),
            textSize = (prefs[KEY_TEXT_SIZE] ?: AppSettings.DEFAULT_TEXT_SIZE)
                .coerceIn(AppSettings.MIN_TEXT_SIZE, AppSettings.MAX_TEXT_SIZE),
            lastCompanyId = prefs[KEY_LAST_COMPANY_ID]?.takeIf { it.isNotBlank() },
            lastCompanyName = prefs[KEY_LAST_COMPANY_NAME]?.takeIf { it.isNotBlank() },
        )
    }.distinctUntilChanged()

    suspend fun setThemeMode(mode: ThemeMode) {
        dataStore.edit { it[KEY_THEME_MODE] = mode.value }
    }

    suspend fun setTextSize(size: Int) {
        dataStore.edit {
            it[KEY_TEXT_SIZE] = size.coerceIn(AppSettings.MIN_TEXT_SIZE, AppSettings.MAX_TEXT_SIZE)
        }
    }

    suspend fun setLastCompany(id: String, name: String) {
        dataStore.edit {
            it[KEY_LAST_COMPANY_ID] = id
            it[KEY_LAST_COMPANY_NAME] = name
        }
    }
}
