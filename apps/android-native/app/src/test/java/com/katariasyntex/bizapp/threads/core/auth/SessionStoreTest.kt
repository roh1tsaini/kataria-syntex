package com.katariasyntex.bizapp.threads.core.auth

import com.katariasyntex.bizapp.threads.FakeDeviceInfo
import com.katariasyntex.bizapp.threads.FakeTokenStore
import com.katariasyntex.bizapp.threads.Samples
import com.katariasyntex.bizapp.threads.core.network.ApiClient
import com.katariasyntex.bizapp.threads.core.network.ApiResult
import com.katariasyntex.bizapp.threads.core.network.AuthUserDto
import com.katariasyntex.bizapp.threads.core.network.SessionState
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class SessionStoreTest {
    private lateinit var server: MockWebServer
    private lateinit var sessionState: SessionState
    private lateinit var tokenStore: FakeTokenStore
    private lateinit var sessionStore: SessionStore
    private val json = Json {
        ignoreUnknownKeys = true
        explicitNulls = false
        coerceInputValues = true
    }

    @Before
    fun setUp() {
        server = MockWebServer()
        server.start()
        sessionState = SessionState()
        val client = ApiClient(sessionState, FakeDeviceInfo(), json)
        val api = client.buildApi(server.url("/").toString())
        tokenStore = FakeTokenStore()
        sessionStore = SessionStore(
            apiClient = client,
            api = api,
            tokenStore = tokenStore,
            sessionState = sessionState,
            scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined),
        )
    }

    @After
    fun tearDown() {
        server.shutdown()
    }

    @Test
    fun loginFlowStoresSession() = runBlocking {
        server.enqueue(MockResponse().setResponseCode(200).setBody(Samples.LOGIN_START))
        server.enqueue(MockResponse().setResponseCode(200).setBody(Samples.LOGIN_CLAIM))
        val challenge = (sessionStore.startLogin("demo@example.test") as ApiResult.Success).data
        assertEquals(43, challenge.claimSecret.length)
        assertEquals("ticket-1", challenge.ticket)
        val user = (sessionStore.claimLogin(challenge, "12345678") as ApiResult.Success).data
        assertEquals("Demo user", user.name)
        assertEquals("demo-session-token-0123456789abcdefghij0123", sessionState.token)
        assertTrue(sessionStore.status.value is SessionStatus.SignedIn)
        assertNotNull(tokenStore.saved)
    }

    @Test
    fun bootstrapRestoresStoredSession() = runBlocking {
        tokenStore.saved = StoredSession("token-abc", AuthUserDto(id = "u1", name = "Demo user"))
        server.enqueue(MockResponse().setResponseCode(200).setBody(Samples.ME))
        sessionStore.bootstrap()
        assertTrue(sessionStore.status.value is SessionStatus.SignedIn)
        assertEquals("token-abc", sessionState.token)
    }

    @Test
    fun bootstrapOfflineKeepsCachedUser() = runBlocking {
        tokenStore.saved = StoredSession("token-abc", AuthUserDto(id = "u1", name = "Demo user"))
        server.enqueue(MockResponse().setResponseCode(500).setBody("""{"error":"internal_server_error"}"""))
        sessionStore.bootstrap()
        assertTrue(sessionStore.status.value is SessionStatus.SignedIn)
    }

    @Test
    fun bootstrap401SignsOutWithExpiredReason() = runBlocking {
        tokenStore.saved = StoredSession("token-abc", AuthUserDto(id = "u1", name = "Demo user"))
        server.enqueue(MockResponse().setResponseCode(401).setBody(Samples.ERROR_UNAUTHORIZED))
        sessionStore.bootstrap()
        assertEquals(SessionStatus.SignedOut("expired"), sessionStore.status.value)
        assertNull(sessionState.token)
        assertNull(tokenStore.saved)
    }

    @Test
    fun logoutClearsSession() = runBlocking {
        tokenStore.saved = StoredSession("token-abc", AuthUserDto(id = "u1", name = "Demo user"))
        sessionState.token = "token-abc"
        server.enqueue(MockResponse().setResponseCode(200).setBody("""{"ok":true}"""))
        sessionStore.logout()
        assertEquals(SessionStatus.SignedOut(null), sessionStore.status.value)
        assertNull(tokenStore.saved)
    }

    @Test
    fun qrPollOkSignsIn() = runBlocking {
        server.enqueue(MockResponse().setResponseCode(200).setBody(Samples.QR_START))
        server.enqueue(MockResponse().setResponseCode(200).setBody(Samples.QR_STATUS_OK))
        val challenge = (sessionStore.startQr() as ApiResult.Success).data
        val poll = (sessionStore.pollQr(challenge) as ApiResult.Success).data
        assertTrue(poll is QrPollResult.Ok)
        assertTrue(sessionStore.status.value is SessionStatus.SignedIn)
    }

    @Test
    fun revokeCurrentDeviceSignsOut() = runBlocking {
        tokenStore.saved = StoredSession("token-abc", AuthUserDto(id = "u1", name = "Demo user"))
        sessionState.token = "token-abc"
        server.enqueue(MockResponse().setResponseCode(200).setBody("""{"revokedCurrent":true}"""))
        val result = sessionStore.revokeDevice("d1")
        assertTrue(result is ApiResult.Success)
        assertEquals(SessionStatus.SignedOut(null), sessionStore.status.value)
    }
}
