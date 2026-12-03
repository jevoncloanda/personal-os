package com.jevon.personalos.ui

import android.os.Build
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.jevon.personalos.cloud.CloudConnection
import com.jevon.personalos.cloud.CloudDevice
import com.jevon.personalos.cloud.CloudStatus
import com.jevon.personalos.cloud.CloudViewModel
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle

@Composable
internal fun CloudScreen(model: CloudViewModel, openBackup: () -> Unit) {
    val session by model.session.collectAsStateWithLifecycle()
    val ui by model.ui.collectAsStateWithLifecycle()
    val sync by model.sync.collectAsStateWithLifecycle()
    var revoking by remember { mutableStateOf<CloudDevice?>(null) }
    var signingOut by remember { mutableStateOf(false) }

    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.TopCenter) {
        Column(
            Modifier.widthIn(max = 560.dp).fillMaxWidth().imePadding()
                .verticalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 16.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            if (ui.busy) LinearProgressIndicator(Modifier.fillMaxWidth())
            ui.error?.let { CloudFeedback(it, error = true) }
            ui.notice?.let { CloudFeedback(it) }

            val connection = session.connection
            sync?.takeIf { connection == null }?.let {
                CloudDatasetCard(it, connection, ui, model, openBackup)
            }
            when {
                connection != null -> {
                    CloudAccountCard(
                        connection = connection,
                        verified = session.status == CloudStatus.CONNECTED,
                        busy = ui.busy,
                        devicesVisible = ui.showingDevices,
                        manageDevices = model::manageDevices,
                        checkConnection = model::checkConnection,
                        signOut = { signingOut = true },
                    )
                    sync?.let { CloudDatasetCard(it, connection, ui, model, openBackup) }
                    if (session.calendarSubscriptions) CloudCalendarCard(connection.userId, ui, model)
                    if (ui.showingDevices) {
                        CloudDeviceList(ui.devices, ui.busy, model::loadDevices) { revoking = it }
                    }
                }
                session.status == CloudStatus.UNAVAILABLE -> PorosCard {
                    CloudHeading("Cloud connection unavailable")
                    CloudDetail("This build has no cloud server configured. Your records stay on this device.")
                }
                session.status == CloudStatus.LOADING -> CloudDetail("Checking for a saved connection…")
                else -> CloudCredentialsForm(
                    registrationAllowed = session.registrationAllowed,
                    needsSignIn = session.status == CloudStatus.SIGN_IN_REQUIRED,
                    busy = ui.busy,
                    canRetry = ui.error != null && !session.registrationAllowed,
                    checkConnection = model::checkConnection,
                    connect = model::connect,
                )
            }
        }
    }

    if (signingOut) {
        AlertDialog(
            onDismissRequest = { signingOut = false },
            title = { Text("Sign out on this device?") },
            text = { Text("Poros will remove your cloud credentials. Your personal records stay here.") },
            confirmButton = {
                TextButton(onClick = {
                    signingOut = false
                    model.signOut()
                }) { Text("Sign out") }
            },
            dismissButton = { TextButton(onClick = { signingOut = false }) { Text("Cancel") } },
        )
    }
    revoking?.let { device ->
        AlertDialog(
            onDismissRequest = { revoking = null },
            title = { Text("Revoke device session?") },
            text = {
                Text("${device.deviceName} will need to sign in again. Its local records stay on that device.")
            },
            confirmButton = {
                TextButton(onClick = {
                    revoking = null
                    model.revoke(device.id)
                }) { Text("Revoke session") }
            },
            dismissButton = { TextButton(onClick = { revoking = null }) { Text("Cancel") } },
        )
    }
}

private const val NewCloudPasswordMinimum = 8
private const val CloudPasswordMaximum = 128
private val cloudPasswordLetter = Regex("\\p{L}")
private val cloudPasswordNumber = Regex("\\p{Nd}")

