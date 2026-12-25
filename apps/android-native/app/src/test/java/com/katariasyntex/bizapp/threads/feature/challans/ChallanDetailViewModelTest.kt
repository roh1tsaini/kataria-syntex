package com.katariasyntex.bizapp.threads.feature.challans

import com.katariasyntex.bizapp.threads.FakeCacheDao
import com.katariasyntex.bizapp.threads.FakeDeviceInfo
import com.katariasyntex.bizapp.threads.MainDispatcherRule
import com.katariasyntex.bizapp.threads.OperationSamples
import com.katariasyntex.bizapp.threads.Samples
import com.katariasyntex.bizapp.threads.core.data.ChallanRepository
import com.katariasyntex.bizapp.threads.core.data.MastersRepository
import com.katariasyntex.bizapp.threads.core.data.SeriesRepository
import com.katariasyntex.bizapp.threads.core.network.ApiClient
import com.katariasyntex.bizapp.threads.core.network.SessionState
import com.katariasyntex.bizapp.threads.core.print.PrintPaper
import com.katariasyntex.bizapp.threads.core.print.PrintService
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import java.util.Collections

class ChallanDetailViewModelTest {
    @get:Rule
    val mainDispatcherRule = MainDispatcherRule()

    private lateinit var server: MockWebServer
    private lateinit var dao: FakeCacheDao
    private lateinit var viewModel: ChallanDetailViewModel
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
        dao = FakeCacheDao()
        val challanRepository = ChallanRepository(client, api, dao, json)
        val mastersRepository = MastersRepository(client, api, dao, json)
        val seriesRepository = SeriesRepository(client, api, dao, json)
        viewModel = ChallanDetailViewModel(challanRepository, PrintService(mastersRepository, seriesRepository))
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val path = request.path.orEmpty()
                val method = request.method.orEmpty()
                captured.add(CapturedRequest(method, path, request.body.readUtf8()))
                return when {
                    path.startsWith("/api/challans/series-settings") ->
                        MockResponse().setResponseCode(200).setBody(OperationSamples.SERIES)
                    path.startsWith("/api/challans/challan-1") && method == "GET" ->
                        MockResponse().setResponseCode(200).setBody(OperationSamples.CHALLAN_DETAIL)
                    path.startsWith("/api/challans/challan-1") && method == "DELETE" ->
                        MockResponse().setResponseCode(204)
                    path.startsWith("/api/masters/company") ->
                        MockResponse().setResponseCode(200).setBody(
                            """{"records":[{"kind":"company","name":"Kataria Syntex","address":"Plot 4, Sachin GIDC, Surat","phones":["+919876543210"],"gstin":"24ABCDE1234F1Z5","pan":"ABCDE1234F","id":"demo-company"}]}""",
                        )
                    path.startsWith("/api/masters/party") ->
                        MockResponse().setResponseCode(200).setBody(OperationSamples.PARTY_MASTERS)
                    path.startsWith("/api/masters/color") ->
                        MockResponse().setResponseCode(200).setBody(Samples.MASTERS_COLOR)
                    else -> MockResponse().setResponseCode(404).setBody("""{"error":"not_found"}""")
                }
            }
        }
    }

    @After
    fun tearDown() {
        server.shutdown()
    }

    private fun waitFor(predicate: (ChallanDetailUiState) -> Boolean): ChallanDetailUiState = runBlocking {
        withTimeout(5000) { viewModel.state.first(predicate) }
    }

    @Test
    fun loadsDetailAndCachesIt() {
        viewModel.load("challan-1", "demo-company")
        val state = waitFor { !it.loading && it.record != null }
        assertEquals("DC1-2", state.record?.challanNo)
        assertEquals(1, state.record?.rows?.size)
        assertEquals("Plot 12, GIDC", state.record?.deliveryLocationLabel)
        assertNull(state.error)
        assertNotNull(runBlocking { dao.challanDetail("challan-1") })
        assertTrue(captured.any { it.path == "/api/challans/challan-1?company=demo-company" })
    }

    @Test
    fun deleteChallanPostsRevisionAndMarksDeleted() {
        viewModel.load("challan-1", "demo-company")
        waitFor { !it.loading && it.record != null }
        viewModel.deleteChallan("challan-1", "demo-company")
        waitFor { it.deleted }
        val delete = captured.first { it.method == "DELETE" && it.path.startsWith("/api/challans/challan-1") }
        assertEquals("/api/challans/challan-1?company=demo-company", delete.path)
        assertEquals(2, json.parseToJsonElement(delete.body).jsonObject["revision"]!!.jsonPrimitive.int)
    }

    @Test
    fun buildPrintDocumentProducesHtml() = runBlocking {
        viewModel.load("challan-1", "demo-company")
        waitFor { !it.loading && it.record != null }
        val single = viewModel.buildPrintDocument(triplicate = false)
        assertNotNull(single)
        assertEquals("Challan DC1-2", single!!.title)
        assertEquals(PrintPaper.A5_LANDSCAPE, single.paper)
        assertEquals("Challan-DC1-2.pdf", single.fileName)
        assertTrue(single.html.contains("DC1-2"))
        assertTrue(single.html.contains("Shah Textiles"))
        assertTrue(!single.html.contains("TRIPLICATE"))

        val triplicate = viewModel.buildPrintDocument(triplicate = true)
        assertNotNull(triplicate)
        assertTrue(triplicate!!.html.contains("TRIPLICATE"))
        assertNull(viewModel.state.value.printError)
    }

    @Test
    fun reportPrintErrorAndClear() {
        viewModel.reportPrintError("No printer available.")
        assertEquals("No printer available.", viewModel.state.value.printError)
        viewModel.clearPrintError()
        assertNull(viewModel.state.value.printError)
    }
}
