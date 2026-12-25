package com.katariasyntex.bizapp.threads.feature.jobwork

import com.katariasyntex.bizapp.threads.FakeCacheDao
import com.katariasyntex.bizapp.threads.FakeDeviceInfo
import com.katariasyntex.bizapp.threads.MainDispatcherRule
import com.katariasyntex.bizapp.threads.OperationSamples
import com.katariasyntex.bizapp.threads.core.data.SeriesRepository
import com.katariasyntex.bizapp.threads.core.network.ApiClient
import com.katariasyntex.bizapp.threads.core.network.SessionState
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.boolean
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

class JobWorkSeriesViewModelTest {
    @get:Rule
    val mainDispatcherRule = MainDispatcherRule()

    private lateinit var server: MockWebServer
    private lateinit var dao: FakeCacheDao
    private lateinit var viewModel: JobWorkSeriesViewModel
    private val json = Json {
        ignoreUnknownKeys = true
        explicitNulls = false
        coerceInputValues = true
    }
    private val captured = Collections.synchronizedList(mutableListOf<CapturedRequest>())
    private var getStatus = 200

    data class CapturedRequest(val method: String, val path: String, val body: String)

    @Before
    fun setUp() {
        server = MockWebServer()
        server.start()
        val sessionState = SessionState()
        val client = ApiClient(sessionState, FakeDeviceInfo(), json)
        val api = client.buildApi(server.url("/").toString())
        dao = FakeCacheDao()
        val seriesRepository = SeriesRepository(client, api, dao, json)
        viewModel = JobWorkSeriesViewModel(seriesRepository)
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val path = request.path.orEmpty()
                val method = request.method.orEmpty()
                captured.add(CapturedRequest(method, path, request.body.readUtf8()))
                return when {
                    path.startsWith("/api/challans/series-settings") && method == "GET" ->
                        if (getStatus != 200) {
                            MockResponse().setResponseCode(getStatus).setBody("""{"error":"internal_server_error"}""")
                        } else {
                            MockResponse().setResponseCode(200).setBody(OperationSamples.SERIES)
                        }
                    path.startsWith("/api/challans/series-settings") && method == "PUT" ->
                        MockResponse().setResponseCode(200).setBody(OperationSamples.SERIES_SAVED)
                    else -> MockResponse().setResponseCode(404).setBody("""{"error":"not_found"}""")
                }
            }
        }
    }

    @After
    fun tearDown() {
        server.shutdown()
    }

    private fun waitFor(predicate: (JobWorkSeriesUiState) -> Boolean): JobWorkSeriesUiState = runBlocking {
        withTimeout(5000) { viewModel.state.first(predicate) }
    }

    @Test
    fun loadAddsJobWorkSeriesRowsAndCaches() {
        viewModel.load("demo-company")
        val state = waitFor { !it.loading && it.rows.isNotEmpty() }
        assertEquals(listOf("DC1", "CH1", "JW1", "JWR"), state.rows.map { it.series })
        val jw1 = state.rows.first { it.series == "JW1" }
        assertEquals("Job Work Challan", SeriesRules.displayLabel(jw1))
        assertEquals("JW1", jw1.prefix)
        assertEquals("JW1-1", jw1.nextNumber)
        assertEquals("DC1", state.selectedCode)
        assertEquals("DC1-3", state.previewFor(state.rows.first()))
        assertNotNull(runBlocking { dao.seriesSettings("demo-company") })
        assertTrue(captured.any { it.path.contains("/api/challans/series-settings?company=demo-company") })
    }

    @Test
    fun editPrefixSuffixAndResetUpdatesPreviewAndDirty() {
        viewModel.load("demo-company")
        val loaded = waitFor { !it.loading && it.rows.isNotEmpty() }
        assertFalse(loaded.isDirty())
        val row = loaded.rows.first { it.series == "DC1" }
        viewModel.setPrefix("DC1", "KS/")
        viewModel.setSuffix("DC1", "/26")
        viewModel.setReset("DC1", true)
        val edited = viewModel.state.value
        assertTrue(edited.isDirty())
        assertEquals(1, edited.changedRows().size)
        assertEquals("KS/3/26", edited.previewFor(row))
        assertEquals("Resets on 1 April", if (edited.resetValue(row)) "Resets on 1 April" else "Continuous")
        viewModel.setPrefix("DC1", "DC1")
        viewModel.setSuffix("DC1", "")
        viewModel.setReset("DC1", false)
        assertFalse(viewModel.state.value.isDirty())
    }

    @Test
    fun addCustomSeriesValidationAndSelection() {
        viewModel.load("demo-company")
        waitFor { !it.loading && it.rows.isNotEmpty() }
        viewModel.beginAdd()
        viewModel.updateAddDraft { it.copy(code = "bad code", label = "Export") }
        viewModel.addSeries()
        assertEquals(SeriesRules.CODE_SHAPE_ERROR, viewModel.state.value.addError)

        viewModel.updateAddDraft { it.copy(code = "DC1") }
        viewModel.addSeries()
        assertEquals(SeriesRules.CODE_RESERVED_ERROR, viewModel.state.value.addError)

        viewModel.updateAddDraft { it.copy(code = "EXP", label = "  ") }
        viewModel.addSeries()
        assertEquals(SeriesRules.LABEL_REQUIRED_ERROR, viewModel.state.value.addError)

        viewModel.updateAddDraft { it.copy(code = "exp", label = "Export challan", prefix = " EXP ", suffix = " /26 ") }
        viewModel.addSeries()
        val added = viewModel.state.value
        assertNull(added.addError)
        assertFalse(added.adding)
        assertEquals("EXP", added.selectedCode)
        assertEquals(1, added.pendingSeries.size)
        val draft = added.pendingSeries.first()
        assertEquals("EXP", draft.code)
        assertEquals("Export challan", draft.label)
        assertEquals("EXP", draft.prefix)
        assertEquals("/26", draft.suffix)
        assertEquals("custom", draft.challanType)
        assertEquals("EXP-1/26", added.previewFor(draft))

        viewModel.beginAdd()
        viewModel.updateAddDraft { it.copy(code = "EXP", label = "Duplicate") }
        viewModel.addSeries()
        assertEquals(SeriesRules.CODE_DUPLICATE_ERROR, viewModel.state.value.addError)

        viewModel.cancelAdd()
        viewModel.removePending("EXP")
        assertEquals("DC1", viewModel.state.value.selectedCode)
        assertTrue(viewModel.state.value.pendingSeries.isEmpty())
    }

    @Test
    fun saveSendsOnlyChangedRowsAndPendingSeries() {
        viewModel.load("demo-company")
        waitFor { !it.loading && it.rows.isNotEmpty() }
        viewModel.setReset("DC1", true)
        viewModel.setTerms("DC1", "Terms text")
        viewModel.setPrefix("DC1", "KS/")
        viewModel.setSuffix("DC1", "/26")
        viewModel.beginAdd()
        viewModel.updateAddDraft {
            it.copy(code = "EXP", label = "Export challan", prefix = "EXP", suffix = "", terms = "")
        }
        viewModel.addSeries()
        viewModel.save("demo-company")
        val saved = waitFor { it.savedNotice != null && !it.saving }
        assertEquals(SeriesRules.SAVED_NOTICE, saved.savedNotice)
        assertFalse(saved.isDirty())
        assertTrue(saved.pendingSeries.isEmpty())
        assertTrue(saved.resetOverrides.isEmpty())
        assertTrue(saved.rows.any { it.series == "EXP" && it.isCustom })
        assertEquals("KS/3/26", saved.rows.first { it.series == "DC1" }.nextNumber)

        val put = captured.first { it.method == "PUT" && it.path == "/api/challans/series-settings" }
        val body = json.parseToJsonElement(put.body).jsonObject
        assertEquals("demo-company", body["companyId"]!!.jsonPrimitive.content)
        val settings = body["settings"]!!.jsonArray
        assertEquals(2, settings.size)
        val first = settings[0].jsonObject
        assertEquals("DC1", first["series"]!!.jsonPrimitive.content)
        assertEquals(true, first["resetOnFinancialYear"]!!.jsonPrimitive.boolean)
        assertEquals("", first["label"]!!.jsonPrimitive.content)
        assertFalse(first.containsKey("challanType"))
        assertEquals("Terms text", first["terms"]!!.jsonPrimitive.content)
        assertEquals("KS/", first["prefix"]!!.jsonPrimitive.content)
        assertEquals("/26", first["suffix"]!!.jsonPrimitive.content)
        val second = settings[1].jsonObject
        assertEquals("EXP", second["series"]!!.jsonPrimitive.content)
        assertEquals("Export challan", second["label"]!!.jsonPrimitive.content)
        assertEquals("custom", second["challanType"]!!.jsonPrimitive.content)
        assertEquals("EXP", second["prefix"]!!.jsonPrimitive.content)
        assertEquals("", second["suffix"]!!.jsonPrimitive.content)
    }

    @Test
    fun unchangedPrefixIsOmittedFromPayload() {
        viewModel.load("demo-company")
        waitFor { !it.loading && it.rows.isNotEmpty() }
        viewModel.setTerms("DC1", "Only terms")
        viewModel.save("demo-company")
        waitFor { it.savedNotice == SeriesRules.SAVED_NOTICE }
        val put = captured.first { it.method == "PUT" && it.path == "/api/challans/series-settings" }
        val settings = json.parseToJsonElement(put.body).jsonObject["settings"]!!.jsonArray
        assertEquals(1, settings.size)
        val first = settings[0].jsonObject
        assertEquals("DC1", first["series"]!!.jsonPrimitive.content)
        assertFalse(first.containsKey("prefix"))
        assertEquals("", first["suffix"]!!.jsonPrimitive.content)
        assertEquals("Only terms", first["terms"]!!.jsonPrimitive.content)
    }

    @Test
    fun saveWithNoChangesDoesNothing() {
        viewModel.load("demo-company")
        waitFor { !it.loading && it.rows.isNotEmpty() }
        viewModel.save("demo-company")
        val state = viewModel.state.value
        assertNull(state.savedNotice)
        assertFalse(state.saving)
        assertTrue(captured.none { it.method == "PUT" })
    }

    @Test
    fun loadErrorShowsConnectionMessage() {
        getStatus = 500
        viewModel.load("demo-company")
        val state = waitFor { !it.loading && it.error != null }
        assertEquals(SeriesRules.LOAD_ERROR, state.error)
        assertTrue(state.rows.isEmpty())
    }

    @Test
    fun nullCompanyShowsNoCompanyState() {
        viewModel.load(null)
        val state = waitFor { !it.loading }
        assertTrue(state.rows.isEmpty())
        assertNull(state.error)
    }
}
