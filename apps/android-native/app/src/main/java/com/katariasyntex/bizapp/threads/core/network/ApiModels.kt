package com.katariasyntex.bizapp.threads.core.network

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement

@Serializable
data class ApiErrorBody(
    val error: String = "internal_server_error",
    val minVersion: String? = null,
    val field: String? = null,
)

@Serializable
data class AuthUserDto(
    val id: String,
    val name: String,
    val phone: String = "",
    val email: String? = null,
    val status: String = "active",
    val authVersion: Int = 1,
    val createdAt: String = "",
)

@Serializable
data class DeviceInfoDto(
    val id: String,
    val label: String = "",
    val platform: String = "android",
    val userAgent: String? = null,
    val lastSeenAt: String? = null,
    val isCurrent: Boolean = false,
)

@Serializable
data class MeResponse(
    val user: AuthUserDto,
    val device: DeviceInfoDto? = null,
)

@Serializable
data class AuthSessionResponse(
    val user: AuthUserDto,
    val token: String,
)

@Serializable
data class OkResponse(val ok: Boolean = true)

@Serializable
data class LoginStartRequest(
    val identifier: String,
    val requestId: String,
    val claimSecret: String,
)

@Serializable
data class LoginStartResponse(
    val requestId: String,
    val expiresAt: String,
    val ticket: String,
)

@Serializable
data class LoginClaimRequest(
    val requestId: String,
    val claimSecret: String,
    val ticket: String,
    val code: String,
)

@Serializable
data class QrStartRequest(val turnstileToken: String? = null)

@Serializable
data class QrStartResponse(
    val code: String,
    val claimSecret: String,
    val payload: String,
    val expiresAt: String,
    val ticket: String,
)

@Serializable
data class QrStatusRequest(
    val code: String,
    val claimSecret: String,
    val ticket: String,
)

@Serializable
data class QrStatusResponse(
    val status: String,
    val reason: String? = null,
    val user: AuthUserDto? = null,
    val token: String? = null,
)

@Serializable
data class QrInfoResponse(
    val id: String? = null,
    val status: String = "not_found",
    val deviceLabel: String? = null,
    val platform: String? = null,
    val expiresAt: String? = null,
    val accountName: String? = null,
)

@Serializable
data class QrApproveRequest(
    val id: String? = null,
    val suffix: String? = null,
    val code: String? = null,
)

@Serializable
data class QrApproveResponse(
    val grantedTo: String = "",
    val grantedName: String? = null,
    val grantedSelf: Boolean = false,
)

@Serializable
data class DevicesResponse(val devices: List<DeviceInfoDto> = emptyList())

@Serializable
data class RevokeDeviceResponse(
    val revokedCurrent: Boolean = false,
    val revoked: Boolean? = null,
)

@Serializable
data class PartyLocationDto(
    val id: String,
    val address: String,
)

@Serializable
data class MasterRecordDto(
    val id: String,
    val kind: String? = null,
    val name: String = "",
    val address: String? = null,
    val phones: List<String> = emptyList(),
    val email: String? = null,
    val website: String? = null,
    val gstin: String? = null,
    val pan: String? = null,
    val mobile: String? = null,
    val locations: List<PartyLocationDto> = emptyList(),
    val city: String? = null,
    val state: String? = null,
    val weightKg: Double? = null,
    val appliesTo: String? = null,
)

@Serializable
data class CompaniesResponse(val companies: List<MasterRecordDto> = emptyList())

@Serializable
data class PartyDto(val id: String, val name: String = "")

@Serializable
data class PartiesResponse(val parties: List<PartyDto> = emptyList())

@Serializable
data class QualitiesResponse(val qualities: List<MasterRecordDto> = emptyList())

@Serializable
data class MastersResponse(val records: List<MasterRecordDto> = emptyList())

@Serializable
data class MasterResponse(val record: MasterRecordDto)

@Serializable
data class OrderLineDto(
    val id: String = "",
    val position: Int = 0,
    val denier: String = "",
    val colorId: String? = null,
    val colorName: String? = null,
    val jobWorkerId: String? = null,
    val jobWorkerName: String? = null,
    val targetKg: Double? = null,
    val targetCones: Int? = null,
    val notes: String? = null,
    val status: String = "open",
    val statusReason: String? = null,
    val statusChangedAt: String? = null,
)

