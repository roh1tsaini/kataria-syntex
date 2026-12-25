package com.katariasyntex.bizapp.threads.core.data

import androidx.room.Dao
import androidx.room.Database
import androidx.room.Entity
import androidx.room.PrimaryKey
import androidx.room.Query
import androidx.room.RoomDatabase
import androidx.room.Upsert

@Entity(tableName = "overview_cache")
data class OverviewCacheEntity(
    @PrimaryKey val companyId: String,
    val payload: String,
    val updatedAt: Long,
)

@Entity(tableName = "orders_cache")
data class OrdersCacheEntity(
    @PrimaryKey val companyId: String,
    val payload: String,
    val updatedAt: Long,
)

@Entity(tableName = "order_detail_cache")
data class OrderDetailCacheEntity(
    @PrimaryKey val orderId: String,
    val companyId: String,
    val payload: String,
    val updatedAt: Long,
)

@Entity(tableName = "masters_cache")
data class MastersCacheEntity(
    @PrimaryKey val cacheKey: String,
    val payload: String,
    val updatedAt: Long,
)

@Entity(tableName = "job_work_sends_cache")
data class JobWorkSendsCacheEntity(
    @PrimaryKey val companyId: String,
    val payload: String,
    val updatedAt: Long,
)

@Entity(tableName = "job_work_receives_cache")
data class JobWorkReceivesCacheEntity(
    @PrimaryKey val companyId: String,
    val payload: String,
    val updatedAt: Long,
)

@Entity(tableName = "job_work_detail_cache")
data class JobWorkDetailCacheEntity(
    @PrimaryKey val cacheKey: String,
    val payload: String,
    val updatedAt: Long,
)

@Entity(tableName = "series_settings_cache")
data class SeriesSettingsCacheEntity(
    @PrimaryKey val companyId: String,
    val payload: String,
    val updatedAt: Long,
)

@Entity(tableName = "challans_cache")
data class ChallansCacheEntity(
    @PrimaryKey val companyId: String,
    val payload: String,
    val updatedAt: Long,
)

@Entity(tableName = "challan_detail_cache")
data class ChallanDetailCacheEntity(
    @PrimaryKey val challanId: String,
    val companyId: String,
    val payload: String,
    val updatedAt: Long,
)

@Entity(tableName = "challan_drafts_cache")
data class ChallanDraftsCacheEntity(
    @PrimaryKey val companyId: String,
    val payload: String,
    val updatedAt: Long,
)

@Entity(tableName = "challan_draft_detail_cache")
data class ChallanDraftDetailCacheEntity(
    @PrimaryKey val draftId: String,
    val companyId: String,
    val payload: String,
    val updatedAt: Long,
)

@Dao
interface CacheDao {
    @Query("SELECT * FROM overview_cache WHERE companyId = :companyId")
    suspend fun overview(companyId: String): OverviewCacheEntity?

    @Upsert
    suspend fun putOverview(entity: OverviewCacheEntity)

    @Query("DELETE FROM overview_cache WHERE companyId = :companyId")
    suspend fun deleteOverview(companyId: String)

    @Query("SELECT * FROM orders_cache WHERE companyId = :companyId")
    suspend fun orders(companyId: String): OrdersCacheEntity?

    @Upsert
    suspend fun putOrders(entity: OrdersCacheEntity)

    @Query("DELETE FROM orders_cache WHERE companyId = :companyId")
    suspend fun deleteOrders(companyId: String)

    @Query("SELECT * FROM order_detail_cache WHERE orderId = :orderId")
    suspend fun orderDetail(orderId: String): OrderDetailCacheEntity?

    @Upsert
    suspend fun putOrderDetail(entity: OrderDetailCacheEntity)

    @Query("DELETE FROM order_detail_cache WHERE orderId = :orderId")
    suspend fun deleteOrderDetail(orderId: String)

    @Query("SELECT * FROM masters_cache WHERE cacheKey = :cacheKey")
    suspend fun masterCache(cacheKey: String): MastersCacheEntity?

    @Upsert
    suspend fun putMasterCache(entity: MastersCacheEntity)

    @Query("DELETE FROM masters_cache WHERE cacheKey = :cacheKey")
    suspend fun deleteMasterCache(cacheKey: String)

