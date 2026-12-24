import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
}

val ks = Properties().apply { file("../keystore.properties").takeIf { it.exists() }?.inputStream()?.use { load(it) } }

android {
    namespace = "com.nexusgrid.workspace"
    compileSdk { version = release(37) { minorApiLevel = 2 } }

    defaultConfig {
        applicationId = "com.nexusgrid.workspace"
        minSdk = 26
        targetSdk = 36
        versionCode = 63
        versionName = "2.38.0"
        // the browser hands the sign-in back over this address; the normal app has its own, so it can sit beside the launcher
        manifestPlaceholders["signinScheme"] = "nexusworkspace"
        buildConfigField("boolean", "PLAIN", "false")
    }

    // "app": the normal staff app (the dashboard only; no launcher, admin, kiosk, MDM or quick settings; see src/app/AndroidManifest.xml)
    // launcher builds: "standard" (NEXUS-GRID is the launcher and, on managed devices, the Device Owner)
    // and "hmdm" (for phones managed by Headwind MDM: Headwind stays Device Owner / kiosk host, NEXUS-GRID runs as its kiosk or work app)
    flavorDimensions += "mdm"
    productFlavors {
        create("app") {
            dimension = "mdm"; applicationId = "com.nexusgrid.app"; manifestPlaceholders["signinScheme"] = "nexusapp"
            buildConfigField("boolean", "HMDM", "false"); buildConfigField("boolean", "DEMO", "false"); buildConfigField("boolean", "PLAIN", "true")
        }
        create("standard") { dimension = "mdm"; buildConfigField("boolean", "HMDM", "false"); buildConfigField("boolean", "DEMO", "false") }
        create("full") { dimension = "mdm"; versionNameSuffix = "-full"; buildConfigField("boolean", "HMDM", "false"); buildConfigField("boolean", "DEMO", "false") }   // + remote control & notifications
        create("hmdm") {
            dimension = "mdm"; applicationIdSuffix = ".hmdm"; versionNameSuffix = "-headwind"
            buildConfigField("boolean", "HMDM", "true"); buildConfigField("boolean", "DEMO", "false")
        }
        // showcase edition: no server needed, fictional data built in (demo/build/build-apk.sh fills src/demo/assets)
        create("demo") {
            dimension = "mdm"; applicationIdSuffix = ".demo"; versionNameSuffix = "-demo"
            buildConfigField("boolean", "HMDM", "false"); buildConfigField("boolean", "DEMO", "true")
        }
    }

    // release signing: a NEXUS-GRIDS key described in keystore.properties (never in the repository). Without it, debug
    // builds use Android's standard debug key and release builds stay unsigned.
    val haveKey = ks.getProperty("storePassword") != null
    signingConfigs {
        if (haveKey) create("release") {
            storeFile = file(ks.getProperty("storeFile", "../nexus-launcher.jks"))
            storePassword = ks.getProperty("storePassword")
            keyAlias = ks.getProperty("keyAlias", "nexus")
            keyPassword = ks.getProperty("keyPassword")
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            isShrinkResources = false
            if (haveKey) signingConfig = signingConfigs.getByName("release")
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
        debug { if (haveKey) signingConfig = signingConfigs.getByName("release") }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    buildFeatures { compose = true; buildConfig = true }
    lint { abortOnError = false }
}

dependencies {
    val bom = platform("androidx.compose:compose-bom:2026.11.01")
    implementation(bom)
    implementation("androidx.compose.material3:material3:1.5.0")
    implementation("androidx.compose.material3:material3-adaptive-navigation-suite:1.5.0")
    implementation("androidx.compose.material:material-icons-extended")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-tooling-preview")
    debugImplementation("androidx.compose.ui:ui-tooling")
    implementation("androidx.activity:activity-compose:1.13.0")
    implementation("androidx.navigation:navigation-compose:2.10.2")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.11.1")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.11.1")
    implementation("androidx.core:core-ktx:1.19.1")
    implementation("androidx.browser:browser:1.10.0")
    implementation("androidx.webkit:webkit:1.14.0")
    implementation("com.squareup.okhttp3:okhttp:5.5.1")
    implementation("androidx.work:work-runtime-ktx:2.12.0")
    implementation("io.coil-kt.coil3:coil-compose:3.6.3")
    implementation("io.coil-kt.coil3:coil-network-okhttp:3.6.3")
    implementation("io.coil-kt.coil3:coil-svg:3.6.3")
}

// How-to guides and the icon tiles' product logos / 3D icon map: the native screens read the web app's own files, copied in at every build so both stay the same.
val syncGuides by tasks.registering(Copy::class) {
    from("/opt/nexus-grid/frontend/src/guides.json", "/opt/nexus-grid/frontend/src/icons/brands.json", "/opt/nexus-grid/frontend/src/icons/map3d.json")
    into(layout.projectDirectory.dir("src/main/assets"))
}
tasks.named("preBuild") { dependsOn(syncGuides) }