@Serializable
data class OrderProgressDto(
    val orderedKg: Double = 0.0,
    val orderedCones: Int = 0,
    val sentKg: Double = 0.0,
    val sentCones: Int = 0,
    val receivedKg: Double = 0.0,
    val receivedCones: Int = 0,
    val dispatchedKg: Double = 0.0,
    val dispatchedCones: Int = 0,
)

@Serializable
data class OrderRecordDto(
    val id: String,
    val companyId: String = "",
    val number: Int = 0,
    val date: String = "",
    val dueDate: String? = null,
    val partyId: String = "",
    val partyName: String = "",
    val deliveryLocationId: String? = null,
    val deliveryLocationName: String? = null,
    val deliveryLocationAddress: String? = null,
    val notes: String? = null,
    val status: String = "open",
    val statusReason: String? = null,
    val statusChangedAt: String? = null,
    val revision: Int = 1,
    val lines: List<OrderLineDto> = emptyList(),
    val progress: OrderProgressDto? = null,
    val createdAt: String = "",
    val updatedAt: String = "",
)

@Serializable
data class OrderLinkedRecordDto(
    val kind: String,
    val id: String,
    val number: String = "",
    val date: String = "",
    val partyName: String = "",
    val netKg: Double = 0.0,
    val cones: Int? = null,
    val status: String? = null,
)

@Serializable
data class OrderEnvelopeResponse(
    val order: OrderRecordDto,
    val linkedRecords: List<OrderLinkedRecordDto> = emptyList(),
)

@Serializable
data class OrderSummaryDto(
    val totalMatching: Int = 0,
    val openCount: Int = 0,
    val inProgressCount: Int = 0,
    val completedCount: Int = 0,
    val cancelledCount: Int = 0,
)

@Serializable
data class OrderCursorDto(
    val date: String = "",
    val id: String = "",
    val value: JsonElement? = null,
    val edge: String? = null,
)

@Serializable
data class OrderPageResponse(
    val orders: List<OrderRecordDto> = emptyList(),
    val nextCursor: OrderCursorDto? = null,
    val prevCursor: OrderCursorDto? = null,
    val summary: OrderSummaryDto = OrderSummaryDto(),
)

@Serializable
data class OrderStatusRequest(
    val target: String = "order",
    val status: String,
    val reason: String? = null,
    val revision: Int,
    val cancelScope: String? = null,
)

@Serializable
data class OverviewAllowedDto(
    val orders: Boolean = false,
    @SerialName("job_work") val jobWork: Boolean = false,
    val challans: Boolean = false,
)

@Serializable
data class OverviewSummaryDto(
    val ordersCount: Int? = null,
    val jobWorkCount: Int? = null,
    val jobWorkPendingKg: Double? = null,
    val challansCount: Int? = null,
    val challansNetKg: Double? = null,
)

@Serializable
data class TareItemSnapshotDto(
    val id: String,
    val label: String = "",
    val weightKg: Double = 0.0,
    val appliesTo: String = "cone",
)

@Serializable
data class JobWorkSendRowDto(
    val key: String = "",
    val boxNo: String = "",
    val lotNo: String = "",
    val denier: String = "",
    val colorId: String? = null,
    val colorLabel: String = "",
    val bags: String = "",
    val cones: String = "",
    val grossKg: String = "",
    val lessKg: String = "",
)

@Serializable
data class JobWorkSendRecordDto(
    val id: String,
    val companyId: String = "",
    val date: String = "",
    val dueDate: String? = null,
    val jobWorkerId: String = "",
    val jobWorkerName: String = "",
    val orderId: String? = null,
    val orderNo: String? = null,
    val deliveryLocationId: String? = null,
    val deliveryLocationLabel: String = "",
    val remarks: String? = null,
    val closedManually: Boolean = false,
    val rows: List<JobWorkSendRowDto> = emptyList(),
    val revision: Int = 1,
    val updatedAt: String = "",
    val sendNo: String = "",
    val financialYear: String = "",
    val reason: String = "",
    val totalRows: Int = 0,
    val totalBags: Int = 0,
    val totalCones: Int = 0,
    val totalGrossKg: Double = 0.0,
    val totalLessKg: Double = 0.0,
    val totalNetKg: Double = 0.0,
    val receivedGoodKg: Double? = null,
    val receivedRejectKg: Double? = null,
    val receivedCones: Int? = null,
    val pendingKg: Double? = null,
    val pendingStatus: String? = null,
)

@Serializable
data class SendLinkDto(
    val sendId: String,
    val sendNo: String = "",
)

