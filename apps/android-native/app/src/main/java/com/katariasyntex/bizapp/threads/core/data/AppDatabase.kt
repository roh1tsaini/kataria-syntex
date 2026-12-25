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
}

@Database(
    entities = [
        OverviewCacheEntity::class,
        OrdersCacheEntity::class,
        OrderDetailCacheEntity::class,
        MastersCacheEntity::class,
    ],
    version = 1,
    exportSchema = false,
)
abstract class AppDatabase : RoomDatabase() {
    abstract fun cacheDao(): CacheDao
}
