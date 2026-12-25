package com.katariasyntex.bizapp.threads.core.auth

import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import com.katariasyntex.bizapp.threads.core.network.AuthUserDto
import kotlinx.coroutines.flow.first
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import javax.inject.Inject
import javax.inject.Singleton

@Serializable
data class StoredSession(val token: String, val user: AuthUserDto)

interface TokenStore {
    suspend fun save(session: StoredSession)
    suspend fun load(): StoredSession?
    suspend fun clear()
}

private val KEY_SESSION = stringPreferencesKey("session_cipher")

@Singleton
class DataStoreTokenStore @Inject constructor(
    private val dataStore: DataStore<Preferences>,
    private val cipher: TokenCipher,
    private val json: Json,
) : TokenStore {
    override suspend fun save(session: StoredSession) {
        val encrypted = cipher.encrypt(json.encodeToString(StoredSession.serializer(), session))
        dataStore.edit { it[KEY_SESSION] = encrypted }
    }

    override suspend fun load(): StoredSession? {
        val encrypted = dataStore.data.first()[KEY_SESSION] ?: return null
        val plain = cipher.decrypt(encrypted)
        if (plain == null) {
            dataStore.edit { it.remove(KEY_SESSION) }
            return null
        }
        return runCatching { json.decodeFromString(StoredSession.serializer(), plain) }.getOrNull()
    }

    override suspend fun clear() {
        dataStore.edit { it.remove(KEY_SESSION) }
    }
}