@Serializable
data class JobWorkReceiveRowDto(
    val key: String = "",
    val boxNo: String = "",
    val lotNo: String = "",
    val denier: String = "",
    val colorId: String? = null,
    val colorLabel: String = "",
    val bags: String = "",
    val cones: String = "",
    val grossKg: String = "",
    val baseTareKg: String = "",
    val lessKg: String? = null,
    val isReject: Boolean = false,
    val rejectNote: String = "",
)

@Serializable
data class JobWorkReceiveRecordDto(
    val id: String,
    val companyId: String = "",
    val date: String = "",
    val jobWorkerId: String = "",
    val jobWorkerName: String = "",
    val workerChallanNo: String = "",
    val orderId: String? = null,
    val orderNo: String? = null,
    val deliveryLocationId: String? = null,
    val deliveryLocationLabel: String = "",
    val sendLinks: List<SendLinkDto> = emptyList(),
    val closeLinkedSends: Boolean = false,
    val tareItems: List<TareItemSnapshotDto> = emptyList(),
    val remarks: String? = null,
    val rows: List<JobWorkReceiveRowDto> = emptyList(),
    val revision: Int = 1,
    val updatedAt: String = "",
    val receiveNo: String = "",
    val financialYear: String = "",
    val reason: String = "",
    val totalRows: Int = 0,
    val totalBags: Int = 0,
    val totalCones: Int = 0,
    val totalGoodKg: Double = 0.0,
    val totalRejectKg: Double = 0.0,
    val totalGrossKg: Double = 0.0,
    val totalLessKg: Double = 0.0,
    val totalNetKg: Double = 0.0,
)

@Serializable
data class OperationCursorDto(
    val scope: String = "",
    val id: String = "",
    val date: String = "",
    val value: JsonElement? = null,
)

@Serializable
data class JobWorkSendSummaryDto(
    val total: Int = 0,
    val count: Int = 0,
    val totalRows: Int = 0,
    val totalNetKg: Double = 0.0,
    val pendingKg: Double = 0.0,
)

@Serializable
data class JobWorkReceiveSummaryDto(
    val total: Int = 0,
    val count: Int = 0,
    val totalRows: Int = 0,
    val totalNetKg: Double = 0.0,
    val totalGoodKg: Double = 0.0,
    val totalRejectKg: Double = 0.0,
)

@Serializable
data class JobWorkSendPageResponse(
    val records: List<JobWorkSendRecordDto> = emptyList(),
    val summary: JobWorkSendSummaryDto = JobWorkSendSummaryDto(),
    val next: OperationCursorDto? = null,
)

@Serializable
data class JobWorkReceivePageResponse(
    val records: List<JobWorkReceiveRecordDto> = emptyList(),
    val summary: JobWorkReceiveSummaryDto = JobWorkReceiveSummaryDto(),
    val next: OperationCursorDto? = null,
)

@Serializable
data class JobWorkSendDetailResponse(
    val record: JobWorkSendRecordDto,
)

@Serializable
data class JobWorkReceiveDetailResponse(
    val record: JobWorkReceiveRecordDto,
    val linkedSendSentKg: Double? = null,
    val linkedSendCumulativeReceivedKg: Double? = null,
)

@Serializable
data class OperationSaveResponse(val id: String = "")

@Serializable
data class OperationIdResponse(val id: String = "")

@Serializable
data class OrderOptionFirstLineDto(
    val denier: String = "",
    val colorId: String? = null,
)

@Serializable
data class OrderOptionDto(
    val id: String,
    val number: Int = 0,
    val partyId: String = "",
    val partyName: String = "",
    val firstLine: OrderOptionFirstLineDto? = null,
)

@Serializable
data class OrderOptionsPageResponse(
    val orders: List<OrderOptionDto> = emptyList(),
    val nextCursor: OrderCursorDto? = null,
    val prevCursor: OrderCursorDto? = null,
)

@Serializable
data class OrderDuplicateMatchDto(
    val orderId: String,
    val orderNumber: Int = 0,
    val date: String = "",
    val denier: String = "",
    val colorId: String? = null,
    val colorName: String? = null,
    val status: String = "open",
)

@Serializable
data class OrderDuplicateCheckResponse(
    val matches: List<OrderDuplicateMatchDto> = emptyList(),
)

