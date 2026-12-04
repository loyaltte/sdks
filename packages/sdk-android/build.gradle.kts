plugins {
    id("com.android.library") version "8.13.2" apply false
    id("com.android.application") version "8.13.2" apply false
    id("org.jetbrains.kotlin.android") version "2.2.21" apply false
    // Used only by the sample, and only when sample/google-services.json is present (never in the SDK artifacts).
    id("com.google.gms.google-services") version "4.4.2" apply false
    // Reference docs only (`./gradlew dokkaGenerate`, see packages/dev-portal). Never part of an artifact or its POM.
    id("org.jetbrains.dokka") version "2.1.0"
}

dependencies {
    dokka(project(":loyaltte-sdk"))
    dokka(project(":loyaltte-sdk-fcm"))
}

dokka {
    moduleName.set("Loyaltte SDK for Android")
    dokkaPublications.html {
        outputDirectory.set(layout.buildDirectory.dir("dokka/html"))
        includes.from("docs/Module.md")
    }
    pluginsConfiguration.html {
        customAssets.from("docs/logo-icon.svg")
        footerMessage.set("Loyaltte SDK for Android. MIT licence.")
    }
}

// One version for every artifact; the SDK reports it as X-Loyaltte-SDK: android/<version>.
// Release: tag the repo (e.g. android-v0.1.1) and pass -PVERSION_NAME=0.1.1 (JitPack does it from the tag).
allprojects {
    group = "com.loyaltte"
    version = (findProperty("VERSION_NAME") as String?) ?: "0.1.1"
}
