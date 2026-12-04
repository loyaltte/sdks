plugins {
    id("com.android.library")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.dokka")
    `maven-publish`
    signing
}

android {
    namespace = "com.loyaltte.sdk"
    compileSdk = 35

    defaultConfig {
        minSdk = 23
        // targetSdk for a library only applies to its own instrumented tests.
        testOptions.targetSdk = 35
        consumerProguardFiles("consumer-rules.pro")
        buildConfigField("String", "SDK_VERSION", "\"${project.version}\"")
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    buildFeatures { buildConfig = true }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_1_8
        targetCompatibility = JavaVersion.VERSION_1_8
    }
    kotlin {
        compilerOptions {
            jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_1_8)
            freeCompilerArgs.add("-Xjvm-default=all") // listener methods have defaults, for Java callers too
        }
    }

    lint {
        abortOnError = true
        warningsAsErrors = false
        checkReleaseBuilds = true
    }

    publishing {
        singleVariant("release") {
            withSourcesJar()
            withJavadocJar()
        }
    }

    testOptions {
        unitTests.all {
            it.maxHeapSize = "512m"
            it.testLogging { events("failed", "skipped"); showStandardStreams = false }
        }
    }

    sourceSets {
        // The contract suite (shared by every SDK) is read straight from packages/sdk-spec.
        getByName("test").resources.srcDir("../../sdk-spec/contract")
    }
}

dependencies {
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.10.2")

    testImplementation("junit:junit:4.13.2")
    testImplementation("org.jetbrains.kotlinx:kotlinx-coroutines-test:1.10.2")
    testImplementation("org.json:json:20250517") // org.json is a stub in JVM unit tests

    androidTestImplementation("androidx.test.ext:junit:1.3.0")
    androidTestImplementation("androidx.test:runner:1.7.0")
    androidTestImplementation("org.jetbrains.kotlinx:kotlinx-coroutines-test:1.10.2")
}

apply(from = "../publishing.gradle.kts")

// Reference docs (`./gradlew dokkaGenerate`): every public declaration must be documented, or the build says so.
dokka {
    dokkaSourceSets.configureEach {
        reportUndocumented.set(true)
        sourceLink {
            localDirectory.set(file("src/main/kotlin"))
            remoteUrl("https://github.com/loyaltte/sdks/blob/main/packages/sdk-android/loyaltte-sdk/src/main/kotlin")
            remoteLineSuffix.set("#L")
        }
    }
}
