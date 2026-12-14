pluginManagement {
    repositories {
        google()
        maven("https://repo1.maven.org/maven2")
        gradlePluginPortal()
    }
    plugins {
        id("com.android.application") version "8.12.0"
        id("org.jetbrains.kotlin.android") version "2.2.10"
        id("org.jetbrains.kotlin.plugin.compose") version "2.2.10"
    }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        maven("https://repo1.maven.org/maven2")
    }
}
rootProject.name = "TeachLink"
include(":app")
