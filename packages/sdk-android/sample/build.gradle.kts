plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// A sample app for the emulator only. It is never published to a store or to Maven.
android {
    namespace = "com.loyaltte.sample"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.loyaltte.sample"
        minSdk = 23
        targetSdk = 35
        versionCode = 1
        versionName = "1.0"
    }

    buildTypes {
        debug {
            // The emulator reaches your computer at 10.0.2.2 (the mock server from packages/sdk-spec).
            buildConfigField("String", "LOYALTTE_BASE_URL", "\"http://10.0.2.2:4011\"")
            buildConfigField("String", "LOYALTTE_KEY", "\"lak_mock_publishable_key_0001\"")
        }
        release {
            isMinifyEnabled = true // proves the SDK's consumer ProGuard rules
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
            buildConfigField("String", "LOYALTTE_BASE_URL", "\"https://api.loyaltte.com\"")
            buildConfigField("String", "LOYALTTE_KEY", "\"lak_replace_with_your_publishable_key\"")
            signingConfig = signingConfigs.getByName("debug") // sample only: never shipped
        }
    }
    buildFeatures { buildConfig = true }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_1_8
        targetCompatibility = JavaVersion.VERSION_1_8
    }
    kotlin { compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_1_8) } }
    lint { abortOnError = false } // a sample: lint is advisory here
}

dependencies {
    implementation(project(":loyaltte-sdk"))
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.10.2")
    implementation("com.google.zxing:core:3.5.3") // draws the QR payload (the SDK only gives you the text)
}
