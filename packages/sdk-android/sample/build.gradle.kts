import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// A sample app for the emulator only. It is never published to a store or to Maven.
//
// Point it at a real Loyaltte (e.g. your local one) without editing tracked files: create
// sample/local.loyaltte.properties (git-ignored) with any of
//   loyaltte.baseUrl=http://10.0.2.2:8000        loyaltte.key=lak_...
//   loyaltte.identifySecret=lps_...              loyaltte.customerId=<customer's id or mobile>
// Without it the sample talks to the contract mock (packages/sdk-spec, port 4011).
// Real push: put your Firebase project's google-services.json (package com.loyaltte.sample) in sample/ (git-ignored).
val localProps = Properties().apply {
    val f = file("local.loyaltte.properties")
    if (f.exists()) f.inputStream().use { load(it) }
}
fun local(name: String, default: String): String = localProps.getProperty(name)?.trim().takeUnless { it.isNullOrEmpty() } ?: default
fun quoted(v: String) = "\"" + v.replace("\\", "\\\\").replace("\"", "\\\"") + "\""
val hasFirebase = file("google-services.json").exists()
if (hasFirebase) apply(plugin = "com.google.gms.google-services")
android {
    namespace = "com.loyaltte.sample"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.loyaltte.sample"
        minSdk = 24 // the Firebase add-on needs 24
        targetSdk = 35
        versionCode = 1
        versionName = "1.0"
    }

    buildTypes {
        debug {
            // The emulator reaches your computer at 10.0.2.2 (the mock server from packages/sdk-spec).
            buildConfigField("String", "LOYALTTE_BASE_URL", quoted(local("loyaltte.baseUrl", "http://10.0.2.2:4011")))
            buildConfigField("String", "LOYALTTE_KEY", quoted(local("loyaltte.key", "lak_mock_publishable_key_0001")))
            // Debug only: the stand-in "brand server" signs with this (the mock's published fixture by default).
            buildConfigField("String", "LOYALTTE_IDENTIFY_SECRET", quoted(local("loyaltte.identifySecret", "lps_mock_identify_secret_0001")))
            buildConfigField("String", "LOYALTTE_CUSTOMER_ID", quoted(local("loyaltte.customerId", "9876500001")))
        }
        release {
            isMinifyEnabled = true // proves the SDK's consumer ProGuard rules
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
            buildConfigField("String", "LOYALTTE_BASE_URL", "\"https://api.loyaltte.com\"")
            buildConfigField("String", "LOYALTTE_KEY", "\"lak_replace_with_your_publishable_key\"")
            buildConfigField("String", "LOYALTTE_IDENTIFY_SECRET", "\"\"") // never in a release app
            buildConfigField("String", "LOYALTTE_CUSTOMER_ID", "\"\"")
            signingConfig = signingConfigs.getByName("debug") // sample only: never shipped
        }
    }
    buildFeatures { buildConfig = true }
    defaultConfig { buildConfigField("boolean", "HAS_FIREBASE", hasFirebase.toString()) }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_1_8
        targetCompatibility = JavaVersion.VERSION_1_8
    }
    kotlin { compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_1_8) } }
    lint { abortOnError = false } // a sample: lint is advisory here
}

dependencies {
    implementation(project(":loyaltte-sdk"))
    implementation(project(":loyaltte-sdk-fcm")) // push: works once google-services.json is present
    implementation("com.google.firebase:firebase-messaging:26.0.2") // your app's own Firebase, as in a real app
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.10.2")
    implementation("com.google.zxing:core:3.5.3") // draws the QR payload (the SDK only gives you the text)
}
