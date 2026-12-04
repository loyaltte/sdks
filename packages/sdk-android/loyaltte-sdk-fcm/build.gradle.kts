plugins {
    id("com.android.library")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.dokka")
    `maven-publish`
    signing
}

android {
    namespace = "com.loyaltte.sdk.fcm"
    compileSdk = 35

    defaultConfig {
        minSdk = 24 // firebase-messaging 26 needs 24; the core SDK stays at 23
        consumerProguardFiles("consumer-rules.pro")
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_1_8
        targetCompatibility = JavaVersion.VERSION_1_8
    }
    kotlin { compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_1_8) } }

    lint {
        abortOnError = true
        warningsAsErrors = false
    }

    publishing {
        singleVariant("release") {
            withSourcesJar()
            withJavadocJar()
        }
    }
}

dependencies {
    // The core SDK. In a published build this is the sibling artifact of the same version.
    api(project(":loyaltte-sdk"))
    // Firebase Messaging: the service extends it. Gradle picks the highest version if your app declares a newer one.
    implementation("com.google.firebase:firebase-messaging:26.0.2")
    implementation("androidx.core:core:1.15.0")
}

extra["POM_DESCRIPTION"] = "Loyaltte SDK for Android: Firebase Cloud Messaging helper (optional)"
apply(from = "../publishing.gradle.kts")

// Reference docs (`./gradlew dokkaGenerate`): every public declaration must be documented, or the build says so.
dokka {
    dokkaSourceSets.configureEach {
        reportUndocumented.set(true)
        sourceLink {
            localDirectory.set(file("src/main/kotlin"))
            remoteUrl("https://github.com/loyaltte/sdks/blob/main/packages/sdk-android/loyaltte-sdk-fcm/src/main/kotlin")
            remoteLineSuffix.set("#L")
        }
    }
}
