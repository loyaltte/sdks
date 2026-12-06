plugins {
    `java-library`
    `maven-publish`
    signing
}

group = "com.loyaltte"
// JitPack passes the tag in VERSION_NAME; otherwise the released version.
version = (findProperty("VERSION_NAME") as String?) ?: "0.1.2"

java {
    sourceCompatibility = JavaVersion.VERSION_11
    targetCompatibility = JavaVersion.VERSION_11
    withSourcesJar()
    withJavadocJar()
}

repositories { mavenCentral() }

dependencies {
    // Runtime: none. Tests only:
    testImplementation(platform("org.junit:junit-bom:5.11.4"))
    testImplementation("org.junit.jupiter:junit-jupiter")
    testRuntimeOnly("org.junit.platform:junit-platform-launcher")
}

tasks.withType<JavaCompile>().configureEach {
    options.release.set(11)
    options.encoding = "UTF-8"
    options.compilerArgs.addAll(listOf("-Xlint:all", "-Werror"))
}

tasks.javadoc {
    (options as StandardJavadocDocletOptions).apply {
        encoding = "UTF-8"
        addStringOption("Xdoclint:all,-missing", "-quiet")
    }
}

tasks.test {
    useJUnitPlatform()
    systemProperty("file.encoding", "UTF-8")
    systemProperty("loyaltte.version", project.version.toString())
}

// The tiny stdin harness (driven like packages/dev-portal/samples/server/*/_harness.*): not part of the jar.
// ./gradlew harness   then   java -cp build/classes/java/main:build/harness Harness < cases
val harness by tasks.registering(JavaCompile::class) {
    source = fileTree("_harness") { include("*.java") }
    classpath = files(tasks.compileJava.get().destinationDirectory)
    destinationDirectory.set(layout.buildDirectory.dir("harness"))
    options.release.set(11)
    dependsOn(tasks.compileJava)
}

publishing {
    publications {
        create<MavenPublication>("maven") {
            from(components["java"])
            artifactId = "loyaltte-java"
            pom {
                name.set("loyaltte-java")
                description.set("Loyaltte server SDK for Java: customers, bills, returns, events, identity signing and webhook verification. No runtime dependencies.")
                url.set("https://github.com/loyaltte/sdks")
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
                    url.set("https://github.com/loyaltte/sdks")
                    connection.set("scm:git:https://github.com/loyaltte/sdks.git")
                    developerConnection.set("scm:git:ssh://git@github.com/loyaltte/sdks.git")
                }
            }
        }
    }
    repositories {
        // Maven Central stays off until the owner adds credentials: -PpublishToCentral=true plus
        // centralUsername/centralPassword in ~/.gradle/gradle.properties (never in the repo).
        if (findProperty("publishToCentral") == "true") {
            maven {
                name = "central"
                url = uri("https://central.sonatype.com/repository/maven-snapshots/")
                credentials {
                    username = findProperty("centralUsername") as String?
                    password = findProperty("centralPassword") as String?
                }
            }
        }
    }
}

signing {
    val key = findProperty("signingKey") as String?
    isRequired = findProperty("publishToCentral") == "true"
    if (key != null) {
        useInMemoryPgpKeys(key, findProperty("signingPassword") as String?)
        sign(publishing.publications["maven"])
    }
}
