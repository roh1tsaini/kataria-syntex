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
import com.katariasyntex.bizapp.threads.feature.jobwork.JobWorkFilters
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
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import java.util.Collections

class ChallansViewModelTest {
    @get:Rule
    val mainDispatcherRule = MainDispatcherRule()

    private lateinit var server: MockWebServer
    private lateinit var dao: FakeCacheDao
    private lateinit var viewModel: ChallansViewModel
    private val json = Json {
        ignoreUnknownKeys = true
        explicitNulls = false
        coerceInputValues = true
    }
    private val captured = Collections.synchronizedList(mutableListOf<CapturedRequest>())
    private var challanDeleted = false
    private var draftDeleted = false
    private var listStatus = 200
    private var pages = listOf(OperationSamples.CHALLAN_PAGE)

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
        viewModel = ChallansViewModel(challanRepository, PrintService(mastersRepository, seriesRepository))
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val path = request.path.orEmpty()
                val method = request.method.orEmpty()
                captured.add(CapturedRequest(method, path, request.body.readUtf8()))
                return when {
                    path.startsWith("/api/challans/series-settings") ->
                        MockResponse().setResponseCode(200).setBody(OperationSamples.SERIES)
                    path.startsWith("/api/challans/drafts/draft-1") && method == "DELETE" -> {
                        draftDeleted = true
                        MockResponse().setResponseCode(204)
                    }
                    path.startsWith("/api/challans/drafts") ->
                        MockResponse().setResponseCode(200).setBody(
                            if (draftDeleted) """{"drafts":[]}""" else OperationSamples.CHALLAN_DRAFTS,
                        )
                    path.startsWith("/api/challans/challan-1") && method == "DELETE" -> {
                        challanDeleted = true
                        MockResponse().setResponseCode(204)
                    }
                    path.startsWith("/api/challans?") -> {
                        if (listStatus != 200) {
                            MockResponse().setResponseCode(listStatus).setBody("""{"error":"internal_server_error"}""")
                        } else if (challanDeleted) {
                            MockResponse().setResponseCode(200).setBody(OperationSamples.CHALLAN_PAGE_EMPTY)
                        } else {
                            val page = if (path.contains("cursor=")) pages.last() else pages.first()
                            MockResponse().setResponseCode(200).setBody(page)
                        }
                    }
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

    private fun waitFor(predicate: (ChallansUiState) -> Boolean): ChallansUiState = runBlocking {
        withTimeout(5000) { viewModel.state.first(predicate) }
    }

    @Test
    fun loadsChallansAndDraftsAndCachesDefaultPage() {
        viewModel.load("demo-company")
        val state = waitFor { !it.loading && it.records.isNotEmpty() && !it.draftsLoading }
        assertEquals(1, state.records.size)
        assertEquals("DC1-2", state.records.first().challanNo)
        assertEquals(10.0, state.summary.totalNetKg, 0.0)
        assertEquals("draft-1", state.drafts.first().id)
        assertNull(state.error)
        assertNotNull(runBlocking { dao.challans("demo-company") })
        assertNotNull(runBlocking { dao.challanDrafts("demo-company") })
        assertTrue(captured.any { it.path.startsWith("/api/challans?") && it.path.contains("company=demo-company") })
        assertTrue(captured.any { it.path == "/api/challans/drafts?company=demo-company&kind=challan" })
    }

    @Test
    fun filterAndSortQueryParams() {
        viewModel.load("demo-company")
        waitFor { !it.loading && it.records.isNotEmpty() }
        val sort = CHALLAN_SORT_OPTIONS.first { it.key == "netKg" && it.direction == "asc" }
        viewModel.applyFilter(
            "demo-company",
            ChallanFilter(period = JobWorkFilters.customPeriod("2026-12-01", "2026-12-31"), challanType = "delivery"),
            sort,
        )
        val state = waitFor { it.filter.challanType == "delivery" && it.sort == sort && !it.loading }
        assertTrue(state.hasActiveFilters)
        runBlocking {
            withTimeout(5000) {
                while (captured.none { it.path.startsWith("/api/challans?") && it.path.contains("challanType=delivery") }) {
                    kotlinx.coroutines.delay(10)
                }
            }
        }
        val request = captured.last { it.path.startsWith("/api/challans?") }
        assertTrue(request.path.contains("first=2026-12-01"))
        assertTrue(request.path.contains("last=2026-12-31"))
        assertTrue(request.path.contains("challanType=delivery"))
        assertTrue(request.path.contains("sort=netKg"))
        assertTrue(request.path.contains("direction=asc"))
    }

    @Test
    fun loadMoreAppendsNextPageWithCursor() {
        pages = listOf(OperationSamples.CHALLAN_PAGE_WITH_CURSOR, OperationSamples.CHALLAN_PAGE_SECOND)
        viewModel.load("demo-company")
        val first = waitFor { !it.loading && it.records.isNotEmpty() && it.next != null }
        assertEquals(1, first.records.size)
        viewModel.loadMore("demo-company")
        val second = waitFor { it.records.size == 2 && !it.loadingMore }
        assertEquals("challan-2", second.records.last().id)
        assertNull(second.next)
        val cursorRequest = captured.last { it.path.startsWith("/api/challans?") && it.path.contains("cursor=") }
        assertTrue(cursorRequest.path.contains("cursor="))
    }

    @Test
    fun deleteChallanAndDraftRemoveRecords() {
        viewModel.load("demo-company")
        val state = waitFor { !it.loading && it.records.isNotEmpty() && it.drafts.isNotEmpty() }
        viewModel.deleteChallan("demo-company", state.records.first())
        waitFor { it.records.isEmpty() && it.actionBusyId == null }
        val deleteChallan = captured.first { it.method == "DELETE" && it.path.startsWith("/api/challans/challan-1") }
        assertTrue(deleteChallan.path.contains("company=demo-company"))
        assertEquals(2, json.parseToJsonElement(deleteChallan.body).jsonObject["revision"]!!.jsonPrimitive.int)

        viewModel.deleteDraft("demo-company", state.drafts.first())
        waitFor { it.drafts.isEmpty() && it.actionBusyId == null }
        val deleteDraft = captured.first { it.method == "DELETE" && it.path.startsWith("/api/challans/drafts/draft-1") }
        assertEquals("/api/challans/drafts/draft-1?company=demo-company", deleteDraft.path)
    }

    @Test
    fun buildPrintDocumentProducesChallanHtml() = runBlocking {
        viewModel.load("demo-company")
        val state = waitFor { !it.loading && it.records.isNotEmpty() }
        val document = viewModel.buildPrintDocument(state.records.first(), triplicate = true)
        assertNotNull(document)
        assertEquals("Challan DC1-2", document!!.title)
        assertEquals(PrintPaper.A5_LANDSCAPE, document.paper)
        assertEquals("Challan-DC1-2.pdf", document.fileName)
        assertTrue(document.html.contains("DC1-2"))
        assertTrue(document.html.contains("Shah Textiles"))
        assertTrue(document.html.contains("TRIPLICATE"))
        assertNull(viewModel.state.value.printBusyId)
        assertNull(viewModel.state.value.printError)
    }

    @Test
    fun showsErrorWhenNoRecordsAndNetworkFails() {
        listStatus = 500
        viewModel.load("demo-company")
        val state = waitFor { !it.loading && it.error != null }
        assertTrue(state.records.isEmpty())
        assertEquals("Something went wrong on our side. Try again in a moment.", state.error)
        assertFalse(state.fromCache)
    }
}
