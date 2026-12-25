package com.katariasyntex.bizapp.threads.core.network

import com.katariasyntex.bizapp.threads.BuildConfig
import com.katariasyntex.bizapp.threads.FakeDeviceInfo
import com.katariasyntex.bizapp.threads.Samples
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.SocketPolicy
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class ApiClientTest {
    private lateinit var server: MockWebServer
    private lateinit var sessionState: SessionState
    private lateinit var client: ApiClient
    private lateinit var api: ThreadsApi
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
        client = ApiClient(sessionState, FakeDeviceInfo(), json)
        api = client.buildApi(server.url("/").toString())
    }

    @After
    fun tearDown() {
        server.shutdown()
    }

    @Test
    fun headersOnEveryRequest() = runBlocking {
        server.enqueue(MockResponse().setResponseCode(200).setBody(Samples.COMPANIES))
        val result = client.safeApiCall { api.companies() }
        assertTrue(result is ApiResult.Success)
        assertEquals(2, (result as ApiResult.Success).data.companies.size)
        val request = server.takeRequest()
        assertEquals(BuildConfig.APP_VERSION, request.getHeader("X-App-Version"))
        assertEquals("android", request.getHeader("X-Platform"))
        assertEquals("Test phone", request.getHeader("X-Device-Label"))
        assertEquals("test-fingerprint-123456", request.getHeader("X-Device-Fingerprint"))
        assertNull(request.getHeader("Authorization"))
        assertNull(request.getHeader("X-Operation-Id"))
    }

    @Test
    fun bearerTokenAddedWhenSignedIn() = runBlocking {
        sessionState.token = "demo-token"
        server.enqueue(MockResponse().setResponseCode(200).setBody(Samples.ME))
        val result = client.safeApiCall { api.me() }
        assertTrue(result is ApiResult.Success)
        val request = server.takeRequest()
        assertEquals("Bearer demo-token", request.getHeader("Authorization"))
    }

    @Test
    fun writeRequestsCarryOperationHeaders() = runBlocking {
        server.enqueue(MockResponse().setResponseCode(200).setBody(Samples.MASTER_SAVE))
        val body = buildJsonObject {
            put("kind", "color")
            put("name", "Teal")
        }
        val result = client.safeApiCall { api.createMaster("color", body) }
        assertTrue(result is ApiResult.Success)
        val request = server.takeRequest()
        assertEquals("POST", request.method)
        val operationId = request.getHeader("X-Operation-Id")
        assertNotNull(operationId)
        assertTrue(Regex("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$").matches(operationId!!))
        val createdAt = request.getHeader("X-Operation-Created-At")
        assertNotNull(createdAt)
        assertTrue(Regex("^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$").matches(createdAt!!))
    }

    @Test
    fun retryReusesOperationId() = runBlocking {
        server.enqueue(
            MockResponse().apply {
                socketPolicy = SocketPolicy.DISCONNECT_AFTER_REQUEST
            },
        )
        server.enqueue(MockResponse().setResponseCode(200).setBody(Samples.MASTER_SAVE))
        val body = buildJsonObject {
            put("kind", "color")
            put("name", "Teal")
        }
        val result = client.safeApiCall { api.createMaster("color", body) }
        assertTrue(result is ApiResult.Success)
        val first = server.takeRequest()
        val second = server.takeRequest()
        assertEquals(first.getHeader("X-Operation-Id"), second.getHeader("X-Operation-Id"))
        assertEquals(first.getHeader("X-Operation-Created-At"), second.getHeader("X-Operation-Created-At"))
    }

    @Test
    fun unauthorizedTriggersSignOut() = runBlocking {
        var called = false
        sessionState.onUnauthorized = { called = true }
        server.enqueue(MockResponse().setResponseCode(401).setBody(Samples.ERROR_UNAUTHORIZED))
        val result = client.safeApiCall { api.me() }
        assertTrue(result is ApiResult.Failure)
        val failure = result as ApiResult.Failure
        assertEquals("unauthorized", failure.code)
        assertEquals(401, failure.status)
        assertEquals("Your session expired. Sign in again.", failure.message)
        assertTrue(called)
    }

    @Test
    fun updateRequiredSetsGate() = runBlocking {
        server.enqueue(MockResponse().setResponseCode(426).setBody(Samples.ERROR_UPDATE))
        val result = client.safeApiCall { api.companies() }
        assertTrue(result is ApiResult.Failure)
        val failure = result as ApiResult.Failure
        assertEquals("update_required", failure.code)
        assertEquals("2.0", failure.minVersion)
        assertEquals("2.0", sessionState.updateRequired.value)
    }

    @Test
    fun errorCodeMapsToPlainMessage() = runBlocking {
        server.enqueue(MockResponse().setResponseCode(400).setBody(Samples.ERROR_NAME_TAKEN))
        val result = client.safeApiCall { api.createMaster("color", buildJsonObject { put("kind", "color"); put("name", "Maroon") }) }
        assertTrue(result is ApiResult.Failure)
        val failure = result as ApiResult.Failure
        assertEquals("master_name_taken", failure.code)
        assertEquals("This name already exists in the master lists. Open that record or use another name.", failure.message)
    }

    @Test
    fun networkFailureMapsToPlainMessage() = runBlocking {
        server.shutdown()
        val result = client.safeApiCall { api.companies() }
        assertTrue(result is ApiResult.Failure)
        val failure = result as ApiResult.Failure
        assertEquals("network_error", failure.code)
        assertEquals("Could not reach the server. Check your connection and try again.", failure.message)
    }

    @Test
    fun parsesLoginStartAndClaim() = runBlocking {
        server.enqueue(MockResponse().setResponseCode(200).setBody(Samples.LOGIN_START))
        server.enqueue(MockResponse().setResponseCode(200).setBody(Samples.LOGIN_CLAIM))
        val start = client.safeApiCall(handleUnauthorized = false) {
            api.loginStart(LoginStartRequest("demo@example.test", "11111111-1111-4111-8111-111111111111", "secret"))
        }
        assertTrue(start is ApiResult.Success)
        assertEquals("ticket-1", (start as ApiResult.Success).data.ticket)
        val claim = client.safeApiCall(handleUnauthorized = false) {
            api.loginClaim(LoginClaimRequest("11111111-1111-4111-8111-111111111111", "secret", "ticket-1", "12345678"))
        }
        assertTrue(claim is ApiResult.Success)
        val session = (claim as ApiResult.Success).data
        assertEquals("Demo user", session.user.name)
        assertEquals(43, session.token.length)
    }

    @Test
    fun parsesOverviewOrdersAndMasters() = runBlocking {
        server.enqueue(MockResponse().setResponseCode(200).setBody(Samples.OVERVIEW))
        server.enqueue(MockResponse().setResponseCode(200).setBody(Samples.ORDER_PAGE))
        server.enqueue(MockResponse().setResponseCode(200).setBody(Samples.MASTERS_COLOR))
        server.enqueue(MockResponse().setResponseCode(200).setBody(Samples.DEVICES))
        val overview = (client.safeApiCall { api.overview("demo-company") } as ApiResult.Success).data
        assertEquals(1, overview.summary.ordersCount)
        assertEquals(1, overview.jobWork?.records?.size)
        assertEquals("JW1-2", overview.jobWork?.records?.first()?.sendNo)
        assertEquals("DC1-2", overview.challans?.records?.first()?.challanNo)
        assertEquals(1, overview.orders?.items?.size)
        val page = (client.safeApiCall { api.orders("demo-company") } as ApiResult.Success).data
        assertEquals(1, page.summary.openCount)
        assertEquals("Shah Textiles", page.orders.first().partyName)
        val masters = (client.safeApiCall { api.masters("color") } as ApiResult.Success).data
        assertEquals(2, masters.records.size)
        val devices = (client.safeApiCall { api.devices() } as ApiResult.Success).data
        assertEquals(2, devices.devices.size)
        assertTrue(devices.devices.first().isCurrent)
    }

    @Test
    fun parsesOrderDetailAndStatusChange() = runBlocking {
        server.enqueue(MockResponse().setResponseCode(200).setBody(Samples.ORDER_ENVELOPE))
        server.enqueue(MockResponse().setResponseCode(200).setBody("""{"order":${Samples.ORDER}}"""))
        val detail = (client.safeApiCall { api.order("order-1", "demo-company") } as ApiResult.Success).data
        assertEquals(1, detail.linkedRecords.size)
        assertEquals("DC1-2", detail.linkedRecords.first().number)
        val changed = client.safeApiCall {
            api.orderStatus("order-1", "demo-company", OrderStatusRequest(status = "in_progress", revision = 1))
        }
        assertTrue(changed is ApiResult.Success)
        server.takeRequest()
        val request = server.takeRequest()
        assertEquals("POST", request.method)
        assertEquals("/api/orders/order-1/status?company=demo-company", request.path)
    }
}
