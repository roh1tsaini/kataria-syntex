package com.katariasyntex.bizapp.threads.core.data

import com.katariasyntex.bizapp.threads.core.network.OperationCursorDto
import com.katariasyntex.bizapp.threads.core.network.TareItemSnapshotDto
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

data class OrderLineInput(
    val id: String? = null,
    val denier: String,
    val colorId: String? = null,
    val jobWorkerId: String? = null,
    val targetKg: Double? = null,
    val targetCones: Int? = null,
    val notes: String? = null,
)

data class OrderInput(
    val date: String,
    val dueDate: String? = null,
    val partyId: String,
    val deliveryLocationId: String? = null,
    val notes: String? = null,
    val lines: List<OrderLineInput>,
)

data class SendRowInput(
    val key: String,
    val boxNo: String,
    val lotNo: String,
    val denier: String,
    val colorId: String?,
    val colorLabel: String,
    val bags: String,
    val cones: String,
    val grossKg: String,
    val lessKg: String,
)

data class JobWorkSendFieldsInput(
    val companyId: String,
    val date: String,
    val dueDate: String?,
    val jobWorkerId: String,
    val jobWorkerName: String,
    val orderId: String?,
    val orderNo: String,
    val deliveryLocationId: String?,
    val deliveryLocationLabel: String,
    val remarks: String,
    val closedManually: Boolean,
    val rows: List<SendRowInput>,
)

data class SendLinkInput(
    val sendId: String,
    val sendNo: String,
)

data class ReceiveRowInput(
    val key: String,
    val boxNo: String,
    val lotNo: String,
    val denier: String,
    val colorId: String?,
    val colorLabel: String,
    val bags: String,
    val cones: String,
    val grossKg: String,
    val baseTareKg: String,
    val lessKg: String?,
    val isReject: Boolean,
    val rejectNote: String,
)

data class JobWorkReceiveFieldsInput(
    val companyId: String,
    val date: String,
    val jobWorkerId: String,
    val jobWorkerName: String,
    val workerChallanNo: String,
    val orderId: String?,
    val orderNo: String,
    val deliveryLocationId: String?,
    val deliveryLocationLabel: String,
    val sendLinks: List<SendLinkInput>,
    val closeLinkedSends: Boolean,
    val tareItems: List<TareItemSnapshotDto>,
    val remarks: String,
    val rows: List<ReceiveRowInput>,
)

data class SeriesSettingInput(
    val series: String,
    val resetOnFinancialYear: Boolean,
    val label: String,
    val challanType: String? = null,
    val terms: String,
    val prefix: String? = null,
    val suffix: String,
)

data class ChallanRowInput(
    val key: String,
    val boxNo: String,
    val lotNo: String,
    val denier: String,
    val colorId: String?,
    val colorLabel: String,
    val bags: String,
    val cones: String,
    val grossKg: String,
    val baseTareKg: String,
    val lessKg: String?,
)

data class ChallanFieldsInput(
    val companyId: String,
    val challanType: String,
    val seriesCode: String,
    val customHeading: String,
    val date: String,
    val partyId: String,
    val partyName: String,
    val orderId: String?,
    val orderNo: String,
    val deliveryLocationId: String?,
    val deliveryLocationLabel: String,
    val tareItems: List<TareItemSnapshotDto>,
    val remarks: String,
    val rows: List<ChallanRowInput>,
)

data class ChallanDraftRowInput(
    val key: String,
    val boxNo: String,
    val lotNo: String,
    val denier: String,
    val colorId: String?,
    val colorLabel: String,
    val bags: String,
    val cones: String,
    val grossKg: String,
    val baseTareKg: String,
    val lessKg: String?,
)

data class ChallanDraftFieldsInput(
    val companyId: String,
    val challanType: String,
    val seriesCode: String,
    val customHeading: String,
    val date: String,
    val partyId: String?,
    val partyName: String,
    val orderId: String?,
    val orderNo: String,
    val deliveryLocationId: String?,
    val deliveryLocationLabel: String,
    val tareItems: List<TareItemSnapshotDto>,
    val remarks: String,
    val rows: List<ChallanDraftRowInput>,
)

object OperationBodies {
    private fun JsonObjectBuilder.putNullableString(key: String, value: String?) {
        if (value == null) put(key, JsonNull) else put(key, value)
    }

    private fun JsonObjectBuilder.putNullableNumber(key: String, value: Double?) {
        if (value == null) put(key, JsonNull) else put(key, value)
    }

    private fun JsonObjectBuilder.putNullableInt(key: String, value: Int?) {
        if (value == null) put(key, JsonNull) else put(key, value)
    }

    private fun orderLineJson(line: OrderLineInput, includeId: Boolean): JsonObject = buildJsonObject {
        if (includeId && line.id != null) put("id", line.id)
        put("denier", line.denier.trim())
        putNullableString("colorId", line.colorId)
        putNullableString("jobWorkerId", line.jobWorkerId)
        putNullableNumber("targetKg", line.targetKg)
        putNullableInt("targetCones", line.targetCones)
        putNullableString("notes", line.notes?.trim()?.takeIf { it.isNotEmpty() })
    }

