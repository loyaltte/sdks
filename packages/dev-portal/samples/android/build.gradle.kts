plugins {
    id("com.android.library")
    id("org.jetbrains.kotlin.android")
}

// Not published, never shipped: only compiles the Kotlin samples the developer portal shows, against the real SDK,
// so a sample that stops compiling fails the build (`./gradlew :docs-samples:compileDebugKotlin`).
android {
    namespace = "com.loyaltte.docs.samples"
    compileSdk = 35
    defaultConfig { minSdk = 23 }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_1_8
        targetCompatibility = JavaVersion.VERSION_1_8
    }
    kotlin { compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_1_8) } }
}

dependencies {
    implementation(project(":loyaltte-sdk"))
    implementation(project(":loyaltte-sdk-fcm"))
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.10.2")
    implementation("com.google.firebase:firebase-messaging:26.0.2")
}
