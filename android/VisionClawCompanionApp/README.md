# VisionClaw Companion Android app (v3 / 0.3.0)

Standalone app, not an overlay. Package `net.agenticcorporation.visionclaw`.
One app handles DAT registration, glasses camera, lens display card, Gemini Live
voice, VisionClaw gateway tools, and screen-lock-safe pocket operation via a
user-initiated Android foreground service.

## What's new in v3 (0.3.0)

- **Screen-lock / pocket foreground service (`VisionClawSessionService`)**:
  Declared with `android:foregroundServiceType="microphone|connectedDevice"`,
  backed by an application-scoped `VisionClawSessionManager` and a partial
  `WakeLock` while an AI session is active. Keeps microphone capture, Bluetooth
  SCO/BLE glasses audio routing, and the Gemini Live WebSocket alive when the
  phone screen locks or goes into a pocket.
- **Persistent notification with one-tap Stop action**: Shows live session
  status ("Listening hands-free", "Running <tool>…") and stops audio, Gemini,
  and the foreground service immediately when tapped.
- **Real VisionClaw app icon**: Adaptive icon (`ic_launcher` /
  `ic_launcher_round`), all mipmap PNG densities (`mdpi`–`xxxhdpi`), monochrome
  notification icon (`ic_stat_visionclaw`), and a 512×512 opaque PNG
  (`app/src/main/ic_launcher-playstore.png`) for Meta Product Listing.
- **Release-channel signing & fail-closed guard**: `app/build.gradle.kts` and
  `scripts/build-on-spark.sh` support `BUILD_CHANNEL=release` with
  `MWDAT_APPLICATION_ID=946657961447994`, real `MWDAT_CLIENT_TOKEN`, and
  permanent keystore signing, refusing to build a release APK with `0/0`
  Developer Mode placeholders or a missing keystore.

## Build on Spark

### Developer Mode (0/0 debug APK)
```bash
cd android/VisionClawCompanionApp
./scripts/build-on-spark.sh
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

### Release-Channel / Meta Production Review APK (Org 972910638551980)
```bash
cd android/VisionClawCompanionApp
BUILD_CHANNEL=release \
MWDAT_APPLICATION_ID=946657961447994 \
MWDAT_CLIENT_TOKEN="<YOUR_META_CLIENT_TOKEN>" \
VC_KEYSTORE_FILE="$HOME/workspace/toolchain/release-signing.keystore" \
VC_KEYSTORE_PASSWORD="<STORE_PASSWORD>" \
VC_KEY_ALIAS="<KEY_ALIAS>" \
VC_KEY_PASSWORD="<KEY_PASSWORD>" \
./scripts/build-on-spark.sh
```
Verify the printed `apksigner verify --print-certs` SHA-256 matches
**Meta Wearables Developer Center → VisionClaw Agent → Configuration → App Signature**.

## Files

- `VisionClawApp.kt`: DAT initialization + application-scoped `VisionClawSessionManager`
- `VisionClawSessionManager.kt`: Process-lifetime session coordinator surviving screen lock & Activity recreation
- `VisionClawSessionService.kt`: `microphone|connectedDevice` foreground service, persistent notification, Stop action, WakeLock
- `ForegroundServicePolicy.kt`: Pure-JVM Android 14+ runtime permission bitmask resolver
- `MainActivity.kt`: Compose UI, permission flows (`BLUETOOTH_CONNECT`, `RECORD_AUDIO`, `POST_NOTIFICATIONS`), start/stop AI
- `GlassesController.kt`: DAT session/camera/display lifecycle
- `GeminiLiveClient.kt`: Live WebSocket, setup/audio/video/toolCall, sliding window + session resumption
- `AudioEngine.kt`: Bluetooth-first mic 16k in, speaker 24k out, barge-in flush
- `FrameConverter.kt`: I420 to NV21 to JPEG/Bitmap
- `VisionClawBridge.kt`: gateway client + Gemini tool converter
- `VisionClawConfig.kt`: runtime settings, separate prefs file
- `GlassesDisplayCard.kt`: lens card
- `GeminiToolConverterTest.kt` & `ForegroundServicePolicyTest.kt`: JVM unit tests
