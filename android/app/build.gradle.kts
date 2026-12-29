import java.util.Properties
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val versions = rootProject.extra

/** android/key.properties holds the upload key's details and is never committed. See README.md. */
val signing = Properties().apply {
    rootProject.file("key.properties").takeIf { it.exists() }?.inputStream()?.use { load(it) }
}

/** The Play Games project id, from gradle.properties. While it is empty the SDK is left out of the app. */
val playGamesId = providers.gradleProperty("playGamesId").getOrElse("")

android {
    namespace = "com.vantrexagames.vantaeclipse"
    compileSdk = versions["compileSdkVersion"] as Int

    defaultConfig {
        applicationId = "com.vantrexagames.vantaeclipse"
        minSdk = versions["minSdkVersion"] as Int
        targetSdk = versions["targetSdkVersion"] as Int
        versionCode = 5
        versionName = "1.4.0"
        resValue("string", "game_services_project_id", playGamesId)
    }

    androidResources {
        // Files and folders left out of the packaged web bundle (Capacitor's default list).
        ignoreAssetsPattern = "!.svn:!.git:!.ds_store:!*.scc:.*:!CVS:!thumbs.db:!picasa.ini:!*~"
    }

    signingConfigs {
        if (!signing.isEmpty) {
            create("release") {
                storeFile = rootProject.file(signing.getProperty("storeFile"))
                storePassword = signing.getProperty("storePassword")
                keyAlias = signing.getProperty("keyAlias")
                keyPassword = signing.getProperty("keyPassword")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(getDefaultProguardFile("proguard-android.txt"), "proguard-rules.pro")
            // Without key.properties the bundle still builds, unsigned.
            signingConfig = signingConfigs.findByName("release")
        }
    }
}

kotlin {
    compilerOptions {
        // The Java level Capacitor sets in capacitor.build.gradle.
        jvmTarget = JvmTarget.JVM_21
    }
}

repositories {
    flatDir {
        dirs("../capacitor-cordova-android-plugins/src/main/libs", "libs")
    }
}

dependencies {
    implementation(fileTree("libs") { include("*.jar") })
    implementation("androidx.appcompat:appcompat:${versions["androidxAppCompatVersion"]}")
    implementation("androidx.coordinatorlayout:coordinatorlayout:${versions["androidxCoordinatorLayoutVersion"]}")
    implementation("androidx.core:core-splashscreen:${versions["coreSplashScreenVersion"]}")
    implementation(project(":capacitor-android"))
    implementation(project(":capacitor-cordova-android-plugins"))
    // compileOnly: PlayGamesPlugin.kt compiles, but nothing is packaged until there is an id.
    add(if (playGamesId.isEmpty()) "compileOnly" else "implementation", "com.google.android.gms:play-services-games-v2:22.1.0")
    // In-app review sheet (AppReviewPlugin.kt). No key or console setup; Play decides when a card shows.
    implementation("com.google.android.play:review:2.0.2")
}

apply(from = "capacitor.build.gradle")

if (file("google-services.json").exists()) apply(plugin = "com.google.gms.google-services")
