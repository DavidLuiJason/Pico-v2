# PICO — Native Android Project (`android-pico`)

**Personal Intelligent Companion Operator**  
Dedicated to **Liberty** · Created by **David Luidel Jason** · AI development assistance: **Gemini**

## Opening & Building
This directory contains the native Kotlin + Jetpack Compose Android foundation (`minSdk 26`, `targetSdk 35`).

1. Open `android-pico/` in **Android Studio** (Ladybug or newer).
2. Let Gradle sync using `gradle/libs.versions.toml`.
3. Optionally pass `-PPICO_AI_PROXY_URL=https://your-server.example` when building so PICO calls your backend Gemini proxy. **Never embed a private Gemini API key inside the APK.**
4. Connect an Android device with USB debugging enabled and run the `app` configuration.

## Verification Status
All Kotlin files in this directory are currently marked **`IMPLEMENTED — NOT TESTED`** because the web preview container does not include the Android SDK, JDK, Gradle, or a connected Android device.
