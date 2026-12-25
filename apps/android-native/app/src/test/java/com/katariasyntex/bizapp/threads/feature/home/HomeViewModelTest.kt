package com.katariasyntex.bizapp.threads.feature.home

import com.katariasyntex.bizapp.threads.FakeCacheDao
import com.katariasyntex.bizapp.threads.FakeDeviceInfo
import com.katariasyntex.bizapp.threads.MainDispatcherRule
import com.katariasyntex.bizapp.threads.Samples
import com.katariasyntex.bizapp.threads.core.data.OrderDetailCacheEntity
import com.katariasyntex.bizapp.threads.core.data.OrdersRepository
import com.katariasyntex.bizapp.threads.core.data.OverviewCacheEntity
import com.katariasyntex.bizapp.threads.core.data.OverviewRepository
import com.katariasyntex.bizapp.threads.core.network.ApiClient
import com.katariasyntex.bizapp.threads.core.network.SessionState
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test

class HomeViewModelTest {
    @get:Rule
    val mainDispatcherRule = MainDispatcherRule()

    private lateinit var server: MockWebServer
    private lateinit var dao: FakeCacheDao
    private lateinit var viewModel: HomeViewModel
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
        val overviewRepository = OverviewRepository(client, api, dao, json)
        val ordersRepository = OrdersRepository(client, api, dao, json)
        viewModel = HomeViewModel(overviewRepository, ordersRepository)
    }

    @After
    fun tearDown() {
        server.shutdown()
    }

    @Test
    fun loadsOverviewFromNetworkAndCaches() = runBlocking {
        server.enqueue(MockResponse().setResponseCode(200).setBody(Samples.OVERVIEW))
        viewModel.load("demo-company")
        val state = withTimeout(5000) {
            viewModel.state.first { !it.loading && it.overview != null }
        }
        assertEquals(1, state.overview?.summary?.ordersCount)
        assertEquals(1, state.overview?.jobWork?.records?.size)
        assertEquals(1, state.overview?.challans?.records?.size)
        assertNull(state.error)
        assertNotNull(dao.overview("demo-company"))
    }

    @Test
    fun fallsBackToCachedOverviewWhenOffline() = runBlocking {
        dao.putOverview(OverviewCacheEntity("demo-company", Samples.OVERVIEW, 1L))
        server.enqueue(MockResponse().setResponseCode(500).setBody("""{"error":"internal_server_error"}"""))
        viewModel.load("demo-company")
        val state = withTimeout(5000) {
            viewModel.state.first { !it.loading && !it.refreshing && it.overview != null && it.fromCache }
        }
        assertNotNull(state.overview)
        assertNull(state.error)
    }

    @Test
    fun showsErrorWhenNoCacheAndNetworkFails() = runBlocking {
        server.enqueue(MockResponse().setResponseCode(500).setBody("""{"error":"internal_server_error"}"""))
        viewModel.load("demo-company")
        val state = withTimeout(5000) {
            viewModel.state.first { !it.loading && it.error != null }
        }
        assertNull(state.overview)
        assertEquals("Something went wrong on our side. Try again in a moment.", state.error)
    }

    @Test
    fun statusChangeRefreshesOverview() = runBlocking {
        server.enqueue(MockResponse().setResponseCode(200).setBody(Samples.OVERVIEW))
        viewModel.load("demo-company")
        val loaded = withTimeout(5000) {
            viewModel.state.first { !it.loading && it.overview != null }
        }
        val order = loaded.overview!!.orders!!.items.first()
        server.enqueue(MockResponse().setResponseCode(200).setBody("""{"order":${Samples.ORDER}}"""))
        server.enqueue(MockResponse().setResponseCode(200).setBody(Samples.OVERVIEW))
        viewModel.openStatusSheet(order)
        viewModel.submitStatus("demo-company", "in_progress", null, null)
        withTimeout(5000) {
            while (server.requestCount < 3) delay(50)
        }
        val after = withTimeout(5000) {
            viewModel.state.first { it.statusOrder == null && !it.statusSaving && !it.refreshing }
        }
        assertNull(after.statusError)
        assertTrue(server.requestCount >= 3)
    }

    @Test
    fun searchSendsQueryToServer() = runBlocking {
        server.enqueue(MockResponse().setResponseCode(200).setBody(Samples.OVERVIEW))
        viewModel.load("demo-company")
        withTimeout(5000) { viewModel.state.first { !it.loading && it.overview != null } }
        server.enqueue(MockResponse().setResponseCode(200).setBody(Samples.OVERVIEW))
        viewModel.onSearchChange("demo-company", "shah")
        withTimeout(5000) {
            while (server.requestCount < 2) delay(50)
        }
        val paths = (0 until server.requestCount).map { server.takeRequest().path.orEmpty() }
        assertTrue(paths.any { it.contains("q=shah") })
    }
}
