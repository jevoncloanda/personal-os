package com.jevon.personalos.ui

import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.createSavedStateHandle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.compose.*
import com.jevon.personalos.BuildConfig
import com.jevon.personalos.PersonalOsApplication
import com.jevon.personalos.backup.BackupViewModel
import com.jevon.personalos.cloud.CloudViewModel
import com.jevon.personalos.data.*
import com.jevon.personalos.money.MoneyViewModel
import com.jevon.personalos.schedule.RecordTarget
import com.jevon.personalos.schedule.ScheduleViewModel
import com.jevon.personalos.subscriptions.SubscriptionViewModel
import com.jevon.personalos.today.*

private enum class Destination(val route: String, val label: String, val icon: ImageVector) {
    TODAY("today", "Today", AppIcons.Today),
    MONEY("money", "Money", AppIcons.AccountBalanceWallet),
    SCHEDULE("schedule", "Schedule", AppIcons.CalendarMonth),
    LIBRARY("library", "Library", AppIcons.MenuBook),
    SETTINGS("settings", "Settings", AppIcons.Settings),
}

@Composable
fun PersonalOsApp(
    model: TodayViewModel,
    settings: Settings,
    externalTarget: RecordTarget? = null,
    externalDestination: String? = null,
    externalQuickReturn: Boolean = false,
    onReturnToLauncher: () -> Unit = {},
    externalHandled: () -> Unit = {},
) {
    SystemBarAppearance()
    val money: MoneyViewModel = viewModel()
    val application = LocalContext.current.applicationContext as PersonalOsApplication
    val library: com.jevon.personalos.library.LibraryViewModel = viewModel(factory = viewModelFactory { initializer {
        com.jevon.personalos.library.LibraryViewModel(application.database, createSavedStateHandle())
    } })
    val subscriptions: SubscriptionViewModel = viewModel(factory = viewModelFactory { initializer { SubscriptionViewModel(application.database) } })
    val schedule: ScheduleViewModel = viewModel(factory = viewModelFactory { initializer { ScheduleViewModel(application.database) } })
    val backup: BackupViewModel = viewModel(factory = viewModelFactory { initializer {
        BackupViewModel(application.database, application.contentResolver, BuildConfig.VERSION_NAME)
    } })
    val state by model.state.collectAsStateWithLifecycle()
    val settingsError by model.settingsError.collectAsStateWithLifecycle()
    val nav = rememberNavController()
    val backDispatcher = androidx.activity.compose.LocalOnBackPressedDispatcherOwner.current?.onBackPressedDispatcher
    val backStack by nav.currentBackStackEntryAsState()
    val route = backStack?.destination?.route ?: "today"
    val current = Destination.entries.firstOrNull { it.route == route } ?: Destination.MONEY
    val snackbars = remember { SnackbarHostState() }
    var quickAdd by rememberSaveable { mutableStateOf(false) }
    var requestedMoney by rememberSaveable { mutableStateOf<String?>(null) }
    var requestedSubscription by rememberSaveable { mutableStateOf<String?>(null) }
    var requestedLibrary by rememberSaveable { mutableStateOf<String?>(null) }
    var scheduleDomain by rememberSaveable { mutableStateOf<String?>(null) }
    var scheduleId by rememberSaveable { mutableStateOf("") }
    var scheduleDay by rememberSaveable { mutableStateOf<Long?>(null) }
    var scheduleQuickReturn by rememberSaveable { mutableStateOf(false) }
    var alertDomain by rememberSaveable { mutableStateOf("REMINDER") }
    var alertId by rememberSaveable { mutableStateOf("") }
    fun requestSchedule(target: RecordTarget) { scheduleDomain = target.domain; scheduleId = target.id; scheduleDay = target.day }
    fun configureAlerts(target: RecordTarget) { alertDomain = target.domain; alertId = target.id; nav.navigate("alerts") { launchSingleTop = true } }
    fun navigate(destination: String) {
        val target = when {
            destination.startsWith("library/") -> { requestedLibrary = android.net.Uri.decode(destination.substringAfter('/')); "library" }
            destination == "money-budgets" -> { requestedMoney = "BUDGETS"; "money" }
            destination.startsWith("subscription/") -> { requestedSubscription = destination.substringAfter('/'); "subscriptions" }
            destination.startsWith("event/") -> { requestSchedule(RecordTarget("EVENT", android.net.Uri.decode(destination.substringAfter('/').substringBefore('?')), destination.substringAfter("?day=", "").toLongOrNull())); "schedule" }
            destination.startsWith("reminder/") -> { requestSchedule(RecordTarget("REMINDER", android.net.Uri.decode(destination.substringAfter('/').substringBefore('?')), destination.substringAfter("?day=", "").toLongOrNull())); "schedule" }
            destination == "new-event" -> { requestSchedule(RecordTarget("NEW_EVENT", "")); "schedule" }
            destination == "new-reminder" -> { requestSchedule(RecordTarget("NEW_REMINDER", "")); "schedule" }
            else -> destination
        }
        nav.navigate(target) {
            popUpTo(nav.graph.findStartDestination().id) { saveState = true }
            launchSingleTop = true
            restoreState = true
        }
    }
    LaunchedEffect(externalTarget, externalDestination, backStack) {
        if (backStack != null) {
            if (externalTarget != null) {
                if (externalTarget.domain == "SUBSCRIPTION") {
                    requestedSubscription = externalTarget.id
                    navigate("subscriptions")
                } else {
                    requestSchedule(externalTarget)
                    navigate("schedule")
                }
                externalHandled()
            } else if (externalDestination != null) {
                scheduleQuickReturn = externalQuickReturn &&
                    externalDestination in setOf("new-reminder", "new-event")
                navigate(externalDestination)
                externalHandled()
            }
        }
    }
    LaunchedEffect(settingsError) { if (settingsError) snackbars.showSnackbar("Settings couldn’t be saved. Please try again.") }

    PorosBackground {
        BoxWithConstraints(Modifier.fillMaxSize()) {
            val rail = maxWidth >= 600.dp
            val tones = LocalAtmosphere.current
            Row(Modifier.fillMaxSize()) {
                if (rail) {
                    PorosNavRail(
                        current = current,
                        onSelect = { navigate(it.route) },
                        onQuickAdd = { quickAdd = true },
                    )
                    Box(Modifier.width(1.dp).fillMaxHeight().background(tones.border))
                }
                Scaffold(
                    modifier = Modifier.weight(1f),
                    containerColor = Color.Transparent,
                    topBar = {
                        val nested = route in listOf("subscriptions", "backup", "alerts", "cloud")
                        val today = route == "today"
                        val title = when (route) {
                            "alerts" -> "Notifications"
                            "backup" -> "Backup & restore"
                            "subscriptions" -> "Subscriptions"
                            "cloud" -> "Poros Cloud"
                            else -> current.label
                        }
                        Column(Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.background).statusBarsPadding()) {
                            Row(
                                modifier = Modifier.fillMaxWidth().height(56.dp).padding(horizontal = 12.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                if (nested) {
                                    PorosIconButton(
                                        icon = AppIcons.ArrowBack,
                                        contentDescription = "Back",
                                        onClick = { backDispatcher?.onBackPressed() },
                                    )
                                    Text(
                                        title,
                                        style = MaterialTheme.typography.titleLarge,
                                        modifier = Modifier.weight(1f),
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                } else {
                                    Row(
                                        modifier = Modifier.weight(1f).padding(start = 4.dp),
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                                    ) {
                                        PorosMark(size = 34.dp)
                                        Column {
                                            Text(
                                                "Poros",
                                                style = MaterialTheme.typography.titleMedium.copy(fontSize = 16.sp, fontWeight = FontWeight.SemiBold),
                                            )
                                            Text(
                                                (if (today) "TODAY" else title.uppercase()),
                                                style = PorosMicroLabelStyle.copy(fontSize = 10.sp, letterSpacing = 0.12.em),
                                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                            )
                                        }
                                    }
                                }
                                DeveloperPreviewAction(model)
                                if (route !in listOf("settings", "cloud")) {
                                    PorosIconButton(
                                        icon = AppIcons.Settings,
                                        contentDescription = "Settings",
                                        onClick = { navigate("settings") },
                                        tint = MaterialTheme.colorScheme.onSurfaceVariant,
                                    )
                                }
                            }
                            PorosDivider()
                        }
                    },
                    bottomBar = {
                        if (!rail && route !in listOf("backup", "alerts", "cloud")) {
                            PorosBottomBar(
                                current = current,
                                onSelect = { navigate(it.route) },
                            )
                        }
                    },
                    floatingActionButton = {
                        if (!rail && route !in listOf("backup", "alerts", "cloud")) {
                            PorosQuickAddTrigger(onClick = { quickAdd = true })
                        }
                    },
                    snackbarHost = { SnackbarHost(snackbars) },
                ) { padding ->
                    Column(Modifier.fillMaxSize().padding(padding)) {
                        if (route == "today") DeveloperPreviewBanner(model)
                        NavHost(
                            navController = nav,
                            startDestination = "today",
                            modifier = Modifier.weight(1f),
                            enterTransition = { EnterTransition.None },
                            exitTransition = { ExitTransition.None },
                            popEnterTransition = { EnterTransition.None },
                            popExitTransition = { ExitTransition.None },
                        ) {
                            composable("today") { TodayScreen(state, model::retry, ::navigate, selectBudget = model::setTodayBudget) { schedule.complete(it, !it.completed) } }
                            composable("money") { MoneyScreen(money, requestedMoney, { requestedMoney = null }, { nav.navigate("subscriptions") }, settings.preferredCurrency, { navigate("subscription/$it") }) }
                            composable("settings") { SettingsScreen(settings, (state as? TodayState.Ready)?.content,
                                model::setTheme, model::setDynamicColor, model::setPreferredCurrency, model::setTodayBudget,
                                { nav.navigate("backup") { launchSingleTop = true } }, { navigate("money-budgets") },
                                { nav.navigate("cloud") { launchSingleTop = true } }) }
                            composable("backup") { BackupScreen(backup) }
                            composable("cloud") {
                                val cloud: CloudViewModel = viewModel(
                                    factory = viewModelFactory {
                                        initializer {
                                            CloudViewModel(
                                                application.cloudSessions,
                                                application.datasetLinking,
                                                application.syncEngine,
                                                scheduleSync = { application.syncWork.schedule() },
                                            )
                                        }
                                    },
                                )
                                CloudScreen(cloud) { nav.navigate("backup") { launchSingleTop = true } }
                            }
                            composable("subscriptions") { SubscriptionScreen(subscriptions, requestedSubscription, { requestedSubscription = null }, { configureAlerts(RecordTarget("SUBSCRIPTION", it)) }, settings.preferredCurrency) }
                            composable("schedule") {
                                ScheduleScreen(
                                    model = schedule,
                                    requested = scheduleDomain?.let { RecordTarget(it, scheduleId, scheduleDay) },
                                    handled = { scheduleDomain = null },
                                    openSubscription = { navigate("subscription/$it") },
                                    configureAlerts = ::configureAlerts,
                                    quickReturn = scheduleQuickReturn,
                                    onQuickReturnFinished = {
                                        scheduleQuickReturn = false
                                        onReturnToLauncher()
                                    },
                                )
                            }
                            composable("alerts") { AlertSettingsScreen(application.database, application.alerts, RecordTarget(alertDomain, alertId)) { nav.popBackStack() } }
                            composable("library") { LibraryScreen(library, requestedLibrary, { requestedLibrary = null }) }
                        }
                    }
                }
            }
        }
    }
    if (quickAdd) QuickAddSheet({ quickAdd = false }) { destination ->
        quickAdd = false
        if (destination in listOf("EXPENSE", "INCOME", "TRANSFER")) { requestedMoney = destination; navigate("money") }
        else navigate(destination)
    }
}

@Composable
private fun PorosBottomBar(
    current: Destination,
    onSelect: (Destination) -> Unit,
) {
    val tones = LocalAtmosphere.current
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(MaterialTheme.colorScheme.background)
            .navigationBarsPadding(),
    ) {
        PorosDivider()
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .height(60.dp)
                .selectableGroup(),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Destination.entries.forEach { destination ->
                val active = destination == current
                val interaction = remember { MutableInteractionSource() }
                val pressed by interaction.collectIsPressedAsState()
                val tint by animateColorAsState(
                    targetValue = if (active) MaterialTheme.colorScheme.onSurface
                    else MaterialTheme.colorScheme.onSurfaceVariant,
                    animationSpec = tween(120),
                    label = "navTint",
                )
                Column(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxHeight()
                        .graphicsLayer { alpha = if (pressed) 0.65f else 1f }
                        .selectable(
                            selected = active,
                            interactionSource = interaction,
                            indication = null,
                            role = Role.Tab,
                            onClick = { onSelect(destination) },
                        ),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Box(
                        modifier = Modifier
                            .width(20.dp)
                            .height(2.dp)
                            .background(if (active) tones.signal else Color.Transparent),
                    )
                    Column(
                        modifier = Modifier.weight(1f),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(3.dp, Alignment.CenterVertically),
                    ) {
                        Icon(destination.icon, null, Modifier.size(19.dp), tint = tint)
                        Text(
                            destination.label,
                            style = MaterialTheme.typography.labelSmall.copy(
                                fontSize = 10.5.sp,
                                lineHeight = 13.sp,
                                fontWeight = if (active) FontWeight.SemiBold else FontWeight.Medium,
                            ),
                            color = tint,
                            maxLines = 1,
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun PorosNavRail(
    current: Destination,
    onSelect: (Destination) -> Unit,
    onQuickAdd: () -> Unit,
) {
    val tones = LocalAtmosphere.current
    Column(
        modifier = Modifier
            .width(76.dp)
            .fillMaxHeight()
            .background(MaterialTheme.colorScheme.background)
            .statusBarsPadding()
            .navigationBarsPadding()
            .padding(vertical = 12.dp)
            .selectableGroup(),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        PorosQuickAddTrigger(onClick = onQuickAdd)
        Spacer(Modifier.height(8.dp))
        Destination.entries.forEach { destination ->
            val active = destination == current
            val interaction = remember { MutableInteractionSource() }
            val pressed by interaction.collectIsPressedAsState()
            val tint = if (active) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurfaceVariant
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(min = 52.dp)
                    .graphicsLayer { alpha = if (pressed) 0.65f else 1f }
                    .selectable(
                        selected = active,
                        interactionSource = interaction,
                        indication = null,
                        role = Role.Tab,
                        onClick = { onSelect(destination) },
                    )
                    .padding(vertical = 6.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(3.dp),
            ) {
                Box(Modifier.size(4.dp).background(if (active) tones.signal else Color.Transparent, CircleShape))
                Icon(destination.icon, null, Modifier.size(19.dp), tint = tint)
                Text(
                    destination.label,
                    style = MaterialTheme.typography.labelSmall.copy(
                        fontSize = 10.sp,
                        fontWeight = if (active) FontWeight.SemiBold else FontWeight.Medium,
                    ),
                    color = tint,
                    maxLines = 1,
                )
            }
        }
    }
}

@Composable
private fun PorosQuickAddTrigger(onClick: () -> Unit) {
    val tones = LocalAtmosphere.current
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val bezelBg by animateColorAsState(
        targetValue = if (pressed) tones.surfaceSecondary else tones.panel,
        animationSpec = tween(100),
        label = "qaBezel",
    )
    Box(
        modifier = Modifier
            .size(52.dp)
            .clip(CircleShape)
            .graphicsLayer {
                val scale = if (pressed) 0.94f else 1f
                scaleX = scale
                scaleY = scale
            }
            .background(bezelBg, CircleShape)
            .border(1.dp, tones.border, CircleShape)
            .clickable(
                interactionSource = interaction,
                indication = null,
                role = Role.Button,
                onClick = onClick,
            )
            .semantics { contentDescription = "Quick add" },
        contentAlignment = Alignment.Center,
    ) {
        Box(
            modifier = Modifier
                .size(36.dp)
                .background(tones.signal, CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            Icon(AppIcons.Add, null, Modifier.size(19.dp), tint = Color.White)
        }
    }
}
