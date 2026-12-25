package com.katariasyntex.bizapp.threads.core.util

import com.katariasyntex.bizapp.threads.Samples
import com.katariasyntex.bizapp.threads.core.network.OrderRecordDto
import com.katariasyntex.bizapp.threads.feature.auth.canonicalLoginCode
import com.katariasyntex.bizapp.threads.feature.auth.extractRequestId
import kotlinx.serialization.json.Json
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.util.TimeZone

class FormatsTest {
    private lateinit var originalZone: TimeZone
    private val json = Json { ignoreUnknownKeys = true; explicitNulls = false; coerceInputValues = true }

    @Before
    fun setUp() {
        originalZone = TimeZone.getDefault()
        TimeZone.setDefault(TimeZone.getTimeZone("UTC"))
    }

    @After
    fun tearDown() {
        TimeZone.setDefault(originalZone)
    }

    @Test
    fun formatsDaysAndTimestamps() {
        assertEquals("14/12/2026", Formats.fmtDay("2026-12-14"))
        assertEquals("25/12/2026, 3:35 pm", Formats.fmtDateTime("2026-12-25T15:35:56.225Z"))
    }

    @Test
    fun formatsKgAndInts() {
        assertEquals("1,234.5", Formats.fmtKg(1234.5))
        assertEquals("1,23,456.789", Formats.fmtKg(123456.789))
        assertEquals("1,23,456", Formats.fmtInt(123456))
    }

    @Test
    fun orderLineSummaryAndPending() {
        val order = json.decodeFromString(OrderRecordDto.serializer(), Samples.ORDER)
        assertEquals("150/48\u00A0· Maroon\u00A0· Target about 100\u00A0kg", Formats.orderLineSummary(order))
        assertEquals(100.0, Formats.orderPendingKg(order), 0.001)
        assertEquals("ORD-2", Formats.formatOrderNumber(order.number))
    }

    @Test
    fun statusChoicesMatchServerRules() {
        val open = json.decodeFromString(OrderRecordDto.serializer(), Samples.ORDER)
        val openChoices = statusChoices(open)
        assertEquals(listOf("in_progress", "completed", "all"), openChoices.map { it.key })
        assertEquals("Cancel order", openChoices.last().label)
        val completed = open.copy(status = "completed", lines = open.lines.map { it.copy(status = "completed") })
        val completedChoices = statusChoices(completed)
        assertEquals(listOf("open"), completedChoices.map { it.key })
        assertEquals("Reopen order", completedChoices.first().label)
        assertTrue(appliesDirectly(openChoices.first()))
        assertFalse(appliesDirectly(openChoices[1]))
        assertEquals("Complete ORD-2?", confirmationTitle(open, openChoices[1]))
        assertEquals("Cancel ORD-2?", confirmationTitle(open, openChoices[2]))
    }

    @Test
    fun loginCodeHelpers() {
        assertEquals("ABCD-EFGH-IJKL-MNOP", canonicalLoginCode("abcd efgh ijkl mnop"))
        assertEquals(
            "22222222-2222-4222-8222-222222222222",
            extractRequestId("https://example.test/login/scan/22222222-2222-4222-8222-222222222222"),
        )
        assertEquals(
            "22222222-2222-4222-8222-222222222222",
            extractRequestId("22222222-2222-4222-8222-222222222222"),
        )
        assertNull(extractRequestId("ABCD-EFGH-IJKL-MNOP"))
    }

    @Test
    fun weightPrecision() {
        assertTrue(Formats.isTooPreciseWeight("1.2345"))
        assertFalse(Formats.isTooPreciseWeight("1.234"))
        assertEquals("1.5", Formats.formatKgInput(1.5))
        assertEquals("", Formats.formatKgInput(null))
        assertEquals(1.234, Formats.parseKg("1.234"), 0.0001)
    }
}
