package com.katariasyntex.bizapp.threads.navigation

import kotlinx.serialization.Serializable

@Serializable
data object HomeRoute

@Serializable
data object OrdersRoute

@Serializable
data class OrderDetailRoute(val id: String)

@Serializable
data class OrderFormRoute(val id: String? = null)

@Serializable
data object JobWorkRoute

@Serializable
data class JobWorkSendFormRoute(val id: String? = null, val orderId: String? = null)

@Serializable
data class JobWorkReceiveFormRoute(val id: String? = null, val sendId: String? = null)

@Serializable
data class JobWorkSendDetailRoute(val id: String)

@Serializable
data class JobWorkReceiveDetailRoute(val id: String)

@Serializable
data object JobWorkSeriesRoute

@Serializable
data object ChallansRoute

@Serializable
data class ChallanDetailRoute(val id: String, val autoPrint: Boolean = false)

@Serializable
data class ChallanFormRoute(val id: String? = null, val draftId: String? = null, val orderId: String? = null)

@Serializable
data object AnalysisRoute

@Serializable
data object MastersRoute

@Serializable
data class MasterFormRoute(val kind: String, val id: String? = null)

@Serializable
data object ColorRecipesRoute

@Serializable
data object RecycleBinRoute

@Serializable
data object SettingsRoute

@Serializable
data object ScanApproveRoute

@Serializable
data class ComingSoonRoute(val title: String)
