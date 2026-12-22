import java.util.Properties

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
    alias(libs.plugins.kotlin.compose)
}

// Credentials & signing: env vars take precedence over local.properties (gitignored). Developer Mode: both "0".
val localProps = Properties().apply {
    val f = rootProject.file("local.properties")
    if (f.exists()) f.inputStream().use { load(it) }
}
fun cred(key: String, env: String, fallback: String = ""): String =
    System.getenv(env)?.trim()?.takeIf { it.isNotEmpty() }
        ?: localProps.getProperty(key)?.trim()?.takeIf { it.isNotEmpty() }
        ?: fallback

val mwdatAppId = cred("mwdat_application_id", "MWDAT_APPLICATION_ID", "0")
val mwdatClientToken = cred("mwdat_client_token", "MWDAT_CLIENT_TOKEN", "0")
val releaseStorePath = cred("vc_store_file", "VC_KEYSTORE_FILE")
val releaseStorePassword = cred("vc_store_password", "VC_KEYSTORE_PASSWORD")
val releaseKeyAlias = cred("vc_key_alias", "VC_KEY_ALIAS")
val releaseKeyPassword = cred("vc_key_password", "VC_KEY_PASSWORD")
val hasReleaseSigning = releaseStorePath.isNotEmpty() &&
    releaseStorePassword.isNotEmpty() &&
    releaseKeyAlias.isNotEmpty() &&
    releaseKeyPassword.isNotEmpty()

android {
    namespace = "net.agenticcorporation.visionclaw"
    compileSdk = 36
    defaultConfig {
        applicationId = "net.agenticcorporation.visionclaw"
        minSdk = 31
        targetSdk = 36
        versionCode = 3
        versionName = "0.3.0"
        manifestPlaceholders["mwdat_application_id"] = mwdatAppId
        manifestPlaceholders["mwdat_client_token"] = mwdatClientToken
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }
    signingConfigs {
        if (hasReleaseSigning) {
            create("release") {
                storeFile = file(releaseStorePath)
                storePassword = releaseStorePassword
                keyAlias = releaseKeyAlias
                keyPassword = releaseKeyPassword
            }
        }
    }
    buildTypes {
        release {
            isMinifyEnabled = false
            if (hasReleaseSigning) {
                signingConfig = signingConfigs.getByName("release")
            }
        }
        debug { isMinifyEnabled = false }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    buildFeatures { compose = true }
    packaging { resources { excludes += "/META-INF/{AL2.0,LGPL2.1}" } }
}

// Fail-closed guard: never let a release-channel build accidentally ship Developer Mode 0/0
// credentials or an unsigned APK.
gradle.taskGraph.whenReady {
    val buildingRelease = allTasks.any {
        it.name.contains("Release", ignoreCase = false) &&
            (it.name.startsWith("assemble") || it.name.startsWith("bundle") || it.name.startsWith("package"))
    }
    if (buildingRelease) {
        require(mwdatAppId != "0" && mwdatAppId.isNotBlank()) {
            "Release build requires real mwdat_application_id (expected 946657961447994), got '$mwdatAppId'"
        }
        require(mwdatClientToken != "0" && mwdatClientToken.isNotBlank() && !mwdatClientToken.contains("REPLACE")) {
            "Release build requires real mwdat_client_token from Meta Wearables Developer Center (Org 972910638551980)"
        }
        require(hasReleaseSigning && file(releaseStorePath).isFile) {
            "Release build requires permanent signing keystore (vc_store_file/VC_KEYSTORE_FILE + passwords + alias)"
        }
    }
}

dependencies {
    implementation(libs.mwdat.core)
    implementation(libs.mwdat.camera)
    implementation(libs.mwdat.display)
    debugImplementation(libs.mwdat.mockdevice)
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.lifecycle.runtime.ktx)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(platform(libs.compose.bom))
    implementation(libs.compose.ui)
    implementation(libs.compose.material3)
    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.okhttp)
    testImplementation(libs.junit)
    testImplementation(libs.org.json)
}
