package com.katariasyntex.bizapp.threads.core.network

import kotlinx.serialization.json.JsonObject
import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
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
}
