package com.katariasyntex.bizapp.threads

import com.katariasyntex.bizapp.threads.core.auth.StoredSession
import com.katariasyntex.bizapp.threads.core.auth.TokenStore
import com.katariasyntex.bizapp.threads.core.data.CacheDao
import com.katariasyntex.bizapp.threads.core.data.ChallanDetailCacheEntity
import com.katariasyntex.bizapp.threads.core.data.ChallanDraftDetailCacheEntity
import com.katariasyntex.bizapp.threads.core.data.ChallanDraftsCacheEntity
import com.katariasyntex.bizapp.threads.core.data.ChallansCacheEntity
import com.katariasyntex.bizapp.threads.core.data.JobWorkDetailCacheEntity
import com.katariasyntex.bizapp.threads.core.data.JobWorkReceivesCacheEntity
import com.katariasyntex.bizapp.threads.core.data.JobWorkSendsCacheEntity
import com.katariasyntex.bizapp.threads.core.data.MastersCacheEntity
import com.katariasyntex.bizapp.threads.core.data.OrderDetailCacheEntity
import com.katariasyntex.bizapp.threads.core.data.OrdersCacheEntity
import com.katariasyntex.bizapp.threads.core.data.OverviewCacheEntity
import com.katariasyntex.bizapp.threads.core.data.SeriesSettingsCacheEntity
import com.katariasyntex.bizapp.threads.core.network.DeviceInfoProvider
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import org.junit.rules.TestWatcher
import org.junit.runner.Description

class FakeDeviceInfo : DeviceInfoProvider {
    override fun fingerprint(): String = "test-fingerprint-123456"
    override fun label(): String = "Test phone"
}

class FakeTokenStore : TokenStore {
    var saved: StoredSession? = null
    var clearCount = 0
    override suspend fun save(session: StoredSession) {
        saved = session
    }
    override suspend fun load(): StoredSession? = saved
    override suspend fun clear() {
        saved = null
        clearCount++
    }
}

class FakeCacheDao : CacheDao {
    private val overviews = mutableMapOf<String, OverviewCacheEntity>()
    private val orders = mutableMapOf<String, OrdersCacheEntity>()
    private val details = mutableMapOf<String, OrderDetailCacheEntity>()
    private val masters = mutableMapOf<String, MastersCacheEntity>()
    private val sends = mutableMapOf<String, JobWorkSendsCacheEntity>()
    private val receives = mutableMapOf<String, JobWorkReceivesCacheEntity>()
    private val jobWorkDetails = mutableMapOf<String, JobWorkDetailCacheEntity>()
    private val series = mutableMapOf<String, SeriesSettingsCacheEntity>()
    private val challans = mutableMapOf<String, ChallansCacheEntity>()
    private val challanDetails = mutableMapOf<String, ChallanDetailCacheEntity>()
    private val challanDrafts = mutableMapOf<String, ChallanDraftsCacheEntity>()
    private val challanDraftDetails = mutableMapOf<String, ChallanDraftDetailCacheEntity>()

    override suspend fun overview(companyId: String): OverviewCacheEntity? = overviews[companyId]
    override suspend fun putOverview(entity: OverviewCacheEntity) { overviews[entity.companyId] = entity }
    override suspend fun deleteOverview(companyId: String) { overviews.remove(companyId) }
    override suspend fun orders(companyId: String): OrdersCacheEntity? = orders[companyId]
    override suspend fun putOrders(entity: OrdersCacheEntity) { orders[entity.companyId] = entity }
    override suspend fun deleteOrders(companyId: String) { orders.remove(companyId) }
    override suspend fun orderDetail(orderId: String): OrderDetailCacheEntity? = details[orderId]
    override suspend fun putOrderDetail(entity: OrderDetailCacheEntity) { details[entity.orderId] = entity }
    override suspend fun deleteOrderDetail(orderId: String) { details.remove(orderId) }
    override suspend fun masterCache(cacheKey: String): MastersCacheEntity? = masters[cacheKey]
    override suspend fun putMasterCache(entity: MastersCacheEntity) { masters[entity.cacheKey] = entity }
    override suspend fun deleteMasterCache(cacheKey: String) { masters.remove(cacheKey) }
    override suspend fun jobWorkSends(companyId: String): JobWorkSendsCacheEntity? = sends[companyId]
    override suspend fun putJobWorkSends(entity: JobWorkSendsCacheEntity) { sends[entity.companyId] = entity }
    override suspend fun deleteJobWorkSends(companyId: String) { sends.remove(companyId) }
    override suspend fun jobWorkReceives(companyId: String): JobWorkReceivesCacheEntity? = receives[companyId]
    override suspend fun putJobWorkReceives(entity: JobWorkReceivesCacheEntity) { receives[entity.companyId] = entity }
    override suspend fun deleteJobWorkReceives(companyId: String) { receives.remove(companyId) }
    override suspend fun jobWorkDetail(cacheKey: String): JobWorkDetailCacheEntity? = jobWorkDetails[cacheKey]
    override suspend fun putJobWorkDetail(entity: JobWorkDetailCacheEntity) { jobWorkDetails[entity.cacheKey] = entity }
    override suspend fun deleteJobWorkDetail(cacheKey: String) { jobWorkDetails.remove(cacheKey) }
    override suspend fun seriesSettings(companyId: String): SeriesSettingsCacheEntity? = series[companyId]
    override suspend fun putSeriesSettings(entity: SeriesSettingsCacheEntity) { series[entity.companyId] = entity }
    override suspend fun deleteSeriesSettings(companyId: String) { series.remove(companyId) }
    override suspend fun challans(companyId: String): ChallansCacheEntity? = challans[companyId]
    override suspend fun putChallans(entity: ChallansCacheEntity) { challans[entity.companyId] = entity }
    override suspend fun deleteChallans(companyId: String) { challans.remove(companyId) }
    override suspend fun challanDetail(challanId: String): ChallanDetailCacheEntity? = challanDetails[challanId]
    override suspend fun putChallanDetail(entity: ChallanDetailCacheEntity) { challanDetails[entity.challanId] = entity }
    override suspend fun deleteChallanDetail(challanId: String) { challanDetails.remove(challanId) }
    override suspend fun challanDrafts(companyId: String): ChallanDraftsCacheEntity? = challanDrafts[companyId]
    override suspend fun putChallanDrafts(entity: ChallanDraftsCacheEntity) { challanDrafts[entity.companyId] = entity }
    override suspend fun deleteChallanDrafts(companyId: String) { challanDrafts.remove(companyId) }
    override suspend fun challanDraftDetail(draftId: String): ChallanDraftDetailCacheEntity? = challanDraftDetails[draftId]
    override suspend fun putChallanDraftDetail(entity: ChallanDraftDetailCacheEntity) { challanDraftDetails[entity.draftId] = entity }
    override suspend fun deleteChallanDraftDetail(draftId: String) { challanDraftDetails.remove(draftId) }
}

