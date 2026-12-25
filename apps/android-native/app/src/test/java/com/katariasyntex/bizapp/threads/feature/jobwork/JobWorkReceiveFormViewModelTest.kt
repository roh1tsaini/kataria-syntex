package com.katariasyntex.bizapp.threads.feature.jobwork

import com.katariasyntex.bizapp.threads.FakeCacheDao
import com.katariasyntex.bizapp.threads.FakeDeviceInfo
import com.katariasyntex.bizapp.threads.MainDispatcherRule
import com.katariasyntex.bizapp.threads.OperationSamples
import com.katariasyntex.bizapp.threads.Samples
import com.katariasyntex.bizapp.threads.core.data.JobWorkRepository
import com.katariasyntex.bizapp.threads.core.data.MastersRepository
import com.katariasyntex.bizapp.threads.core.data.OrdersRepository
import com.katariasyntex.bizapp.threads.core.network.ApiClient
import com.katariasyntex.bizapp.threads.core.network.SessionState
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import java.util.Collections

class JobWorkReceiveFormViewModelTest {
    @get:Rule
    val mainDispatcherRule = MainDispatcherRule()

    private lateinit var server: MockWebServer
    private lateinit var viewModel: JobWorkReceiveFormViewModel
    private val json = Json {
        ignoreUnknownKeys = true
        explicitNulls = false
        coerceInputValues = true
    }
    private val captured = Collections.synchronizedList(mutableListOf<CapturedRequest>())
    private val tareMasters = """{"records":[{"kind":"tare_item","name":"Paper cone","id":"tare-1","weightKg":0.05,"appliesTo":"cone"}]}"""

    data class CapturedRequest(val method: String, val path: String, val body: String)

