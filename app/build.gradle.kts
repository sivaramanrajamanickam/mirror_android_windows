plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

android {
    namespace = "app.teachlink"
    compileSdk = 36

    // One fixed key for every build so updates install over older versions.
    signingConfigs {
        create("fixed") {
            storeFile = file("app-keystore.jks")
            storePassword = "teachlink-app"
            keyAlias = "teachlink"
            keyPassword = "teachlink-app"
        }
    }

    defaultConfig {
        applicationId = "app.teachlink"
        minSdk = 29 // Android 10: needed for internal audio capture and modern MediaProjection
        targetSdk = 35
        versionCode = System.getenv("GITHUB_RUN_NUMBER")?.toIntOrNull() ?: 1
        versionName = "0.1." + (System.getenv("GITHUB_RUN_NUMBER") ?: "0")
        // Internet-mode server address, baked in at build time when the repo variable is set.
        buildConfigField("String", "DEFAULT_CLOUD_URL", "\"${System.getenv("TEACHLINK_CLOUD_URL")?.takeIf { it.isNotBlank() } ?: ""}\"")
    }

    // lite: installs from a download (no Accessibility service, so Play Protect allows it).
    // full: adds "PC controls the phone"; install it with adb from a PC.
    flavorDimensions += "edition"
    productFlavors {
        create("lite") {
            dimension = "edition"
            isDefault = true
            buildConfigField("Boolean", "PC_CONTROL", "false")
        }
        create("full") {
            dimension = "edition"
            versionNameSuffix = "-full"
            buildConfigField("Boolean", "PC_CONTROL", "true")
        }
    }

    buildTypes {
        debug { signingConfig = signingConfigs.getByName("fixed") }
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("fixed")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    buildFeatures {
        compose = true
        buildConfig = true
    }
    // The PC viewer web page is served by the phone itself in direct mode.
    sourceSets["main"].assets.srcDir("../web-assets")
    packaging {
        resources {
            excludes += setOf("/META-INF/{AL2.0,LGPL2.1}", "META-INF/LICENSE*", "META-INF/NOTICE*")
        }
    }
}

kotlin { compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17) } }

// Copy ../web into build/web-assets/web so the APK carries the viewer.
val copyWeb by tasks.registering(Copy::class) {
    from(rootProject.file("web"))
    into(rootProject.file("web-assets/web"))
}
tasks.named("preBuild") { dependsOn(copyWeb) }

dependencies {
    implementation("androidx.core:core-ktx:1.16.0")
    implementation("androidx.activity:activity-compose:1.10.1")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.9.2")
    implementation("androidx.lifecycle:lifecycle-service:2.9.2")
    implementation(platform("androidx.compose:compose-bom:2025.08.00"))
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.10.2")
    implementation("io.getstream:stream-webrtc-android:1.3.10")
    implementation("org.nanohttpd:nanohttpd-websocket:2.3.1")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("com.google.zxing:core:3.5.4")
    implementation("com.google.android.gms:play-services-auth:21.3.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-play-services:1.10.2")
    implementation("androidx.work:work-runtime-ktx:2.10.3")
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")
}
