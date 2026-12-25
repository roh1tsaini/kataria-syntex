package com.katariasyntex.bizapp.threads.core.data

import com.katariasyntex.bizapp.threads.core.network.ApiClient
import com.katariasyntex.bizapp.threads.core.network.ApiResult
import com.katariasyntex.bizapp.threads.core.network.ChallanRecordDto
import com.katariasyntex.bizapp.threads.core.network.CompaniesResponse
import com.katariasyntex.bizapp.threads.core.network.JobWorkSendRecordDto
import com.katariasyntex.bizapp.threads.core.network.MasterRecordDto
import com.katariasyntex.bizapp.threads.core.network.MastersResponse
import com.katariasyntex.bizapp.threads.core.network.OrderCursorDto
import com.katariasyntex.bizapp.threads.core.network.OrderEnvelopeResponse
import com.katariasyntex.bizapp.threads.core.network.OrderPageResponse
import com.katariasyntex.bizapp.threads.core.network.OrderRecordDto
import com.katariasyntex.bizapp.threads.core.network.OrderStatusRequest
import com.katariasyntex.bizapp.threads.core.network.OverviewResponse
import com.katariasyntex.bizapp.threads.core.network.PartiesResponse
import com.katariasyntex.bizapp.threads.core.network.PartyLocationDto
import com.katariasyntex.bizapp.threads.core.network.QualitiesResponse
import com.katariasyntex.bizapp.threads.core.network.ThreadsApi
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject
import javax.inject.Inject
import javax.inject.Singleton

@Singleton
class OverviewRepository @Inject constructor(
    private val apiClient: ApiClient,
    private val api: ThreadsApi,
    private val dao: CacheDao,
    private val json: Json,
) {
    suspend fun cached(companyId: String): OverviewResponse? {
        val row = dao.overview(companyId) ?: return null
        return runCatching { json.decodeFromString(OverviewResponse.serializer(), row.payload) }.getOrNull()
    }

    suspend fun fetch(companyId: String, q: String? = null): ApiResult<OverviewResponse> {
        val result = apiClient.safeApiCall {
            api.overview(company = companyId, q = q?.trim()?.takeIf { it.isNotEmpty() })
        }
        if (result is ApiResult.Success && q.isNullOrBlank()) {
            dao.putOverview(
                OverviewCacheEntity(
                    companyId = companyId,
                    payload = json.encodeToString(OverviewResponse.serializer(), result.data),
                    updatedAt = System.currentTimeMillis(),
                ),
            )
        }
        return result
    }
}

data class OrderQuery(
    val companyId: String,
    val status: String? = null,
    val partyId: String? = null,
    val denier: String? = null,
    val q: String? = null,
    val sort: String = "date",
    val direction: String = "desc",
    val cursor: OrderCursorDto? = null,
)