    private fun orderFieldsJson(input: OrderInput, includeLineIds: Boolean): JsonObject = buildJsonObject {
        put("date", input.date)
        putNullableString("dueDate", input.dueDate)
        put("partyId", input.partyId)
        putNullableString("deliveryLocationId", input.deliveryLocationId)
        putNullableString("notes", input.notes?.trim()?.takeIf { it.isNotEmpty() })
        put(
            "lines",
            buildJsonArray {
                input.lines.forEach { add(orderLineJson(it, includeLineIds)) }
            },
        )
    }

    fun orderCreateBody(companyId: String, input: OrderInput): JsonObject = buildJsonObject {
        put("companyId", companyId)
        orderFieldsJson(input, includeLineIds = false).forEach { (key, value) -> put(key, value) }
    }

    fun orderUpdateBody(input: OrderInput, revision: Int): JsonObject = buildJsonObject {
        orderFieldsJson(input, includeLineIds = true).forEach { (key, value) -> put(key, value) }
        put("revision", revision)
    }

    fun jobWorkSendSaveBody(
        fields: JobWorkSendFieldsInput,
        revision: Int?,
        reason: String,
    ): JsonObject = buildJsonObject {
        putNullableInt("revision", revision)
        put("reason", reason.trim())
        put(
            "fields",
            buildJsonObject {
                put("companyId", fields.companyId)
                put("date", fields.date)
                putNullableString("dueDate", fields.dueDate)
                put("jobWorkerId", fields.jobWorkerId)
                put("jobWorkerName", fields.jobWorkerName)
                putNullableString("orderId", fields.orderId)
                put("orderNo", fields.orderNo)
                putNullableString("deliveryLocationId", fields.deliveryLocationId)
                put("deliveryLocationLabel", fields.deliveryLocationLabel)
                put("remarks", fields.remarks)
                put("closedManually", fields.closedManually)
                put(
                    "rows",
                    buildJsonArray {
                        fields.rows.forEach { row ->
                            add(
                                buildJsonObject {
                                    put("key", row.key)
                                    put("boxNo", row.boxNo)
                                    put("lotNo", row.lotNo)
                                    put("denier", row.denier)
                                    putNullableString("colorId", row.colorId)
                                    put("colorLabel", row.colorLabel)
                                    put("bags", row.bags)
                                    put("cones", row.cones)
                                    put("grossKg", row.grossKg)
                                    put("lessKg", row.lessKg)
                                },
                            )
                        }
                    },
                )
            },
        )
    }

    fun jobWorkReceiveSaveBody(
        fields: JobWorkReceiveFieldsInput,
        revision: Int?,
        reason: String,
    ): JsonObject = buildJsonObject {
        putNullableInt("revision", revision)
        put("reason", reason.trim())
        put(
            "fields",
            buildJsonObject {
                put("companyId", fields.companyId)
                put("date", fields.date)
                put("jobWorkerId", fields.jobWorkerId)
                put("jobWorkerName", fields.jobWorkerName)
                put("workerChallanNo", fields.workerChallanNo)
                putNullableString("orderId", fields.orderId)
                put("orderNo", fields.orderNo)
                putNullableString("deliveryLocationId", fields.deliveryLocationId)
                put("deliveryLocationLabel", fields.deliveryLocationLabel)
                put(
                    "sendLinks",
                    buildJsonArray {
                        fields.sendLinks.forEach { link ->
                            add(
                                buildJsonObject {
                                    put("sendId", link.sendId)
                                    put("sendNo", link.sendNo)
                                },
                            )
                        }
                    },
                )
                put("closeLinkedSends", fields.closeLinkedSends)
                put(
                    "tareItems",
                    buildJsonArray {
                        fields.tareItems.forEach { item ->
                            add(
                                buildJsonObject {
                                    put("id", item.id)
                                    put("label", item.label)
                                    put("weightKg", item.weightKg)
                                    put("appliesTo", item.appliesTo)
                                },
                            )
                        }
                    },
                )
                put("remarks", fields.remarks)
                put(
                    "rows",
                    buildJsonArray {
                        fields.rows.forEach { row ->
                            add(
                                buildJsonObject {
                                    put("key", row.key)
                                    put("boxNo", row.boxNo)
                                    put("lotNo", row.lotNo)
                                    put("denier", row.denier)
                                    putNullableString("colorId", row.colorId)
                                    put("colorLabel", row.colorLabel)
                                    put("bags", row.bags)
                                    put("cones", row.cones)
                                    put("grossKg", row.grossKg)
                                    put("baseTareKg", row.baseTareKg)
                                    putNullableString("lessKg", row.lessKg)
                                    put("isReject", row.isReject)
                                    put("rejectNote", row.rejectNote)
                                },
                            )
                        }
                    },
                )
            },
        )
    }

