package com.katariasyntex.bizapp.threads.core.auth

import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import com.katariasyntex.bizapp.threads.core.network.AuthUserDto
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

class TokenStoreTest {
    @get:Rule
    val tempFolder = TemporaryFolder()

    private lateinit var scope: CoroutineScope
    private lateinit var file: File
    private lateinit var dataStore: DataStore<Preferences>
    private lateinit var store: DataStoreTokenStore
    private val json = Json {
        ignoreUnknownKeys = true
        explicitNulls = false
    }
    private val cipher = object : TokenCipher {
        override fun encrypt(plain: String): String = "enc:" + plain.reversed()
        override fun decrypt(encoded: String): String? =
            if (encoded.startsWith("enc:")) encoded.removePrefix("enc:").reversed() else null
    }

    @Before
    fun setUp() {
        scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        file = File(tempFolder.root, "test.preferences_pb")
        dataStore = PreferenceDataStoreFactory.create(scope = scope, produceFile = { file })
        store = DataStoreTokenStore(dataStore, cipher, json)
    }

    @After
    fun tearDown() {
        scope.cancel()
    }

    @Test
    fun savesAndLoadsEncryptedSession() = runBlocking {
        val session = StoredSession(
            token = "demo-session-token-0123456789abcdefghij0123",
            user = AuthUserDto(id = "u1", name = "Demo user"),
        )
        store.save(session)
        assertEquals(session, store.load())
        val raw = file.readBytes().toString(Charsets.ISO_8859_1)
        assertFalse(raw.contains("demo-session-token"))
    }

    @Test
    fun clearRemovesSession() = runBlocking {
        store.save(StoredSession("token", AuthUserDto(id = "u1", name = "Demo user")))
        store.clear()
        assertNull(store.load())
    }

    @Test
    fun corruptedCiphertextReturnsNullAndClears() = runBlocking {
        dataStore.edit { it[stringPreferencesKey("session_cipher")] = "plaintext-token" }
        assertNull(store.load())
        assertNull(store.load())
    }
}
