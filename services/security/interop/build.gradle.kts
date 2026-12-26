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

dependencies {
    implementation("com.wire:core-crypto-jvm:12.0.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-core:1.10.2")
}

application { mainClass.set("FixtureKt") }
