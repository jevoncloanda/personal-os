package com.jevon.personalos.ui

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.*
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.jevon.personalos.BuildConfig
import com.jevon.personalos.PersonalOsApplication
import com.jevon.personalos.data.*
import com.jevon.personalos.today.TodayContent
import java.util.Locale

@Composable
internal fun SettingsScreen(
    settings: Settings,
    content: TodayContent?,
    setTheme: (ThemeMode) -> Unit,
    setDynamicColor: (Boolean) -> Unit,
    setCurrency: (String) -> Unit,
    selectBudget: (String?) -> Unit,
    openBackup: () -> Unit,
    openBudgets: () -> Unit,
    openCloud: () -> Unit,
) {
    val context = LocalContext.current
    val app = context.applicationContext as PersonalOsApplication
    var currency by rememberSaveable(settings.preferredCurrency) { mutableStateOf(settings.preferredCurrency) }
    var choosingCurrency by rememberSaveable { mutableStateOf(false) }
    var choosingBudget by rememberSaveable { mutableStateOf(false) }
    var alertStatus by remember { mutableStateOf(app.alerts.status("EVENT")) }
    val owner = LocalLifecycleOwner.current
    DisposableEffect(owner) {
        val observer = LifecycleEventObserver { _, event -> if (event == Lifecycle.Event.ON_RESUME) alertStatus = app.alerts.status("EVENT") }
        owner.lifecycle.addObserver(observer)
        onDispose { owner.lifecycle.removeObserver(observer) }
    }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {
        alertStatus = app.alerts.status("EVENT")
    }
    val valid = runCatching { currencyDigits(currency) }.isSuccess
    val currencyName = remember(settings.preferredCurrency) {
        runCatching { java.util.Currency.getInstance(settings.preferredCurrency).displayName }.getOrNull()
    }
    val themeOptions = listOf(
        ThemeMode.LIGHT to "Light",
        ThemeMode.DARK to "Dark",
        ThemeMode.SYSTEM to "System",
    )
    Column(
        Modifier.fillMaxSize().imePadding().verticalScroll(rememberScrollState())
            .padding(horizontal = 16.dp).padding(top = 12.dp, bottom = 92.dp),
        verticalArrangement = Arrangement.spacedBy(20.dp),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            PorosSectionHeader("Appearance & theme")
            PorosGroupedPanel {
                Box(Modifier.padding(12.dp)) {
                    if (LocalDensity.current.fontScale <= 1.15f) {
                        PorosSegmentedControl(
                            options = themeOptions,
                            selected = settings.theme,
                            onSelect = setTheme,
                        )
                    } else Column(Modifier.selectableGroup()) {
                        themeOptions.forEachIndexed { index, (theme, label) ->
                            if (index > 0) PorosDivider()
                            Row(
                                Modifier.fillMaxWidth().selectable(
                                    selected = theme == settings.theme,
                                    interactionSource = remember { MutableInteractionSource() },
                                    indication = null,
                                    role = Role.RadioButton,
                                    onClick = { setTheme(theme) },
                                ).heightIn(min = 48.dp).padding(vertical = 8.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(12.dp),
                            ) {
                                PorosRadio(selected = theme == settings.theme)
                                Text(if (theme == ThemeMode.SYSTEM) "Use device theme" else label)
                            }
                        }
                    }
                }
                if (Build.VERSION.SDK_INT >= 31) {
                    PorosDivider()
                    Row(
                        Modifier.fillMaxWidth().heightIn(min = 60.dp)
                            .toggleable(
                                value = settings.dynamicColor,
                                interactionSource = remember { MutableInteractionSource() },
                                indication = null,
                                role = Role.Switch,
                                onValueChange = setDynamicColor,
                            )
                            .padding(horizontal = 14.dp, vertical = 10.dp),
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        IconBadge(AppIcons.Settings)
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            Text("Wallpaper colors", style = MaterialTheme.typography.titleSmall)
                            Text("Personalize supporting accents", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                        PorosSwitch(settings.dynamicColor, onCheckedChange = null)
                    }
                }
            }
        }

        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            PorosSectionHeader("Money & budgets")
            PorosGroupedPanel {
                SettingsRow(
                    AppIcons.Payments,
                    "Quick Expense presets",
                    "Manage home-screen widget presets",
                    onClick = {
                        context.startActivity(Intent(context, com.jevon.personalos.widget.QuickExpenseConfigureActivity::class.java))
                    },
                )
                PorosDivider()
                SettingsRow(
                    AppIcons.Payments,
                    "Preferred currency",
                    settings.preferredCurrency + currencyName?.let { " · $it" }.orEmpty(),
                    onClick = { choosingCurrency = true },
                )
                PorosDivider()
                SettingsRow(
                    AppIcons.AccountBalanceWallet,
                    "Today budget",
                    content?.budget?.budget?.let { "${it.name} · ${it.currencyCode}" }
                        ?: "Automatic · ${settings.preferredCurrency}",
                    enabled = content != null,
                    onClick = { choosingBudget = true },
                )
            }
        }

        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            PorosSectionHeader("Notifications")
            PorosGroupedPanel {
                SettingsRow(AppIcons.Notifications, "Android notifications", alertStatus.message, onClick = {
                    if (Build.VERSION.SDK_INT >= 33 && context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
                        permission.launch(Manifest.permission.POST_NOTIFICATIONS)
                    else context.startActivity(Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, context.packageName))
                })
                PorosDivider()
                Text(
                    "Set lead times on each event, reminder or subscription. Alerts work locally with best-effort timing.",
                    Modifier.padding(14.dp),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }

        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            PorosSectionHeader("Data & cloud")
            PorosGroupedPanel {
                SettingsRow(AppIcons.Cloud, "Poros Cloud", "Sign in or manage trusted devices", onClick = openCloud)
                PorosDivider()
                SettingsRow(AppIcons.HardDrive, "Backup & restore", "Export a local JSON backup or review a restore", onClick = openBackup)
                PorosDivider()
                Text(
                    "Your records work offline. Backups are unencrypted. Choose a trusted location. Appearance and Today preferences stay on this device.",
                    Modifier.padding(14.dp),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }

        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            PorosSectionHeader("About Poros")
            PorosGroupedPanel {
                Row(
                    Modifier.padding(14.dp),
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    PorosMark(size = 40.dp)
                    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text("Poros", style = MaterialTheme.typography.titleMedium)
                        Text(
                            "Version ${BuildConfig.VERSION_NAME}",
                            style = MaterialTheme.typography.bodySmall.copy(fontFeatureSettings = "tnum"),
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
                PorosDivider()
                Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text("Your day, money and downtime in one place.", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    Text("Native Android · Works offline", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    Text("Inter · SIL Open Font License · Lucide icons · ISC license", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        }
    }

    if (choosingCurrency) AlertDialog(
        onDismissRequest = { choosingCurrency = false },
        containerColor = LocalAtmosphere.current.panel,
        shape = RoundedCornerShape(12.dp),
        title = { Text("Preferred currency", style = MaterialTheme.typography.titleLarge) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                PorosTextField(
                    label = "Currency (ISO code)",
                    value = currency,
                    onValueChange = { currency = it.uppercase(Locale.ROOT) },
                    error = if (!valid) "Use a valid monetary ISO code, such as IDR, AUD or USD." else null,
                )
                Text(
                    "Defaults for new records and Today. Existing amounts and currencies stay unchanged.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        },
        confirmButton = {
            PorosTextAction(
                "Save currency",
                {
                    setCurrency(currency)
                    choosingCurrency = false
                },
                enabled = valid && currency != settings.preferredCurrency,
            )
        },
        dismissButton = {
            PorosTextAction("Close", { choosingCurrency = false }, color = MaterialTheme.colorScheme.onSurfaceVariant)
        },
    )
    if (choosingBudget && content != null) TodayBudgetPicker(content, selectBudget, openBudgets) { choosingBudget = false }
}

@Composable
private fun SettingsRow(
    icon: ImageVector,
    title: String,
    detail: String,
    enabled: Boolean = true,
    onClick: () -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 60.dp)
            .graphicsLayer { alpha = if (enabled) 1f else 0.38f }
            .porosClickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 10.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        IconBadge(icon)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(title, style = MaterialTheme.typography.titleSmall)
            Text(detail, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Icon(AppIcons.ChevronRight, null, Modifier.size(16.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}