@Singleton
class OrdersRepository @Inject constructor(
    private val apiClient: ApiClient,
    private val api: ThreadsApi,
    private val dao: CacheDao,
    private val json: Json,
) {
    suspend fun cachedList(companyId: String): OrderPageResponse? {
        val row = dao.orders(companyId) ?: return null
        return runCatching { json.decodeFromString(OrderPageResponse.serializer(), row.payload) }.getOrNull()
    }

    suspend fun fetchList(query: OrderQuery): ApiResult<OrderPageResponse> {
        val cursor = query.cursor
        val beforeValue = when {
            cursor == null -> null
            query.sort == "date" -> null
            query.sort == "due" -> when (val value = cursor.value) {
                null, is JsonNull -> ""
                else -> (value as? JsonPrimitive)?.content ?: ""
            }
            else -> (cursor.value as? JsonPrimitive)?.content
        }
        val result = apiClient.safeApiCall {
            api.orders(
                company = query.companyId,
                status = query.status,
                party = query.partyId,
                denier = query.denier,
                q = query.q?.trim()?.takeIf { it.isNotEmpty() },
                beforeDate = cursor?.date,
                beforeId = cursor?.id,
                beforeValue = beforeValue,
                edge = cursor?.let { it.edge ?: "next" },
                sort = query.sort,
                direction = query.direction,
            )
        }
        val isDefaultFirstPage = cursor == null &&
            query.status == null &&
            query.partyId == null &&
            query.denier == null &&
            query.q.isNullOrBlank() &&
            query.sort == "date" &&
            query.direction == "desc"
        if (result is ApiResult.Success && isDefaultFirstPage) {
            dao.putOrders(
                OrdersCacheEntity(
                    companyId = query.companyId,
                    payload = json.encodeToString(OrderPageResponse.serializer(), result.data),
                    updatedAt = System.currentTimeMillis(),
                ),
            )
        }
        return result
    }

    suspend fun cachedDetail(orderId: String): OrderEnvelopeResponse? {
        val row = dao.orderDetail(orderId) ?: return null
        return runCatching { json.decodeFromString(OrderEnvelopeResponse.serializer(), row.payload) }.getOrNull()
    }

    suspend fun fetchDetail(orderId: String, companyId: String): ApiResult<OrderEnvelopeResponse> {
        val result = apiClient.safeApiCall { api.order(orderId, companyId) }
        if (result is ApiResult.Success) {
            dao.putOrderDetail(
                OrderDetailCacheEntity(
                    orderId = orderId,
                    companyId = companyId,
                    payload = json.encodeToString(OrderEnvelopeResponse.serializer(), result.data),
                    updatedAt = System.currentTimeMillis(),
                ),
            )
        }
        return result
    }

    suspend fun changeStatus(
        orderId: String,
        companyId: String,
        request: OrderStatusRequest,
    ): ApiResult<OrderEnvelopeResponse> {
        val result = apiClient.safeApiCall { api.orderStatus(orderId, companyId, request) }
        if (result is ApiResult.Success) {
            invalidateCompany(companyId)
            val cached = cachedDetail(orderId)
            val merged = OrderEnvelopeResponse(
                order = result.data.order,
                linkedRecords = result.data.linkedRecords.ifEmpty { cached?.linkedRecords.orEmpty() },
            )
            dao.putOrderDetail(
                OrderDetailCacheEntity(
                    orderId = orderId,
                    companyId = companyId,
                    payload = json.encodeToString(OrderEnvelopeResponse.serializer(), merged),
                    updatedAt = System.currentTimeMillis(),
                ),
            )
        }
        return result
    }

    suspend fun deleteOrder(orderId: String, companyId: String, revision: Int): ApiResult<Unit> {
        val result = apiClient.safeApiCall {
            api.deleteOrder(orderId, companyId, revision)
        }
        if (result is ApiResult.Success) {
            dao.deleteOrderDetail(orderId)
            invalidateCompany(companyId)
        }
        return result
    }

    private suspend fun invalidateCompany(companyId: String) {
        dao.deleteOrders(companyId)
        dao.deleteOverview(companyId)
    }
}

