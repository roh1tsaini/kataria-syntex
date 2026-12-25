package com.katariasyntex.bizapp.threads.core.print

import com.katariasyntex.bizapp.threads.core.network.ChallanRecordDto
import com.katariasyntex.bizapp.threads.core.network.ChallanRowDto
import com.katariasyntex.bizapp.threads.core.network.JobWorkSendRecordDto
import com.katariasyntex.bizapp.threads.core.network.JobWorkSendRowDto
import com.katariasyntex.bizapp.threads.core.network.MasterRecordDto
import com.katariasyntex.bizapp.threads.core.network.PartyLocationDto
import com.katariasyntex.bizapp.threads.core.network.TareItemSnapshotDto
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ChallanPrintViewTest {
    private val company = MasterRecordDto(
        id = "demo-company",
        kind = "company",
        name = "Kataria Syntex",
        address = "Plot 4, Sachin GIDC, Surat",
        phones = listOf("+919876543210"),
        gstin = "24ABCDE1234F1Z5",
        pan = "ABCDE1234F",
    )

    private val party = MasterRecordDto(
        id = "demo-owner",
        kind = "party",
        name = "Shah Textiles",
        address = "Shah Textiles, Surat",
        mobile = "+919876543220",
        gstin = "24ABCDE1234F1Z5",
        locations = listOf(PartyLocationDto(id = "loc-1", address = "Plot 12, GIDC")),
    )

    private val color = MasterRecordDto(id = "demo-color", kind = "color", name = "Maroon")

    private val record = ChallanRecordDto(
        id = "challan-1",
        companyId = "demo-company",
        challanType = "delivery",
        seriesCode = "DC1",
        date = "2026-12-25",
        partyId = "demo-owner",
        partyName = "Shah Textiles",
        orderId = "order-1",
        orderNo = "ORD-2",
        deliveryLocationId = "loc-1",
        deliveryLocationLabel = "Plot 12, GIDC",
        tareItems = listOf(TareItemSnapshotDto("tare-1", "Paper cone", 0.05, "cone")),
        remarks = "Deliver by evening.",
        rows = listOf(
            ChallanRowDto(
                key = "row-1",
                boxNo = "BOX-1",
                lotNo = "L-1",
                denier = "150/48",
                colorId = "demo-color",
                colorLabel = "Maroon",
                bags = "2",
                cones = "10",
                grossKg = "10.5",
                baseTareKg = "0.1",
                lessKg = null,
            ),
        ),
        revision = 2,
        challanNo = "DC1-2",
        financialYear = "FY 2026-27",
        totalRows = 1,
        totalBags = 2,
        totalCones = 10,
        totalGrossKg = 10.5,
        totalLessKg = 0.5,
        totalNetKg = 10.0,
    )

    @Test
    fun challanTitleUsesTypeAndCustomHeading() {
        assertEquals("Delivery Challan", ChallanPrintView.challanTitle(record))
        assertEquals("Sample dispatch", ChallanPrintView.challanTitle(record.copy(challanType = "custom", customHeading = "Sample dispatch")))
        assertEquals("Challan", ChallanPrintView.challanTitle(record.copy(challanType = "custom", customHeading = "  ")))
    }

    @Test
    fun deliveryChallanViewMapsMastersRowsAndCopies() {
        val view = ChallanPrintView.deliveryChallanView(
            record = record,
            sources = ChallanPrintSources(
                company = company,
                companyName = "Fallback",
                party = party,
                colors = ChallanPrintView.colorMap(listOf(color)),
                seriesTerms = "Goods once sold are not returnable.",
            ),
            triplicate = true,
        )
        assertEquals("Delivery Challan", view.title)
        assertEquals("DC1-2", view.number)
        assertEquals("Kataria Syntex", view.firm.name)
        assertEquals("+919876543210", view.firm.mobile)
        assertEquals("Goods once sold are not returnable.", view.firm.terms)
        assertEquals("Shah Textiles", view.party.name)
        assertEquals("Plot 12, GIDC", view.deliveryAt?.address)
        assertEquals("ORD-2", view.orderNo)
        assertEquals(3, view.copies.size)
        val row = view.rows.first()
        assertEquals("1", row.boxNo)
        assertEquals(2, row.bags)
        assertEquals(10, row.cheese)
        assertEquals(10.5, row.grossKg, 0.0)
        assertEquals(0.6, row.lessKg, 0.0)
        assertEquals(9.9, row.netKg, 0.0)
        assertEquals("Maroon", row.color)
    }

    @Test
    fun deliveryChallanViewFallsBackToSavedPartyAndLabel() {
        val view = ChallanPrintView.deliveryChallanView(
            record = record.copy(partyId = "missing-party", deliveryLocationId = "missing-location"),
            sources = ChallanPrintSources(
                company = null,
                companyName = "Kataria Syntex",
                party = null,
                colors = emptyMap(),
            ),
        )
        assertEquals("Kataria Syntex", view.firm.name)
        assertEquals("Shah Textiles", view.party.name)
        assertEquals("Plot 12, GIDC", view.deliveryAt?.address)
        assertEquals(2, view.copies.size)
        assertEquals("Maroon", view.rows.first().color)
    }

    @Test
    fun deliveryChallanViewHasNoDeliveryAtWithoutLocation() {
        val view = ChallanPrintView.deliveryChallanView(
            record = record.copy(deliveryLocationId = null, deliveryLocationLabel = ""),
            sources = ChallanPrintSources(company, "Kataria Syntex", party, emptyMap()),
        )
        assertNull(view.deliveryAt)
    }

    @Test
    fun jobWorkSendViewMapsJobWorkerAndOrder() {
        val send = JobWorkSendRecordDto(
            id = "send-1",
            companyId = "demo-company",
            date = "2026-12-20",
            jobWorkerId = "demo-worker",
            jobWorkerName = "Surat Dye Works",
            orderId = "order-1",
            orderNo = "ORD-2",
            deliveryLocationId = "loc-2",
            deliveryLocationLabel = "Plot 8, Sachin GIDC",
            remarks = "First lot.",
            rows = listOf(
                JobWorkSendRowDto(
                    key = "row-1",
                    boxNo = "B-1",
                    lotNo = "L-1",
                    denier = "150/48",
                    colorId = "demo-color",
                    colorLabel = "Maroon",
                    bags = "2",
                    cones = "10",
                    grossKg = "10.5",
                    lessKg = "0.5",
                ),
            ),
            revision = 2,
            sendNo = "JW1-1",
            financialYear = "FY 2026-27",
        )
        val jobWorker = MasterRecordDto(
            id = "demo-worker",
            kind = "party",
            name = "Surat Dye Works",
            address = "Surat Dye Works, Surat",
            locations = listOf(PartyLocationDto(id = "loc-2", address = "Plot 8, Sachin GIDC")),
        )
        val view = ChallanPrintView.jobWorkSendView(
            record = send,
            sources = JobWorkSendPrintSources(
                company = company,
                companyName = "Kataria Syntex",
                jobWorker = jobWorker,
                colors = ChallanPrintView.colorMap(listOf(color)),
                seriesTerms = "Job work terms",
            ),
        )
        assertEquals("Job Work Challan", view.title)
        assertEquals("JW1-1", view.number)
        assertEquals("Surat Dye Works", view.party.name)
        assertEquals("Plot 8, Sachin GIDC", view.deliveryAt?.address)
        assertEquals("ORD-2", view.orderNo)
        assertEquals("Job work terms", view.firm.terms)
        assertEquals(2, view.copies.size)
        assertEquals(10.0, view.rows.first().netKg, 0.0)
    }

    @Test
    fun savedPartyMasterIncludesLocationWhenPresent() {
        val saved = ChallanPrintView.savedPartyMaster("party-1", "Shah Textiles", "loc-1", "Plot 12, GIDC")
        assertEquals("party", saved.kind)
        assertEquals(1, saved.locations.size)
        assertEquals("Plot 12, GIDC", saved.locations.first().address)
        val plain = ChallanPrintView.savedPartyMaster("party-1", "Shah Textiles")
        assertTrue(plain.locations.isEmpty())
    }

    @Test
    fun shadeTextFallsBackToSavedLabelOrColorName() {
        val colors = ChallanPrintView.colorMap(listOf(color))
        assertEquals("Maroon", ChallanPrintView.shadeText("demo-color", "", colors))
        assertEquals("Custom label", ChallanPrintView.shadeText("demo-color", "Custom label", colors))
        assertEquals("Saved", ChallanPrintView.shadeText("missing", "Saved", colors))
    }
}
