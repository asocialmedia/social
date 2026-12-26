plugins {
    kotlin("jvm") version "2.3.10"
    application
}

repositories {
    exclusiveContent {
        forRepository { maven("https://maven.wire.com") }
        filter { includeModule("com.wire", "core-crypto-jvm") }
    }
    mavenCentral()
}

val androidBindings = providers.gradleProperty("androidBindings").orNull
if (androidBindings != null) {
    layout.buildDirectory.set(layout.projectDirectory.dir("build/android-bindings"))
}

dependencies {
    implementation("com.nimbusds:nimbus-jose-jwt:10.11.1")
    implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.9.0")
    if (androidBindings == null) {
        implementation("com.wire:core-crypto-jvm:12.0.0")
    } else {
        implementation(files(androidBindings))
        implementation("net.java.dev.jna:jna:5.17.0")
    }
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-core:1.10.2")
}

application { mainClass.set("FixtureKt") }

kotlin.sourceSets.named("main") { kotlin.srcDir("../../../apps/mobile/modules/secure-messaging/shared") }