@Singleton
class MastersRepository @Inject constructor(
    private val apiClient: ApiClient,
    private val api: ThreadsApi,
    private val dao: CacheDao,
    private val json: Json,
) {
    suspend fun cachedCompanies(): List<MasterRecordDto>? = cached("companies", CompaniesResponse.serializer())?.companies

    suspend fun fetchCompanies(): ApiResult<List<MasterRecordDto>> =
        mapResult(apiClient.safeApiCall { api.companies() }, "companies", CompaniesResponse.serializer()) { it.companies }

    suspend fun cachedParties(): List<MasterRecordDto>? {
        val cached = cached("parties", PartiesResponse.serializer()) ?: return null
        return cached.parties.map { MasterRecordDto(id = it.id, kind = "party", name = it.name) }
    }

    suspend fun fetchParties(): ApiResult<List<MasterRecordDto>> {
        val result = apiClient.safeApiCall { api.parties() }
        if (result is ApiResult.Success) {
            cache("parties", PartiesResponse.serializer(), result.data)
        }
        return when (result) {
            is ApiResult.Success -> ApiResult.Success(result.data.parties.map { MasterRecordDto(id = it.id, kind = "party", name = it.name) })
            is ApiResult.Failure -> result
        }
    }

    suspend fun cachedQualities(): List<MasterRecordDto>? = cached("qualities", QualitiesResponse.serializer())?.qualities

    suspend fun fetchQualities(): ApiResult<List<MasterRecordDto>> =
        mapResult(apiClient.safeApiCall { api.qualities() }, "qualities", QualitiesResponse.serializer()) { it.qualities }

    suspend fun cachedMasters(kind: String): List<MasterRecordDto>? =
        cached("master:$kind", MastersResponse.serializer())?.records

    suspend fun fetchMasters(kind: String): ApiResult<List<MasterRecordDto>> =
        mapResult(apiClient.safeApiCall { api.masters(kind) }, "master:$kind", MastersResponse.serializer()) { it.records }

    suspend fun fetchMaster(kind: String, id: String): ApiResult<MasterRecordDto> {
        return when (val result = apiClient.safeApiCall { api.master(kind, id) }) {
            is ApiResult.Success -> ApiResult.Success(result.data.record)
            is ApiResult.Failure -> result
        }
    }

    suspend fun saveMaster(kind: String, id: String?, body: JsonObject): ApiResult<MasterRecordDto> {
        val result = apiClient.safeApiCall {
            if (id == null) api.createMaster(kind, body) else api.updateMaster(kind, id, body)
        }
        if (result is ApiResult.Success) invalidate(kind)
        return when (result) {
            is ApiResult.Success -> ApiResult.Success(result.data.record)
            is ApiResult.Failure -> result
        }
    }

    suspend fun deleteMaster(kind: String, id: String): ApiResult<Unit> {
        val result = apiClient.safeApiCall { api.deleteMaster(kind, id) }
        if (result is ApiResult.Success) invalidate(kind)
        return result
    }

    fun buildMasterBody(
        kind: String,
        name: String,
        address: String = "",
        phones: List<String> = emptyList(),
        email: String = "",
        website: String = "",
        gstin: String = "",
        pan: String = "",
        mobile: String = "",
        locations: List<PartyLocationDto> = emptyList(),
        city: String = "",
        state: String = "",
        weightKg: Double? = null,
        appliesTo: String = "cone",
    ): JsonObject = buildJsonObject {
        put("kind", kind)
        put("name", name.trim())
        when (kind) {
            "company" -> {
                put("address", address.trim())
                putJsonArray("phones") { phones.map { it.trim() }.filter { it.isNotEmpty() }.forEach { add(it) } }
                put("email", email.trim())
                put("website", website.trim())
                put("gstin", gstin.trim().uppercase())
                put("pan", pan.trim().uppercase())
            }
            "party" -> {
                put("address", address.trim())
                put("gstin", gstin.trim().uppercase())
                put("mobile", mobile.trim())
                putJsonArray("locations") {
                    locations.forEach { location ->
                        add(
                            buildJsonObject {
                                put("id", location.id)
                                put("address", location.address.trim())
                            },
                        )
                    }
                }
                put("city", city.trim())
                put("state", state.trim())
            }
            "tare_item" -> {
                if (weightKg == null) put("weightKg", JsonNull) else put("weightKg", weightKg)
                put("appliesTo", appliesTo)
            }
        }
    }

    private suspend fun invalidate(kind: String) {
        dao.deleteMasterCache("master:$kind")
        when (kind) {
            "company" -> dao.deleteMasterCache("companies")
            "party" -> dao.deleteMasterCache("parties")
            "quality" -> dao.deleteMasterCache("qualities")
        }
    }

    private suspend fun <T> cached(key: String, serializer: kotlinx.serialization.KSerializer<T>): T? {
        val row = dao.masterCache(key) ?: return null
        return runCatching { json.decodeFromString(serializer, row.payload) }.getOrNull()
    }

    private suspend fun <T> cache(key: String, serializer: kotlinx.serialization.KSerializer<T>, value: T) {
        dao.putMasterCache(
            MastersCacheEntity(
                cacheKey = key,
                payload = json.encodeToString(serializer, value),
                updatedAt = System.currentTimeMillis(),
            ),
        )
    }

    private suspend fun <T, R> mapResult(
        result: ApiResult<T>,
        key: String,
        serializer: kotlinx.serialization.KSerializer<T>,
        transform: (T) -> R,
    ): ApiResult<R> {
        return when (result) {
            is ApiResult.Success -> {
                cache(key, serializer, result.data)
                ApiResult.Success(transform(result.data))
            }
            is ApiResult.Failure -> result
        }
    }
}
