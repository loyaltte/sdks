// Shared publishing setup for the artifacts (loyaltte-sdk, loyaltte-sdk-fcm). Applied from each module.
//
//  * publishToMavenLocal      -> ~/.m2 (what JitPack runs, and how you try a build locally)
//  * Maven Central            -> DISABLED. It switches on only when -PpublishToCentral=true AND the
//                                credentials/signing properties below exist (owner creates them later).
//                                Nothing secret is in this repo.
//
// Properties (put them in ~/.gradle/gradle.properties, never in the repo):
//   centralUsername, centralPassword            Sonatype Central Portal user token
//   signingKey (armored, in-memory), signingPassword
val moduleDescription = project.findProperty("POM_DESCRIPTION") as String?
    ?: "Loyaltte SDK for Android"

afterEvaluate {
    extensions.configure<PublishingExtension> {
        publications {
            create<MavenPublication>("release") {
                from(components["release"])
                groupId = project.group.toString()
                artifactId = project.name
                version = project.version.toString()
                pom {
                    name.set(project.name)
                    description.set(moduleDescription)
                    url.set("https://github.com/apurvtyagi/loyaltte-sdks")
                    licenses {
                        license {
                            name.set("MIT License")
                            url.set("https://opensource.org/licenses/MIT")
                        }
                    }
                    developers {
                        developer {
                            id.set("loyaltte")
                            name.set("Loyaltte")
                            url.set("https://loyaltte.com")
                        }
                    }
                    scm {
                        url.set("https://github.com/apurvtyagi/loyaltte-sdks")
                        connection.set("scm:git:https://github.com/apurvtyagi/loyaltte-sdks.git")
                    }
                }
            }
        }
        repositories {
            if (project.findProperty("publishToCentral") == "true") {
                maven {
                    name = "central"
                    url = uri("https://central.sonatype.com/repository/maven-snapshots/")
                    credentials {
                        username = project.findProperty("centralUsername") as String?
                        password = project.findProperty("centralPassword") as String?
                    }
                }
            }
        }
    }

    extensions.configure<SigningExtension> {
        val key = project.findProperty("signingKey") as String?
        isRequired = project.findProperty("publishToCentral") == "true"
        if (key != null) {
            useInMemoryPgpKeys(key, project.findProperty("signingPassword") as String?)
            sign(extensions.getByType<PublishingExtension>().publications)
        }
    }
}
