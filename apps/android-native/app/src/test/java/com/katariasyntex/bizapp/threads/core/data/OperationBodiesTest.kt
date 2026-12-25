package com.katariasyntex.bizapp.threads.core.data

import com.katariasyntex.bizapp.threads.core.network.OperationCursorDto
import com.katariasyntex.bizapp.threads.core.network.TareItemSnapshotDto
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class OperationBodiesTest {
    @Test
    fun orderCreateBodySendsExplicitNullsAndNoLineIds() {
        val body = OperationBodies.orderCreateBody(
            "demo-company",
            OrderInput(
                date = "2026-12-25",
                dueDate = null,
                partyId = "demo-owner",
                deliveryLocationId = null,
                notes = "  ",
                lines = listOf(
                    OrderLineInput(
                        id = "line-1",
                        denier = " 150/48 ",
                        colorId = "demo-color",
                        jobWorkerId = null,
                        targetKg = 100.0,
                        targetCones = null,
                        notes = "",
                    ),
                ),
            ),
        )
        assertEquals("demo-company", body["companyId"]!!.jsonPrimitive.content)
        assertEquals("2026-12-25", body["date"]!!.jsonPrimitive.content)
        assertEquals(JsonNull, body["dueDate"])
        assertEquals(JsonNull, body["deliveryLocationId"])
        assertEquals(JsonNull, body["notes"])
        val line = body["lines"]!!.jsonArray.first().jsonObject
        assertTrue(!line.containsKey("id"))
        assertEquals("150/48", line["denier"]!!.jsonPrimitive.content)
        assertEquals("demo-color", line["colorId"]!!.jsonPrimitive.content)
        assertEquals(JsonNull, line["jobWorkerId"])
        assertEquals(100.0, line["targetKg"]!!.jsonPrimitive.content.toDouble(), 0.0)
        assertEquals(JsonNull, line["targetCones"])
        assertEquals(JsonNull, line["notes"])
    }

    @Test
    fun orderUpdateBodyIncludesLineIdsAndRevision() {
        val body = OperationBodies.orderUpdateBody(
            OrderInput(
                date = "2026-12-25",
                dueDate = "2026-12-30",
                partyId = "demo-owner",
                deliveryLocationId = "loc-1",
                notes = "Rush",
                lines = listOf(
                    OrderLineInput(
                        id = "line-1",
                        denier = "150/48",
                        colorId = null,
                        jobWorkerId = "demo-worker",
                        targetKg = null,
                        targetCones = 12,
                        notes = "Blue",
                    ),
                ),
            ),
            revision = 3,
        )
        assertEquals(3, body["revision"]!!.jsonPrimitive.int)
        assertEquals("2026-12-30", body["dueDate"]!!.jsonPrimitive.content)
        assertEquals("loc-1", body["deliveryLocationId"]!!.jsonPrimitive.content)
        assertEquals("Rush", body["notes"]!!.jsonPrimitive.content)
        val line = body["lines"]!!.jsonArray.first().jsonObject
        assertEquals("line-1", line["id"]!!.jsonPrimitive.content)
        assertEquals(JsonNull, line["colorId"])
        assertEquals("demo-worker", line["jobWorkerId"]!!.jsonPrimitive.content)
        assertEquals(JsonNull, line["targetKg"])
        assertEquals(12, line["targetCones"]!!.jsonPrimitive.int)
        assertEquals("Blue", line["notes"]!!.jsonPrimitive.content)
    }

    @Test
    fun sendSaveBodyWrapsFieldsAndRevision() {
        val body = OperationBodies.jobWorkSendSaveBody(
            fields = JobWorkSendFieldsInput(
                companyId = "demo-company",
                date = "2026-12-25",
                dueDate = null,
                jobWorkerId = "demo-worker",
                jobWorkerName = "Surat Dye Works",
                orderId = null,
                orderNo = "",
                deliveryLocationId = null,
                deliveryLocationLabel = "",
                remarks = "First",
                closedManually = false,
                rows = listOf(
                    SendRowInput(
                        key = "row-1",
                        boxNo = "B-1",
                        lotNo = "L-1",
                        denier = "150/48",
                        colorId = null,
                        colorLabel = "",
                        bags = "2",
                        cones = "10",
                        grossKg = "10.5",
                        lessKg = "0.5",
                    ),
                ),
            ),
            revision = null,
            reason = "  ",
        )
        assertEquals(JsonNull, body["revision"])
        assertEquals("", body["reason"]!!.jsonPrimitive.content)
        val fields = body["fields"]!!.jsonObject
        assertEquals("demo-company", fields["companyId"]!!.jsonPrimitive.content)
        assertEquals(JsonNull, fields["dueDate"])
        assertEquals(JsonNull, fields["orderId"])
        assertEquals(JsonNull, fields["deliveryLocationId"])
        assertEquals(false, fields["closedManually"]!!.jsonPrimitive.boolean)
        val row = fields["rows"]!!.jsonArray.first().jsonObject
        assertEquals("row-1", row["key"]!!.jsonPrimitive.content)
        assertEquals(JsonNull, row["colorId"])
        assertEquals("10.5", row["grossKg"]!!.jsonPrimitive.content)
    }

    @Test
    fun receiveSaveBodyIncludesLinksTareItemsAndRejectFields() {
        val body = OperationBodies.jobWorkReceiveSaveBody(
            fields = JobWorkReceiveFieldsInput(
                companyId = "demo-company",
                date = "2026-12-25",
                jobWorkerId = "demo-worker",
                jobWorkerName = "Surat Dye Works",
                workerChallanNo = "WC-9",
                orderId = "order-1",
                orderNo = "ORD-2",
                deliveryLocationId = null,
                deliveryLocationLabel = "",
                sendLinks = listOf(SendLinkInput("send-1", "JW1-1")),
                closeLinkedSends = true,
                tareItems = listOf(TareItemSnapshotDto("tare-1", "Paper cone", 0.05, "cone")),
                remarks = "",
                rows = listOf(
                    ReceiveRowInput(
                        key = "row-1",
                        boxNo = "B-1",
                        lotNo = "L-1",
                        denier = "150/48",
                        colorId = "demo-color",
                        colorLabel = "Maroon",
                        bags = "2",
                        cones = "10",
                        grossKg = "10.5",
                        baseTareKg = "0.1",
                        lessKg = null,
                        isReject = true,
                        rejectNote = "Stain",
                    ),
                ),
            ),
            revision = 2,
            reason = "Fix",
        )
        assertEquals(2, body["revision"]!!.jsonPrimitive.int)
        assertEquals("Fix", body["reason"]!!.jsonPrimitive.content)
        val fields = body["fields"]!!.jsonObject
        assertEquals("WC-9", fields["workerChallanNo"]!!.jsonPrimitive.content)
        assertEquals(true, fields["closeLinkedSends"]!!.jsonPrimitive.boolean)
        val link = fields["sendLinks"]!!.jsonArray.first().jsonObject
        assertEquals("send-1", link["sendId"]!!.jsonPrimitive.content)
        assertEquals("JW1-1", link["sendNo"]!!.jsonPrimitive.content)
        val tare = fields["tareItems"]!!.jsonArray.first().jsonObject
        assertEquals("Paper cone", tare["label"]!!.jsonPrimitive.content)
        assertEquals(0.05, tare["weightKg"]!!.jsonPrimitive.content.toDouble(), 0.0)
        val row = fields["rows"]!!.jsonArray.first().jsonObject
        assertEquals(JsonNull, row["lessKg"])
        assertEquals(true, row["isReject"]!!.jsonPrimitive.boolean)
        assertEquals("Stain", row["rejectNote"]!!.jsonPrimitive.content)
    }

    @Test
    fun deleteCloseAndSeriesBodies() {
        assertEquals(4, OperationBodies.deleteBody(4)["revision"]!!.jsonPrimitive.int)
        val close = OperationBodies.closeSendBody(4, true)
        assertEquals(4, close["revision"]!!.jsonPrimitive.int)
        assertEquals(true, close["closed"]!!.jsonPrimitive.boolean)

        val series = OperationBodies.seriesSettingsBody(
            "demo-company",
            listOf(
                SeriesSettingInput(
                    series = "DC1",
                    resetOnFinancialYear = true,
                    label = "",
                    challanType = null,
                    terms = "Terms",
                    prefix = "KS/",
                    suffix = "/26",
                ),
                SeriesSettingInput(
                    series = "EXP",
                    resetOnFinancialYear = false,
                    label = "Export challan",
                    challanType = "custom",
                    terms = "",
                    prefix = "EXP",
                    suffix = "",
                ),
            ),
        )
        assertEquals("demo-company", series["companyId"]!!.jsonPrimitive.content)
        val first = series["settings"]!!.jsonArray[0].jsonObject
        assertEquals("DC1", first["series"]!!.jsonPrimitive.content)
        assertEquals(true, first["resetOnFinancialYear"]!!.jsonPrimitive.boolean)
        assertEquals("", first["label"]!!.jsonPrimitive.content)
        assertTrue(!first.containsKey("challanType"))
        assertEquals("KS/", first["prefix"]!!.jsonPrimitive.content)
        assertEquals("/26", first["suffix"]!!.jsonPrimitive.content)
        val second = series["settings"]!!.jsonArray[1].jsonObject
        assertEquals("custom", second["challanType"]!!.jsonPrimitive.content)
        assertEquals("Export challan", second["label"]!!.jsonPrimitive.content)
    }

    @Test
    fun challanSaveBodyIncludesDraftIdTareItemsAndRows() {
        val body = OperationBodies.challanSaveBody(
            fields = ChallanFieldsInput(
                companyId = "demo-company",
                challanType = "delivery",
                seriesCode = "DC1",
                customHeading = "",
                date = "2026-12-25",
                partyId = "demo-owner",
                partyName = "Shah Textiles",
                orderId = "order-1",
                orderNo = "ORD-2",
                deliveryLocationId = "loc-1",
                deliveryLocationLabel = "Plot 12, GIDC",
                tareItems = listOf(TareItemSnapshotDto("tare-1", "Paper cone", 0.05, "cone")),
                remarks = "Deliver by evening",
                rows = listOf(
                    ChallanRowInput(
                        key = "row-1",
                        boxNo = "B-1",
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
            ),
            revision = null,
            reason = "  ",
            draftId = "draft-1",
        )
        assertEquals(JsonNull, body["revision"])
        assertEquals("", body["reason"]!!.jsonPrimitive.content)
        assertEquals("draft-1", body["draftId"]!!.jsonPrimitive.content)
        val fields = body["fields"]!!.jsonObject
        assertEquals("delivery", fields["challanType"]!!.jsonPrimitive.content)
        assertEquals("DC1", fields["seriesCode"]!!.jsonPrimitive.content)
        assertEquals("order-1", fields["orderId"]!!.jsonPrimitive.content)
        assertEquals("loc-1", fields["deliveryLocationId"]!!.jsonPrimitive.content)
        val tare = fields["tareItems"]!!.jsonArray.first().jsonObject
        assertEquals("Paper cone", tare["label"]!!.jsonPrimitive.content)
        assertEquals(0.05, tare["weightKg"]!!.jsonPrimitive.content.toDouble(), 0.0)
        val row = fields["rows"]!!.jsonArray.first().jsonObject
        assertEquals("row-1", row["key"]!!.jsonPrimitive.content)
        assertEquals(JsonNull, row["lessKg"])
        assertEquals("10.5", row["grossKg"]!!.jsonPrimitive.content)
        assertEquals("0.1", row["baseTareKg"]!!.jsonPrimitive.content)
    }

    @Test
    fun challanSaveBodyOmitsDraftIdWhenAbsent() {
        val body = OperationBodies.challanSaveBody(
            fields = ChallanFieldsInput(
                companyId = "demo-company",
                challanType = "custom",
                seriesCode = "EXP",
                customHeading = "Export challan",
                date = "2026-12-25",
                partyId = "demo-owner",
                partyName = "Shah Textiles",
                orderId = null,
                orderNo = "",
                deliveryLocationId = null,
                deliveryLocationLabel = "",
                tareItems = emptyList(),
                remarks = "",
                rows = emptyList(),
            ),
            revision = 3,
            reason = "Fix weight",
        )
        assertEquals(3, body["revision"]!!.jsonPrimitive.int)
        assertEquals("Fix weight", body["reason"]!!.jsonPrimitive.content)
        assertTrue(!body.containsKey("draftId"))
        val fields = body["fields"]!!.jsonObject
        assertEquals(JsonNull, fields["orderId"])
        assertEquals(JsonNull, fields["deliveryLocationId"])
    }

    @Test
    fun challanDraftBodyAllowsEmptyPartyAndRows() {
        val body = OperationBodies.challanDraftBody(
            fields = ChallanDraftFieldsInput(
                companyId = "demo-company",
                challanType = "custom",
                seriesCode = "EXP",
                customHeading = "Export",
                date = "2026-12-25",
                partyId = null,
                partyName = "",
                orderId = null,
                orderNo = "",
                deliveryLocationId = null,
                deliveryLocationLabel = "",
                tareItems = emptyList(),
                remarks = "",
                rows = listOf(
                    ChallanDraftRowInput(
                        key = "row-1",
                        boxNo = "",
                        lotNo = "",
                        denier = "",
                        colorId = null,
                        colorLabel = "",
                        bags = "",
                        cones = "",
                        grossKg = "10",
                        baseTareKg = "",
                        lessKg = "0.5",
                    ),
                ),
            ),
            revision = 2,
        )
        assertEquals(2, body["revision"]!!.jsonPrimitive.int)
        assertTrue(!body.containsKey("reason"))
        val fields = body["fields"]!!.jsonObject
        assertEquals(JsonNull, fields["partyId"])
        assertEquals(JsonNull, fields["orderId"])
        assertEquals(JsonNull, fields["deliveryLocationId"])
        val row = fields["rows"]!!.jsonArray.first().jsonObject
        assertEquals(JsonNull, row["colorId"])
        assertEquals("0.5", row["lessKg"]!!.jsonPrimitive.content)
    }

    @Test
    fun cursorJsonIncludesValueWhenPresent() {
        val plain = OperationBodies.cursorJson(OperationCursorDto(scope = "job_work_send", id = "send-1", date = "2026-12-20"))
        assertTrue(plain.contains("\"scope\":\"job_work_send\""))
        assertTrue(plain.contains("\"id\":\"send-1\""))
        assertTrue(!plain.contains("\"value\""))
        val withValue = OperationBodies.cursorJson(
            OperationCursorDto(scope = "job_work_send", id = "send-1", date = "2026-12-20", value = JsonPrimitive(10.5)),
        )
        assertTrue(withValue.contains("\"value\":10.5"))
    }
}
