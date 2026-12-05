group = "com.loyaltte.sdk.flutter"
version = "0.1.0"

// The Loyaltte Android core this plugin bridges to. It is released from github.com/loyaltte/sdks and built by JitPack
// from the git tag (no registry account on either side). Bump it here when a new core is released.
val loyaltteCore = "com.github.loyaltte.sdks:loyaltte-sdk:android-v0.1.3"

buildscript {
    val kotlinVersion = "2.4.20"
    repositories {
        google()
        mavenCentral()
    }

    dependencies {
        classpath("com.android.tools.build:gradle:9.3.1")
        classpath("org.jetbrains.kotlin:kotlin-gradle-plugin:$kotlinVersion")
    }
}

// The app resolves this plugin's dependencies with the APP's repositories, so JitPack is added to every project of the
// build, but only for Loyaltte's own group: JitPack can never answer for any other dependency.
rootProject.allprojects {
    repositories {
        google()
        mavenCentral()
        maven {
            url = uri("https://jitpack.io")
            content { includeGroupByRegex("com\\.github\\.loyaltte(\\..+)?") }
        }
    }
}

plugins {
    id("com.android.library")
}

android {
    namespace = "com.loyaltte.sdk.flutter"

    compileSdk = 36

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    sourceSets {
        getByName("main") {
            java.srcDirs("src/main/kotlin")
        }
        getByName("test") {
            java.srcDirs("src/test/kotlin")
        }
    }

    defaultConfig {
        minSdk = 24
    }

    testOptions {
        unitTests {
            isIncludeAndroidResources = true
            all {
                it.testLogging {
                    events("passed", "skipped", "failed")
                    showStandardStreams = false
                }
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
    // `api`: the app's own Kotlin code can use the core directly (for example the Firebase add-on).
    api(loyaltteCore)
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.jetbrains.kotlin:kotlin-test")
}
