package com.katariasyntex.bizapp.threads.feature.jobwork

import com.katariasyntex.bizapp.threads.FakeCacheDao
import com.katariasyntex.bizapp.threads.FakeDeviceInfo
import com.katariasyntex.bizapp.threads.MainDispatcherRule
import com.katariasyntex.bizapp.threads.OperationSamples
import com.katariasyntex.bizapp.threads.Samples
import com.katariasyntex.bizapp.threads.core.data.JobWorkRepository
import com.katariasyntex.bizapp.threads.core.data.MastersRepository
import com.katariasyntex.bizapp.threads.core.network.ApiClient
import com.katariasyntex.bizapp.threads.core.network.SessionState
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.boolean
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

class JobWorkViewModelTest {
    @get:Rule
    val mainDispatcherRule = MainDispatcherRule()

    private lateinit var server: MockWebServer
    private lateinit var dao: FakeCacheDao
    private lateinit var viewModel: JobWorkViewModel
    private val json = Json {
        ignoreUnknownKeys = true
        explicitNulls = false
        coerceInputValues = true
    }
    private val captured = Collections.synchronizedList(mutableListOf<CapturedRequest>())
    private var sendClosed = false
    private var sendDeleted = false
    private var receiveDeleted = false
    private var sendsStatus = 200
    private var sendPages = listOf(OperationSamples.SEND_PAGE)

    data class CapturedRequest(val method: String, val path: String, val body: String)

