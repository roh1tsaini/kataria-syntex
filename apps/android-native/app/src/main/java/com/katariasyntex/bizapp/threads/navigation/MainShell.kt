package com.katariasyntex.bizapp.threads.navigation

import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.NavigationRail
import androidx.compose.material3.NavigationRailItem
import androidx.compose.material3.NavigationRailItemDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import androidx.navigation.toRoute
import com.katariasyntex.bizapp.threads.core.data.AppSettings
import com.katariasyntex.bizapp.threads.core.data.ThemeMode
import com.katariasyntex.bizapp.threads.core.designsystem.ComfortaaFamily
import com.katariasyntex.bizapp.threads.core.designsystem.LoadingState
import com.katariasyntex.bizapp.threads.core.designsystem.LocalThreadsColors
import com.katariasyntex.bizapp.threads.core.designsystem.OfflineBanner
import com.katariasyntex.bizapp.threads.core.designsystem.PrimaryButton
import com.katariasyntex.bizapp.threads.core.designsystem.ScreenNotice
import com.katariasyntex.bizapp.threads.core.designsystem.SecondaryButton
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsIcons
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsMotion
import com.katariasyntex.bizapp.threads.core.network.AuthUserDto
import com.katariasyntex.bizapp.threads.core.network.MasterRecordDto
import com.katariasyntex.bizapp.threads.feature.auth.ScanApproveScreen
import com.katariasyntex.bizapp.threads.feature.challans.ChallanDetailScreen
import com.katariasyntex.bizapp.threads.feature.challans.ChallanFormScreen
import com.katariasyntex.bizapp.threads.feature.challans.ChallansScreen
import com.katariasyntex.bizapp.threads.feature.home.HomeScreen
import com.katariasyntex.bizapp.threads.feature.jobwork.JobWorkReceiveDetailScreen
import com.katariasyntex.bizapp.threads.feature.jobwork.JobWorkReceiveFormScreen
import com.katariasyntex.bizapp.threads.feature.jobwork.JobWorkScreen
import com.katariasyntex.bizapp.threads.feature.jobwork.JobWorkSendDetailScreen
import com.katariasyntex.bizapp.threads.feature.jobwork.JobWorkSendFormScreen
import com.katariasyntex.bizapp.threads.feature.jobwork.JobWorkSeriesScreen
import com.katariasyntex.bizapp.threads.feature.masters.MasterFormScreen
import com.katariasyntex.bizapp.threads.feature.masters.MastersScreen
import com.katariasyntex.bizapp.threads.feature.orders.OrderDetailScreen
import com.katariasyntex.bizapp.threads.feature.orders.OrderFormScreen
import com.katariasyntex.bizapp.threads.feature.orders.OrdersScreen
import com.katariasyntex.bizapp.threads.feature.settings.SettingsScreen

private data class NavItem(val label: String, val icon: ImageVector, val route: Any)

private val bottomItems = listOf(
    NavItem("Home", ThreadsIcons.Home, HomeRoute),
    NavItem("Orders", ThreadsIcons.ReceiptLong, OrdersRoute),
    NavItem("Job work", ThreadsIcons.Send, JobWorkRoute),
    NavItem("Challans", ThreadsIcons.Description, ChallansRoute),
)

private val moreItems = listOf(
    NavItem("Match & Analysis", ThreadsIcons.Insights, AnalysisRoute),
    NavItem("Masters", ThreadsIcons.Category, MastersRoute),
    NavItem("Color recipes", ThreadsIcons.Palette, ColorRecipesRoute),
    NavItem("Recycle bin", ThreadsIcons.Delete, RecycleBinRoute),
    NavItem("Settings", ThreadsIcons.Settings, SettingsRoute),
)