    @Before
    fun setUp() {
        server = MockWebServer()
        server.start()
        val sessionState = SessionState()
        val client = ApiClient(sessionState, FakeDeviceInfo(), json)
        val api = client.buildApi(server.url("/").toString())
        val dao = FakeCacheDao()
        val jobWorkRepository = JobWorkRepository(client, api, dao, json)
        val mastersRepository = MastersRepository(client, api, dao, json)
        val ordersRepository = OrdersRepository(client, api, dao, json)
        viewModel = JobWorkReceiveFormViewModel(jobWorkRepository, mastersRepository, ordersRepository)
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val path = request.path.orEmpty()
                val method = request.method.orEmpty()
                captured.add(CapturedRequest(method, path, request.body.readUtf8()))
                return when {
                    path.startsWith("/api/masters/party") ->
                        MockResponse().setResponseCode(200).setBody(OperationSamples.PARTY_MASTERS)
                    path.startsWith("/api/masters/color") ->
                        MockResponse().setResponseCode(200).setBody(Samples.MASTERS_COLOR)
                    path.startsWith("/api/masters/tare_item") ->
                        MockResponse().setResponseCode(200).setBody(tareMasters)
                    path.startsWith("/api/qualities") ->
                        MockResponse().setResponseCode(200).setBody(Samples.QUALITIES)
                    path.startsWith("/api/orders/options") ->
                        MockResponse().setResponseCode(200).setBody(OperationSamples.ORDER_OPTIONS)
                    path.startsWith("/api/orders/order-1") ->
                        MockResponse().setResponseCode(200).setBody(Samples.ORDER_ENVELOPE)
                    path.startsWith("/api/job-work/sends/send-1") && method == "GET" ->
                        MockResponse().setResponseCode(200).setBody(OperationSamples.SEND_DETAIL)
                    path.startsWith("/api/job-work/sends") ->
                        MockResponse().setResponseCode(200).setBody(OperationSamples.SEND_PAGE)
                    path.startsWith("/api/job-work/receives/receive-1") && method == "GET" ->
                        MockResponse().setResponseCode(200).setBody(OperationSamples.RECEIVE_DETAIL)
                    path.startsWith("/api/job-work/receives/receive-1") && method == "PUT" ->
                        MockResponse().setResponseCode(200).setBody(OperationSamples.RECEIVE_SAVE)
                    path == "/api/job-work/receives" && method == "POST" ->
                        MockResponse().setResponseCode(200).setBody(OperationSamples.RECEIVE_SAVE)
                    else -> MockResponse().setResponseCode(404).setBody("""{"error":"not_found"}""")
                }
            }
        }
    }

    @After
    fun tearDown() {
        server.shutdown()
    }

    private fun waitFor(predicate: (JobWorkReceiveFormUiState) -> Boolean): JobWorkReceiveFormUiState = runBlocking {
        withTimeout(5000) { viewModel.state.first(predicate) }
    }

    @Test
    fun newReceiveValidatesHeaderAndRows() {
        viewModel.load(null, null, "demo-company", startWithRow = true)
        waitFor { !it.loading }
        viewModel.save()
        val invalid = waitFor { it.headerErrors.isNotEmpty() && it.rowErrors.isNotEmpty() }
        assertEquals("Choose a job worker.", invalid.headerErrors["jobWorkerId"])
        val rowKey = invalid.rows.first().key
        val rowIssues = invalid.rowErrors[rowKey].orEmpty()
        assertEquals("Choose a denier or quality.", rowIssues["denier"])
        assertEquals("Enter a gross weight of at least 0.001 kg.", rowIssues["grossKg"])
        assertNull(invalid.rowsError)

        viewModel.removeRow(rowKey)
        viewModel.save()
        val noRows = waitFor { it.rowsError != null }
        assertEquals("Add at least one row.", noRows.rowsError)
        assertTrue(captured.none { it.method == "POST" && it.path == "/api/job-work/receives" })
    }

    @Test
    fun newReceiveFromSendPrefillsWorkerOrderAndRow() {
        viewModel.load(null, "send-1", "demo-company", startWithRow = false)
        val loaded = waitFor {
            !it.loading && it.linkedRecords.isNotEmpty() && !it.linkedRecordsLoading &&
                it.sendLinks.firstOrNull()?.sendNo == "JW1-1"
        }
        assertEquals("demo-worker", loaded.jobWorkerId)
        assertEquals("order-1", loaded.orderId)
        assertEquals("ORD-2", loaded.orderNo)
        assertEquals(1, loaded.rows.size)
        assertEquals("L-1", loaded.rows.first().lotNo)
        assertEquals("150/48", loaded.rows.first().denier)
        assertEquals("demo-color", loaded.rows.first().colorId)
        assertFalse(loaded.dirty)
        assertTrue(captured.any { it.path.startsWith("/api/job-work/sends/send-1") })
    }

    @Test
    fun saveNewReceivePostsBodyWithLinksAndTare() {
        viewModel.load(null, "send-1", "demo-company", startWithRow = false)
        val loaded = waitFor {
            !it.loading && it.linkedRecords.isNotEmpty() && !it.linkedRecordsLoading &&
                it.sendLinks.firstOrNull()?.sendNo == "JW1-1" && it.tareOptions.isNotEmpty()
        }
        viewModel.onDateChange("2026-12-25")
        viewModel.onWorkerChallanNoChange("WC-9")
        viewModel.onTareItemsChange(loaded.tareOptions)
        val row = viewModel.state.value.rows.first()
        viewModel.updateRow(
            row.key,
            row.copy(
                boxNo = "B-1",
                bags = "2",
                cones = "10",
                grossKg = "10.5",
                baseTareKg = "0.1",
                lessKg = null,
            ),
        )
        viewModel.save()
        waitFor { it.saved }

        val post = captured.first { it.method == "POST" && it.path == "/api/job-work/receives" }
        val body = json.parseToJsonElement(post.body).jsonObject
        assertEquals(JsonNull, body["revision"])
        assertEquals("", body["reason"]!!.jsonPrimitive.content)
        val fields = body["fields"]!!.jsonObject
        assertEquals("demo-company", fields["companyId"]!!.jsonPrimitive.content)
        assertEquals("2026-12-25", fields["date"]!!.jsonPrimitive.content)
        assertEquals("demo-worker", fields["jobWorkerId"]!!.jsonPrimitive.content)
        assertEquals("Surat Dye Works", fields["jobWorkerName"]!!.jsonPrimitive.content)
        assertEquals("WC-9", fields["workerChallanNo"]!!.jsonPrimitive.content)
        assertEquals("order-1", fields["orderId"]!!.jsonPrimitive.content)
        assertEquals(false, fields["closeLinkedSends"]!!.jsonPrimitive.boolean)
        val link = fields["sendLinks"]!!.jsonArray.first().jsonObject
        assertEquals("send-1", link["sendId"]!!.jsonPrimitive.content)
        assertEquals("JW1-1", link["sendNo"]!!.jsonPrimitive.content)
        val tare = fields["tareItems"]!!.jsonArray.first().jsonObject
        assertEquals("tare-1", tare["id"]!!.jsonPrimitive.content)
        assertEquals(0.05, tare["weightKg"]!!.jsonPrimitive.content.toDouble(), 0.0)
        val sentRow = fields["rows"]!!.jsonArray.first().jsonObject
        assertEquals("B-1", sentRow["boxNo"]!!.jsonPrimitive.content)
        assertEquals("10.5", sentRow["grossKg"]!!.jsonPrimitive.content)
        assertEquals("0.1", sentRow["baseTareKg"]!!.jsonPrimitive.content)
        assertEquals(JsonNull, sentRow["lessKg"])
        assertEquals(false, sentRow["isReject"]!!.jsonPrimitive.boolean)
    }

    @Test
    fun closeWithPendingAsksForConfirmationThenSaves() {
        viewModel.load(null, "send-1", "demo-company", startWithRow = false)
        val loaded = waitFor {
            !it.loading && it.linkedRecords.isNotEmpty() && !it.linkedRecordsLoading &&
                it.sendLinks.firstOrNull()?.sendNo == "JW1-1"
        }
        viewModel.onCloseLinkedSendsChange(true)
        val row = loaded.rows.first()
        viewModel.updateRow(row.key, row.copy(grossKg = "2"))
        viewModel.save()
        val confirm = waitFor { it.pendingCloseConfirm != null }
        assertEquals(3.0, confirm.pendingCloseConfirm ?: 0.0, 0.0)
        assertTrue(captured.none { it.method == "POST" && it.path == "/api/job-work/receives" })

        viewModel.confirmCloseAndSave()
        waitFor { it.saved }
        val post = captured.first { it.method == "POST" && it.path == "/api/job-work/receives" }
        val fields = json.parseToJsonElement(post.body).jsonObject["fields"]!!.jsonObject
        assertEquals(true, fields["closeLinkedSends"]!!.jsonPrimitive.boolean)
    }

    @Test
    fun editReceiveLoadsRecordAndUpdatesWithRevision() {
        viewModel.load("receive-1", null, "demo-company", startWithRow = false)
        val loaded = waitFor { !it.loading && it.receiveId == "receive-1" }
        assertEquals("JWR-1", loaded.receiveNo)
        assertEquals(1, loaded.rows.size)
        assertEquals(1, loaded.sendLinks.size)
        assertEquals("send-1", loaded.sendLinks.first().sendId)
        assertFalse(loaded.dirty)

        viewModel.onRemarksChange("Updated receive")
        viewModel.onReasonChange("Fix entry")
        assertTrue(viewModel.state.value.dirty)
        viewModel.save()
        waitFor { it.saved }

        val put = captured.first { it.method == "PUT" && it.path.startsWith("/api/job-work/receives/receive-1") }
        val body = json.parseToJsonElement(put.body).jsonObject
        assertEquals(1, body["revision"]!!.jsonPrimitive.int)
        assertEquals("Fix entry", body["reason"]!!.jsonPrimitive.content)
        val fields = body["fields"]!!.jsonObject
        assertEquals("Updated receive", fields["remarks"]!!.jsonPrimitive.content)
        assertEquals("send-1", fields["sendLinks"]!!.jsonArray.first().jsonObject["sendId"]!!.jsonPrimitive.content)
    }
}
