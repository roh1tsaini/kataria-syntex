package com.katariasyntex.bizapp.threads.core.util

import com.katariasyntex.bizapp.threads.OperationSamples
import com.katariasyntex.bizapp.threads.core.network.JobWorkReceiveRecordDto
import com.katariasyntex.bizapp.threads.core.network.JobWorkSendRecordDto
import com.katariasyntex.bizapp.threads.core.network.TareItemSnapshotDto
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class JobWorkMathTest {
    private val json = Json {
        ignoreUnknownKeys = true
        explicitNulls = false
        coerceInputValues = true
    }

    @Test
    fun roundsAndFormatsWeights() {
        assertEquals(1.235, JobWorkMath.roundKg3(1.2345), 0.0)
        assertEquals(0.0, JobWorkMath.roundKg3(Double.NaN), 0.0)
        assertEquals("10.5", JobWorkMath.formatKgInput(10.5))
        assertEquals("10", JobWorkMath.formatKgInput(10.0))
        assertEquals("", JobWorkMath.formatKgInput(null))
        assertEquals(0.0, JobWorkMath.parseKg(""), 0.0)
        assertEquals(2.5, JobWorkMath.parseKg("2.5"), 0.0)
        assertEquals(Double.NaN, JobWorkMath.parseNumberField("abc")!!, 0.0)
        assertEquals(null, JobWorkMath.parseNumberField("  "))
    }

    @Test
    fun financialYearStartsOnFirstApril() {
        assertEquals("2026-27", JobWorkMath.financialYearKey("2026-04-01"))
        assertEquals("2025-26", JobWorkMath.financialYearKey("2026-03-31"))
        assertEquals("FY 2026-27", JobWorkMath.financialYearLabel("2026-12-25"))
        assertEquals("", JobWorkMath.financialYearKey("bad"))
    }

    @Test
    fun formatsOperationNumbersWithSeparatorRules() {
        assertEquals("DC1-3", JobWorkMath.formatOperationNumber("DC1", 3, ""))
        assertEquals("KS/3/26", JobWorkMath.formatOperationNumber("KS/", 3, "/26"))
        assertEquals("KS-3", JobWorkMath.formatOperationNumber("KS-", 3, ""))
        assertEquals("3", JobWorkMath.formatOperationNumber("", 3, ""))
    }

    @Test
    fun readsSequenceFromServerNextNumber() {
        assertEquals(3, JobWorkMath.sequenceFromNextNumber("DC1-3", "DC1", "", "DC1"))
        assertEquals(3, JobWorkMath.sequenceFromNextNumber("KS/3/26", "KS/", "/26", "DC1"))
        assertEquals(1, JobWorkMath.sequenceFromNextNumber("", "DC1", "", "DC1"))
        assertEquals(1, JobWorkMath.sequenceFromNextNumber("DC1-x", "DC1", "", "DC1"))
    }

    @Test
    fun tareBreakdownUsesConeFormulaAndRowItems() {
        val items = listOf(
            TareItemSnapshotDto(id = "t1", label = "Paper cone", weightKg = 0.05, appliesTo = "cone"),
            TareItemSnapshotDto(id = "t2", label = "Bag", weightKg = 0.2, appliesTo = "row"),
        )
        val formula = JobWorkMath.tareBreakdown(
            cones = "10",
            grossKg = "10.5",
            baseTareKg = "0.1",
            lessKg = null,
            tareItems = items,
        )
        assertEquals("formula", formula.mode)
        assertEquals(0.5, formula.items[0].totalKg, 0.0)
        assertEquals(0.2, formula.items[1].totalKg, 0.0)
        assertEquals(0.1, formula.baseTareKg, 0.0)
        assertEquals(0.8, formula.formulaLessKg, 0.0)
        assertEquals(0.8, formula.lessKg, 0.0)
        assertEquals(9.7, formula.netKg, 0.0)

        val direct = JobWorkMath.tareBreakdown(
            cones = "10",
            grossKg = "10.5",
            baseTareKg = "0.1",
            lessKg = "0.5",
            tareItems = items,
        )
        assertEquals("direct", direct.mode)
        assertEquals(0.5, direct.lessKg, 0.0)
        assertEquals(10.0, direct.netKg, 0.0)
        assertEquals(0.8, direct.formulaLessKg, 0.0)

        val zero = JobWorkMath.tareBreakdown("", "5", "", null, emptyList())
        assertEquals("zero", zero.mode)
        assertEquals(5.0, zero.netKg, 0.0)
    }

    @Test
    fun directAndBoxWeights() {
        val direct = JobWorkMath.directRowWeights("10.5", "0.5")
        assertEquals(10.5, direct.grossKg, 0.0)
        assertEquals(0.5, direct.lessKg, 0.0)
        assertEquals(10.0, direct.netKg, 0.0)

        val items = listOf(TareItemSnapshotDto(id = "t1", label = "Cone", weightKg = 0.05, appliesTo = "cone"))
        val box = JobWorkMath.boxWeights("10", "10.5", "0.1", null, items)
        assertEquals(0.6, box.lessKg, 0.0)
        assertEquals(9.9, box.netKg, 0.0)
        assertEquals(10.0, box.cones, 0.0)
    }

    @Test
    fun sendPendingAndStatus() {
        val send = json.decodeFromString(JobWorkSendRecordDto.serializer(), OperationSamples.SEND)
        assertEquals(5.0, JobWorkMath.jobWorkSendPendingKg(send), 0.0)
        assertEquals("Partial", JobWorkMath.sendStatus(send).label)
        assertEquals("warning", JobWorkMath.sendStatus(send).tone)
        assertEquals("Closed", JobWorkMath.sendStatus(send.copy(closedManually = true)).label)
        assertEquals("Received", JobWorkMath.sendStatus(send.copy(pendingStatus = "completed")).label)
        assertEquals("Pending", JobWorkMath.sendStatus(send.copy(pendingStatus = null)).label)
        assertEquals(0.0, JobWorkMath.jobWorkSendPendingKg(send.copy(receivedGoodKg = 12.0)), 0.0)
        assertTrue(JobWorkMath.jobWorkSendPendingWarning(5.0, closing = true).startsWith("5 kg is still pending. You can still close"))
        assertTrue(JobWorkMath.jobWorkSendPendingWarning(5.0, closing = false).contains("reopen"))
    }

    @Test
    fun blankRowDetection() {
        assertTrue(JobWorkMath.isBlankSendRow("", "", "", null, "", "", "", ""))
        assertFalse(JobWorkMath.isBlankSendRow("B-1", "", "", null, "", "", "", ""))
        assertTrue(JobWorkMath.isBlankReceiveRow("", "", "", null, "", "", "", "", null, false, ""))
        assertFalse(JobWorkMath.isBlankReceiveRow("", "", "", null, "", "", "", "", null, true, ""))
        assertFalse(JobWorkMath.isBlankReceiveRow("", "", "", null, "", "", "", "", "0", false, ""))
    }

    @Test
    fun linkedPendingAndSavedCredit() {
        val send = json.decodeFromString(JobWorkSendRecordDto.serializer(), OperationSamples.SEND)
        val receive = json.decodeFromString(JobWorkReceiveRecordDto.serializer(), OperationSamples.RECEIVE)
        assertEquals(5.0, JobWorkMath.receiveLinkedPendingKg(listOf(send)), 0.0)
        assertEquals(0.0, JobWorkMath.receiveSavedCreditKg(null, listOf(send)), 0.0)
        assertEquals(5.0, JobWorkMath.receiveSavedCreditKg(receive, listOf(send)), 0.0)
        assertEquals(0.0, JobWorkMath.receiveSavedCreditKg(receive, listOf(send.copy(id = "other"))), 0.0)
    }
}
