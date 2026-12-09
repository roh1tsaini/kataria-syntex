package com.katariasyntex.bizapp.native

import com.katariasyntex.bizapp.native.data.DemoRepo
import com.katariasyntex.bizapp.native.data.fmtDay
import com.katariasyntex.bizapp.native.data.fmtInt
import com.katariasyntex.bizapp.native.data.fmtKg
import com.katariasyntex.bizapp.native.data.fmtMonth
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate

class DemoDataTest {
    @Test
    fun formatsMatchWeb() {
        assertEquals("05 Dec 2026", fmtDay(LocalDate.of(2026, 12, 5)))
        assertEquals("05 Dec 2026", fmtDay("2026-12-05"))
        assertEquals("Dec 2026", fmtMonth("2026-12"))
        assertEquals("1,00,000", fmtInt(100000))
        assertEquals("1,250.5", fmtKg(1250.5))
        assertEquals("1,250", fmtKg(1250.0))
    }

    @Test
    fun everyRegisterHasAtLeast100Rows() {
        val repo = DemoRepo()
        for (key in listOf("orders", "raw", "jobwork", "arrivals", "packing", "challans", "recipes", "colourprogram", "pvc")) {
            assertTrue("$key has ${repo.records(key).size} rows", repo.records(key).size >= 100)
        }
    }
}
