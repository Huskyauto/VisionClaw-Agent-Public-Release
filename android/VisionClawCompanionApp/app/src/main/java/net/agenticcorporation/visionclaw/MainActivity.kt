package net.agenticcorporation.visionclaw

import android.Manifest
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import com.meta.wearable.dat.core.Wearables
import com.meta.wearable.dat.core.types.Permission
import com.meta.wearable.dat.core.types.PermissionStatus
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val sessionManager = (application as VisionClawApp).sessionManager
        setContent {
            MaterialTheme {
                Surface(modifier = Modifier.fillMaxSize()) {
                    VisionClawScreen(activity = this, sessionManager = sessionManager)
                }
            }
        }
    }
}

@Composable
private fun VisionClawScreen(
    activity: MainActivity,
    sessionManager: VisionClawSessionManager,
) {
    val scope = rememberCoroutineScope()
    val config = sessionManager.config

    var baseUrl by remember { mutableStateOf(config.baseUrl) }
    var glassesKey by remember { mutableStateOf(config.glassesKey) }
    var geminiKey by remember { mutableStateOf(config.geminiApiKey) }
    var geminiModel by remember { mutableStateOf(config.geminiModel) }
    var typedText by remember { mutableStateOf("") }

    val androidPerms = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions(),
    ) { result -> sessionManager.log("Android permissions: $result") }

    val datCameraPerm = rememberLauncherForActivityResult(
        Wearables.RequestPermissionContract(),
    ) { result ->
        result.onSuccess { status ->
            sessionManager.log("DAT camera permission: $status")
            if (status == PermissionStatus.Granted) sessionManager.connectGlasses()
        }.onFailure { error, _ ->
            sessionManager.log("DAT camera permission failed: ${error.description}")
        }
    }

    fun saveConfig() {
        config.baseUrl = baseUrl
        config.glassesKey = glassesKey
        config.geminiApiKey = geminiKey
        config.geminiModel = geminiModel
    }

    val registration by sessionManager.glasses.registration.collectAsState()
    val sessionState by sessionManager.glasses.sessionState.collectAsState()
    val streamState by sessionManager.glasses.streamState.collectAsState()
    val displayState by sessionManager.glasses.displayState.collectAsState()
    val preview by sessionManager.glasses.preview.collectAsState()
    val aiRunning by sessionManager.aiRunning.collectAsState()
    val serviceActive by sessionManager.serviceActive.collectAsState()
    val logLines by sessionManager.logLines.collectAsState()

    Column(
        modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Text("VisionClaw", style = MaterialTheme.typography.headlineMedium)
        Text(
            "Registration: $registration · Session: $sessionState · " +
                "Stream: $streamState · Display: $displayState · " +
                "AI: ${if (aiRunning) "on" else "off"} · " +
                "Pocket FGS: ${if (serviceActive) "active" else "off"}",
        )
        preview?.let { bmp ->
            Image(
                bitmap = bmp.asImageBitmap(),
                contentDescription = "Glasses camera preview",
                modifier = Modifier.fillMaxWidth().height(240.dp),
            )
        }

        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Button(onClick = {
                val perms = buildList {
                    add(Manifest.permission.BLUETOOTH_CONNECT)
                    add(Manifest.permission.RECORD_AUDIO)
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                        add(Manifest.permission.POST_NOTIFICATIONS)
                    }
                }
                androidPerms.launch(perms.toTypedArray())
            }) { Text("1. Phone perms") }
            Button(onClick = { sessionManager.registerGlasses(activity) }) { Text("2. Register") }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Button(onClick = {
                scope.launch {
                    if (sessionManager.cameraPermissionGranted()) sessionManager.connectGlasses()
                    else datCameraPerm.launch(Permission.CAMERA)
                }
            }) { Text("3. Connect glasses") }
            OutlinedButton(onClick = { sessionManager.disconnectGlasses() }) { Text("Disconnect") }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Button(onClick = { saveConfig(); sessionManager.startAi() }, enabled = !aiRunning) {
                Text("4. Start AI")
            }
            OutlinedButton(onClick = { sessionManager.stopAi() }, enabled = aiRunning) {
                Text("Stop AI")
            }
            OutlinedButton(onClick = {
                saveConfig()
                sessionManager.checkGatewayHealth()
            }) { Text("Health") }
        }

        OutlinedTextField(
            value = baseUrl, onValueChange = { baseUrl = it },
            label = { Text("Gateway base URL") }, modifier = Modifier.fillMaxWidth(),
            singleLine = true,
        )
        OutlinedTextField(
            value = glassesKey, onValueChange = { glassesKey = it },
            label = { Text("VisionClaw glasses key (chat scope)") },
            modifier = Modifier.fillMaxWidth(), singleLine = true,
            visualTransformation = PasswordVisualTransformation(),
        )
        OutlinedTextField(
            value = geminiKey, onValueChange = { geminiKey = it },
            label = { Text("Gemini API key") },
            modifier = Modifier.fillMaxWidth(), singleLine = true,
            visualTransformation = PasswordVisualTransformation(),
        )
        OutlinedTextField(
            value = geminiModel, onValueChange = { geminiModel = it },
            label = { Text("Gemini Live model") }, modifier = Modifier.fillMaxWidth(),
            singleLine = true,
        )
        Button(onClick = { saveConfig(); sessionManager.log("Settings saved") }) {
            Text("Save settings")
        }

        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedTextField(
                value = typedText, onValueChange = { typedText = it },
                label = { Text("Type to VisionClaw") },
                modifier = Modifier.weight(1f),
            )
            Button(onClick = {
                if (typedText.isNotBlank()) {
                    sessionManager.sendText(typedText)
                    typedText = ""
                }
            }) { Text("Send") }
        }

        Text("Log", style = MaterialTheme.typography.titleMedium)
        logLines.forEach { line -> Text(line, style = MaterialTheme.typography.bodySmall) }
    }
}
