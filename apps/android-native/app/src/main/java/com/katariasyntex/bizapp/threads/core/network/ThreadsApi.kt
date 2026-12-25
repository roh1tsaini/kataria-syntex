package com.katariasyntex.bizapp.threads.core.network

import kotlinx.serialization.json.JsonObject
import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.HTTP
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.Path
import retrofit2.http.Query

interface ThreadsApi {
    @POST("api/auth/login/start")
    suspend fun loginStart(@Body body: LoginStartRequest): LoginStartResponse

    @POST("api/auth/login/claim")
    suspend fun loginClaim(@Body body: LoginClaimRequest): AuthSessionResponse

    @POST("api/auth/qr/start")
    suspend fun qrStart(@Body body: QrStartRequest = QrStartRequest()): QrStartResponse

    @POST("api/auth/qr/status")
    suspend fun qrStatus(@Body body: QrStatusRequest): QrStatusResponse

    @GET("api/auth/qr/info")
    suspend fun qrInfo(@Query("id") id: String?, @Query("code") code: String?): QrInfoResponse

    @POST("api/auth/qr/approve")
    suspend fun qrApprove(@Body body: QrApproveRequest): QrApproveResponse

    @GET("api/auth/me")
    suspend fun me(): MeResponse

    @POST("api/auth/logout")
    suspend fun logout(): OkResponse

    @GET("api/auth/devices")
    suspend fun devices(): DevicesResponse

    @DELETE("api/auth/devices/{id}")
    suspend fun revokeDevice(@Path("id") id: String): RevokeDeviceResponse

    @GET("api/companies")
    suspend fun companies(): CompaniesResponse

    @GET("api/parties")
    suspend fun parties(): PartiesResponse

    @GET("api/qualities")
    suspend fun qualities(): QualitiesResponse

    @GET("api/masters/{kind}")
    suspend fun masters(@Path("kind") kind: String): MastersResponse

    @GET("api/masters/{kind}/{id}")
    suspend fun master(@Path("kind") kind: String, @Path("id") id: String): MasterResponse

    @POST("api/masters/{kind}")
    suspend fun createMaster(@Path("kind") kind: String, @Body body: JsonObject): MasterResponse

    @PUT("api/masters/{kind}/{id}")
    suspend fun updateMaster(
        @Path("kind") kind: String,
        @Path("id") id: String,
        @Body body: JsonObject,
    ): MasterResponse

    @DELETE("api/masters/{kind}/{id}")
    suspend fun deleteMaster(@Path("kind") kind: String, @Path("id") id: String)

    @GET("api/overview")
    suspend fun overview(
        @Query("company") company: String,
        @Query("q") q: String? = null,
        @Query("lane") lane: String? = null,
        @Query("cursor") cursor: String? = null,
    ): OverviewResponse

    @GET("api/orders")
    suspend fun orders(
        @Query("company") company: String,
        @Query("status") status: String? = null,
        @Query("party") party: String? = null,
        @Query("denier") denier: String? = null,
        @Query("q") q: String? = null,
        @Query("beforeDate") beforeDate: String? = null,
        @Query("beforeId") beforeId: String? = null,
        @Query("beforeValue") beforeValue: String? = null,
        @Query("edge") edge: String? = null,
        @Query("sort") sort: String = "date",
        @Query("direction") direction: String = "desc",
    ): OrderPageResponse

    @GET("api/orders/{id}")
    suspend fun order(
        @Path("id") id: String,
        @Query("company") company: String,
    ): OrderEnvelopeResponse

    @POST("api/orders/{id}/status")
    suspend fun orderStatus(
        @Path("id") id: String,
        @Query("company") company: String,
        @Body body: OrderStatusRequest,
    ): OrderEnvelopeResponse

    @DELETE("api/orders/{id}")
    suspend fun deleteOrder(
        @Path("id") id: String,
        @Query("company") company: String,
        @Query("revision") revision: Int,
    )

    @GET("api/orders/options")
    suspend fun orderOptions(
        @Query("company") company: String,
        @Query("status") status: String? = null,
        @Query("party") party: String? = null,
        @Query("denier") denier: String? = null,
        @Query("q") q: String? = null,
        @Query("beforeDate") beforeDate: String? = null,
        @Query("beforeId") beforeId: String? = null,
        @Query("beforeValue") beforeValue: String? = null,
        @Query("edge") edge: String? = null,
        @Query("sort") sort: String = "date",
        @Query("direction") direction: String = "desc",
    ): OrderOptionsPageResponse

    @GET("api/orders/duplicate-check")
    suspend fun orderDuplicateCheck(
        @Query("company") company: String,
        @Query("partyId") partyId: String,
        @Query("date") date: String,
        @Query("exclude") exclude: String? = null,
    ): OrderDuplicateCheckResponse

    @POST("api/orders")
    suspend fun createOrder(@Body body: JsonObject): OrderEnvelopeResponse

    @PUT("api/orders/{id}")
    suspend fun updateOrder(
        @Path("id") id: String,
        @Query("company") company: String,
        @Body body: JsonObject,
    ): OrderEnvelopeResponse