private val railItems = bottomItems + moreItems

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MainShell(
    user: AuthUserDto,
    settings: AppSettings,
    online: Boolean,
    onSetTheme: (ThemeMode) -> Unit,
    onSetTextSize: (Int) -> Unit,
    onSignOut: () -> Unit,
    shellViewModel: ShellViewModel = hiltViewModel(),
) {
    val colors = LocalThreadsColors.current
    val navController = rememberNavController()
    val backStackEntry by navController.currentBackStackEntryAsState()
    val destination = backStackEntry?.destination
    val wide = LocalConfiguration.current.screenWidthDp >= 600
    val companies by shellViewModel.companies.collectAsStateWithLifecycle()
    val activeCompanyId by shellViewModel.activeCompanyId.collectAsStateWithLifecycle()
    val companiesLoading by shellViewModel.loading.collectAsStateWithLifecycle()
    val companiesError by shellViewModel.error.collectAsStateWithLifecycle()
    val activeCompany = companies.firstOrNull { it.id == activeCompanyId }
    var moreSheetOpen by remember { mutableStateOf(false) }
    var companySheetOpen by remember { mutableStateOf(false) }
    var overflowOpen by remember { mutableStateOf(false) }
    var confirmSignOut by remember { mutableStateOf(false) }
    val moreSheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val companySheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val snackbarHostState = remember { SnackbarHostState() }

    val isSelected: (Any) -> Boolean = { route ->
        when (route) {
            HomeRoute -> destination?.hasRoute<HomeRoute>() == true
            OrdersRoute -> destination?.hasRoute<OrdersRoute>() == true
            JobWorkRoute -> destination?.hasRoute<JobWorkRoute>() == true
            ChallansRoute -> destination?.hasRoute<ChallansRoute>() == true
            AnalysisRoute -> destination?.hasRoute<AnalysisRoute>() == true
            MastersRoute -> destination?.hasRoute<MastersRoute>() == true
            ColorRecipesRoute -> destination?.hasRoute<ColorRecipesRoute>() == true
            RecycleBinRoute -> destination?.hasRoute<RecycleBinRoute>() == true
            SettingsRoute -> destination?.hasRoute<SettingsRoute>() == true
            else -> false
        }
    }

    val navigateTopLevel: (Any) -> Unit = { route ->
        navController.navigate(route) {
            popUpTo(navController.graph.findStartDestination().id) { saveState = false }
            launchSingleTop = true
        }
    }

    val title = when {
        destination?.hasRoute<HomeRoute>() == true -> "Home"
        destination?.hasRoute<OrdersRoute>() == true -> "Orders"
        destination?.hasRoute<OrderDetailRoute>() == true -> "Order"
        destination?.hasRoute<OrderFormRoute>() == true -> "Order"
        destination?.hasRoute<JobWorkRoute>() == true -> "Job work"
        destination?.hasRoute<JobWorkSendFormRoute>() == true -> "Job Work Challan"
        destination?.hasRoute<JobWorkReceiveFormRoute>() == true -> "Job Work Receive"
        destination?.hasRoute<JobWorkSendDetailRoute>() == true -> "Job Work Challan"
        destination?.hasRoute<JobWorkReceiveDetailRoute>() == true -> "Job Work Receive"
        destination?.hasRoute<JobWorkSeriesRoute>() == true -> "Challan series"
        destination?.hasRoute<ChallansRoute>() == true -> "Challans"
        destination?.hasRoute<ChallanDetailRoute>() == true -> "Challan"
        destination?.hasRoute<ChallanFormRoute>() == true -> "Challan"
        destination?.hasRoute<AnalysisRoute>() == true -> "Match & Analysis"
        destination?.hasRoute<MastersRoute>() == true -> "Masters"
        destination?.hasRoute<MasterFormRoute>() == true -> "Master record"
        destination?.hasRoute<ColorRecipesRoute>() == true -> "Color recipes"
        destination?.hasRoute<RecycleBinRoute>() == true -> "Recycle bin"
        destination?.hasRoute<SettingsRoute>() == true -> "Settings"
        destination?.hasRoute<ScanApproveRoute>() == true -> "Sign in device"
        destination?.hasRoute<ComingSoonRoute>() == true -> backStackEntry?.toRoute<ComingSoonRoute>()?.title ?: "Coming soon"
        else -> "threads."
    }

    Scaffold(
        containerColor = colors.background,
        contentColor = colors.foreground,
        snackbarHost = { SnackbarHost(snackbarHostState) },
        topBar = {
            TopAppBar(
                title = {
                    Text(
                        title,
                        style = MaterialTheme.typography.titleLarge,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                },
                colors = TopAppBarDefaults.topAppBarColors(
                    containerColor = colors.background,
                    scrolledContainerColor = colors.background,
                    titleContentColor = colors.foreground,
                    actionIconContentColor = colors.foreground,
                ),
                actions = {
                    CompanyChip(
                        name = activeCompany?.name ?: "Company",
                        onClick = { companySheetOpen = true },
                    )
                    IconButton(onClick = { navController.navigate(ComingSoonRoute("Search")) }) {
                        Icon(ThreadsIcons.Search, contentDescription = "Search")
                    }
                    IconButton(onClick = { navController.navigate(ComingSoonRoute("Calculator")) }) {
                        Icon(ThreadsIcons.Calculate, contentDescription = "Calculator")
                    }
                    Box {
                        IconButton(onClick = { overflowOpen = true }) {
                            Icon(ThreadsIcons.MoreVert, contentDescription = "More actions")
                        }
                        DropdownMenu(expanded = overflowOpen, onDismissRequest = { overflowOpen = false }) {
                            DropdownMenuItem(
                                text = { Text("Masters") },
                                onClick = {
                                    overflowOpen = false
                                    navigateTopLevel(MastersRoute)
                                },
                            )
                            DropdownMenuItem(
                                text = { Text("Settings") },
                                onClick = {
                                    overflowOpen = false
                                    navigateTopLevel(SettingsRoute)
                                },
                            )
                            DropdownMenuItem(
                                text = { Text("Sign out") },
                                onClick = {
                                    overflowOpen = false
                                    confirmSignOut = true
                                },
                            )
                        }
                    }
                },
            )
        },
        bottomBar = {
            if (!wide) {
                NavigationBar(
                    containerColor = colors.sidebar,
                    contentColor = colors.foreground,
                    tonalElevation = 0.dp,
                ) {
                    bottomItems.forEach { item ->
                        NavigationBarItem(
                            selected = isSelected(item.route),
                            onClick = { navigateTopLevel(item.route) },
                            icon = { Icon(item.icon, contentDescription = null) },
                            label = {
                                Text(
                                    item.label,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                    style = MaterialTheme.typography.labelSmall,
                                )
                            },
                            colors = NavigationBarItemDefaults.colors(
                                selectedIconColor = colors.primary,
                                selectedTextColor = colors.primary,
                                indicatorColor = colors.accent,
                                unselectedIconColor = colors.mutedForeground,
                                unselectedTextColor = colors.mutedForeground,
                            ),
                        )
                    }
                    NavigationBarItem(
                        selected = moreItems.any { isSelected(it.route) },
                        onClick = { moreSheetOpen = true },
                        icon = { Icon(ThreadsIcons.MoreHoriz, contentDescription = null) },
                        label = { Text("More", style = MaterialTheme.typography.labelSmall) },
                        colors = NavigationBarItemDefaults.colors(
                            selectedIconColor = colors.primary,
                            selectedTextColor = colors.primary,
                            indicatorColor = colors.accent,
                            unselectedIconColor = colors.mutedForeground,
                            unselectedTextColor = colors.mutedForeground,
                        ),
                    )
                }
            }
        },
    ) { padding ->
        Row(modifier = Modifier.padding(padding).fillMaxSize()) {
            if (wide) {
                NavigationRail(
                    containerColor = colors.sidebar,
                    contentColor = colors.foreground,
                    modifier = Modifier.fillMaxHeight(),
                    header = {
                        Text(
                            "threads.",
                            style = MaterialTheme.typography.titleMedium,
                            fontFamily = ComfortaaFamily,
                            fontWeight = FontWeight.Bold,
                            color = colors.primary,
                            modifier = Modifier.padding(vertical = 12.dp),
                        )
                    },
                ) {
                    Column(modifier = Modifier.verticalScroll(rememberScrollState())) {
                        railItems.forEach { item ->
                            NavigationRailItem(
                                selected = isSelected(item.route),
                                onClick = { navigateTopLevel(item.route) },
                                icon = { Icon(item.icon, contentDescription = null) },
                                label = {
                                    Text(
                                        item.label,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                        style = MaterialTheme.typography.labelSmall,
                                    )
                                },
                                colors = NavigationRailItemDefaults.colors(
                                    selectedIconColor = colors.primary,
                                    selectedTextColor = colors.primary,
                                    indicatorColor = colors.accent,
                                    unselectedIconColor = colors.mutedForeground,
                                    unselectedTextColor = colors.mutedForeground,
                                ),
                            )
                        }
                    }
                }
            }
            Column(modifier = Modifier.weight(1f).fillMaxHeight()) {
                if (!online) OfflineBanner()
                NavHost(
                    navController = navController,
                    startDestination = HomeRoute,
                    modifier = Modifier.fillMaxSize(),
                    enterTransition = {
                        fadeIn(tween(ThreadsMotion.ENTER_MS, easing = ThreadsMotion.Emphasized)) +
                            slideInHorizontally(tween(ThreadsMotion.NAVIGATION_MS, easing = ThreadsMotion.Emphasized)) { it / 10 }
                    },
                    exitTransition = {
                        fadeOut(tween(ThreadsMotion.EXIT_MS, easing = ThreadsMotion.Exit)) +
                            slideOutHorizontally(tween(ThreadsMotion.NAVIGATION_MS, easing = ThreadsMotion.Exit)) { -it / 12 }
                    },
                    popEnterTransition = {
                        fadeIn(tween(ThreadsMotion.ENTER_MS, easing = ThreadsMotion.Emphasized)) +
                            slideInHorizontally(tween(ThreadsMotion.NAVIGATION_MS, easing = ThreadsMotion.Emphasized)) { -it / 10 }
                    },
                    popExitTransition = {
                        fadeOut(tween(ThreadsMotion.EXIT_MS, easing = ThreadsMotion.Exit)) +
                            slideOutHorizontally(tween(ThreadsMotion.NAVIGATION_MS, easing = ThreadsMotion.Exit)) { it / 12 }
                    },
                ) {
                    composable<HomeRoute> {
                        HomeScreen(
                            companyId = activeCompanyId,
                            online = online,
                            onOpenOrder = { navController.navigate(OrderDetailRoute(it)) },
                            onOpenOrders = { navigateTopLevel(OrdersRoute) },
                            onOpenMasters = { navigateTopLevel(MastersRoute) },
                            onAddCompany = { navController.navigate(MasterFormRoute("company", null)) },
                            onOpenComingSoon = { navController.navigate(ComingSoonRoute(it)) },
                        )
                    }
                    composable<OrdersRoute> {
                        OrdersScreen(
                            companyId = activeCompanyId,
                            online = online,
                            onOpenOrder = { navController.navigate(OrderDetailRoute(it)) },
                            onNewOrder = { navController.navigate(OrderFormRoute()) },
                            onAddCompany = { navController.navigate(MasterFormRoute("company", null)) },
                        )
                    }
                    composable<OrderDetailRoute> { entry ->
                        val route = entry.toRoute<OrderDetailRoute>()
                        OrderDetailScreen(
                            orderId = route.id,
                            companyId = activeCompanyId,
                            online = online,
                            onBack = { navController.popBackStack() },
                            onEdit = { navController.navigate(OrderFormRoute(route.id)) },
                        )
                    }
                    composable<OrderFormRoute> { entry ->
                        val route = entry.toRoute<OrderFormRoute>()
                        OrderFormScreen(
                            orderId = route.id,
                            companyId = activeCompanyId,
                            online = online,
                            onBack = { navController.popBackStack() },
                            onSaved = { order ->
                                if (route.id == null) {
                                    navController.navigate(OrderDetailRoute(order.id)) {
                                        popUpTo<OrderFormRoute> { inclusive = true }
                                    }
                                } else {
                                    navController.popBackStack()
                                }
                            },
                        )
                    }
                    composable<JobWorkRoute> {
                        JobWorkScreen(
                            companyId = activeCompanyId,
                            online = online,
                            onOpenSend = { navController.navigate(JobWorkSendDetailRoute(it)) },
                            onOpenReceive = { navController.navigate(JobWorkReceiveDetailRoute(it)) },
                            onNewSend = { navController.navigate(JobWorkSendFormRoute()) },
                            onNewReceive = { navController.navigate(JobWorkReceiveFormRoute()) },
                            onReceiveBack = { sendId -> navController.navigate(JobWorkReceiveFormRoute(sendId = sendId)) },
                            onOpenSeries = { navController.navigate(JobWorkSeriesRoute) },
                            onAddCompany = { navController.navigate(MasterFormRoute("company", null)) },
                        )
                    }
                    composable<JobWorkSendFormRoute> { entry ->
                        val route = entry.toRoute<JobWorkSendFormRoute>()
                        JobWorkSendFormScreen(
                            sendId = route.id,
                            initialOrderId = route.orderId,
                            companyId = activeCompanyId,
                            online = online,
                            onBack = { navController.popBackStack() },
                            onSaved = { navController.popBackStack() },
                        )
                    }
                    composable<JobWorkReceiveFormRoute> { entry ->
                        val route = entry.toRoute<JobWorkReceiveFormRoute>()
                        JobWorkReceiveFormScreen(
                            receiveId = route.id,
                            initialSendId = route.sendId,
                            companyId = activeCompanyId,
                            online = online,
                            onBack = { navController.popBackStack() },
                            onSaved = { navController.popBackStack() },
                        )
                    }
                    composable<JobWorkSendDetailRoute> { entry ->
                        val route = entry.toRoute<JobWorkSendDetailRoute>()
                        JobWorkSendDetailScreen(
                            sendId = route.id,
                            companyId = activeCompanyId,
                            online = online,
                            onBack = { navController.popBackStack() },
                            onEdit = { navController.navigate(JobWorkSendFormRoute(route.id)) },
                            onReceiveBack = { navController.navigate(JobWorkReceiveFormRoute(sendId = route.id)) },
                            onOpenOrder = { navController.navigate(OrderDetailRoute(it)) },
                        )
                    }
                    composable<JobWorkReceiveDetailRoute> { entry ->
                        val route = entry.toRoute<JobWorkReceiveDetailRoute>()
                        JobWorkReceiveDetailScreen(
                            receiveId = route.id,
                            companyId = activeCompanyId,
                            online = online,
                            onBack = { navController.popBackStack() },
                            onEdit = { navController.navigate(JobWorkReceiveFormRoute(route.id)) },
                            onOpenSend = { navController.navigate(JobWorkSendDetailRoute(it)) },
                            onOpenOrder = { navController.navigate(OrderDetailRoute(it)) },
                        )
                    }
                    composable<JobWorkSeriesRoute> {
                        JobWorkSeriesScreen(
                            companyId = activeCompanyId,
                            online = online,
                            onBack = { navController.popBackStack() },
                        )
                    }
                    composable<ChallansRoute> {
                        ChallansScreen(
                            companyId = activeCompanyId,
                            online = online,
                            onOpenChallan = { navController.navigate(ChallanDetailRoute(it)) },
                            onNewChallan = { navController.navigate(ChallanFormRoute()) },
                            onOpenDraft = { navController.navigate(ChallanFormRoute(draftId = it)) },
                            onOpenSeries = { navController.navigate(JobWorkSeriesRoute) },
                            onAddCompany = { navController.navigate(MasterFormRoute("company", null)) },
                        )
                    }
                    composable<ChallanDetailRoute> { entry ->
                        val route = entry.toRoute<ChallanDetailRoute>()
                        ChallanDetailScreen(
                            challanId = route.id,
                            companyId = activeCompanyId,
                            online = online,
                            autoPrint = route.autoPrint,
                            onBack = { navController.popBackStack() },
                            onEdit = { navController.navigate(ChallanFormRoute(id = route.id)) },
                            onOpenOrder = { navController.navigate(OrderDetailRoute(it)) },
                        )
                    }
                    composable<ChallanFormRoute> { entry ->
                        val route = entry.toRoute<ChallanFormRoute>()
                        ChallanFormScreen(
                            challanId = route.id,
                            draftId = route.draftId,
                            initialOrderId = route.orderId,
                            companyId = activeCompanyId,
                            online = online,
                            onBack = { navController.popBackStack() },
                            onSaved = { id, printAfterSave ->
                                if (route.id != null) {
                                    navController.navigate(ChallanDetailRoute(id, autoPrint = printAfterSave)) {
                                        popUpTo<ChallanDetailRoute> { inclusive = true }
                                    }
                                } else {
                                    navController.navigate(ChallanDetailRoute(id, autoPrint = printAfterSave)) {
                                        popUpTo<ChallanFormRoute> { inclusive = true }
                                    }
                                }
                            },
                            onDraftSaved = { navController.popBackStack() },
                        )
                    }
                    composable<AnalysisRoute> { ComingSoonScreen("Match & Analysis") }
                    composable<MastersRoute> {
                        MastersScreen(
                            online = online,
                            onOpenMaster = { kind, id -> navController.navigate(MasterFormRoute(kind, id)) },
                        )
                    }
                    composable<MasterFormRoute> { entry ->
                        val route = entry.toRoute<MasterFormRoute>()
                        MasterFormScreen(
                            kind = route.kind,
                            id = route.id,
                            onBack = { navController.popBackStack() },
                            onDone = { navController.popBackStack() },
                        )
                    }
                    composable<ColorRecipesRoute> { ComingSoonScreen("Color recipes") }
                    composable<RecycleBinRoute> { ComingSoonScreen("Recycle bin") }
                    composable<SettingsRoute> {
                        SettingsScreen(
                            user = user,
                            settings = settings,
                            online = online,
                            companies = companies,
                            activeCompanyId = activeCompanyId,
                            onSetTheme = onSetTheme,
                            onSetTextSize = onSetTextSize,
                            onSelectCompany = shellViewModel::selectCompany,
                            onSignOut = onSignOut,
                            onScanDevice = { navController.navigate(ScanApproveRoute) },
                        )
                    }
                    composable<ScanApproveRoute> {
                        ScanApproveScreen(onClose = { navController.popBackStack() })
                    }
                    composable<ComingSoonRoute> { entry ->
                        val route = entry.toRoute<ComingSoonRoute>()
                        ComingSoonScreen(route.title, onBack = { navController.popBackStack() })
                    }
                }
            }
        }
    }

    if (moreSheetOpen) {
        ModalBottomSheet(
            onDismissRequest = { moreSheetOpen = false },
            sheetState = moreSheetState,
            containerColor = colors.card,
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp)
                    .padding(bottom = 28.dp),
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                Text(
                    "More",
                    style = MaterialTheme.typography.titleLarge,
                    color = colors.foreground,
                    modifier = Modifier.padding(horizontal = 8.dp, vertical = 8.dp),
                )
                moreItems.forEach { item ->
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(MaterialTheme.shapes.medium)
                            .clickable {
                                moreSheetOpen = false
                                navigateTopLevel(item.route)
                            }
                            .padding(horizontal = 12.dp, vertical = 14.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        Icon(item.icon, contentDescription = null, tint = colors.primary)
                        Text(item.label, style = MaterialTheme.typography.bodyLarge, color = colors.foreground)
                    }
                }
            }
        }
    }

    if (companySheetOpen) {
        ModalBottomSheet(
            onDismissRequest = { companySheetOpen = false },
            sheetState = companySheetState,
            containerColor = colors.card,
        ) {
            CompanySheet(
                companies = companies,
                activeCompanyId = activeCompanyId,
                loading = companiesLoading,
                error = companiesError,
                onRetry = shellViewModel::load,
                onSelect = { company ->
                    shellViewModel.selectCompany(company)
                    companySheetOpen = false
                },
                onAddCompany = {
                    companySheetOpen = false
                    navController.navigate(MasterFormRoute("company", null))
                },
            )
        }
    }

    if (confirmSignOut) {
        AlertDialog(
            onDismissRequest = { confirmSignOut = false },
            containerColor = colors.card,
            title = { Text("Sign out?") },
            text = { Text("You will need to sign in again on this device.") },
            confirmButton = {
                PrimaryButton(
                    text = "Sign out",
                    onClick = {
                        confirmSignOut = false
                        onSignOut()
                    },
                    destructive = true,
                )
            },
            dismissButton = {
                SecondaryButton(text = "Cancel", onClick = { confirmSignOut = false })
            },
        )
    }
}

