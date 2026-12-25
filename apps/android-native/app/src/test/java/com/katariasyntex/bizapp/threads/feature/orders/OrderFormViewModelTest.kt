package com.katariasyntex.bizapp.threads.feature.orders

import com.katariasyntex.bizapp.threads.FakeCacheDao
import com.katariasyntex.bizapp.threads.FakeDeviceInfo
import com.katariasyntex.bizapp.threads.MainDispatcherRule
import com.katariasyntex.bizapp.threads.OperationSamples
import com.katariasyntex.bizapp.threads.Samples
import com.katariasyntex.bizapp.threads.core.data.MastersRepository
import com.katariasyntex.bizapp.threads.core.data.OrdersRepository
import com.katariasyntex.bizapp.threads.core.network.ApiClient
import com.katariasyntex.bizapp.threads.core.network.SessionState
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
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
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import java.util.Collections

class OrderFormViewModelTest {
    @get:Rule
    val mainDispatcherRule = MainDispatcherRule()

    private lateinit var server: MockWebServer
    private lateinit var dao: FakeCacheDao
    private lateinit var viewModel: OrderFormViewModel
    private val json = Json {
        ignoreUnknownKeys = true
        explicitNulls = false
        coerceInputValues = true
    }
    private val captured = Collections.synchronizedList(mutableListOf<CapturedRequest>())
    private var createResponse: Pair<Int, String> = 200 to Samples.ORDER_ENVELOPE
    private var updateResponse: Pair<Int, String> = 200 to Samples.ORDER_ENVELOPE

    data class CapturedRequest(val method: String, val path: String, val body: String)