@OptIn(ExperimentalCoroutinesApi::class)
class MainDispatcherRule(
    private val dispatcher: CoroutineDispatcher = Dispatchers.Unconfined,
) : TestWatcher() {
    override fun starting(description: Description) {
        Dispatchers.setMain(dispatcher)
    }

    override fun finished(description: Description) {
        Dispatchers.resetMain()
    }
}

object Samples {
    const val USER = """{"id":"u1","name":"Demo user","phone":"+919987654321","email":"demo@example.test","status":"active","authVersion":1,"createdAt":"2026-11-25T15:35:56.208Z"}"""
    const val LOGIN_START = """{"requestId":"11111111-1111-4111-8111-111111111111","expiresAt":"2026-12-25T15:42:57.583Z","ticket":"ticket-1"}"""
    const val LOGIN_CLAIM = """{"user":$USER,"token":"demo-session-token-0123456789abcdefghij0123"}"""
    const val ME = """{"user":$USER}"""
    const val COMPANIES = """{"companies":[{"kind":"company","name":"Kataria Syntex","address":"","phones":[],"email":"","website":"","gstin":"","pan":"","id":"demo-company"},{"kind":"company","name":"Second demo company","address":"","phones":[],"email":"","website":"","gstin":"","pan":"","id":"demo-company-2"}]}"""
    const val PARTIES = """{"parties":[{"id":"demo-owner","name":"Shah Textiles"},{"id":"demo-worker","name":"Surat Dye Works"}]}"""
    const val QUALITIES = """{"qualities":[{"kind":"quality","name":"150/48","id":"demo-quality-1"},{"kind":"quality","name":"75/36","id":"demo-quality-2"}]}"""
    const val MASTERS_COLOR = """{"records":[{"kind":"color","name":"Maroon","id":"demo-color"},{"kind":"color","name":"SKY","id":"demo-color-sky"}]}"""
    const val MASTERS_PARTY = """{"records":[{"kind":"party","name":"Shah Textiles","address":"Shah Textiles","gstin":"24ABCDE1234F1Z5","mobile":"+919876543220","locations":[{"id":"loc-1","address":"Plot 12, GIDC"}],"city":"Surat","state":"Gujarat","id":"demo-owner"}]}"""
    const val MASTER_SAVE = """{"record":{"kind":"color","name":"Teal","id":"new-color"}}"""
    const val ORDER_LINE = """{"id":"line-1","position":0,"denier":"150/48","colorId":"demo-color","colorName":"Maroon","jobWorkerId":"demo-worker","jobWorkerName":"Surat Dye Works","targetKg":100,"targetCones":null,"notes":null,"status":"open","statusReason":null,"statusChangedAt":null}"""
    const val ORDER = """{"id":"order-1","companyId":"demo-company","number":2,"date":"2026-12-14","dueDate":null,"partyId":"demo-owner","partyName":"Shah Textiles","deliveryLocationId":null,"deliveryLocationName":null,"deliveryLocationAddress":null,"notes":null,"status":"open","statusReason":null,"statusChangedAt":null,"revision":1,"lines":[$ORDER_LINE],"progress":{"orderedKg":100,"orderedCones":0,"sentKg":0,"sentCones":0,"receivedKg":0,"receivedCones":0,"dispatchedKg":0,"dispatchedCones":0},"createdAt":"2026-12-25T15:35:56.225Z","updatedAt":"2026-12-25T15:35:56.225Z"}"""
    const val ORDER_ENVELOPE = """{"order":$ORDER,"linkedRecords":[{"kind":"challan","id":"ch-1","number":"DC1-2","date":"2026-12-25","partyName":"Shah Textiles","netKg":9.75,"cones":10,"status":"delivery"}]}"""
    const val ORDER_PAGE = """{"orders":[$ORDER],"nextCursor":null,"prevCursor":null,"summary":{"totalMatching":1,"openCount":1,"inProgressCount":0,"completedCount":0,"cancelledCount":0}}"""
    const val ORDER_SECOND = """{"id":"order-2","companyId":"demo-company","number":3,"date":"2026-12-13","dueDate":null,"partyId":"demo-owner","partyName":"Mehta Fabrics","deliveryLocationId":null,"deliveryLocationName":null,"deliveryLocationAddress":null,"notes":null,"status":"open","statusReason":null,"statusChangedAt":null,"revision":1,"lines":[$ORDER_LINE],"progress":{"orderedKg":100,"orderedCones":0,"sentKg":0,"sentCones":0,"receivedKg":0,"receivedCones":0,"dispatchedKg":0,"dispatchedCones":0},"createdAt":"2026-12-25T15:35:56.225Z","updatedAt":"2026-12-25T15:35:56.225Z"}"""
    const val ORDER_PAGE_SECOND = """{"orders":[$ORDER_SECOND],"nextCursor":null,"prevCursor":null,"summary":{"totalMatching":2,"openCount":2,"inProgressCount":0,"completedCount":0,"cancelledCount":0}}"""
    const val ORDER_PAGE_WITH_CURSOR = """{"orders":[$ORDER],"nextCursor":{"date":"2026-12-14","id":"order-1"},"prevCursor":null,"summary":{"totalMatching":2,"openCount":2,"inProgressCount":0,"completedCount":0,"cancelledCount":0}}"""
    const val OVERVIEW = """{"allowed":{"orders":true,"job_work":true,"challans":true},"summary":{"ordersCount":1,"jobWorkCount":1,"jobWorkPendingKg":12,"challansCount":1,"challansNetKg":19},"orders":{"items":[$ORDER]},"job_work":{"records":[{"id":"jw-1","companyId":"demo-company","date":"2026-12-13","dueDate":"2026-12-27","jobWorkerId":"demo-worker","jobWorkerName":"Surat Dye Works","orderId":"order-1","orderNo":"ORD-2","remarks":"Second lot.","sendNo":"JW1-2","totalRows":2,"totalBags":2,"totalCones":16,"totalGrossKg":16.5,"totalLessKg":0.5,"totalNetKg":16,"receivedGoodKg":9.6,"receivedRejectKg":1.9,"receivedCones":8,"pendingKg":4.5,"pendingStatus":"partial"}]},"challans":{"records":[{"id":"ch-1","companyId":"demo-company","challanType":"delivery","seriesCode":"DC1","date":"2026-12-25","partyId":"demo-owner","partyName":"Shah Textiles","orderId":"order-1","orderNo":"ORD-2","challanNo":"DC1-2","totalRows":1,"totalBags":1,"totalCones":10,"totalGrossKg":10,"totalLessKg":0.25,"totalNetKg":9.75}]}}"""
    const val DEVICES = """{"devices":[{"id":"d1","label":"Android phone","platform":"android","userAgent":"Android","lastSeenAt":"2026-12-25T15:35:56.208Z","isCurrent":true},{"id":"d2","label":"Factory computer","platform":"desktop","userAgent":"Windows","lastSeenAt":"2026-12-24T13:40:44.208Z","isCurrent":false}]}"""
    const val QR_START = """{"code":"KSYN-DEMK-2226-ABCD","claimSecret":"demo-claim-secret-0123456789abcdefghij01234","payload":"https://example.test/login/scan/22222222-2222-4222-8222-222222222222","expiresAt":"2027-01-24T15:35:56.226Z","ticket":"qr-ticket"}"""
    const val QR_STATUS_OK = """{"status":"ok","token":"demo-session-token-0123456789abcdefghij0123","user":$USER}"""
    const val QR_INFO = """{"id":"22222222-2222-4222-8222-222222222222","status":"pending","deviceLabel":"Pixel 9","platform":"android","expiresAt":"2026-12-25T16:00:00.000Z","accountName":"Demo user"}"""
    const val QR_APPROVE = """{"grantedTo":"u1","grantedName":"Demo user","grantedSelf":true}"""
    const val ERROR_UNAUTHORIZED = """{"error":"unauthorized"}"""
    const val ERROR_UPDATE = """{"error":"update_required","minVersion":"2.0"}"""
    const val ERROR_NAME_TAKEN = """{"error":"master_name_taken"}"""
}
