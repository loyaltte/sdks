// region gradle
// android/build.gradle.kts: only if your build forbids project repositories. The plugin adds this itself otherwise.
allprojects {
    repositories {
        google()
        mavenCentral()
        maven {
            url = uri("https://jitpack.io")
            content { includeGroupByRegex("com\\.github\\.loyaltte(\\..+)?") }
        }
    }
}
// endregion