@Serializable
data class ChallanSeriesSettingDto(
    val series: String = "",
    val challanType: String? = null,
    val label: String = "",
    val terms: String = "",
    val prefix: String? = null,
    val suffix: String = "",
    val isCustom: Boolean = false,
    val resetOnFinancialYear: Boolean = false,
    val financialYear: String = "",
    val nextNumber: String = "",
)

@Serializable
data class SeriesSettingsResponse(
    val settings: List<ChallanSeriesSettingDto> = emptyList(),
)

@Serializable
data class ChallanRowDto(
    val key: String = "",
    val boxNo: String = "",
    val lotNo: String = "",
    val denier: String = "",
    val colorId: String? = null,
    val colorLabel: String = "",
    val bags: String = "",
    val cones: String = "",
    val grossKg: String = "",
    val baseTareKg: String = "",
    val lessKg: String? = null,
)

@Serializable
data class ChallanRecordDto(
    val id: String,
    val companyId: String = "",
    val challanType: String = "delivery",
    val seriesCode: String = "",
    val customHeading: String? = null,
    val date: String = "",
    val partyId: String = "",
    val partyName: String = "",
    val orderId: String? = null,
    val orderNo: String? = null,
    val deliveryLocationId: String? = null,
    val deliveryLocationLabel: String = "",
    val tareItems: List<TareItemSnapshotDto> = emptyList(),
    val remarks: String? = null,
    val rows: List<ChallanRowDto> = emptyList(),
    val revision: Int = 1,
    val updatedAt: String = "",
    val challanNo: String = "",
    val financialYear: String = "",
    val reason: String = "",
    val totalRows: Int = 0,
    val totalBags: Int = 0,
    val totalCones: Int = 0,
    val totalGrossKg: Double = 0.0,
    val totalLessKg: Double = 0.0,
    val totalNetKg: Double = 0.0,
)

@Serializable
data class ChallanSummaryDto(
    val total: Int = 0,
    val count: Int = 0,
    val totalRows: Int = 0,
    val totalNetKg: Double = 0.0,
)

@Serializable
data class ChallanPageResponse(
    val records: List<ChallanRecordDto> = emptyList(),
    val summary: ChallanSummaryDto = ChallanSummaryDto(),
    val next: OperationCursorDto? = null,
)

@Serializable
data class ChallanDetailResponse(
    val record: ChallanRecordDto,
)

@Serializable
data class ChallanDraftRowDto(
    val key: String = "",
    val boxNo: String = "",
    val lotNo: String = "",
    val denier: String = "",
    val colorId: String? = null,
    val colorLabel: String = "",
    val bags: String = "",
    val cones: String = "",
    val grossKg: String = "",
    val baseTareKg: String = "",
    val lessKg: String? = null,
)

@Serializable
data class ChallanDraftDto(
    val id: String,
    val companyId: String = "",
    val challanType: String = "delivery",
    val seriesCode: String = "",
    val customHeading: String = "",
    val date: String = "",
    val partyId: String? = null,
    val partyName: String = "",
    val orderId: String? = null,
    val orderNo: String = "",
    val deliveryLocationId: String? = null,
    val deliveryLocationLabel: String = "",
    val tareItems: List<TareItemSnapshotDto> = emptyList(),
    val remarks: String = "",
    val dueDate: String? = null,
    val jobWorkerId: String? = null,
    val jobWorkerName: String = "",
    val closedManually: Boolean = false,
    val rows: List<ChallanDraftRowDto> = emptyList(),
    val revision: Int = 1,
    val createdAt: String = "",
    val updatedAt: String = "",
)

@Serializable
data class ChallanDraftsResponse(
    val drafts: List<ChallanDraftDto> = emptyList(),
)

@Serializable
data class ChallanDraftResponse(
    val id: String = "",
    val draft: ChallanDraftDto,
)

@Serializable
data class OverviewOrdersSliceDto(val items: List<OrderRecordDto> = emptyList())

@Serializable
data class OverviewJobWorkSliceDto(val records: List<JobWorkSendRecordDto> = emptyList())

@Serializable
data class OverviewChallansSliceDto(val records: List<ChallanRecordDto> = emptyList())

@Serializable
data class OverviewResponse(
    val allowed: OverviewAllowedDto = OverviewAllowedDto(),
    val summary: OverviewSummaryDto = OverviewSummaryDto(),
    val orders: OverviewOrdersSliceDto? = null,
    @SerialName("job_work") val jobWork: OverviewJobWorkSliceDto? = null,
    val challans: OverviewChallansSliceDto? = null,
)
