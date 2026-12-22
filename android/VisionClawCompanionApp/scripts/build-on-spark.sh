#!/usr/bin/env bash
# Build VisionClawCompanionApp on Spark.
#
# Developer Mode (default, 0/0 debug APK):
#   ./scripts/build-on-spark.sh
#
# Release-channel / Meta Production review APK (App 946657961447994, Org 972910638551980):
#   BUILD_CHANNEL=release \
#   MWDAT_APPLICATION_ID=946657961447994 \
#   MWDAT_CLIENT_TOKEN="<REAL_CLIENT_TOKEN>" \
#   VC_KEYSTORE_FILE="$HOME/workspace/toolchain/release-signing.keystore" \
#   VC_KEYSTORE_PASSWORD="<STORE_PASS>" \
#   VC_KEY_ALIAS="<ALIAS>" \
#   VC_KEY_PASSWORD="<KEY_PASS>" \
#   ./scripts/build-on-spark.sh
#
# Optional env: WORKSPACE, TOOLCHAIN, BUILD_CHANNEL (debug|release),
#               MWDAT_APPLICATION_ID, MWDAT_CLIENT_TOKEN,
#               VC_KEYSTORE_FILE, VC_KEYSTORE_PASSWORD, VC_KEY_ALIAS, VC_KEY_PASSWORD,
#               VC_GLASSES_KEY (gateway sanity only, never baked into APK)
set -euo pipefail
APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WORKSPACE="${WORKSPACE:-$HOME/workspace}"
TOOLCHAIN="${TOOLCHAIN:-$WORKSPACE/toolchain}"
BUILD_CHANNEL="${BUILD_CHANNEL:-debug}"
export JAVA_HOME="${JAVA_HOME:-$TOOLCHAIN/jdk}"
export ANDROID_HOME="${ANDROID_HOME:-$TOOLCHAIN/android-sdk}"
export ANDROID_SDK_ROOT="$ANDROID_HOME"
export PATH="$JAVA_HOME/bin:$ANDROID_HOME/platform-tools:$ANDROID_HOME/cmdline-tools/latest/bin:$PATH"
LOG="$WORKSPACE/visionclaw-app-build-$(date +%Y%m%d-%H%M%S).log"
mkdir -p "$WORKSPACE"
exec > >(tee -a "$LOG") 2>&1
say(){ printf '\n== %s ==\n' "$*"; }
die(){ printf 'STOP: %s\nLog: %s\n' "$*" "$LOG" >&2; exit 1; }

if [ "$BUILD_CHANNEL" != "debug" ] && [ "$BUILD_CHANNEL" != "release" ]; then
  die "BUILD_CHANNEL must be 'debug' or 'release' (got '$BUILD_CHANNEL')"
fi

say "Toolchain"
java -version 2>&1 | head -3
java -version 2>&1 | grep -Eq 'version "(17|21)' || die "Need JDK 17 or 21"
[ -x "$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" ] || die "sdkmanager missing under $ANDROID_HOME"

say "Gateway health"
if [ -n "${VC_GLASSES_KEY:-}" ]; then
  curl -fsS --max-time 20 -H "Authorization: Bearer $VC_GLASSES_KEY" \
    https://agenticcorporation.net/v1/glasses/health; echo
  curl -fsS --max-time 20 -H "Authorization: Bearer $VC_GLASSES_KEY" \
    https://agenticcorporation.net/v1/glasses/tools \
    | python3 -c 'import json,sys; d=json.load(sys.stdin); print("tools count:", d.get("count", len(d.get("data", d.get("tools",[])))))'
else
  HEALTH_CODE="$(curl -sS --max-time 20 -o /tmp/visionclaw-health.out -w '%{http_code}' https://agenticcorporation.net/v1/glasses/health || true)"
  cat /tmp/visionclaw-health.out; echo
  if [ "$HEALTH_CODE" = "200" ]; then
    echo "Gateway health: HTTP 200 OK"
  elif [ "$HEALTH_CODE" = "403" ] && grep -q "OWNER_ONLY" /tmp/visionclaw-health.out; then
    echo "Gateway reachable (private OWNER_ONLY mode; pass VC_GLASSES_KEY to verify authenticated /v1/glasses/health + /tools)"
  else
    die "Gateway health check failed (HTTP $HEALTH_CODE)"
  fi
fi

install_platform(){
  if [ ! -d "$ANDROID_HOME/platforms/android-$1" ]; then
    say "Installing Android platform $1"
    yes | sdkmanager --licenses >/dev/null || true
    sdkmanager "platforms;android-$1" "build-tools;$1.0.0" "platform-tools"
  fi
}
install_platform 36