    @Before
    fun setUp() {
        server = MockWebServer()
        server.start()
        val sessionState = SessionState()
        val client = ApiClient(sessionState, FakeDeviceInfo(), json)
        val api = client.buildApi(server.url("/").toString())
        dao = FakeCacheDao()
        val jobWorkRepository = JobWorkRepository(client, api, dao, json)
        val mastersRepository = MastersRepository(client, api, dao, json)
        viewModel = JobWorkViewModel(jobWorkRepository, mastersRepository)
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val path = request.path.orEmpty()
                val method = request.method.orEmpty()
                captured.add(CapturedRequest(method, path, request.body.readUtf8()))
                return when {
                    path.startsWith("/api/parties") ->
                        MockResponse().setResponseCode(200).setBody(Samples.PARTIES)
                    path.startsWith("/api/job-work/sends/send-1/close") -> {
                        sendClosed = true
                        MockResponse().setResponseCode(200).setBody(OperationSamples.CLOSE_OK)
                    }
                    path.startsWith("/api/job-work/sends/send-1") && method == "DELETE" -> {
                        sendDeleted = true
                        MockResponse().setResponseCode(200).setBody("{}")
                    }
                    path.startsWith("/api/job-work/sends") -> {
                        if (sendsStatus != 200) {
                            MockResponse().setResponseCode(sendsStatus).setBody("""{"error":"internal_server_error"}""")
                        } else if (sendDeleted) {
                            MockResponse().setResponseCode(200).setBody(OperationSamples.SEND_PAGE_EMPTY)
                        } else {
                            val page = if (path.contains("cursor=")) sendPages.last() else sendPages.first()
                            val body = if (sendClosed) page.replace("\"closedManually\":false", "\"closedManually\":true") else page
                            MockResponse().setResponseCode(200).setBody(body)
                        }
                    }
                    path.startsWith("/api/job-work/receives/receive-1") && method == "DELETE" -> {
                        receiveDeleted = true
                        MockResponse().setResponseCode(200).setBody("{}")
                    }
                    path.startsWith("/api/job-work/receives") -> {
                        val body = if (receiveDeleted) OperationSamples.RECEIVE_PAGE_EMPTY else OperationSamples.RECEIVE_PAGE
                        MockResponse().setResponseCode(200).setBody(body)
                    }
                    else -> MockResponse().setResponseCode(404).setBody("""{"error":"not_found"}""")
                }
            }
        }
    }

    @After
    fun tearDown() {
        server.shutdown()
    }

    private fun waitFor(predicate: (JobWorkUiState) -> Boolean): JobWorkUiState = runBlocking {
        withTimeout(5000) { viewModel.state.first(predicate) }
    }

    @Test
    fun loadsSendsAndCachesDefaultPage() {
        viewModel.load("demo-company")
        val state = waitFor { !it.loading && it.sendRecords.isNotEmpty() }
        assertEquals(1, state.sendRecords.size)
        assertEquals("JW1-1", state.sendRecords.first().sendNo)
        assertEquals(5.0, state.sendSummary.pendingKg, 0.0)
        assertNull(state.error)
        assertNotNull(runBlocking { dao.jobWorkSends("demo-company") })
        assertTrue(captured.any { it.path.startsWith("/api/job-work/sends?") && it.path.contains("company=demo-company") })
    }

    @Test
    fun switchToReceivedLoadsReceives() {
        viewModel.load("demo-company")
        waitFor { !it.loading && it.sendRecords.isNotEmpty() }
        viewModel.selectTab("demo-company", "received")
        val state = waitFor { it.tab == "received" && it.receiveRecords.isNotEmpty() }
        assertEquals("JWR-1", state.receiveRecords.first().receiveNo)
        assertEquals(10.0, state.receiveSummary.totalGoodKg, 0.0)
        assertNotNull(runBlocking { dao.jobWorkReceives("demo-company") })
    }

    @Test
    fun filterAndSortSendQueryParams() {
        viewModel.load("demo-company")
        waitFor { !it.loading && it.sendRecords.isNotEmpty() }
        val sort = SEND_SORT_OPTIONS.first { it.key == "netKg" && it.direction == "asc" }
        viewModel.applySendFilter(
            "demo-company",
            JobWorkFilter(period = JobWorkFilters.customPeriod("2026-12-01", "2026-12-31"), jobWorker = "demo-worker", pendingOnly = true),
            sort,
        )
        waitFor { it.sendFilter.pendingOnly && it.sendSort == sort && !it.loading }
        runBlocking {
            withTimeout(5000) {
                while (captured.none { it.path.startsWith("/api/job-work/sends?") && it.path.contains("pendingOnly=1") }) {
                    kotlinx.coroutines.delay(10)
                }
            }
        }
        val request = captured.last { it.path.startsWith("/api/job-work/sends?") }
        assertTrue(request.path.contains("first=2026-12-01"))
        assertTrue(request.path.contains("last=2026-12-31"))
        assertTrue(request.path.contains("jobWorker=demo-worker"))
        assertTrue(request.path.contains("pendingOnly=1"))
        assertTrue(request.path.contains("sort=netKg"))
        assertTrue(request.path.contains("direction=asc"))
        assertTrue(viewModel.state.value.sendHasActiveFilters)
    }

    @Test
    fun loadMoreAppendsNextPageWithCursor() {
        sendPages = listOf(OperationSamples.SEND_PAGE_WITH_CURSOR, OperationSamples.SEND_PAGE_SECOND)
        viewModel.load("demo-company")
        val first = waitFor { !it.loading && it.sendRecords.isNotEmpty() && it.sendNext != null }
        assertEquals(1, first.sendRecords.size)
        viewModel.loadMore("demo-company")
        val second = waitFor { it.sendRecords.size == 2 && !it.loadingMore }
        assertEquals("send-2", second.sendRecords.last().id)
        assertNull(second.sendNext)
        val cursorRequest = captured.last { it.path.startsWith("/api/job-work/sends?") && it.path.contains("cursor=") }
        assertTrue(cursorRequest.path.contains("cursor="))
    }

    @Test
    fun closeSendPostsRevisionAndRefreshes() {
        viewModel.load("demo-company")
        val state = waitFor { !it.loading && it.sendRecords.isNotEmpty() }
        val record = state.sendRecords.first()
        viewModel.closeSend("demo-company", record, true)
        val closed = waitFor { it.sendRecords.firstOrNull()?.closedManually == true && it.actionBusyId == null }
        assertTrue(closed.sendRecords.first().closedManually)
        val request = captured.first { it.path.startsWith("/api/job-work/sends/send-1/close") }
        assertEquals("POST", request.method)
        assertTrue(request.path.contains("company=demo-company"))
        val body = json.parseToJsonElement(request.body).jsonObject
        assertEquals(2, body["revision"]!!.jsonPrimitive.int)
        assertEquals(true, body["closed"]!!.jsonPrimitive.boolean)
    }

    @Test
    fun deleteSendAndReceiveRemoveRecords() {
        viewModel.load("demo-company")
        val state = waitFor { !it.loading && it.sendRecords.isNotEmpty() }
        viewModel.deleteSend("demo-company", state.sendRecords.first())
        waitFor { it.sendRecords.isEmpty() && it.actionBusyId == null }
        val deleteSend = captured.first { it.method == "DELETE" && it.path.startsWith("/api/job-work/sends/send-1") }
        assertTrue(deleteSend.path.contains("company=demo-company"))
        assertEquals(2, json.parseToJsonElement(deleteSend.body).jsonObject["revision"]!!.jsonPrimitive.int)

        viewModel.selectTab("demo-company", "received")
        val received = waitFor { it.receiveRecords.isNotEmpty() }
        viewModel.deleteReceive("demo-company", received.receiveRecords.first())
        waitFor { it.receiveRecords.isEmpty() && it.actionBusyId == null }
        val deleteReceive = captured.first { it.method == "DELETE" && it.path.startsWith("/api/job-work/receives/receive-1") }
        assertEquals(1, json.parseToJsonElement(deleteReceive.body).jsonObject["revision"]!!.jsonPrimitive.int)
    }

    @Test
    fun showsErrorWhenNoRecordsAndNetworkFails() {
        sendsStatus = 500
        viewModel.load("demo-company")
        val state = waitFor { !it.loading && it.error != null }
        assertTrue(state.sendRecords.isEmpty())
        assertEquals("Something went wrong on our side. Try again in a moment.", state.error)
        assertFalse(state.fromCache)
    }
}