@Composable
private fun CompanyChip(name: String, onClick: () -> Unit) {
    val colors = LocalThreadsColors.current
    Surface(
        onClick = onClick,
        shape = CircleShape,
        color = colors.card,
        border = BorderStroke(1.dp, colors.border),
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Icon(ThreadsIcons.Domain, contentDescription = null, tint = colors.primary, modifier = Modifier.size(16.dp))
            Text(
                name,
                style = MaterialTheme.typography.labelMedium,
                color = colors.foreground,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.widthIn(max = 110.dp),
            )
            Icon(ThreadsIcons.ArrowDropDown, contentDescription = null, tint = colors.mutedForeground, modifier = Modifier.size(18.dp))
        }
    }
}

@Composable
private fun CompanySheet(
    companies: List<MasterRecordDto>,
    activeCompanyId: String?,
    loading: Boolean,
    error: String?,
    onRetry: () -> Unit,
    onSelect: (MasterRecordDto) -> Unit,
    onAddCompany: () -> Unit,
) {
    val colors = LocalThreadsColors.current
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 20.dp)
            .padding(bottom = 28.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text("Company", style = MaterialTheme.typography.titleLarge, color = colors.foreground)
        if (error != null && companies.isEmpty()) {
            ScreenNotice(text = error, actionLabel = "Try again", onAction = onRetry)
        }
        when {
            loading && companies.isEmpty() -> LoadingState("Loading companies…")
            companies.isEmpty() -> {
                Text("No companies yet", style = MaterialTheme.typography.bodySmall, color = colors.mutedForeground)
                PrimaryButton(text = "Add company", onClick = onAddCompany, modifier = Modifier.fillMaxWidth())
            }
            else -> companies.forEach { company ->
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(MaterialTheme.shapes.medium)
                        .clickable { onSelect(company) }
                        .padding(horizontal = 8.dp, vertical = 12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Icon(
                        if (company.id == activeCompanyId) ThreadsIcons.CheckCircle else ThreadsIcons.Domain,
                        contentDescription = null,
                        tint = if (company.id == activeCompanyId) colors.primary else colors.mutedForeground,
                    )
                    Text(
                        company.name,
                        style = MaterialTheme.typography.bodyLarge,
                        color = colors.foreground,
                        modifier = Modifier.weight(1f),
                    )
                }
            }
        }
    }
}