    @Before
    fun setUp() {
        server = MockWebServer()
        server.start()
        val sessionState = SessionState()
        val client = ApiClient(sessionState, FakeDeviceInfo(), json)
        val api = client.buildApi(server.url("/").toString())
        dao = FakeCacheDao()
        val ordersRepository = OrdersRepository(client, api, dao, json)
        val mastersRepository = MastersRepository(client, api, dao, json)
        viewModel = OrderFormViewModel(ordersRepository, mastersRepository)
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val path = request.path.orEmpty()
                val method = request.method.orEmpty()
                captured.add(CapturedRequest(method, path, request.body.readUtf8()))
                return when {
                    path.startsWith("/api/masters/party") ->
                        MockResponse().setResponseCode(200).setBody(Samples.MASTERS_PARTY)
                    path.startsWith("/api/masters/color") ->
                        MockResponse().setResponseCode(200).setBody(Samples.MASTERS_COLOR)
                    path.startsWith("/api/qualities") ->
                        MockResponse().setResponseCode(200).setBody(Samples.QUALITIES)
                    path.startsWith("/api/orders/duplicate-check") ->
                        MockResponse().setResponseCode(200).setBody(OperationSamples.DUPLICATE_MATCH)
                    path.startsWith("/api/orders/options") ->
                        MockResponse().setResponseCode(200).setBody(OperationSamples.ORDER_OPTIONS)
                    path.startsWith("/api/orders/order-1/status") ->
                        MockResponse().setResponseCode(200).setBody(Samples.ORDER_ENVELOPE)
                    path.startsWith("/api/orders/order-1") && method == "GET" ->
                        MockResponse().setResponseCode(200).setBody(Samples.ORDER_ENVELOPE)
                    path.startsWith("/api/orders/order-1") && method == "PUT" ->
                        MockResponse().setResponseCode(updateResponse.first).setBody(updateResponse.second)
                    path == "/api/orders" && method == "POST" ->
                        MockResponse().setResponseCode(createResponse.first).setBody(createResponse.second)
                    path.startsWith("/api/orders") ->
                        MockResponse().setResponseCode(200).setBody(Samples.ORDER_PAGE)
                    else -> MockResponse().setResponseCode(404).setBody("""{"error":"not_found"}""")
                }
            }
        }
    }

    @After
    fun tearDown() {
        server.shutdown()
    }

    private fun waitFor(predicate: (OrderFormUiState) -> Boolean): OrderFormUiState = runBlocking {
        withTimeout(5000) { viewModel.state.first(predicate) }
    }

    @Test
    fun validationMessagesMatchWeb() {
        val errors = OrderFormRules.validateOrder(
            partyId = null,
            date = "2026-12-25",
            dueDate = "2026-12-20",
            notes = "x".repeat(1001),
            lines = emptyList(),
        )
        assertEquals("Choose a party", errors["partyId"])
        assertEquals("Delivery date cannot be earlier than the order date.", errors["dueDate"])
        assertEquals("Note is too long.", errors["notes"])
        assertEquals("Add at least one item.", errors["lines"])

        val badDate = OrderFormRules.validateOrder("demo-owner", "2026-02-30", "bad", "", emptyList())
        assertEquals("Choose a valid order date.", badDate["date"])
        assertEquals("Choose a valid delivery date.", badDate["dueDate"])

        val lineErrors = OrderFormRules.validateLine(
            OrderLineDraft(key = "k", denier = "", kg = "0", cones = "0", notes = "y".repeat(501)),
        )
        assertEquals("Choose a denier or quality", lineErrors["denier"])
        assertEquals("Enter a valid weight above zero.", lineErrors["targetKg"])
        assertEquals("Enter a whole number of cones.", lineErrors["targetCones"])
        assertEquals("Note is too long.", lineErrors["notes"])

        val precise = OrderFormRules.validateLine(OrderLineDraft(key = "k", denier = "150/48", kg = "1.2345"))
        assertEquals("Enter a valid weight above zero.", precise["targetKg"])
        assertTrue(OrderFormRules.isValidDate("2026-12-25"))
        assertFalse(OrderFormRules.isValidDate("25-12-2026"))
    }

    @Test
    fun newOrderStartsWithLineOnlyWhenWide() {
        viewModel.load(null, "demo-company", startWithLine = true)
        val wide = waitFor { !it.loading }
        assertEquals(1, wide.lines.size)
        assertTrue(wide.isNew)
        assertFalse(wide.dirty)

        viewModel.load(null, "demo-company-2", startWithLine = false)
        val phone = waitFor { !it.loading && it.lines.isEmpty() }
        assertTrue(phone.lines.isEmpty())
    }

    @Test
    fun saveNewOrderRequiresFieldsThenPostsBody() {
        viewModel.load(null, "demo-company", startWithLine = true)
        waitFor { !it.loading }
        viewModel.save()
        val invalid = waitFor { it.errors.isNotEmpty() }
        assertEquals("Choose a party", invalid.errors["partyId"])
        assertEquals("Choose a denier or quality", invalid.errors["lines.0.denier"])
        assertTrue(captured.none { it.method == "POST" && it.path == "/api/orders" })

        val line = viewModel.state.value.lines.first()
        viewModel.onPartyChange("demo-owner")
        viewModel.onDateChange("2026-12-25")
        viewModel.onDueDateChange("2026-12-30")
        viewModel.onNotesChange("Rush order")
        viewModel.updateLine(
            line.key,
            line.copy(
                denier = "150/48",
                colorId = "demo-color",
                colorName = "Maroon",
                jobWorkerId = "demo-worker",
                jobWorkerName = "Surat Dye Works",
                kg = "100",
                cones = "12",
                notes = "Blue shade",
            ),
        )
        assertTrue(viewModel.state.value.dirty)
        viewModel.save()
        val saved = waitFor { it.saved }
        assertNotNull(saved.savedOrder)
        assertFalse(saved.saving)

        val post = captured.first { it.method == "POST" && it.path == "/api/orders" }
        val body = json.parseToJsonElement(post.body).jsonObject
        assertEquals("demo-company", body["companyId"]!!.jsonPrimitive.content)
        assertEquals("demo-owner", body["partyId"]!!.jsonPrimitive.content)
        assertEquals("2026-12-25", body["date"]!!.jsonPrimitive.content)
        assertEquals("2026-12-30", body["dueDate"]!!.jsonPrimitive.content)
        assertEquals("Rush order", body["notes"]!!.jsonPrimitive.content)
        val sentLine = body["lines"]!!.jsonArray.first().jsonObject
        assertEquals("150/48", sentLine["denier"]!!.jsonPrimitive.content)
        assertEquals("demo-color", sentLine["colorId"]!!.jsonPrimitive.content)
        assertEquals("demo-worker", sentLine["jobWorkerId"]!!.jsonPrimitive.content)
        assertEquals(100.0, sentLine["targetKg"]!!.jsonPrimitive.content.toDouble(), 0.0)
        assertEquals(12, sentLine["targetCones"]!!.jsonPrimitive.content.toInt())
        assertEquals("Blue shade", sentLine["notes"]!!.jsonPrimitive.content)
    }

    @Test
    fun editOrderLoadsDetailAndUpdatesWithRevision() {
        viewModel.load("order-1", "demo-company", startWithLine = false)
        val loaded = waitFor { !it.loading && it.orderId == "order-1" }
        assertEquals(1, loaded.lines.size)
        assertEquals("Shah Textiles", loaded.savedPartyName)
        assertEquals("100", loaded.lines.first().kg)
        assertFalse(loaded.dirty)

        viewModel.onNotesChange("Updated note")
        assertTrue(viewModel.state.value.dirty)
        viewModel.save()
        waitFor { it.saved }

        val put = captured.first { it.method == "PUT" && it.path.startsWith("/api/orders/order-1") }
        assertTrue(put.path.contains("company=demo-company"))
        val body = json.parseToJsonElement(put.body).jsonObject
        assertEquals(1, body["revision"]!!.jsonPrimitive.content.toInt())
        assertEquals("Updated note", body["notes"]!!.jsonPrimitive.content)
        val sentLine = body["lines"]!!.jsonArray.first().jsonObject
        assertEquals("line-1", sentLine["id"]!!.jsonPrimitive.content)
    }

    @Test
    fun revisionConflictShowsNoticeAndReloadReplacesChanges() {
        updateResponse = 409 to """{"error":"order_revision_conflict"}"""
        viewModel.load("order-1", "demo-company", startWithLine = false)
        waitFor { !it.loading && it.orderId == "order-1" }
        viewModel.onNotesChange("Stale edit")
        viewModel.save()
        val conflict = waitFor { it.revisionConflict }
        assertNull(conflict.error)
        assertFalse(conflict.saved)

        updateResponse = 200 to Samples.ORDER_ENVELOPE
        viewModel.reloadOrder()
        val reloaded = waitFor { !it.revisionConflict && !it.saving }
        assertEquals("", reloaded.notes.orEmpty())
        assertFalse(reloaded.dirty)
    }

    @Test
    fun duplicateCheckShowsMatchingOpenOrder() {
        viewModel.load(null, "demo-company", startWithLine = true)
        waitFor { !it.loading }
        viewModel.onPartyChange("demo-owner")
        viewModel.onDateChange("2026-12-20")
        val line = viewModel.state.value.lines.first()
        viewModel.updateLine(line.key, line.copy(denier = "150/48", colorId = "demo-color"))
        val withDuplicates = waitFor { it.duplicates.isNotEmpty() }
        assertEquals("order-9", withDuplicates.duplicates.first().orderId)
        assertTrue(captured.any { it.path.contains("/api/orders/duplicate-check") && it.path.contains("partyId=demo-owner") && it.path.contains("date=2026-12-20") })

        viewModel.updateLine(line.key, line.copy(denier = "75/36", colorId = "demo-color"))
        val cleared = waitFor { it.duplicates.isEmpty() }
        assertTrue(cleared.duplicates.isEmpty())
    }

    @Test
    fun dirtyTracksChangesAgainstBaseline() {
        viewModel.load(null, "demo-company", startWithLine = false)
        waitFor { !it.loading }
        assertFalse(viewModel.state.value.dirty)
        viewModel.onNotesChange("Hello")
        assertTrue(viewModel.state.value.dirty)
        viewModel.onNotesChange("")
        assertFalse(viewModel.state.value.dirty)
        viewModel.addLine()
        assertTrue(viewModel.state.value.dirty)
        val key = viewModel.state.value.lines.first().key
        viewModel.removeLine(key)
        assertFalse(viewModel.state.value.dirty)
    }
}
