package com.katariasyntex.bizapp.threads.core.data

import com.katariasyntex.bizapp.threads.core.network.ApiClient
import com.katariasyntex.bizapp.threads.core.network.ApiResult
import com.katariasyntex.bizapp.threads.core.network.ChallanDetailResponse
import com.katariasyntex.bizapp.threads.core.network.ChallanDraftDto
import com.katariasyntex.bizapp.threads.core.network.ChallanDraftResponse
import com.katariasyntex.bizapp.threads.core.network.ChallanDraftsResponse
import com.katariasyntex.bizapp.threads.core.network.ChallanPageResponse
import com.katariasyntex.bizapp.threads.core.network.ChallanRecordDto
import com.katariasyntex.bizapp.threads.core.network.ChallanSeriesSettingDto
import com.katariasyntex.bizapp.threads.core.network.CompaniesResponse
import com.katariasyntex.bizapp.threads.core.network.JobWorkReceiveDetailResponse
import com.katariasyntex.bizapp.threads.core.network.JobWorkReceivePageResponse
import com.katariasyntex.bizapp.threads.core.network.JobWorkSendDetailResponse
import com.katariasyntex.bizapp.threads.core.network.JobWorkSendPageResponse
import com.katariasyntex.bizapp.threads.core.network.JobWorkSendRecordDto
import com.katariasyntex.bizapp.threads.core.network.MasterRecordDto
import com.katariasyntex.bizapp.threads.core.network.MastersResponse
import com.katariasyntex.bizapp.threads.core.network.OperationCursorDto
import com.katariasyntex.bizapp.threads.core.network.OperationIdResponse
import com.katariasyntex.bizapp.threads.core.network.OperationSaveResponse
import com.katariasyntex.bizapp.threads.core.network.OrderCursorDto
import com.katariasyntex.bizapp.threads.core.network.OrderDuplicateMatchDto
import com.katariasyntex.bizapp.threads.core.network.OrderEnvelopeResponse
import com.katariasyntex.bizapp.threads.core.network.OrderOptionsPageResponse
import com.katariasyntex.bizapp.threads.core.network.OrderPageResponse
import com.katariasyntex.bizapp.threads.core.network.OrderRecordDto
import com.katariasyntex.bizapp.threads.core.network.OrderStatusRequest
import com.katariasyntex.bizapp.threads.core.network.OverviewResponse
import com.katariasyntex.bizapp.threads.core.network.PartiesResponse
import com.katariasyntex.bizapp.threads.core.network.PartyLocationDto
import com.katariasyntex.bizapp.threads.core.network.QualitiesResponse
import com.katariasyntex.bizapp.threads.core.network.SeriesSettingsResponse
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
            cacheDetail(orderId, companyId, merged)
        }
        return result
    }

    suspend fun fetchOptions(
        companyId: String,
        q: String? = null,
        cursor: OrderCursorDto? = null,
    ): ApiResult<OrderOptionsPageResponse> {
        return apiClient.safeApiCall {
            api.orderOptions(
                company = companyId,
                q = q?.trim()?.takeIf { it.isNotEmpty() },
                beforeDate = cursor?.date,
                beforeId = cursor?.id,
                edge = cursor?.let { it.edge ?: "next" },
                sort = "date",
                direction = "desc",
            )
        }
    }

    suspend fun checkDuplicates(
        companyId: String,
        partyId: String,
        date: String,
        exclude: String? = null,
    ): ApiResult<List<OrderDuplicateMatchDto>> {
        return when (
            val result = apiClient.safeApiCall {
                api.orderDuplicateCheck(
                    company = companyId,
                    partyId = partyId,
                    date = date,
                    exclude = exclude,
                )
            }
        ) {
            is ApiResult.Success -> ApiResult.Success(result.data.matches)
            is ApiResult.Failure -> result
        }
    }

    suspend fun createOrder(companyId: String, body: JsonObject): ApiResult<OrderEnvelopeResponse> {
        val result = apiClient.safeApiCall { api.createOrder(body) }
        if (result is ApiResult.Success) {
            cacheDetail(result.data.order.id, companyId, result.data)
            invalidateCompany(companyId)
        }
        return result
    }

    suspend fun updateOrder(
        orderId: String,
        companyId: String,
        body: JsonObject,
    ): ApiResult<OrderEnvelopeResponse> {
        val result = apiClient.safeApiCall { api.updateOrder(orderId, companyId, body) }
        if (result is ApiResult.Success) {
            cacheDetail(orderId, companyId, result.data)
            invalidateCompany(companyId)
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

    private suspend fun cacheDetail(orderId: String, companyId: String, envelope: OrderEnvelopeResponse) {
        dao.putOrderDetail(
            OrderDetailCacheEntity(
                orderId = orderId,
                companyId = companyId,
                payload = json.encodeToString(OrderEnvelopeResponse.serializer(), envelope),
                updatedAt = System.currentTimeMillis(),
            ),
        )
    }

    private suspend fun invalidateCompany(companyId: String) {
        dao.deleteOrders(companyId)
        dao.deleteOverview(companyId)
    }
}

data class JobWorkQuery(
    val companyId: String,
    val q: String? = null,
    val first: String? = null,
    val last: String? = null,
    val jobWorker: String? = null,
    val pendingOnly: Boolean = false,
    val sort: String = "date",
    val direction: String = "desc",
    val cursor: OperationCursorDto? = null,
)

@Singleton
class JobWorkRepository @Inject constructor(
    private val apiClient: ApiClient,
    private val api: ThreadsApi,
    private val dao: CacheDao,
    private val json: Json,
) {
    private fun isDefaultSendQuery(query: JobWorkQuery): Boolean =
        query.cursor == null &&
            query.q.isNullOrBlank() &&
            query.first == null &&
            query.last == null &&
            query.jobWorker == null &&
            !query.pendingOnly &&
            query.sort == "date" &&
            query.direction == "desc"

    private fun isDefaultReceiveQuery(query: JobWorkQuery): Boolean =
        query.cursor == null &&
            query.q.isNullOrBlank() &&
            query.first == null &&
            query.last == null &&
            query.jobWorker == null &&
            query.sort == "date" &&
            query.direction == "desc"

    suspend fun cachedSendList(companyId: String): JobWorkSendPageResponse? {
        val row = dao.jobWorkSends(companyId) ?: return null
        return runCatching { json.decodeFromString(JobWorkSendPageResponse.serializer(), row.payload) }.getOrNull()
    }

    suspend fun fetchSendList(query: JobWorkQuery): ApiResult<JobWorkSendPageResponse> {
        val result = apiClient.safeApiCall {
            api.jobWorkSends(
                company = query.companyId,
                q = query.q?.trim()?.takeIf { it.isNotEmpty() },
                first = query.first,
                last = query.last,
                jobWorker = query.jobWorker,
                pendingOnly = if (query.pendingOnly) "1" else null,
                sort = query.sort,
                direction = query.direction,
                cursor = query.cursor?.let { OperationBodies.cursorJson(it) },
            )
        }
        if (result is ApiResult.Success && isDefaultSendQuery(query)) {
            dao.putJobWorkSends(
                JobWorkSendsCacheEntity(
                    companyId = query.companyId,
                    payload = json.encodeToString(JobWorkSendPageResponse.serializer(), result.data),
                    updatedAt = System.currentTimeMillis(),
                ),
            )
        }
        return result
    }

    suspend fun cachedReceiveList(companyId: String): JobWorkReceivePageResponse? {
        val row = dao.jobWorkReceives(companyId) ?: return null
        return runCatching { json.decodeFromString(JobWorkReceivePageResponse.serializer(), row.payload) }.getOrNull()
    }

    suspend fun fetchReceiveList(query: JobWorkQuery): ApiResult<JobWorkReceivePageResponse> {
        val result = apiClient.safeApiCall {
            api.jobWorkReceives(
                company = query.companyId,
                q = query.q?.trim()?.takeIf { it.isNotEmpty() },
                first = query.first,
                last = query.last,
                jobWorker = query.jobWorker,
                sort = query.sort,
                direction = query.direction,
                cursor = query.cursor?.let { OperationBodies.cursorJson(it) },
            )
        }
        if (result is ApiResult.Success && isDefaultReceiveQuery(query)) {
            dao.putJobWorkReceives(
                JobWorkReceivesCacheEntity(
                    companyId = query.companyId,
                    payload = json.encodeToString(JobWorkReceivePageResponse.serializer(), result.data),
                    updatedAt = System.currentTimeMillis(),
                ),
            )
        }
        return result
    }

    suspend fun cachedSendDetail(id: String): JobWorkSendDetailResponse? {
        val row = dao.jobWorkDetail("job_work_send:$id") ?: return null
        return runCatching { json.decodeFromString(JobWorkSendDetailResponse.serializer(), row.payload) }.getOrNull()
    }

    suspend fun fetchSendDetail(id: String, companyId: String): ApiResult<JobWorkSendDetailResponse> {
        val result = apiClient.safeApiCall { api.jobWorkSend(id, companyId) }
        if (result is ApiResult.Success) {
            dao.putJobWorkDetail(
                JobWorkDetailCacheEntity(
                    cacheKey = "job_work_send:$id",
                    payload = json.encodeToString(JobWorkSendDetailResponse.serializer(), result.data),
                    updatedAt = System.currentTimeMillis(),
                ),
            )
        }
        return result
    }

    suspend fun cachedReceiveDetail(id: String): JobWorkReceiveDetailResponse? {
        val row = dao.jobWorkDetail("job_work_receive:$id") ?: return null
        return runCatching { json.decodeFromString(JobWorkReceiveDetailResponse.serializer(), row.payload) }.getOrNull()
    }

    suspend fun fetchReceiveDetail(id: String, companyId: String): ApiResult<JobWorkReceiveDetailResponse> {
        val result = apiClient.safeApiCall { api.jobWorkReceive(id, companyId) }
        if (result is ApiResult.Success) {
            dao.putJobWorkDetail(
                JobWorkDetailCacheEntity(
                    cacheKey = "job_work_receive:$id",
                    payload = json.encodeToString(JobWorkReceiveDetailResponse.serializer(), result.data),
                    updatedAt = System.currentTimeMillis(),
                ),
            )
        }
        return result
    }

    suspend fun saveSend(id: String?, companyId: String, body: JsonObject): ApiResult<OperationSaveResponse> {
        val result = apiClient.safeApiCall {
            if (id == null) api.createJobWorkSend(body) else api.updateJobWorkSend(id, body)
        }
        if (result is ApiResult.Success) invalidateCompany(companyId)
        return result
    }

    suspend fun saveReceive(id: String?, companyId: String, body: JsonObject): ApiResult<OperationSaveResponse> {
        val result = apiClient.safeApiCall {
            if (id == null) api.createJobWorkReceive(body) else api.updateJobWorkReceive(id, body)
        }
        if (result is ApiResult.Success) invalidateCompany(companyId)
        return result
    }

    suspend fun deleteSend(id: String, companyId: String, revision: Int): ApiResult<Unit> {
        val result = apiClient.safeApiCall {
            api.deleteJobWorkSend(id, companyId, OperationBodies.deleteBody(revision))
        }
        if (result is ApiResult.Success) {
            dao.deleteJobWorkDetail("job_work_send:$id")
            invalidateCompany(companyId)
        }
        return result
    }

    suspend fun deleteReceive(id: String, companyId: String, revision: Int): ApiResult<Unit> {
        val result = apiClient.safeApiCall {
            api.deleteJobWorkReceive(id, companyId, OperationBodies.deleteBody(revision))
        }
        if (result is ApiResult.Success) {
            dao.deleteJobWorkDetail("job_work_receive:$id")
            invalidateCompany(companyId)
        }
        return result
    }

    suspend fun closeSend(
        id: String,
        companyId: String,
        revision: Int,
        closed: Boolean,
    ): ApiResult<OperationIdResponse> {
        val result = apiClient.safeApiCall {
            api.closeJobWorkSend(id, companyId, OperationBodies.closeSendBody(revision, closed))
        }
        if (result is ApiResult.Success) invalidateCompany(companyId)
        return result
    }

    private suspend fun invalidateCompany(companyId: String) {
        dao.deleteJobWorkSends(companyId)
        dao.deleteJobWorkReceives(companyId)
        dao.deleteOrders(companyId)
        dao.deleteOverview(companyId)
    }
}

@Singleton
class SeriesRepository @Inject constructor(
    private val apiClient: ApiClient,
    private val api: ThreadsApi,
    private val dao: CacheDao,
    private val json: Json,
) {
    suspend fun cachedSettings(companyId: String): List<ChallanSeriesSettingDto>? {
        val row = dao.seriesSettings(companyId) ?: return null
        return runCatching {
            json.decodeFromString(SeriesSettingsResponse.serializer(), row.payload).settings
        }.getOrNull()
    }

    suspend fun fetchSettings(companyId: String, date: String? = null): ApiResult<List<ChallanSeriesSettingDto>> {
        val result = apiClient.safeApiCall { api.seriesSettings(companyId, date) }
        if (result is ApiResult.Success) cache(companyId, result.data.settings)
        return when (result) {
            is ApiResult.Success -> ApiResult.Success(result.data.settings)
            is ApiResult.Failure -> result
        }
    }

    suspend fun saveSettings(companyId: String, body: JsonObject): ApiResult<List<ChallanSeriesSettingDto>> {
        val result = apiClient.safeApiCall { api.saveSeriesSettings(body) }
        if (result is ApiResult.Success) cache(companyId, result.data.settings)
        return when (result) {
            is ApiResult.Success -> ApiResult.Success(result.data.settings)
            is ApiResult.Failure -> result
        }
    }

    private suspend fun cache(companyId: String, settings: List<ChallanSeriesSettingDto>) {
        dao.putSeriesSettings(
            SeriesSettingsCacheEntity(
                companyId = companyId,
                payload = json.encodeToString(SeriesSettingsResponse.serializer(), SeriesSettingsResponse(settings)),
                updatedAt = System.currentTimeMillis(),
            ),
        )
    }
}

data class ChallanQuery(
    val companyId: String,
    val q: String? = null,
    val first: String? = null,
    val last: String? = null,
    val challanType: String? = null,
    val sort: String = "date",
    val direction: String = "desc",
    val cursor: OperationCursorDto? = null,
)

@Singleton
class ChallanRepository @Inject constructor(
    private val apiClient: ApiClient,
    private val api: ThreadsApi,
    private val dao: CacheDao,
    private val json: Json,
) {
    private fun isDefaultQuery(query: ChallanQuery): Boolean =
        query.cursor == null &&
            query.q.isNullOrBlank() &&
            query.first == null &&
            query.last == null &&
            query.challanType == null &&
            query.sort == "date" &&
            query.direction == "desc"

    suspend fun cachedList(companyId: String): ChallanPageResponse? {
        val row = dao.challans(companyId) ?: return null
        return runCatching { json.decodeFromString(ChallanPageResponse.serializer(), row.payload) }.getOrNull()
    }

    suspend fun fetchList(query: ChallanQuery): ApiResult<ChallanPageResponse> {
        val result = apiClient.safeApiCall {
            api.challans(
                company = query.companyId,
                q = query.q?.trim()?.takeIf { it.isNotEmpty() },
                first = query.first,
                last = query.last,
                challanType = query.challanType,
                sort = query.sort,
                direction = query.direction,
                cursor = query.cursor?.let { OperationBodies.cursorJson(it) },
            )
        }
        if (result is ApiResult.Success && isDefaultQuery(query)) {
            dao.putChallans(
                ChallansCacheEntity(
                    companyId = query.companyId,
                    payload = json.encodeToString(ChallanPageResponse.serializer(), result.data),
                    updatedAt = System.currentTimeMillis(),
                ),
            )
        }
        return result
    }

    suspend fun cachedDetail(id: String): ChallanDetailResponse? {
        val row = dao.challanDetail(id) ?: return null
        return runCatching { json.decodeFromString(ChallanDetailResponse.serializer(), row.payload) }.getOrNull()
    }

    suspend fun fetchDetail(id: String, companyId: String): ApiResult<ChallanDetailResponse> {
        val result = apiClient.safeApiCall { api.challan(id, companyId) }
        if (result is ApiResult.Success) {
            dao.putChallanDetail(
                ChallanDetailCacheEntity(
                    challanId = id,
                    companyId = companyId,
                    payload = json.encodeToString(ChallanDetailResponse.serializer(), result.data),
                    updatedAt = System.currentTimeMillis(),
                ),
            )
        }
        return result
    }

    suspend fun saveChallan(id: String?, companyId: String, body: JsonObject): ApiResult<OperationSaveResponse> {
        val result = apiClient.safeApiCall {
            if (id == null) api.createChallan(body) else api.updateChallan(id, body)
        }
        if (result is ApiResult.Success) {
            dao.deleteChallans(companyId)
            dao.deleteChallanDrafts(companyId)
            dao.deleteOverview(companyId)
            dao.deleteOrders(companyId)
            if (id != null) dao.deleteChallanDetail(id)
        }
        return result
    }

    suspend fun deleteChallan(id: String, companyId: String, revision: Int): ApiResult<Unit> {
        val result = apiClient.safeApiCall {
            api.deleteChallan(id, companyId, OperationBodies.deleteBody(revision))
        }
        if (result is ApiResult.Success) {
            dao.deleteChallanDetail(id)
            dao.deleteChallans(companyId)
            dao.deleteChallanDrafts(companyId)
            dao.deleteOverview(companyId)
            dao.deleteOrders(companyId)
        }
        return result
    }

    suspend fun cachedDrafts(companyId: String): List<ChallanDraftDto>? {
        val row = dao.challanDrafts(companyId) ?: return null
        return runCatching { json.decodeFromString(ChallanDraftsResponse.serializer(), row.payload).drafts }.getOrNull()
    }

    suspend fun fetchDrafts(companyId: String, kind: String? = "challan"): ApiResult<List<ChallanDraftDto>> {
        val result = apiClient.safeApiCall { api.challanDrafts(companyId, kind) }
        if (result is ApiResult.Success) {
            dao.putChallanDrafts(
                ChallanDraftsCacheEntity(
                    companyId = companyId,
                    payload = json.encodeToString(ChallanDraftsResponse.serializer(), ChallanDraftsResponse(result.data.drafts)),
                    updatedAt = System.currentTimeMillis(),
                ),
            )
        }
        return when (result) {
            is ApiResult.Success -> ApiResult.Success(result.data.drafts)
            is ApiResult.Failure -> result
        }
    }

    suspend fun cachedDraft(id: String): ChallanDraftDto? {
        val row = dao.challanDraftDetail(id) ?: return null
        return runCatching { json.decodeFromString(ChallanDraftResponse.serializer(), row.payload).draft }.getOrNull()
    }

    suspend fun fetchDraft(id: String, companyId: String): ApiResult<ChallanDraftDto> {
        val result = apiClient.safeApiCall { api.challanDraft(id, companyId) }
        if (result is ApiResult.Success) cacheDraft(companyId, result.data.draft)
        return when (result) {
            is ApiResult.Success -> ApiResult.Success(result.data.draft)
            is ApiResult.Failure -> result
        }
    }

    suspend fun saveDraft(id: String?, companyId: String, body: JsonObject): ApiResult<ChallanDraftDto> {
        val result = apiClient.safeApiCall {
            if (id == null) api.createChallanDraft(companyId, body) else api.updateChallanDraft(id, companyId, body)
        }
        if (result is ApiResult.Success) {
            cacheDraft(companyId, result.data.draft)
            dao.deleteChallanDrafts(companyId)
        }
        return when (result) {
            is ApiResult.Success -> ApiResult.Success(result.data.draft)
            is ApiResult.Failure -> result
        }
    }

    suspend fun deleteDraft(id: String, companyId: String): ApiResult<Unit> {
        val result = apiClient.safeApiCall { api.deleteChallanDraft(id, companyId) }
        if (result is ApiResult.Success) {
            dao.deleteChallanDraftDetail(id)
            dao.deleteChallanDrafts(companyId)
        }
        return result
    }

    private suspend fun cacheDraft(companyId: String, draft: ChallanDraftDto) {
        dao.putChallanDraftDetail(
            ChallanDraftDetailCacheEntity(
                draftId = draft.id,
                companyId = companyId,
                payload = json.encodeToString(ChallanDraftResponse.serializer(), ChallanDraftResponse(draft.id, draft)),
                updatedAt = System.currentTimeMillis(),
            ),
        )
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
