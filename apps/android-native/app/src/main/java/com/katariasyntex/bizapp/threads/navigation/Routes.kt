package com.katariasyntex.bizapp.threads.navigation

import kotlinx.serialization.Serializable

@Serializable
data object HomeRoute

@Serializable
data object OrdersRoute

@Serializable
data class OrderDetailRoute(val id: String)

@Serializable
data object JobWorkRoute

@Serializable
data object ChallansRoute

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