    @GET("api/job-work/sends")
    suspend fun jobWorkSends(
        @Query("company") company: String,
        @Query("q") q: String? = null,
        @Query("first") first: String? = null,
        @Query("last") last: String? = null,
        @Query("jobWorker") jobWorker: String? = null,
        @Query("pendingOnly") pendingOnly: String? = null,
        @Query("sort") sort: String = "date",
        @Query("direction") direction: String = "desc",
        @Query("cursor") cursor: String? = null,
    ): JobWorkSendPageResponse

    @GET("api/job-work/sends/{id}")
    suspend fun jobWorkSend(
        @Path("id") id: String,
        @Query("company") company: String,
    ): JobWorkSendDetailResponse

    @POST("api/job-work/sends")
    suspend fun createJobWorkSend(@Body body: JsonObject): OperationSaveResponse

    @PUT("api/job-work/sends/{id}")
    suspend fun updateJobWorkSend(
        @Path("id") id: String,
        @Body body: JsonObject,
    ): OperationSaveResponse

    @HTTP(method = "DELETE", path = "api/job-work/sends/{id}", hasBody = true)
    suspend fun deleteJobWorkSend(
        @Path("id") id: String,
        @Query("company") company: String,
        @Body body: JsonObject,
    )

    @POST("api/job-work/sends/{id}/close")
    suspend fun closeJobWorkSend(
        @Path("id") id: String,
        @Query("company") company: String,
        @Body body: JsonObject,
    ): OperationIdResponse

    @GET("api/job-work/receives")
    suspend fun jobWorkReceives(
        @Query("company") company: String,
        @Query("q") q: String? = null,
        @Query("first") first: String? = null,
        @Query("last") last: String? = null,
        @Query("jobWorker") jobWorker: String? = null,
        @Query("sort") sort: String = "date",
        @Query("direction") direction: String = "desc",
        @Query("cursor") cursor: String? = null,
    ): JobWorkReceivePageResponse

    @GET("api/job-work/receives/{id}")
    suspend fun jobWorkReceive(
        @Path("id") id: String,
        @Query("company") company: String,
    ): JobWorkReceiveDetailResponse

    @POST("api/job-work/receives")
    suspend fun createJobWorkReceive(@Body body: JsonObject): OperationSaveResponse

    @PUT("api/job-work/receives/{id}")
    suspend fun updateJobWorkReceive(
        @Path("id") id: String,
        @Body body: JsonObject,
    ): OperationSaveResponse

    @HTTP(method = "DELETE", path = "api/job-work/receives/{id}", hasBody = true)
    suspend fun deleteJobWorkReceive(
        @Path("id") id: String,
        @Query("company") company: String,
        @Body body: JsonObject,
    )

    @GET("api/challans/series-settings")
    suspend fun seriesSettings(
        @Query("company") company: String,
        @Query("date") date: String? = null,
    ): SeriesSettingsResponse

    @PUT("api/challans/series-settings")
    suspend fun saveSeriesSettings(@Body body: JsonObject): SeriesSettingsResponse

    @GET("api/challans")
    suspend fun challans(
        @Query("company") company: String,
        @Query("q") q: String? = null,
        @Query("first") first: String? = null,
        @Query("last") last: String? = null,
        @Query("challanType") challanType: String? = null,
        @Query("sort") sort: String = "date",
        @Query("direction") direction: String = "desc",
        @Query("cursor") cursor: String? = null,
    ): ChallanPageResponse

    @GET("api/challans/{id}")
    suspend fun challan(
        @Path("id") id: String,
        @Query("company") company: String,
    ): ChallanDetailResponse

    @POST("api/challans")
    suspend fun createChallan(@Body body: JsonObject): OperationSaveResponse

    @PUT("api/challans/{id}")
    suspend fun updateChallan(
        @Path("id") id: String,
        @Body body: JsonObject,
    ): OperationSaveResponse

    @HTTP(method = "DELETE", path = "api/challans/{id}", hasBody = true)
    suspend fun deleteChallan(
        @Path("id") id: String,
        @Query("company") company: String,
        @Body body: JsonObject,
    )

    @GET("api/challans/drafts")
    suspend fun challanDrafts(
        @Query("company") company: String,
        @Query("kind") kind: String? = null,
    ): ChallanDraftsResponse

    @GET("api/challans/drafts/{id}")
    suspend fun challanDraft(
        @Path("id") id: String,
        @Query("company") company: String,
    ): ChallanDraftResponse

    @POST("api/challans/drafts")
    suspend fun createChallanDraft(
        @Query("company") company: String,
        @Body body: JsonObject,
    ): ChallanDraftResponse

    @PUT("api/challans/drafts/{id}")
    suspend fun updateChallanDraft(
        @Path("id") id: String,
        @Query("company") company: String,
        @Body body: JsonObject,
    ): ChallanDraftResponse

    @DELETE("api/challans/drafts/{id}")
    suspend fun deleteChallanDraft(
        @Path("id") id: String,
        @Query("company") company: String,
    )
}
