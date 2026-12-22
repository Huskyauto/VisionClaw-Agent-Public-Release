package net.agenticcorporation.visionclaw

// Requires mwdat-display (DAT 1.2.0, Maven Central).
// Call only after DeviceSessionState.STARTED, session.addDisplay() succeeds,
// and DisplayState.STARTED is observed. One root flexBox per sendContent.

import com.meta.wearable.dat.display.Display
import com.meta.wearable.dat.display.views.ButtonStyle
import com.meta.wearable.dat.display.views.FlexBoxBackground
import com.meta.wearable.dat.display.views.IconName
import com.meta.wearable.dat.display.views.TextStyle

object GlassesDisplayCard {
    suspend fun showToolResult(
        display: Display,
        title: String,
        body: String,
        onError: (String) -> Unit = {},
        onDone: () -> Unit,
    ) {
        val safeTitle = title.trim().take(48).ifBlank { "VisionClaw" }
        val safeBody = body.trim().take(280).ifBlank { "Done." }
        display.sendContent {
            flexBox(gap = 12, padding = 24, background = FlexBoxBackground.CARD) {
                text(safeTitle, style = TextStyle.HEADING)
                text(safeBody)
                button(label = "Done", style = ButtonStyle.PRIMARY,
                    iconName = IconName.CHECKMARK, onClick = onDone)
            }
        }.onFailure { error, _ -> onError("Display sendContent failed: ${error.description}") }
    }
    suspend fun showStatus(display: Display, message: String, onDone: () -> Unit) =
        showToolResult(display, "VisionClaw", message, onDone = onDone)
}