    @Query("SELECT * FROM job_work_sends_cache WHERE companyId = :companyId")
    suspend fun jobWorkSends(companyId: String): JobWorkSendsCacheEntity?

    @Upsert
    suspend fun putJobWorkSends(entity: JobWorkSendsCacheEntity)

    @Query("DELETE FROM job_work_sends_cache WHERE companyId = :companyId")
    suspend fun deleteJobWorkSends(companyId: String)

    @Query("SELECT * FROM job_work_receives_cache WHERE companyId = :companyId")
    suspend fun jobWorkReceives(companyId: String): JobWorkReceivesCacheEntity?

    @Upsert
    suspend fun putJobWorkReceives(entity: JobWorkReceivesCacheEntity)

    @Query("DELETE FROM job_work_receives_cache WHERE companyId = :companyId")
    suspend fun deleteJobWorkReceives(companyId: String)

    @Query("SELECT * FROM job_work_detail_cache WHERE cacheKey = :cacheKey")
    suspend fun jobWorkDetail(cacheKey: String): JobWorkDetailCacheEntity?

    @Upsert
    suspend fun putJobWorkDetail(entity: JobWorkDetailCacheEntity)

    @Query("DELETE FROM job_work_detail_cache WHERE cacheKey = :cacheKey")
    suspend fun deleteJobWorkDetail(cacheKey: String)

    @Query("SELECT * FROM series_settings_cache WHERE companyId = :companyId")
    suspend fun seriesSettings(companyId: String): SeriesSettingsCacheEntity?

    @Upsert
    suspend fun putSeriesSettings(entity: SeriesSettingsCacheEntity)

    @Query("DELETE FROM series_settings_cache WHERE companyId = :companyId")
    suspend fun deleteSeriesSettings(companyId: String)

    @Query("SELECT * FROM challans_cache WHERE companyId = :companyId")
    suspend fun challans(companyId: String): ChallansCacheEntity?

    @Upsert
    suspend fun putChallans(entity: ChallansCacheEntity)

    @Query("DELETE FROM challans_cache WHERE companyId = :companyId")
    suspend fun deleteChallans(companyId: String)

    @Query("SELECT * FROM challan_detail_cache WHERE challanId = :challanId")
    suspend fun challanDetail(challanId: String): ChallanDetailCacheEntity?

    @Upsert
    suspend fun putChallanDetail(entity: ChallanDetailCacheEntity)

    @Query("DELETE FROM challan_detail_cache WHERE challanId = :challanId")
    suspend fun deleteChallanDetail(challanId: String)

    @Query("SELECT * FROM challan_drafts_cache WHERE companyId = :companyId")
    suspend fun challanDrafts(companyId: String): ChallanDraftsCacheEntity?

    @Upsert
    suspend fun putChallanDrafts(entity: ChallanDraftsCacheEntity)

    @Query("DELETE FROM challan_drafts_cache WHERE companyId = :companyId")
    suspend fun deleteChallanDrafts(companyId: String)

    @Query("SELECT * FROM challan_draft_detail_cache WHERE draftId = :draftId")
    suspend fun challanDraftDetail(draftId: String): ChallanDraftDetailCacheEntity?

    @Upsert
    suspend fun putChallanDraftDetail(entity: ChallanDraftDetailCacheEntity)

    @Query("DELETE FROM challan_draft_detail_cache WHERE draftId = :draftId")
    suspend fun deleteChallanDraftDetail(draftId: String)
}

@Database(
    entities = [
        OverviewCacheEntity::class,
        OrdersCacheEntity::class,
        OrderDetailCacheEntity::class,
        MastersCacheEntity::class,
        JobWorkSendsCacheEntity::class,
        JobWorkReceivesCacheEntity::class,
        JobWorkDetailCacheEntity::class,
        SeriesSettingsCacheEntity::class,
        ChallansCacheEntity::class,
        ChallanDetailCacheEntity::class,
        ChallanDraftsCacheEntity::class,
        ChallanDraftDetailCacheEntity::class,
    ],
    version = 3,
    exportSchema = false,
)
abstract class AppDatabase : RoomDatabase() {
    abstract fun cacheDao(): CacheDao
}
