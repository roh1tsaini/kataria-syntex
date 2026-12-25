package com.katariasyntex.bizapp.threads.feature.challans

import com.katariasyntex.bizapp.threads.FakeCacheDao
import com.katariasyntex.bizapp.threads.FakeDeviceInfo
import com.katariasyntex.bizapp.threads.MainDispatcherRule
import com.katariasyntex.bizapp.threads.OperationSamples
import com.katariasyntex.bizapp.threads.Samples
import com.katariasyntex.bizapp.threads.core.data.ChallanRepository
import com.katariasyntex.bizapp.threads.core.data.MastersRepository
import com.katariasyntex.bizapp.threads.core.data.OrdersRepository
import com.katariasyntex.bizapp.threads.core.data.SeriesRepository
import com.katariasyntex.bizapp.threads.core.network.ApiClient
import com.katariasyntex.bizapp.threads.core.network.SessionState
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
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

class ChallanFormViewModelTest {
    @get:Rule
    val mainDispatcherRule = MainDispatcherRule()

    private lateinit var server: MockWebServer
    private lateinit var viewModel: ChallanFormViewModel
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
        val challanRepository = ChallanRepository(client, api, dao, json)
        val mastersRepository = MastersRepository(client, api, dao, json)
        val ordersRepository = OrdersRepository(client, api, dao, json)
        val seriesRepository = SeriesRepository(client, api, dao, json)
        viewModel = ChallanFormViewModel(challanRepository, mastersRepository, ordersRepository, seriesRepository)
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
                        MockResponse().setResponseCode(200).setBody(
                            """{"records":[{"kind":"tare_item","name":"Paper cone","weightKg":0.05,"appliesTo":"cone","id":"tare-1"}]}""",
                        )
                    path.startsWith("/api/qualities") ->
                        MockResponse().setResponseCode(200).setBody(Samples.QUALITIES)
                    path.startsWith("/api/challans/series-settings") ->
                        MockResponse().setResponseCode(200).setBody(OperationSamples.SERIES_SAVED)
                    path.startsWith("/api/orders/options") ->
                        MockResponse().setResponseCode(200).setBody(OperationSamples.ORDER_OPTIONS)
                    path.startsWith("/api/orders/order-1") ->
                        MockResponse().setResponseCode(200).setBody(Samples.ORDER_ENVELOPE)
                    path.startsWith("/api/challans/drafts/draft-1") && method == "GET" ->
                        MockResponse().setResponseCode(200).setBody(OperationSamples.CHALLAN_DRAFT_DETAIL)
                    path.startsWith("/api/challans/drafts/draft-1") && method == "PUT" ->
                        MockResponse().setResponseCode(200).setBody(OperationSamples.CHALLAN_DRAFT_DETAIL)
                    path.startsWith("/api/challans/drafts") && method == "POST" ->
                        MockResponse().setResponseCode(200).setBody(OperationSamples.CHALLAN_DRAFT_DETAIL)
                    path.startsWith("/api/challans/challan-1") && method == "GET" ->
                        MockResponse().setResponseCode(200).setBody(OperationSamples.CHALLAN_DETAIL)
                    path.startsWith("/api/challans/challan-1") && method == "PUT" ->
                        MockResponse().setResponseCode(200).setBody(OperationSamples.CHALLAN_SAVE)
                    path == "/api/challans" && method == "POST" ->
                        MockResponse().setResponseCode(200).setBody(OperationSamples.CHALLAN_SAVE)
                    else -> MockResponse().setResponseCode(404).setBody("""{"error":"not_found"}""")
                }
            }
        }
    }

    @After
    fun tearDown() {
        server.shutdown()
    }

    private fun waitFor(predicate: (ChallanFormUiState) -> Boolean): ChallanFormUiState = runBlocking {
        withTimeout(5000) { viewModel.state.first(predicate) }
    }

    private fun fillValidRow(row: ChallanRowDraft): ChallanRowDraft = row.copy(
        boxNo = "B-1",
        lotNo = "L-1",
        denier = "150/48",
        colorId = "demo-color",
        colorLabel = "Maroon",
        bags = "2",
        cones = "10",
        grossKg = "10.5",
        baseTareKg = "0.1",
    )

    @Test
    fun newChallanValidatesHeaderAndRows() {
        viewModel.load(null, null, null, "demo-company", startWithRow = true)
        waitFor { !it.loading }
        viewModel.save()
        val invalid = waitFor { it.headerErrors.isNotEmpty() && it.rowErrors.isNotEmpty() }
        assertEquals("Choose a party.", invalid.headerErrors["partyId"])
        val rowKey = invalid.rows.first().key
        val rowIssues = invalid.rowErrors[rowKey].orEmpty()
        assertEquals("Enter a lot number or box number.", rowIssues["lotNo"])
        assertEquals("Choose a denier or quality.", rowIssues["denier"])
        assertEquals("Enter a gross weight of at least 0.001 kg.", rowIssues["grossKg"])
        assertNull(invalid.rowsError)

        viewModel.removeRow(rowKey)
        viewModel.save()
        val noRows = waitFor { it.rowsError != null }
        assertEquals("Add at least one item.", noRows.rowsError)
        assertTrue(captured.none { it.method == "POST" && it.path == "/api/challans" })
    }

    @Test
    fun saveNewChallanPostsBodyWithDerivedValues() {
        viewModel.load(null, null, null, "demo-company", startWithRow = true)
        waitFor { !it.loading && it.parties.any { party -> party.id == "demo-owner" } && it.orderOptions.isNotEmpty() }
        viewModel.onDateChange("2026-12-25")
        viewModel.onPartyChange("demo-owner")
        viewModel.onDeliveryLocationChange("loc-1")
        viewModel.onOrderChange("order-1")
        viewModel.onRemarksChange("Deliver by evening")
        val row = viewModel.state.value.rows.first()
        viewModel.updateRow(row.key, fillValidRow(row))
        viewModel.save()
        waitFor { it.savedId != null }

        val post = captured.first { it.method == "POST" && it.path == "/api/challans" }
        val body = json.parseToJsonElement(post.body).jsonObject
        assertEquals(JsonNull, body["revision"])
        assertEquals("", body["reason"]!!.jsonPrimitive.content)
        assertTrue(!body.containsKey("draftId"))
        val fields = body["fields"]!!.jsonObject
        assertEquals("demo-company", fields["companyId"]!!.jsonPrimitive.content)
        assertEquals("delivery", fields["challanType"]!!.jsonPrimitive.content)
        assertEquals("DC1", fields["seriesCode"]!!.jsonPrimitive.content)
        assertEquals("2026-12-25", fields["date"]!!.jsonPrimitive.content)
        assertEquals("demo-owner", fields["partyId"]!!.jsonPrimitive.content)
        assertEquals("Shah Textiles", fields["partyName"]!!.jsonPrimitive.content)
        assertEquals("order-1", fields["orderId"]!!.jsonPrimitive.content)
        assertEquals("ORD-2", fields["orderNo"]!!.jsonPrimitive.content)
        assertEquals("loc-1", fields["deliveryLocationId"]!!.jsonPrimitive.content)
        assertEquals("Plot 12, GIDC", fields["deliveryLocationLabel"]!!.jsonPrimitive.content)
        assertEquals("Deliver by evening", fields["remarks"]!!.jsonPrimitive.content)
        val sentRow = fields["rows"]!!.jsonArray.first().jsonObject
        assertEquals("B-1", sentRow["boxNo"]!!.jsonPrimitive.content)
        assertEquals("L-1", sentRow["lotNo"]!!.jsonPrimitive.content)
        assertEquals("150/48", sentRow["denier"]!!.jsonPrimitive.content)
        assertEquals("demo-color", sentRow["colorId"]!!.jsonPrimitive.content)
        assertEquals("Maroon", sentRow["colorLabel"]!!.jsonPrimitive.content)
        assertEquals("10.5", sentRow["grossKg"]!!.jsonPrimitive.content)
        assertEquals("0.1", sentRow["baseTareKg"]!!.jsonPrimitive.content)
        assertEquals(JsonNull, sentRow["lessKg"])
    }

    @Test
    fun editChallanLoadsRecordAndRequiresReason() {
        viewModel.load("challan-1", null, null, "demo-company", startWithRow = false)
        val loaded = waitFor { !it.loading && it.challanId == "challan-1" }
        assertEquals("DC1-2", loaded.challanNo)
        assertEquals(1, loaded.rows.size)
        assertEquals("10.5", loaded.rows.first().grossKg)
        assertTrue(loaded.isEditingChallan)
        assertFalse(loaded.dirty)

        viewModel.onRemarksChange("Updated remarks")
        assertTrue(viewModel.state.value.dirty)
        viewModel.save()
        val missingReason = waitFor { it.headerErrors["reason"] != null }
        assertEquals("Enter a reason for these changes.", missingReason.headerErrors["reason"])
        assertTrue(captured.none { it.method == "PUT" && it.path.startsWith("/api/challans/challan-1") })

        viewModel.onReasonChange("Fix typo")
        viewModel.save()
        waitFor { it.savedId != null }

        val put = captured.first { it.method == "PUT" && it.path.startsWith("/api/challans/challan-1") }
        val body = json.parseToJsonElement(put.body).jsonObject
        assertEquals(2, body["revision"]!!.jsonPrimitive.int)
        assertEquals("Fix typo", body["reason"]!!.jsonPrimitive.content)
        val fields = body["fields"]!!.jsonObject
        assertEquals("Updated remarks", fields["remarks"]!!.jsonPrimitive.content)
        assertEquals("row-1", fields["rows"]!!.jsonArray.first().jsonObject["key"]!!.jsonPrimitive.content)
        assertEquals("0.5", fields["rows"]!!.jsonArray.first().jsonObject["lessKg"]!!.jsonPrimitive.content)
    }

    @Test
    fun saveDraftPostsDraftBodyAndConvertsDraftOnSave() {
        viewModel.load(null, null, null, "demo-company", startWithRow = true)
        waitFor { !it.loading && it.parties.any { party -> party.id == "demo-owner" } }
        viewModel.onPartyChange("demo-owner")
        val row = viewModel.state.value.rows.first()
        viewModel.updateRow(row.key, fillValidRow(row))
        viewModel.saveDraft()
        waitFor { it.draftSaved }

        val draftPost = captured.first { it.method == "POST" && it.path.startsWith("/api/challans/drafts") }
        assertEquals("/api/challans/drafts?company=demo-company", draftPost.path)
        val draftBody = json.parseToJsonElement(draftPost.body).jsonObject
        assertEquals(JsonNull, draftBody["revision"])
        assertTrue(!draftBody.containsKey("reason"))
        val draftFields = draftBody["fields"]!!.jsonObject
        assertEquals("demo-owner", draftFields["partyId"]!!.jsonPrimitive.content)
        assertEquals("10.5", draftFields["rows"]!!.jsonArray.first().jsonObject["grossKg"]!!.jsonPrimitive.content)
        assertEquals(JsonNull, draftFields["rows"]!!.jsonArray.first().jsonObject["lessKg"])

        viewModel.load(null, "draft-1", null, "demo-company", startWithRow = false)
        val loadedDraft = waitFor { !it.loading && it.draftId == "draft-1" }
        assertTrue(loadedDraft.isEditingDraft)
        assertFalse(loadedDraft.isEditingChallan)
        assertEquals("Edit challan draft", loadedDraft.title)
        assertEquals(1, loadedDraft.rows.size)

        viewModel.save()
        waitFor { it.savedId != null }
        val post = captured.first { it.method == "POST" && it.path == "/api/challans" }
        val body = json.parseToJsonElement(post.body).jsonObject
        assertEquals("draft-1", body["draftId"]!!.jsonPrimitive.content)
        assertEquals(JsonNull, body["revision"])
        val fields = body["fields"]!!.jsonObject
        assertEquals("demo-owner", fields["partyId"]!!.jsonPrimitive.content)
        assertEquals("order-1", fields["orderId"]!!.jsonPrimitive.content)
    }

    @Test
    fun customChallanRequiresHeadingAndValidSeries() {
        viewModel.load(null, null, null, "demo-company", startWithRow = true)
        waitFor { !it.loading && it.customSeriesSettings.any { setting -> setting.series == "EXP" } }
        viewModel.onChallanTypeSelect("custom")
        viewModel.onPartyChange("demo-owner")
        val row = viewModel.state.value.rows.first()
        viewModel.updateRow(row.key, fillValidRow(row))
        viewModel.save()
        val missingHeading = waitFor { it.headerErrors["customHeading"] != null }
        assertEquals("Enter a custom challan heading.", missingHeading.headerErrors["customHeading"])

        viewModel.onCustomHeadingChange("Sample dispatch")
        viewModel.onCustomSeriesChange("DC1")
        viewModel.save()
        val reserved = waitFor { it.headerErrors["customSeries"] != null }
        assertEquals("This series code is reserved. Choose a custom code.", reserved.headerErrors["customSeries"])

        viewModel.onCustomSeriesChange("SMP/26")
        viewModel.save()
        waitFor { it.savedId != null }
        val post = captured.first { it.method == "POST" && it.path == "/api/challans" }
        val fields = json.parseToJsonElement(post.body).jsonObject["fields"]!!.jsonObject
        assertEquals("custom", fields["challanType"]!!.jsonPrimitive.content)
        assertEquals("SMP/26", fields["seriesCode"]!!.jsonPrimitive.content)
        assertEquals("Sample dispatch", fields["customHeading"]!!.jsonPrimitive.content)
        assertEquals(JsonNull, fields["orderId"])
        assertEquals("", fields["orderNo"]!!.jsonPrimitive.content)
    }

    @Test
    fun selectingCustomSeriesFillsHeadingAndSeries() {
        viewModel.load(null, null, null, "demo-company", startWithRow = true)
        waitFor { !it.loading && it.customSeriesSettings.any { setting -> setting.series == "EXP" } }
        viewModel.onChallanTypeSelect("series:EXP")
        val state = viewModel.state.value
        assertEquals("custom", state.challanType)
        assertEquals("EXP", state.pickedSeries)
        assertEquals("Export challan", state.customHeading)
        assertEquals("series:EXP", state.typeSelectValue())
        assertEquals("EXP", state.seriesCode())
    }
}
