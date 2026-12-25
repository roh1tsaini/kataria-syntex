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
import com.katariasyntex.bizapp.threads.core.util.JobWorkMath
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

class JobWorkSendFormViewModelTest {
    @get:Rule
    val mainDispatcherRule = MainDispatcherRule()

    private lateinit var server: MockWebServer
    private lateinit var viewModel: JobWorkSendFormViewModel
    private val json = Json {
        ignoreUnknownKeys = true
        explicitNulls = false
        coerceInputValues = true
    }
    private val captured = Collections.synchronizedList(mutableListOf<CapturedRequest>())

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
        viewModel = JobWorkSendFormViewModel(jobWorkRepository, mastersRepository, ordersRepository)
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
                    path.startsWith("/api/qualities") ->
                        MockResponse().setResponseCode(200).setBody(Samples.QUALITIES)
                    path.startsWith("/api/orders/options") ->
                        MockResponse().setResponseCode(200).setBody(OperationSamples.ORDER_OPTIONS)
                    path.startsWith("/api/orders/order-1") ->
                        MockResponse().setResponseCode(200).setBody(Samples.ORDER_ENVELOPE)
                    path.startsWith("/api/job-work/sends/send-1") && method == "GET" ->
                        MockResponse().setResponseCode(200).setBody(OperationSamples.SEND_DETAIL)
                    path.startsWith("/api/job-work/sends/send-1") && method == "PUT" ->
                        MockResponse().setResponseCode(200).setBody(OperationSamples.SEND_SAVE)
                    path == "/api/job-work/sends" && method == "POST" ->
                        MockResponse().setResponseCode(200).setBody(OperationSamples.SEND_SAVE)
                    else -> MockResponse().setResponseCode(404).setBody("""{"error":"not_found"}""")
                }
            }
        }
    }

    @After
    fun tearDown() {
        server.shutdown()
    }

    private fun waitFor(predicate: (JobWorkSendFormUiState) -> Boolean): JobWorkSendFormUiState = runBlocking {
        withTimeout(5000) { viewModel.state.first(predicate) }
    }

    @Test
    fun newSendValidatesHeaderAndRows() {
        viewModel.load(null, null, "demo-company", startWithRow = true)
        waitFor { !it.loading }
        viewModel.save()
        val invalid = waitFor { it.headerErrors.isNotEmpty() && it.rowErrors.isNotEmpty() }
        assertEquals("Choose a job worker.", invalid.headerErrors["jobWorkerId"])
        val rowKey = invalid.rows.first().key
        val rowIssues = invalid.rowErrors[rowKey].orEmpty()
        assertEquals("Enter a lot number or box number.", rowIssues["lotNo"])
        assertEquals("Choose a denier or quality.", rowIssues["denier"])
        assertEquals("Enter a gross weight of at least 0.001 kg.", rowIssues["grossKg"])
        assertNull(invalid.rowsError)

        viewModel.removeRow(rowKey)
        viewModel.save()
        val noRows = waitFor { it.rowsError != null }
        assertEquals("Add at least one row.", noRows.rowsError)
        assertTrue(captured.none { it.method == "POST" && it.path == "/api/job-work/sends" })
    }

    @Test
    fun saveNewSendPostsBodyWithDerivedValues() {
        viewModel.load(null, null, "demo-company", startWithRow = true)
        waitFor { !it.loading && it.parties.any { party -> party.id == "demo-worker" } }
        viewModel.onDateChange("2026-12-25")
        viewModel.onDueDateChange("2027-01-05")
        viewModel.onJobWorkerChange("demo-worker")
        viewModel.onRemarksChange("First lot")
        val row = viewModel.state.value.rows.first()
        viewModel.updateRow(
            row.key,
            row.copy(
                boxNo = "B-1",
                lotNo = "L-1",
                denier = "150/48",
                colorId = "demo-color",
                colorLabel = "Maroon",
                bags = "2",
                cones = "10",
                grossKg = "10.5",
                lessKg = "0.5",
            ),
        )
        viewModel.save()
        waitFor { it.saved }

        val post = captured.first { it.method == "POST" && it.path == "/api/job-work/sends" }
        val body = json.parseToJsonElement(post.body).jsonObject
        assertEquals(JsonNull, body["revision"])
        assertEquals("", body["reason"]!!.jsonPrimitive.content)
        val fields = body["fields"]!!.jsonObject
        assertEquals("demo-company", fields["companyId"]!!.jsonPrimitive.content)
        assertEquals("2026-12-25", fields["date"]!!.jsonPrimitive.content)
        assertEquals("2027-01-05", fields["dueDate"]!!.jsonPrimitive.content)
        assertEquals("demo-worker", fields["jobWorkerId"]!!.jsonPrimitive.content)
        assertEquals("Surat Dye Works", fields["jobWorkerName"]!!.jsonPrimitive.content)
        assertEquals(JsonNull, fields["orderId"])
        assertEquals(JsonNull, fields["deliveryLocationId"])
        assertEquals("First lot", fields["remarks"]!!.jsonPrimitive.content)
        assertEquals(false, fields["closedManually"]!!.jsonPrimitive.boolean)
        val sentRow = fields["rows"]!!.jsonArray.first().jsonObject
        assertEquals("B-1", sentRow["boxNo"]!!.jsonPrimitive.content)
        assertEquals("L-1", sentRow["lotNo"]!!.jsonPrimitive.content)
        assertEquals("150/48", sentRow["denier"]!!.jsonPrimitive.content)
        assertEquals("demo-color", sentRow["colorId"]!!.jsonPrimitive.content)
        assertEquals("Maroon", sentRow["colorLabel"]!!.jsonPrimitive.content)
        assertEquals("10.5", sentRow["grossKg"]!!.jsonPrimitive.content)
        assertEquals("0.5", sentRow["lessKg"]!!.jsonPrimitive.content)
    }

    @Test
    fun editSendLoadsRecordAndUpdatesWithRevision() {
        viewModel.load("send-1", null, "demo-company", startWithRow = false)
        val loaded = waitFor { !it.loading && it.sendId == "send-1" }
        assertEquals("JW1-1", loaded.sendNo)
        assertEquals(1, loaded.rows.size)
        assertEquals("10.5", loaded.rows.first().grossKg)
        assertEquals(JobWorkMath.NONE_LOCATION, loaded.deliveryLocationId)
        assertFalse(loaded.dirty)

        viewModel.onRemarksChange("Updated remarks")
        viewModel.onReasonChange("Fix typo")
        assertTrue(viewModel.state.value.dirty)
        viewModel.save()
        waitFor { it.saved }

        val put = captured.first { it.method == "PUT" && it.path.startsWith("/api/job-work/sends/send-1") }
        val body = json.parseToJsonElement(put.body).jsonObject
        assertEquals(2, body["revision"]!!.jsonPrimitive.int)
        assertEquals("Fix typo", body["reason"]!!.jsonPrimitive.content)
        val fields = body["fields"]!!.jsonObject
        assertEquals("Updated remarks", fields["remarks"]!!.jsonPrimitive.content)
        assertEquals("row-1", fields["rows"]!!.jsonArray.first().jsonObject["key"]!!.jsonPrimitive.content)
    }

    @Test
    fun orderOptionsLoadAndSelectionSetsOrderNumber() {
        viewModel.load(null, null, "demo-company", startWithRow = true)
        val loaded = waitFor { !it.loading && it.orderOptions.isNotEmpty() }
        assertEquals("order-1", loaded.orderOptions.first().id)
        viewModel.onOrderChange("order-1")
        val selected = viewModel.state.value
        assertEquals("order-1", selected.orderId)
        assertEquals("ORD-2", selected.orderNo)
        viewModel.onOrderChange(null)
        assertEquals("", viewModel.state.value.orderNo)
        assertTrue(captured.any { it.path.startsWith("/api/orders/options") && it.path.contains("company=demo-company") })
    }
}
