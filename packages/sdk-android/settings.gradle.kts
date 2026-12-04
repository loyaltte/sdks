pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = "loyaltte-android"
include(":loyaltte-sdk", ":loyaltte-sdk-fcm", ":sample")

// The portal's code samples (packages/dev-portal/samples/android) are compiled against the SDK here, so a sample
// that stops compiling fails the build. Absent in a checkout without the portal.
val portalSamples = file("../dev-portal/samples/android")
if (portalSamples.isDirectory) {
    include(":docs-samples")
    project(":docs-samples").projectDir = portalSamples
}
