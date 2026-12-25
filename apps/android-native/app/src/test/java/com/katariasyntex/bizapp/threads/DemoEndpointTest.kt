package com.katariasyntex.bizapp.threads

import com.katariasyntex.bizapp.threads.core.auth.SessionStatus
import com.katariasyntex.bizapp.threads.core.auth.SessionStore
import com.katariasyntex.bizapp.threads.core.network.ApiClient
import com.katariasyntex.bizapp.threads.core.network.ApiResult
import com.katariasyntex.bizapp.threads.core.network.SessionState
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test

/**
 * Opt-in check against the seeded public demo endpoint. Skipped unless
 * THREADS_DEMO_URL is set, so no demo URL or token lives in the repo.
 */
class DemoEndpointTest {
    @Test
    fun demoEndpointFlow() = runBlocking {
        val baseUrl = System.getenv("THREADS_DEMO_URL")
        assumeTrue("Set THREADS_DEMO_URL to run the demo endpoint check", !baseUrl.isNullOrBlank())
        val json = Json {
            ignoreUnknownKeys = true
            explicitNulls = false
            coerceInputValues = true
        }
        val sessionState = SessionState()
        val client = ApiClient(sessionState, FakeDeviceInfo(), json)
        val api = client.buildApi(baseUrl!!)
        val tokenStore = FakeTokenStore()
        val store = SessionStore(
            apiClient = client,
            api = api,
            tokenStore = tokenStore,
            sessionState = sessionState,
            scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined),
        )
        val challenge = (store.startLogin("demo@example.test") as ApiResult.Success).data
        val user = (store.claimLogin(challenge, "12345678") as ApiResult.Success).data
        assertEquals("Demo user", user.name)
        assertTrue(store.status.value is SessionStatus.SignedIn)

        val companies = (client.safeApiCall { api.companies() } as ApiResult.Success).data.companies
        assertTrue(companies.isNotEmpty())
        val companyId = companies.first().id
        val overview = (client.safeApiCall { api.overview(companyId) } as ApiResult.Success).data
        assertNotNull(overview.summary.ordersCount)
        val orders = (client.safeApiCall { api.orders(companyId) } as ApiResult.Success).data
        assertTrue(orders.orders.isNotEmpty())
        val detail = (client.safeApiCall { api.order(orders.orders.first().id, companyId) } as ApiResult.Success).data
        assertEquals(orders.orders.first().id, detail.order.id)
        val parties = (client.safeApiCall { api.masters("party") } as ApiResult.Success).data.records
        assertTrue(parties.isNotEmpty())
        val colors = (client.safeApiCall { api.masters("color") } as ApiResult.Success).data.records
        assertTrue(colors.isNotEmpty())
        val qualities = (client.safeApiCall { api.masters("quality") } as ApiResult.Success).data.records
        assertTrue(qualities.isNotEmpty())
        val tare = (client.safeApiCall { api.masters("tare_item") } as ApiResult.Success).data.records
        assertTrue(tare.isNotEmpty())
        val devices = (client.safeApiCall { api.devices() } as ApiResult.Success).data.devices
        assertTrue(devices.isNotEmpty())
        val qr = (store.startQr() as ApiResult.Success).data
        assertTrue(qr.code.isNotBlank())
        val info = (store.qrInfo(id = "22222222-2222-4222-8222-222222222222", code = null) as ApiResult.Success).data
        assertNotNull(info.status)
        store.logout()
        assertTrue(store.status.value is SessionStatus.SignedOut)
    }
}
