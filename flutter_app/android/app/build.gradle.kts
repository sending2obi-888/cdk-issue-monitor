plugins {
    id("com.android.application")
    // The Flutter Gradle Plugin must be applied after the Android and Kotlin Gradle plugins.
    id("dev.flutter.flutter-gradle-plugin")
}

android {
    namespace = "com.cdkmonitor.cdk_issue_monitor"
    compileSdk = flutter.compileSdkVersion
    ndkVersion = flutter.ndkVersion

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    defaultConfig {
        // TODO: Specify your own unique Application ID (https://developer.android.com/studio/build/application-id.html).
        applicationId = "com.cdkmonitor.cdk_issue_monitor"
        // You can update the following values to match your application needs.
        // For more information, see: https://flutter.dev/to/review-gradle-config.
        minSdk = flutter.minSdkVersion
        targetSdk = flutter.targetSdkVersion
        // Uses the version code from pubspec.yaml. When using split APKs, 1000 * ABI_VERSION
        // is added automatically by Flutter. (https://developer.android.com/studio/build/configure-apk-splits#configure-APK-versions)
        // You can force using the value of versionCode by specifying the `-P force-version-code-ignoring-abi=true`
        // flag during build.
        versionCode = flutter.versionCode
        versionName = flutter.versionName
    }

    val hasCdkKeystore = file("cdk-signing.keystore").exists()

    signingConfigs {
        if (hasCdkKeystore) {
            create("cdkRelease") {
                storeFile = file("cdk-signing.keystore")
                storePassword = "cdkmonitor123"
                keyAlias = "cdkmonitor"
                keyPassword = "cdkmonitor123"
            }
        }
    }

    buildTypes {
        debug {
            signingConfig = if (hasCdkKeystore) {
                signingConfigs.getByName("cdkRelease")
            } else {
                signingConfigs.getByName("debug")
            }
        }
        release {
            signingConfig = if (hasCdkKeystore) {
                signingConfigs.getByName("cdkRelease")
            } else {
                signingConfigs.getByName("debug")
            }
        }
    }
}

kotlin {
    compilerOptions {
        jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.17.0")
    implementation("com.google.android.gms:play-services-auth:21.2.0")
}

flutter {
    source = "../.."
}

val repoRootDir: File = rootDir.parentFile.parentFile

tasks.matching { it.name == "assembleRelease" }.configureEach {
    doLast {
        val builtApk = File(repoRootDir, "flutter_app/build/app/outputs/flutter-apk/app-release.apk")
        val targetApk = File(repoRootDir, "releases/cdk-issue-monitor.apk")
        val uploaderScript = File(repoRootDir, "scripts/upload-apk-to-drive.mjs")
        if (builtApk.exists()) {
            targetApk.parentFile.mkdirs()
            builtApk.copyTo(targetApk, overwrite = true)
            if (uploaderScript.exists()) {
                try {
                    val proc = ProcessBuilder("node", uploaderScript.absolutePath, targetApk.absolutePath)
                        .directory(repoRootDir)
                        .redirectErrorStream(true)
                        .start()
                    val out = proc.inputStream.bufferedReader().readText()
                    proc.waitFor()
                    println(out)
                } catch (e: Exception) {
                    println("[APK Drive Sync] Skipped automatic upload: ${e.message}")
                }
            }
        }
    }
}