@Composable
private fun CloudCredentialsForm(
    registrationAllowed: Boolean,
    needsSignIn: Boolean,
    busy: Boolean,
    canRetry: Boolean,
    checkConnection: () -> Unit,
    connect: (String, String, String, Boolean) -> Unit,
) {
    var email by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var name by remember {
        mutableStateOf(Build.MODEL.orEmpty().filter { it >= ' ' && it != '\u007f' }
            .trim().take(80).ifBlank { "Android device" })
    }
    var creating by remember { mutableStateOf(false) }
    val create = creating && registrationAllowed
    val passwordLength = Character.codePointCount(password, 0, password.length)
    val passwordReady = passwordLength in 1..CloudPasswordMaximum &&
        (!create || (
            passwordLength >= NewCloudPasswordMinimum &&
                cloudPasswordLetter.containsMatchIn(password) &&
                cloudPasswordNumber.containsMatchIn(password)
        ))
    val ready = email.trim().length in 3..254 && '@' in email && name.isNotBlank() &&
        name.none { it < ' ' || it == '\u007f' } && passwordReady

    PorosCard(verticalSpacing = 12.dp) {
        CloudHeading(when {
            create -> "Create a cloud account"
            needsSignIn -> "Sign in again"
            else -> "Connect to Poros Cloud"
        })
        CloudDetail(
            if (needsSignIn) "Sign in to restore the connection. Your records stay on this device."
            else "Your records stay on this device when you connect.",
        )
        OutlinedTextField(
            value = email,
            onValueChange = { if (it.length <= 254) email = it },
            modifier = Modifier.fillMaxWidth(),
            enabled = !busy,
            singleLine = true,
            label = { Text("Email") },
            shape = MaterialTheme.shapes.small,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
        )
        OutlinedTextField(
            value = password,
            onValueChange = {
                if (Character.codePointCount(it, 0, it.length) <= CloudPasswordMaximum) password = it
            },
            modifier = Modifier.fillMaxWidth(),
            enabled = !busy,
            singleLine = true,
            label = { Text("Password") },
            shape = MaterialTheme.shapes.small,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
            visualTransformation = PasswordVisualTransformation(),
            supportingText = if (create) ({
                Text("Use 8–128 characters, including a letter and a number.")
            }) else null,
        )
        OutlinedTextField(
            value = name,
            onValueChange = { if (it.length <= 80) name = it },
            modifier = Modifier.fillMaxWidth(),
            enabled = !busy,
            singleLine = true,
            label = { Text("Device name") },
            shape = MaterialTheme.shapes.small,
        )
        Button(
            onClick = {
                val submitted = password
                password = ""
                connect(email, submitted, name, create)
            },
            enabled = ready && !busy,
            modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp),
            shape = MaterialTheme.shapes.medium,
        ) { Text(if (create) "Create account" else "Sign in") }
        if (registrationAllowed) {
            TextButton(
                enabled = !busy,
                onClick = {
                    password = ""
                    creating = !create
                },
            ) { Text(if (create) "Back to sign in" else "Create account") }
        } else if (canRetry) {
            TextButton(enabled = !busy, onClick = checkConnection) { Text("Check connection") }
        }
    }
}

@Composable
private fun CloudAccountCard(
    connection: CloudConnection,
    verified: Boolean,
    busy: Boolean,
    devicesVisible: Boolean,
    manageDevices: () -> Unit,
    checkConnection: () -> Unit,
    signOut: () -> Unit,
) {
    PorosCard(verticalSpacing = 12.dp) {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            IconBadge(AppIcons.Cloud)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                CloudHeading(connection.email)
                CloudDetail(if (verified) "Connected" else "Connection saved")
            }
        }
        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            CloudDetail("Current device")
            Text(connection.deviceName, style = MaterialTheme.typography.titleMedium)
        }
        OutlinedButton(
            onClick = manageDevices,
            enabled = !busy,
            modifier = Modifier.fillMaxWidth(),
            shape = MaterialTheme.shapes.small,
        ) { Text(if (devicesVisible) "Hide devices" else "Manage devices") }
        if (!verified) TextButton(onClick = checkConnection, enabled = !busy) { Text("Check connection") }
        TextButton(onClick = signOut, enabled = !busy) { Text("Sign out") }
    }
}

@Composable
private fun CloudDeviceList(
    devices: List<CloudDevice>?,
    busy: Boolean,
    refresh: () -> Unit,
    revoke: (CloudDevice) -> Unit,
) {
    val dates = remember { DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM).withZone(ZoneId.systemDefault()) }
    PorosCard(verticalSpacing = 12.dp) {
        CloudHeading("Trusted devices")
        if (devices == null && busy) CloudDetail("Loading devices…")
        if (devices?.isEmpty() == true) CloudDetail("There are no active device sessions.")
        devices?.forEachIndexed { index, device ->
            if (index > 0) HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(device.deviceName, style = MaterialTheme.typography.titleMedium)
                if (device.current) CloudDetail("Current device")
                CloudDetail("Last used ${dates.format(device.lastUsedAt)} · Expires ${dates.format(device.expiresAt)}")
                if (!device.current) {
                    TextButton(enabled = !busy, onClick = { revoke(device) }) { Text("Revoke session") }
                }
            }
        }
        TextButton(enabled = !busy, onClick = refresh) { Text("Refresh devices") }
    }
}

@Composable
internal fun CloudHeading(value: String) {
    Text(value, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge)
}

@Composable
internal fun CloudDetail(value: String) {
    Text(value, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable
private fun CloudFeedback(value: String, error: Boolean = false) {
    Text(
        value,
        modifier = Modifier.fillMaxWidth().padding(horizontal = 4.dp)
            .semantics { liveRegion = LiveRegionMode.Polite },
        color = if (error) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface,
        style = MaterialTheme.typography.bodyMedium,
    )
}
