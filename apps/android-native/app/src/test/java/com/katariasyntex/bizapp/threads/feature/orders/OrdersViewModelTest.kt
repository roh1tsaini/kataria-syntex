package com.katariasyntex.bizapp.threads.feature.orders

import com.katariasyntex.bizapp.threads.FakeCacheDao
import com.katariasyntex.bizapp.threads.FakeDeviceInfo
import com.katariasyntex.bizapp.threads.MainDispatcherRule
import com.katariasyntex.bizapp.threads.Samples
import com.katariasyntex.bizapp.threads.core.data.MastersRepository
import com.katariasyntex.bizapp.threads.core.data.OrdersRepository
import com.katariasyntex.bizapp.threads.core.network.ApiClient
import com.katariasyntex.bizapp.threads.core.network.SessionState
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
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
import java.util.concurrent.atomic.AtomicInteger

class OrdersViewModelTest {
    @get:Rule
    val mainDispatcherRule = MainDispatcherRule()

    private lateinit var server: MockWebServer
    private lateinit var dao: FakeCacheDao
    private lateinit var viewModel: OrdersViewModel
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
        val client = ApiClient(sessionState, FakeDeviceInfo(), json)
        val api = client.buildApi(server.url("/").toString())
        dao = FakeCacheDao()
        val ordersRepository = OrdersRepository(client, api, dao, json)
        val mastersRepository = MastersRepository(client, api, dao, json)
        viewModel = OrdersViewModel(ordersRepository, mastersRepository)
    }

    @After
    fun tearDown() {
        server.shutdown()
    }

    private fun useDispatcher(
        ordersStatus: Int = 200,
        ordersBodies: List<String> = listOf(Samples.ORDER_PAGE),
    ) {
        val ordersIndex = AtomicInteger(0)
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val path = request.path.orEmpty()
                return when {
                    path.startsWith("/api/parties") ->
                        MockResponse().setResponseCode(200).setBody(Samples.PARTIES)
                    path.startsWith("/api/qualities") ->
                        MockResponse().setResponseCode(200).setBody(Samples.QUALITIES)
                    path.startsWith("/api/orders") -> {
                        val index = ordersIndex.getAndIncrement().coerceAtMost(ordersBodies.lastIndex)
                        MockResponse().setResponseCode(ordersStatus).setBody(ordersBodies[index])
                    }
                    else -> MockResponse().setResponseCode(404).setBody("""{"error":"not_found"}""")
                }
            }
        }
    }

    @Test
    fun loadsOrdersAndCachesDefaultPage() = runBlocking {
        useDispatcher(ordersBodies = listOf(Samples.ORDER_PAGE))
        viewModel.load("demo-company")
        val state = withTimeout(5000) {
            viewModel.state.first { !it.loading && it.orders.isNotEmpty() }
        }
        assertEquals(1, state.orders.size)
        assertEquals(1, state.summary.totalMatching)
        assertEquals("Shah Textiles", state.orders.first().partyName)
        assertNull(state.error)
        assertNotNull(dao.orders("demo-company"))
    }

    @Test
    fun loadMoreAppendsNextPageWithCursor() = runBlocking {
        useDispatcher(ordersBodies = listOf(Samples.ORDER_PAGE_WITH_CURSOR, Samples.ORDER_PAGE_SECOND))
        viewModel.load("demo-company")
        val first = withTimeout(5000) {
            viewModel.state.first { !it.loading && it.orders.isNotEmpty() && it.nextCursor != null }
        }
        assertNotNull(first.nextCursor)
        withTimeout(5000) {
            while (server.requestCount < 3) delay(50)
        }
        viewModel.loadMore("demo-company")
        withTimeout(5000) {
            while (server.requestCount < 4) delay(50)
        }
        val second = withTimeout(5000) {
            viewModel.state.first { it.orders.size == 2 && !it.loadingMore }
        }
        assertEquals(2, second.orders.size)
        val paths = (0 until server.requestCount).map { server.takeRequest().path.orEmpty() }
        assertTrue(
            paths.any {
                it.contains("/api/orders?") && it.contains("beforeDate=2026-12-14") &&
                    it.contains("beforeId=order-1") && it.contains("edge=next")
            },
        )
    }

    @Test
    fun filterAndSortSendQueryParams() = runBlocking {
        useDispatcher(ordersBodies = listOf(Samples.ORDER_PAGE))
        viewModel.load("demo-company")
        withTimeout(5000) { viewModel.state.first { !it.loading && it.orders.isNotEmpty() } }
        withTimeout(5000) {
            while (server.requestCount < 3) delay(50)
        }
        viewModel.applyFilter(
            companyId = "demo-company",
            status = "open",
            partyId = "demo-owner",
            denier = "demo-quality-1",
            sort = SortOption("party", "asc", "Party: A to Z"),
        )
        withTimeout(5000) {
            while (server.requestCount < 4) delay(50)
        }
        val paths = (0 until server.requestCount).map { server.takeRequest().path.orEmpty() }
        assertTrue(
            paths.any {
                it.contains("status=open") && it.contains("party=demo-owner") &&
                    it.contains("denier=demo-quality-1") && it.contains("sort=party") && it.contains("direction=asc")
            },
        )
    }

    @Test
    fun showsErrorWhenNoOrdersAndNetworkFails() = runBlocking {
        useDispatcher(
            ordersStatus = 500,
            ordersBodies = listOf("""{"error":"internal_server_error"}"""),
        )
        viewModel.load("demo-company")
        val state = withTimeout(5000) {
            viewModel.state.first { !it.loading && it.error != null }
        }
        assertTrue(state.orders.isEmpty())
        assertEquals("Something went wrong on our side. Try again in a moment.", state.error)
    }
}
