package com.katariasyntex.bizapp.threads.core.network

import com.katariasyntex.bizapp.threads.FakeDeviceInfo
import com.katariasyntex.bizapp.threads.OperationSamples
import com.katariasyntex.bizapp.threads.Samples
import com.katariasyntex.bizapp.threads.core.data.OperationBodies
import com.katariasyntex.bizapp.threads.core.data.OrderInput
import com.katariasyntex.bizapp.threads.core.data.OrderLineInput
import com.katariasyntex.bizapp.threads.core.data.SeriesSettingInput
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class OperationsApiTest {
    private lateinit var server: MockWebServer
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
        val sessionState = SessionState()
        client = ApiClient(sessionState, FakeDeviceInfo(), json)
        api = client.buildApi(server.url("/").toString())
    }

    @After
    fun tearDown() {
        server.shutdown()
    }

    private fun ok(body: String) {
        server.enqueue(MockResponse().setResponseCode(200).setBody(body))
    }

    @Test
    fun orderOptionsDuplicateCheckAndSave() = runBlocking {
        ok(OperationSamples.ORDER_OPTIONS)
        ok(OperationSamples.DUPLICATE_MATCH)
        ok(Samples.ORDER_ENVELOPE)
        ok(Samples.ORDER_ENVELOPE)

        val options = (client.safeApiCall {
            api.orderOptions(
                company = "demo-company",
                q = "shah",
                beforeDate = "2026-12-20",
                beforeId = "order-9",
                edge = "next",
            )
        } as ApiResult.Success).data
        assertEquals("order-1", options.orders.first().id)
        assertEquals("150/48", options.orders.first().firstLine?.denier)
        val optionsRequest = server.takeRequest()
        assertEquals("GET", optionsRequest.method)
        assertTrue(optionsRequest.path!!.startsWith("/api/orders/options?"))
        assertTrue(optionsRequest.path!!.contains("company=demo-company"))
        assertTrue(optionsRequest.path!!.contains("q=shah"))
        assertTrue(optionsRequest.path!!.contains("beforeDate=2026-12-20"))
        assertTrue(optionsRequest.path!!.contains("beforeId=order-9"))
        assertTrue(optionsRequest.path!!.contains("edge=next"))

        val matches = (client.safeApiCall {
            api.orderDuplicateCheck(company = "demo-company", partyId = "demo-owner", date = "2026-12-20", exclude = "order-1")
        } as ApiResult.Success).data
        assertEquals("order-9", matches.matches.first().orderId)
        val duplicateRequest = server.takeRequest()
        assertTrue(duplicateRequest.path!!.startsWith("/api/orders/duplicate-check?"))
        assertTrue(duplicateRequest.path!!.contains("partyId=demo-owner"))
        assertTrue(duplicateRequest.path!!.contains("exclude=order-1"))

        val createBody = OperationBodies.orderCreateBody(
            "demo-company",
            OrderInput(date = "2026-12-25", partyId = "demo-owner", lines = listOf(OrderLineInput(denier = "150/48"))),
        )
        val created = (client.safeApiCall { api.createOrder(createBody) } as ApiResult.Success).data
        assertEquals("order-1", created.order.id)
        val createRequest = server.takeRequest()
        assertEquals("POST", createRequest.method)
        assertEquals("/api/orders", createRequest.path)
        assertEquals("demo-company", json.parseToJsonElement(createRequest.body.readUtf8()).jsonObject["companyId"]!!.jsonPrimitive.content)

        val updateBody = OperationBodies.orderUpdateBody(
            OrderInput(date = "2026-12-25", partyId = "demo-owner", lines = listOf(OrderLineInput(id = "line-1", denier = "150/48"))),
            revision = 2,
        )
        val updated = (client.safeApiCall { api.updateOrder("order-1", "demo-company", updateBody) } as ApiResult.Success).data
        assertEquals("order-1", updated.order.id)
        val updateRequest = server.takeRequest()
        assertEquals("PUT", updateRequest.method)
        assertEquals("/api/orders/order-1?company=demo-company", updateRequest.path)
    }

    @Test
    fun jobWorkSendEndpoints() = runBlocking {
        ok(OperationSamples.SEND_PAGE)
        ok(OperationSamples.SEND_DETAIL)
        ok(OperationSamples.SEND_SAVE)
        ok(OperationSamples.SEND_SAVE)
        ok("{}")
        ok(OperationSamples.CLOSE_OK)

        val page = (client.safeApiCall {
            api.jobWorkSends(
                company = "demo-company",
                q = "shah",
                first = "2026-12-01",
                last = "2026-12-31",
                jobWorker = "demo-worker",
                pendingOnly = "1",
                sort = "netKg",
                direction = "asc",
                cursor = """{"scope":"job_work_send","id":"send-1","date":"2026-12-20"}""",
            )
        } as ApiResult.Success).data
        assertEquals("JW1-1", page.records.first().sendNo)
        assertEquals(5.0, page.summary.pendingKg, 0.0)
        val listRequest = server.takeRequest()
        assertEquals("GET", listRequest.method)
        assertTrue(listRequest.path!!.startsWith("/api/job-work/sends?"))
        assertTrue(listRequest.path!!.contains("pendingOnly=1"))
        assertTrue(listRequest.path!!.contains("jobWorker=demo-worker"))
        assertTrue(listRequest.path!!.contains("first=2026-12-01"))
        assertTrue(listRequest.path!!.contains("last=2026-12-31"))
        assertTrue(listRequest.path!!.contains("sort=netKg"))
        assertTrue(listRequest.path!!.contains("direction=asc"))
        assertTrue(listRequest.path!!.contains("cursor="))

        val detail = (client.safeApiCall { api.jobWorkSend("send-1", "demo-company") } as ApiResult.Success).data
        assertEquals("send-1", detail.record.id)
        assertEquals(1, detail.record.rows.size)
        assertEquals("/api/job-work/sends/send-1?company=demo-company", server.takeRequest().path)

        val saveBody = OperationBodies.deleteBody(2)
        val created = (client.safeApiCall { api.createJobWorkSend(saveBody) } as ApiResult.Success).data
        assertEquals("send-1", created.id)
        val createRequest = server.takeRequest()
        assertEquals("POST", createRequest.method)
        assertEquals("/api/job-work/sends", createRequest.path)

        val updated = (client.safeApiCall { api.updateJobWorkSend("send-1", saveBody) } as ApiResult.Success).data
        assertEquals("send-1", updated.id)
        val updateRequest = server.takeRequest()
        assertEquals("PUT", updateRequest.method)
        assertEquals("/api/job-work/sends/send-1", updateRequest.path)

        val deleted = client.safeApiCall { api.deleteJobWorkSend("send-1", "demo-company", OperationBodies.deleteBody(2)) }
        assertTrue(deleted.toString(), deleted is ApiResult.Success)
        val deleteRequest = server.takeRequest()
        assertEquals("DELETE", deleteRequest.method)
        assertEquals("/api/job-work/sends/send-1?company=demo-company", deleteRequest.path)
        assertEquals(2, json.parseToJsonElement(deleteRequest.body.readUtf8()).jsonObject["revision"]!!.jsonPrimitive.content.toInt())

        val closed = (client.safeApiCall {
            api.closeJobWorkSend("send-1", "demo-company", OperationBodies.closeSendBody(2, true))
        } as ApiResult.Success).data
        assertEquals("send-1", closed.id)
        val closeRequest = server.takeRequest()
        assertEquals("POST", closeRequest.method)
        assertEquals("/api/job-work/sends/send-1/close?company=demo-company", closeRequest.path)
        val closeBody = json.parseToJsonElement(closeRequest.body.readUtf8()).jsonObject
        assertEquals(true, closeBody["closed"]!!.jsonPrimitive.content.toBoolean())
    }

    @Test
    fun jobWorkReceiveEndpoints() = runBlocking {
        ok(OperationSamples.RECEIVE_PAGE)
        ok(OperationSamples.RECEIVE_DETAIL)
        ok(OperationSamples.RECEIVE_SAVE)
        ok(OperationSamples.RECEIVE_SAVE)
        ok("{}")

        val page = (client.safeApiCall {
            api.jobWorkReceives(company = "demo-company", jobWorker = "demo-worker", sort = "receiveNo", direction = "asc")
        } as ApiResult.Success).data
        assertEquals("JWR-1", page.records.first().receiveNo)
        assertEquals(10.0, page.summary.totalGoodKg, 0.0)
        val listRequest = server.takeRequest()
        assertTrue(listRequest.path!!.startsWith("/api/job-work/receives?"))
        assertTrue(listRequest.path!!.contains("jobWorker=demo-worker"))
        assertTrue(listRequest.path!!.contains("sort=receiveNo"))

        val detail = (client.safeApiCall { api.jobWorkReceive("receive-1", "demo-company") } as ApiResult.Success).data
        assertEquals("receive-1", detail.record.id)
        assertEquals(10.0, detail.linkedSendSentKg ?: 0.0, 0.0)
        assertEquals(10.0, detail.linkedSendCumulativeReceivedKg ?: 0.0, 0.0)
        assertEquals("/api/job-work/receives/receive-1?company=demo-company", server.takeRequest().path)

        val body = OperationBodies.deleteBody(1)
        val created = (client.safeApiCall { api.createJobWorkReceive(body) } as ApiResult.Success).data
        assertEquals("receive-1", created.id)
        val createRequest = server.takeRequest()
        assertEquals("POST", createRequest.method)
        assertEquals("/api/job-work/receives", createRequest.path)

        val updated = (client.safeApiCall { api.updateJobWorkReceive("receive-1", body) } as ApiResult.Success).data
        assertEquals("receive-1", updated.id)
        val updateRequest = server.takeRequest()
        assertEquals("PUT", updateRequest.method)
        assertEquals("/api/job-work/receives/receive-1", updateRequest.path)

        val deleted = client.safeApiCall { api.deleteJobWorkReceive("receive-1", "demo-company", OperationBodies.deleteBody(1)) }
        assertTrue(deleted is ApiResult.Success)
        val deleteRequest = server.takeRequest()
        assertEquals("DELETE", deleteRequest.method)
        assertEquals("/api/job-work/receives/receive-1?company=demo-company", deleteRequest.path)
    }

    @Test
    fun challanEndpoints() = runBlocking {
        ok(OperationSamples.CHALLAN_PAGE)
        ok(OperationSamples.CHALLAN_DETAIL)
        ok(OperationSamples.CHALLAN_SAVE)
        ok(OperationSamples.CHALLAN_SAVE)
        server.enqueue(MockResponse().setResponseCode(204))
        ok(OperationSamples.CHALLAN_DRAFTS)
        ok(OperationSamples.CHALLAN_DRAFT_DETAIL)
        ok(OperationSamples.CHALLAN_DRAFT_DETAIL)
        ok(OperationSamples.CHALLAN_DRAFT_DETAIL)
        server.enqueue(MockResponse().setResponseCode(204))

        val page = (client.safeApiCall {
            api.challans(
                company = "demo-company",
                q = "shah",
                first = "2026-12-01",
                last = "2026-12-31",
                challanType = "delivery",
                sort = "netKg",
                direction = "asc",
                cursor = """{"scope":"challan","id":"challan-1","date":"2026-12-25"}""",
            )
        } as ApiResult.Success).data
        assertEquals("DC1-2", page.records.first().challanNo)
        assertEquals(10.0, page.summary.totalNetKg, 0.0)
        val listRequest = server.takeRequest()
        assertEquals("GET", listRequest.method)
        assertTrue(listRequest.path!!.startsWith("/api/challans?"))
        assertTrue(listRequest.path!!.contains("company=demo-company"))
        assertTrue(listRequest.path!!.contains("q=shah"))
        assertTrue(listRequest.path!!.contains("first=2026-12-01"))
        assertTrue(listRequest.path!!.contains("last=2026-12-31"))
        assertTrue(listRequest.path!!.contains("challanType=delivery"))
        assertTrue(listRequest.path!!.contains("sort=netKg"))
        assertTrue(listRequest.path!!.contains("direction=asc"))
        assertTrue(listRequest.path!!.contains("cursor="))

        val detail = (client.safeApiCall { api.challan("challan-1", "demo-company") } as ApiResult.Success).data
        assertEquals("challan-1", detail.record.id)
        assertEquals(1, detail.record.rows.size)
        assertEquals("Plot 12, GIDC", detail.record.deliveryLocationLabel)
        assertEquals("/api/challans/challan-1?company=demo-company", server.takeRequest().path)

        val saveBody = OperationBodies.deleteBody(2)
        val created = (client.safeApiCall { api.createChallan(saveBody) } as ApiResult.Success).data
        assertEquals("challan-1", created.id)
        val createRequest = server.takeRequest()
        assertEquals("POST", createRequest.method)
        assertEquals("/api/challans", createRequest.path)

        val updated = (client.safeApiCall { api.updateChallan("challan-1", saveBody) } as ApiResult.Success).data
        assertEquals("challan-1", updated.id)
        val updateRequest = server.takeRequest()
        assertEquals("PUT", updateRequest.method)
        assertEquals("/api/challans/challan-1", updateRequest.path)

        val deleted = client.safeApiCall { api.deleteChallan("challan-1", "demo-company", OperationBodies.deleteBody(2)) }
        assertTrue(deleted.toString(), deleted is ApiResult.Success)
        val deleteRequest = server.takeRequest()
        assertEquals("DELETE", deleteRequest.method)
        assertEquals("/api/challans/challan-1?company=demo-company", deleteRequest.path)
        assertEquals(2, json.parseToJsonElement(deleteRequest.body.readUtf8()).jsonObject["revision"]!!.jsonPrimitive.content.toInt())

        val drafts = (client.safeApiCall { api.challanDrafts("demo-company", "challan") } as ApiResult.Success).data
        assertEquals("draft-1", drafts.drafts.first().id)
        val draftsRequest = server.takeRequest()
        assertEquals("GET", draftsRequest.method)
        assertEquals("/api/challans/drafts?company=demo-company&kind=challan", draftsRequest.path)

        val draft = (client.safeApiCall { api.challanDraft("draft-1", "demo-company") } as ApiResult.Success).data
        assertEquals("draft-1", draft.draft.id)
        assertEquals("/api/challans/drafts/draft-1?company=demo-company", server.takeRequest().path)

        val draftBody = OperationBodies.deleteBody(1)
        val createdDraft = (client.safeApiCall { api.createChallanDraft("demo-company", draftBody) } as ApiResult.Success).data
        assertEquals("draft-1", createdDraft.draft.id)
        val createDraftRequest = server.takeRequest()
        assertEquals("POST", createDraftRequest.method)
        assertEquals("/api/challans/drafts?company=demo-company", createDraftRequest.path)

        val updatedDraft = (client.safeApiCall { api.updateChallanDraft("draft-1", "demo-company", draftBody) } as ApiResult.Success).data
        assertEquals("draft-1", updatedDraft.draft.id)
        val updateDraftRequest = server.takeRequest()
        assertEquals("PUT", updateDraftRequest.method)
        assertEquals("/api/challans/drafts/draft-1?company=demo-company", updateDraftRequest.path)

        val deletedDraft = client.safeApiCall { api.deleteChallanDraft("draft-1", "demo-company") }
        assertTrue(deletedDraft.toString(), deletedDraft is ApiResult.Success)
        val deleteDraftRequest = server.takeRequest()
        assertEquals("DELETE", deleteDraftRequest.method)
        assertEquals("/api/challans/drafts/draft-1?company=demo-company", deleteDraftRequest.path)
    }

    @Test
    fun seriesSettingsEndpoints() = runBlocking {
        ok(OperationSamples.SERIES)
        ok(OperationSamples.SERIES_SAVED)

        val settings = (client.safeApiCall { api.seriesSettings("demo-company", "2026-12-25") } as ApiResult.Success).data.settings
        assertEquals(2, settings.size)
        assertEquals("DC1", settings.first().series)
        assertEquals("DC1-3", settings.first().nextNumber)
        val getRequest = server.takeRequest()
        assertEquals("GET", getRequest.method)
        assertEquals("/api/challans/series-settings?company=demo-company&date=2026-12-25", getRequest.path)

        val body = OperationBodies.seriesSettingsBody(
            "demo-company",
            listOf(
                SeriesSettingInput(
                    series = "DC1",
                    resetOnFinancialYear = true,
                    label = "",
                    terms = "Terms text",
                    prefix = "KS/",
                    suffix = "/26",
                ),
            ),
        )
        val saved = (client.safeApiCall { api.saveSeriesSettings(body) } as ApiResult.Success).data.settings
        assertEquals(3, saved.size)
        assertNotNull(saved.firstOrNull { it.series == "EXP" })
        val putRequest = server.takeRequest()
        assertEquals("PUT", putRequest.method)
        assertEquals("/api/challans/series-settings", putRequest.path)
        val sent = json.parseToJsonElement(putRequest.body.readUtf8()).jsonObject
        assertEquals("demo-company", sent["companyId"]!!.jsonPrimitive.content)
    }
}