    fun deleteBody(revision: Int): JsonObject = buildJsonObject { put("revision", revision) }

    fun closeSendBody(revision: Int, closed: Boolean): JsonObject = buildJsonObject {
        put("revision", revision)
        put("closed", closed)
    }

    fun seriesSettingsBody(companyId: String, settings: List<SeriesSettingInput>): JsonObject = buildJsonObject {
        put("companyId", companyId)
        put(
            "settings",
            buildJsonArray {
                settings.forEach { item ->
                    add(
                        buildJsonObject {
                            put("series", item.series)
                            put("resetOnFinancialYear", item.resetOnFinancialYear)
                            put("label", item.label)
                            if (item.challanType != null) put("challanType", item.challanType)
                            put("terms", item.terms)
                            if (item.prefix != null) put("prefix", item.prefix)
                            put("suffix", item.suffix)
                        },
                    )
                }
            },
        )
    }

    private fun tareItemsJson(items: List<TareItemSnapshotDto>) = buildJsonArray {
        items.forEach { item ->
            add(
                buildJsonObject {
                    put("id", item.id)
                    put("label", item.label)
                    put("weightKg", item.weightKg)
                    put("appliesTo", item.appliesTo)
                },
            )
        }
    }

    private fun challanRowJson(row: ChallanRowInput): JsonObject = buildJsonObject {
        put("key", row.key)
        put("boxNo", row.boxNo)
        put("lotNo", row.lotNo)
        put("denier", row.denier)
        putNullableString("colorId", row.colorId)
        put("colorLabel", row.colorLabel)
        put("bags", row.bags)
        put("cones", row.cones)
        put("grossKg", row.grossKg)
        put("baseTareKg", row.baseTareKg)
        putNullableString("lessKg", row.lessKg)
    }

    private fun challanDraftRowJson(row: ChallanDraftRowInput): JsonObject = buildJsonObject {
        put("key", row.key)
        put("boxNo", row.boxNo)
        put("lotNo", row.lotNo)
        put("denier", row.denier)
        putNullableString("colorId", row.colorId)
        put("colorLabel", row.colorLabel)
        put("bags", row.bags)
        put("cones", row.cones)
        put("grossKg", row.grossKg)
        put("baseTareKg", row.baseTareKg)
        putNullableString("lessKg", row.lessKg)
    }

    fun challanSaveBody(
        fields: ChallanFieldsInput,
        revision: Int?,
        reason: String,
        draftId: String? = null,
    ): JsonObject = buildJsonObject {
        putNullableInt("revision", revision)
        put("reason", reason.trim())
        if (draftId != null) put("draftId", draftId)
        put(
            "fields",
            buildJsonObject {
                put("companyId", fields.companyId)
                put("challanType", fields.challanType)
                put("seriesCode", fields.seriesCode)
                put("customHeading", fields.customHeading)
                put("date", fields.date)
                put("partyId", fields.partyId)
                put("partyName", fields.partyName)
                putNullableString("orderId", fields.orderId)
                put("orderNo", fields.orderNo)
                putNullableString("deliveryLocationId", fields.deliveryLocationId)
                put("deliveryLocationLabel", fields.deliveryLocationLabel)
                put("tareItems", tareItemsJson(fields.tareItems))
                put("remarks", fields.remarks)
                put(
                    "rows",
                    buildJsonArray {
                        fields.rows.forEach { row -> add(challanRowJson(row)) }
                    },
                )
            },
        )
    }

    fun challanDraftBody(
        fields: ChallanDraftFieldsInput,
        revision: Int?,
    ): JsonObject = buildJsonObject {
        putNullableInt("revision", revision)
        put(
            "fields",
            buildJsonObject {
                put("companyId", fields.companyId)
                put("challanType", fields.challanType)
                put("seriesCode", fields.seriesCode)
                put("customHeading", fields.customHeading)
                put("date", fields.date)
                putNullableString("partyId", fields.partyId)
                put("partyName", fields.partyName)
                putNullableString("orderId", fields.orderId)
                put("orderNo", fields.orderNo)
                putNullableString("deliveryLocationId", fields.deliveryLocationId)
                put("deliveryLocationLabel", fields.deliveryLocationLabel)
                put("tareItems", tareItemsJson(fields.tareItems))
                put("remarks", fields.remarks)
                put(
                    "rows",
                    buildJsonArray {
                        fields.rows.forEach { row -> add(challanDraftRowJson(row)) }
                    },
                )
            },
        )
    }

    fun cursorJson(cursor: OperationCursorDto): String {
        val value: JsonElement? = cursor.value
        return buildJsonObject {
            put("scope", cursor.scope)
            put("id", cursor.id)
            put("date", cursor.date)
            if (value != null) put("value", value)
        }.toString()
    }

    fun cursorValueText(value: JsonElement?): String? = when (value) {
        null, is JsonNull -> null
        is JsonPrimitive -> value.content
        else -> value.toString()
    }
}