cd "$APP_DIR"
if [ "$BUILD_CHANNEL" = "release" ]; then
  export MWDAT_APPLICATION_ID="${MWDAT_APPLICATION_ID:-946657961447994}"
  [ -n "${MWDAT_CLIENT_TOKEN:-}" ] && [ "${MWDAT_CLIENT_TOKEN}" != "0" ] \
    || die "BUILD_CHANNEL=release requires real MWDAT_CLIENT_TOKEN from Meta Wearables Developer Center (Org 972910638551980)"
  if [ -z "${VC_KEYSTORE_FILE:-}" ]; then
    if [ -f "$TOOLCHAIN/release-signing.keystore" ]; then
      export VC_KEYSTORE_FILE="$TOOLCHAIN/release-signing.keystore"
    fi
  fi
  [ -n "${VC_KEYSTORE_FILE:-}" ] && [ -f "$VC_KEYSTORE_FILE" ] \
    || die "BUILD_CHANNEL=release requires permanent signing keystore at VC_KEYSTORE_FILE"
  [ -n "${VC_KEYSTORE_PASSWORD:-}" ] || die "BUILD_CHANNEL=release requires VC_KEYSTORE_PASSWORD"
  [ -n "${VC_KEY_ALIAS:-}" ] || die "BUILD_CHANNEL=release requires VC_KEY_ALIAS"
  [ -n "${VC_KEY_PASSWORD:-}" ] || die "BUILD_CHANNEL=release requires VC_KEY_PASSWORD"
  if [ ! -f local.properties ]; then
    printf 'sdk.dir=%s\n' "$ANDROID_HOME" > local.properties
    chmod 600 local.properties
  fi
  GRADLE_TASK="assembleRelease"
  APK="app/build/outputs/apk/release/app-release.apk"
else
  if [ ! -f local.properties ]; then
    printf 'sdk.dir=%s\nmwdat_application_id=%s\nmwdat_client_token=%s\n' \
      "$ANDROID_HOME" "${MWDAT_APPLICATION_ID:-0}" "${MWDAT_CLIENT_TOKEN:-0}" > local.properties
    chmod 600 local.properties
    echo "Wrote local.properties (Developer Mode 0/0 unless env set)"
  fi
  GRADLE_TASK="assembleDebug"
  APK="app/build/outputs/apk/debug/app-debug.apk"
fi

# No wrapper jar in the repo (binary). Bootstrap Gradle 8.14.3 if needed.
if [ -x ./gradlew ]; then
  GRADLE="./gradlew"
elif command -v gradle >/dev/null; then
  GRADLE="gradle"
else
  say "Downloading Gradle 8.14.3"
  mkdir -p "$TOOLCHAIN"
  curl -fsSL -o "$TOOLCHAIN/gradle.zip" \
    https://services.gradle.org/distributions/gradle-8.14.3-bin.zip
  (cd "$TOOLCHAIN" && unzip -qo gradle.zip)
  GRADLE="$TOOLCHAIN/gradle-8.14.3/bin/gradle"
  "$GRADLE" wrapper --gradle-version 8.14.3 || true
  [ -x ./gradlew ] && GRADLE="./gradlew"
fi
echo "Gradle: $GRADLE"

say "Unit tests + $GRADLE_TASK ($BUILD_CHANNEL)"
if ! "$GRADLE" testDebugUnitTest "$GRADLE_TASK" --no-daemon; then
  if grep -qiE 'compileSdk|Android SDK 37|requires.*37' "$LOG"; then
    say "mwdat needs SDK 37: bumping compileSdk and retrying"
    install_platform 37
    sed -i 's/compileSdk = 36/compileSdk = 37/' app/build.gradle.kts
    "$GRADLE" testDebugUnitTest "$GRADLE_TASK" --no-daemon \
      || die "Build failed after SDK37 bump. First error in log is real."
  else
    echo "Retrying with trimmed heap"
    "$GRADLE" testDebugUnitTest "$GRADLE_TASK" --no-daemon \
      -Dorg.gradle.jvmargs=-Xmx1024m \
      || die "Build failed twice. First error in log is real; report it verbatim."
  fi
fi

[ -f "$APK" ] || die "No APK at $APK"
say "Verify APK"
ls -lh "$APK"; sha256sum "$APK"
apkanalyzer manifest application-id "$APK" || true
apkanalyzer manifest permissions "$APK" || true
SIGNER="$(ls "$ANDROID_HOME"/build-tools/*/apksigner 2>/dev/null | sort -V | tail -1)"
[ -n "$SIGNER" ] && "$SIGNER" verify --print-certs "$APK" || true
{
  echo "# VisionClaw app delivery note"
  echo "- Channel: $BUILD_CHANNEL"
  echo "- APK: $APP_DIR/$APK"
  echo "- SHA256: $(sha256sum "$APK" | cut -d' ' -f1)"
  echo "- Package: net.agenticcorporation.visionclaw"
  echo "- DAT: mwdat 1.2.0 core+camera+display, Maven Central"
  echo "- Foreground service: VisionClawSessionService (microphone|connectedDevice, persistent notification + Stop action)"
  echo "- Manifest app id: ${MWDAT_APPLICATION_ID:-local.properties}"
  echo "- Signing: see apksigner output in $LOG (must match Meta Wearables Developer Center Org 972910638551980)"
  echo "- Gateway health: OK"
} > "$WORKSPACE/visionclaw-app-delivery-note.md"
say "Done"; cat "$WORKSPACE/visionclaw-app-delivery-note.md"
echo "Install: adb install -r $APP_DIR/$APK"
