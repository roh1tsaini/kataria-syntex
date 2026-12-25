package com.katariasyntex.bizapp.threads

import com.katariasyntex.bizapp.threads.core.auth.SessionStatus
import com.katariasyntex.bizapp.threads.core.auth.SessionStore
import com.katariasyntex.bizapp.threads.core.data.OperationBodies
import com.katariasyntex.bizapp.threads.core.network.ApiClient
import com.katariasyntex.bizapp.threads.core.network.ApiResult
import com.katariasyntex.bizapp.threads.core.network.SessionState
import com.katariasyntex.bizapp.threads.core.util.Formats
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.buildJsonObject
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

        val orderOptions = (client.safeApiCall { api.orderOptions(company = companyId) } as ApiResult.Success).data
        assertTrue(orderOptions.orders.isNotEmpty())
        assertNotNull(orderOptions.orders.first().firstLine)
        val firstOrder = orders.orders.first()
        val duplicateCheck = (client.safeApiCall {
            api.orderDuplicateCheck(company = companyId, partyId = firstOrder.partyId, date = firstOrder.date)
        } as ApiResult.Success).data
        assertNotNull(duplicateCheck.matches)

        val sendsPage = (client.safeApiCall { api.jobWorkSends(company = companyId) } as ApiResult.Success).data
        assertTrue(sendsPage.records.isNotEmpty())
        val firstSend = sendsPage.records.first()
        val sendDetail = (client.safeApiCall { api.jobWorkSend(firstSend.id, companyId) } as ApiResult.Success).data
        assertEquals(firstSend.id, sendDetail.record.id)
        assertTrue(sendDetail.record.rows.isNotEmpty())

        val receivesPage = (client.safeApiCall { api.jobWorkReceives(company = companyId) } as ApiResult.Success).data
        assertTrue(receivesPage.records.isNotEmpty())
        val firstReceive = receivesPage.records.first()
        val receiveDetail = (client.safeApiCall { api.jobWorkReceive(firstReceive.id, companyId) } as ApiResult.Success).data
        assertEquals(firstReceive.id, receiveDetail.record.id)
        assertTrue(receiveDetail.record.rows.isNotEmpty())

        val challansPage = (client.safeApiCall { api.challans(company = companyId) } as ApiResult.Success).data
        assertTrue(challansPage.records.isNotEmpty())
        val firstChallan = challansPage.records.first()
        val challanDetail = (client.safeApiCall { api.challan(firstChallan.id, companyId) } as ApiResult.Success).data
        assertEquals(firstChallan.id, challanDetail.record.id)
        assertTrue(challanDetail.record.rows.isNotEmpty())
        val challanDrafts = (client.safeApiCall { api.challanDrafts(companyId, "challan") } as ApiResult.Success).data
        assertNotNull(challanDrafts.drafts)

        val series = (client.safeApiCall { api.seriesSettings(companyId, Formats.todayIso()) } as ApiResult.Success).data.settings
        assertTrue(series.isNotEmpty())
        assertTrue(series.any { it.series == "DC1" })
        assertTrue(series.any { it.series == "JW1" })
        val savedSeries = (client.safeApiCall {
            api.saveSeriesSettings(OperationBodies.seriesSettingsBody(companyId, emptyList()))
        } as ApiResult.Success).data.settings
        assertTrue(savedSeries.isNotEmpty())

        val emptyBody = buildJsonObject {}
        val invalidWrites = listOf(
            "createOrder" to client.safeApiCall { api.createOrder(emptyBody) },
            "updateOrder" to client.safeApiCall { api.updateOrder(firstOrder.id, companyId, emptyBody) },
            "createSend" to client.safeApiCall { api.createJobWorkSend(emptyBody) },
            "updateSend" to client.safeApiCall { api.updateJobWorkSend(firstSend.id, emptyBody) },
            "closeSend" to client.safeApiCall { api.closeJobWorkSend(firstSend.id, companyId, emptyBody) },
            "deleteSend" to client.safeApiCall { api.deleteJobWorkSend(firstSend.id, companyId, emptyBody) },
            "createReceive" to client.safeApiCall { api.createJobWorkReceive(emptyBody) },
            "updateReceive" to client.safeApiCall { api.updateJobWorkReceive(firstReceive.id, emptyBody) },
            "deleteReceive" to client.safeApiCall { api.deleteJobWorkReceive(firstReceive.id, companyId, emptyBody) },
            "createChallan" to client.safeApiCall { api.createChallan(emptyBody) },
            "updateChallan" to client.safeApiCall { api.updateChallan(firstChallan.id, emptyBody) },
            "deleteChallan" to client.safeApiCall { api.deleteChallan(firstChallan.id, companyId, emptyBody) },
            "createChallanDraft" to client.safeApiCall { api.createChallanDraft(companyId, emptyBody) },
            "updateChallanDraft" to client.safeApiCall { api.updateChallanDraft("draft-1", companyId, emptyBody) },
        )
        invalidWrites.forEach { (name, result) ->
            assertTrue("$name should reject an empty body", result is ApiResult.Failure)
            val failure = result as ApiResult.Failure
            assertEquals("$name status", 400, failure.status)
            assertEquals("$name code", "invalid_request", failure.code)
        }

        store.logout()
        assertTrue(store.status.value is SessionStatus.SignedOut)
    }
}
