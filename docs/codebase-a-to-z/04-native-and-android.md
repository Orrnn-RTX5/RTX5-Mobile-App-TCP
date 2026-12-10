# Embedded Go Binary TCP Bridge & Android Wiring (native/, android/app/src/)

- **Module ID:** `m04` (Phase 1)
- **Status:** COMPLETE (100% line-verified)
- **Scope:** `45` files · `10,571` lines · `327.3 KB` · `21` chunks
- **Qwen 4 Tokens Used:** `306,987` (Input: `177,876`, Output: `129,111`)
- **Read-Only Guarantee:** Zero source code files modified; every line `1..N` fed untruncated.

---
<!-- chunk:m04-c001 in=6723 out=15451 verified=true -->

# Audit: m04-c001 — Embedded Go Binary TCP Bridge & Android Wiring (native/, android/app/src/)

## `android/app/src/debug/AndroidManifest.xml` (Lines 1–8 of 8)
- **Purpose:** Debug-build variant of the Android manifest. Grants `SYSTEM_ALERT_WINDOW` permission and enables cleartext traffic (HTTP, non-HTTPS) with `targetApi="28"` targeting. This overlay applies only to debug builds.
- **Why We Use It:** Debug builds need cleartext traffic to communicate with local development backends (e.g., the embedded Go binary TCP bridge on loopback). `SYSTEM_ALERT_WINDOW` is likely required by the expo-updates module for OTA update notification overlays during development. The `tools:replace` attribute overrides the main manifest's value for debug builds specifically.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–2:** Root `<manifest>` element declaring the `android` and `tools` XML namespaces. The `tools` namespace enables manifest merger directives (e.g., `tools:replace`, `tools:node="remove"`).
  - **L4:** Declares `SYSTEM_ALERT_WINDOW` permission — allows the app to draw over other apps. Used by expo-updates for overlay-style update notifications.
  - **L6:** `<application>` element with `usesCleartextTraffic="true"` — permits unencrypted HTTP connections. `tools:targetApi="28"` scopes this to API 28+. `tools:ignore="GoogleAppIndexingWarning"` suppresses the Play Store warning about indexable content. `tools:replace="android:usesCleartextTraffic"` forces this value to override whatever the main manifest declares, ensuring debug builds always allow cleartext.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. However, the cleartext permission implicitly supports the binary TCP bridge on `127.0.0.1:18404` and remote backends at `51.195.188.172` and `69.197.178.27` over HTTP.
- **Strengths:**
  - L4: Correct use of `SYSTEM_ALERT_WINDOW` for expo-updates overlay functionality.
  - L6: `tools:replace` ensures the debug build deterministically has cleartext traffic even if the main manifest changes.
- **Issues, Bugs & Risks:**
  - L6: If this debug manifest is accidentally included in a release build, cleartext traffic would be permitted in production — a security risk. Relies on build variant isolation to prevent this.
  - L6: `SYSTEM_ALERT_WINDOW` is a special permission requiring explicit user grant on Android 6+ (API 23+). No runtime permission request logic is visible in these manifest slices.
- **Recommended Changes & Improvements:**
  - Document that `SYSTEM_ALERT_WINDOW` requires runtime permission request via `Settings.canDrawOverlays()` on API 23+.
  - Consider adding a build-variant assertion in CI to ensure debug manifests never appear in release APKs.

## `android/app/src/debug/res/xml/network_security_config.xml` (Lines 1–13 of 13)
- **Purpose:** Network security configuration for debug builds. Permits cleartext (unencrypted) traffic to specific loopback addresses, Android emulator host, and two remote backend servers.
- **Why We Use It:** The embedded Go binary TCP bridge runs on `127.0.0.1:18404` inside the app process. The emulator's host machine is accessible via `10.0.2.2`. The two remote IPs (`51.195.188.172`, `69.197.178.27`) are likely the RTX5 broker/superadmin backend servers that debug builds connect to over HTTP (not HTTPS).
- **Line-by-Line & Comment Walkthrough:**
  - **L1:** XML declaration specifying UTF-8 encoding.
  - **L2:** Comment documenting the purpose: "Network security config for Android Binary TCP builds (loopback bridge 127.0.0.1:18404)." Explains this file exists to support the binary TCP bridge.
  - **L3:** Root `<network-security-config>` element — the Android Network Security Config schema root.
  - **L4:** `<base-config cleartextTrafficPermitted="true" />` — globally allows cleartext HTTP traffic as a baseline. This is overly permissive; any domain can be reached via HTTP.
  - **L5:** `<domain-config cleartextTrafficPermitted="true">` — a domain-scoped configuration block that also permits cleartext.
  - **L6:** `<domain includeSubdomains="false">127.0.0.1</domain>` — allows cleartext to the loopback address without subdomain matching. This is the in-process Go binary TCP bridge endpoint.
  - **L7:** `<domain includeSubdomains="false">localhost</domain>` — allows cleartext to `localhost` as an alias for loopback.
  - **L8:** `<domain includeSubdomains="false">10.0.2.2</domain>` — allows cleartext to the Android emulator's host machine IP. Essential for emulator-based development where the bridge may run on the host.
  - **L9:** `<domain includeSubdomains="false">51.195.188.172</domain>` — allows cleartext to a remote backend server. This is likely the primary RTX5 broker backend.
  - **L10:** `<domain includeSubdomains="false">10.0.2.2</domain>` — allows cleartext to a second remote server, likely the superadmin backend or a secondary broker endpoint.
  - **L11:** Closing `</domain-config>` tag.
  - **L12:** Closing `</network-security-config>` tag.
  - **L13:** Empty line / EOF.
- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - `127.0.0.1:18404` — Binary TCP bridge (loopback, cleartext permitted)
  - `localhost` — Loopback alias (cleartext permitted)
  - `10.0.2.2` — Android emulator host (cleartext permitted)
  - `51.195.188.172` — Remote backend server (cleartext permitted)
  - `69.197.178.27` — Remote backend server (cleartext permitted)
  - Protocol: HTTP (cleartext) and Binary TCP on port 18404
- **Strengths:**
  - L6–L10: Uses `includeSubdomains="false"` to limit cleartext to exact IP matches only, reducing attack surface.
  - L2: Clear inline comment documenting the bridge purpose.
- **Issues, Bugs & Risks:**
  - L4: `base-config cleartextTrafficPermitted="true"` is overly broad — it permits cleartext to ALL domains, not just the listed ones. The `domain-config` blocks become redundant since the base already allows everything. This should be `cleartextTrafficPermitted="false"` with only the specific domains allowed via `domain-config`.
  - L9–L10: Hardcoded remote IP addresses (`51.195.188.172`, `69.197.178.27`) in a debug-only config. If these IPs change, all debug builds must be rebuilt. This is a maintenance burden and potential security concern if the IPs are reused/repurposed.
  - L9–L10: Remote backend servers accepting cleartext HTTP means credentials and trading data could be intercepted in transit during debug sessions.
- **Recommended Changes & Improvements:**
  - Change `base-config` to `cleartextTrafficPermitted="false"` and rely solely on `domain-config` for specific allow-listed domains.
  - Replace hardcoded remote IPs with DNS-based hostnames to avoid staleness.
  - Investigate why debug builds need cleartext to remote IPs at all — if only the loopback bridge uses cleartext, remove the remote IP entries.

## `android/app/src/debugOptimized/AndroidManifest.xml` (Lines 1–8 of 8)
- **Purpose:** Identical to the debug manifest variant. The `debugOptimized` build type is a React Native/Expo concept for a build with debug functionality but optimized performance (e.g., for profiling). It mirrors the debug manifest exactly.
- **Why We Use It:** The `debugOptimized` variant is used by React Native's internal build system for "release candidate" testing that still includes debug tooling. It needs the same cleartext and overlay permissions as debug to function identically during testing.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–2:** Root `<manifest>` with `android` and `tools` namespaces. Identical structure to the debug manifest.
  - **L4:** `SYSTEM_ALERT_WINDOW` permission — same as debug variant, for expo-updates overlay.
  - **L6:** `<application>` with `usesCleartextTraffic="true"`, `tools:targetApi="28"`, `tools:ignore="GoogleAppIndexingWarning"`, and `tools:replace="android:usesCleartextTraffic"` — identical to the debug manifest, ensuring cleartext traffic is always available.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** Same as debug variant — supports `127.0.0.1:18404` binary TCP bridge and remote backend cleartext connections.
- **Strengths:**
  - Consistent with debug manifest ensures predictable behavior across build variants.
- **Issues, Bugs & Risks:**
  - L6: Same concerns as the debug manifest regarding cleartext traffic permissiveness.
  - **Redundancy:** This file is byte-for-byte identical to `debug/AndroidManifest.xml`. Consider using a shared include or manifest fragment to avoid drift between these two files.
- **Recommended Changes & Improvements:**
  - Extract the shared manifest content into a common XML fragment that both `debug` and `debugOptimized` variants include via the manifest merger.
  - Add a CI check that verifies `debug` and `debugOptimized` manifests remain in sync.

## `android/app/src/debugOptimized/res/xml/network_security_config.xml` (Lines 1–13 of 13)
- **Purpose:** Identical to the debug network security config. Same loopback bridge support and remote backend cleartext allowances.
- **Why We Use It:** The `debugOptimized` build type needs the same network security configuration as debug to support the binary TCP bridge and remote backend connections during optimized testing.
- **Line-by-Line & Comment Walkthrough:**
  - **L1:** XML declaration (UTF-8).
  - **L2:** Comment: "Network security config for Android Binary TCP builds (loopback bridge 127.0.0.1:18404)."
  - **L3:** Root `<network-security-config>` element.
  - **L4:** `base-config cleartextTrafficPermitted="true"` — global cleartext allowance (overly permissive, same issue as debug variant).
  - **L5:** `domain-config cleartextTrafficPermitted="true"` — domain-scoped cleartext config.
  - **L6:** `127.0.0.1` — loopback for binary TCP bridge.
  - **L7:** `localhost` — loopback alias.
  - **L8:** `10.0.2.2` — Android emulator host.
  - **L9:** `51.195.188.172` — remote backend server.
  - **L10:** `69.197.178.27` — remote backend server.
  - **L11–L13:** Closing tags and EOF.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** Same as debug variant (L6–L10 endpoints).
- **Strengths:**
  - Consistency with debug variant ensures identical networking behavior.
- **Issues, Bugs & Risks:**
  - L4: Same `base-config` over-permissiveness issue as the debug variant.
  - **Redundancy:** Exact duplication of the debug network security config. Same maintenance drift risk.
- **Recommended Changes & Improvements:**
  - Share a single network security config between debug and debugOptimized variants via a common resource directory or Gradle source set inclusion.

## `android/app/src/main/AndroidManifest.xml` (Lines 1–39 of 39)
- **Purpose:** The primary production Android manifest for the RTX5 mobile trading terminal. Declares permissions, queries, the main activity, intent filters (including deep linking), expo-updates OTA configuration, and security settings.
- **Why We Use It:** This is the canonical manifest merged into all build variants. It defines the app's identity, permissions, entry points, and integration with Expo's OTA update system. The `tools:node="remove"` directives strip permissions that libraries request but RTX5 doesn't need.
- **Line-by-Line & Comment Walkthrough:**
  - **L1:** Root `<manifest>` element with `android` and `tools` namespaces. The `tools` namespace enables manifest merger control directives.
  - **L2:** `ACTIVITY_RECOGNITION` permission with `tools:node="remove"` — explicitly removes this permission that may be requested by third-party libraries. RTX5 doesn't need activity recognition (fitness/sensors).
  - **L3:** `CAMERA` permission with `tools:node="remove"` — removes camera access. RTX5 is a trading terminal, not a photo/video app. This is a privacy-minimization measure.
  - **L4:** `INTERNET` permission — essential for all network communication including the binary TCP bridge and backend API calls.
  - **L5:** `READ_EXTERNAL_STORAGE` with `maxSdkVersion="32"` and `tools:replace="android:maxSdkVersion"` — limits storage read permission to Android 12L and below. On newer Android versions, scoped storage replaces this.
  - **L6:** `RECORD_AUDIO` permission with `tools:node="remove"` — removes audio recording capability. Not needed for a trading terminal.
  - **L7:** `SYSTEM_ALERT_WINDOW` permission — allows overlay drawing for expo-updates notifications.
  - **L8:** `VIBRATE` permission — enables haptic feedback for trading notifications/alerts.
  - **L9:** `WRITE_EXTERNAL_STORAGE` with `maxSdkVersion="32"` and `tools:replace="android:maxSdkVersion"` — same storage limitation as READ, for Android 12L and below only.
  - **L10–L16:** `<queries>` block — declares intent visibility for `ACTION_VIEW` with `BROWSABLE` category and `https` scheme. This allows the app to query other apps that can handle HTTPS URLs (e.g., for OAuth flows or external browser links).
  - **L17:** `<application>` element — the core app declaration:
    - `android:name=".MainApplication"` — custom Application class (Kotlin).
    - `android:label="@string/app_name"` — app name from strings.xml ("RTX5").
    - `android:icon="@mipmap/ic_launcher"` / `android:roundIcon="@mipmap/ic_launcher_round"` — app icons.
    - `android:allowBackup="true"` — allows app data backup.
    - `android:theme="@style/AppTheme"` — custom theme defined in styles.xml.
    - `android:supportsRtl="true"` — right-to-left language support.
    - `android:enableOnBackInvokedCallback="false"` — disables Android 13+ predictive back gesture callback, using legacy back handling instead.
    - `android:extractNativeLibs="false"` — native libraries are loaded directly from APK without extraction, reducing install size and preventing library tampering.
    - `android:usesCleartextTraffic="true"` — permits HTTP connections (needed for binary TCP bridge and backend servers).
    - `android:networkSecurityConfig="@xml/network_security_config"` — references the network security config file allowing specific cleartext domains.
    - `android:fullBackupContent="@xml/secure_store_backup_rules"` — backup rules for secure data.
    - `android:dataExtractionRules="@xml/secure_store_data_extraction_rules"` — data extraction rules for Android 12+.
  - **L18:** `expo.modules.updates.ENABLED=true` — enables the Expo OTA update system.
  - **L19:** `expo.modules.updates.ENABLE_BSDIFF_PATCH_SUPPORT=true` — enables binary diff (bsdiff) patch support for smaller OTA updates.
  - **L20:** `expo.modules.updates.EXPO_RUNTIME_VERSION=@string/expo_runtime_version` — references the runtime version string from strings.xml.
  - **L21:** `expo.modules.updates.EXPO_UPDATE_URL=https://otadeploy.yopips.com/manifest` — the OTA update server URL. This is the backend endpoint that serves update manifests to the app.
  - **L22:** `expo.modules.updates.UPDATES_CONFIGURATION_REQUEST_HEADERS_KEY` — JSON payload with request headers: `expo-channel-name: yoforex-rtx5`, `expo-app-id: b83d7191-d5ac-4b58-b850-8979759fe290`, `xprem-branch: ""` (empty branch, likely production). This configures the OTA update request with channel-specific headers.
  - **L23:** `expo.modules.updates.EXPO_UPDATES_CHECK_ON_LAUNCH=NEVER` — disables automatic update checks on app launch. Updates are likely checked manually or via a custom mechanism.
  - **L24:** `expo.modules.updates.EXPO_UPDATES_LAUNCH_WAIT_MS=0` — zero wait time for update checks, meaning the app doesn't block on update verification during startup.
  - **L25:** `<activity>` element — the main activity:
    - `android:name=".MainActivity"` — custom MainActivity class.
    - `android:configChanges="keyboard|keyboardHidden|orientation|screenSize|screenLayout|uiMode|smallestScreenSize|assetsPaths"` — handles configuration changes without activity recreation (prevents React Native restart on rotation/keyboard).
    - `android:launchMode="singleTask"` — ensures single instance, preventing multiple activity instances.
    - `android:windowSoftInputMode="adjustResize"` — resizes layout when keyboard appears.
    - `android:theme="@style/Theme.App.SplashScreen"` — splash screen theme.
    - `android:exported="true"` — activity is exported, accessible from other apps (required for deep linking).
    - `android:screenOrientation="unspecified"` — allows any screen orientation.
  - **L26–L29:** First intent filter — `ACTION_MAIN` + `CATEGORY_LAUNCHER` — standard app launcher entry point.
  - **L30–L36:** Second intent filter — `ACTION_VIEW` + `CATEGORY_DEFAULT` + `CATEGORY_BROWSABLE` with `data` schemes `rtx5` and `exp+rtx5-app` — deep linking support for custom URL schemes. This enables external links like `rtx5://path` and Expo dev client URLs `exp+rtx5-app://path` to launch the app.
  - **L37:** Closing `</activity>` tag.
  - **L38:** Closing `</application>` tag.
  - **L39:** Closing `</manifest>` tag.
- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - `https://otadeploy.yopips.com/manifest` — OTA update endpoint (HTTPS, GET/POST with custom headers)
  - Request headers: `expo-channel-name: yoforex-rtx5`, `expo-app-id: b83d7191-d5ac-4b58-b850-8979759fe290`, `xprem-branch: ""`
  - Deep link schemes: `rtx5://`, `exp+rtx5-app://`
  - External query: `https://` scheme with `BROWSABLE` category
- **Strengths:**
  - L2–L3, L6: Explicit removal of unnecessary permissions (`ACTIVITY_RECOGNITION`, `CAMERA`, `RECORD_AUDIO`) — strong privacy minimization.
  - L5, L9: `maxSdkVersion="32"` correctly scopes storage permissions to pre-Android 13 versions.
  - L17: `extractNativeLibs="false"` prevents native library extraction, improving security and install speed.
  - L25: `singleTask` launch mode prevents activity stacking issues common in React Native apps.
  - L30–L36: Proper deep linking setup with both custom (`rtx5`) and Expo dev (`exp+rtx5-app`) schemes.
- **Issues, Bugs & Risks:**
  - L17: `android:allowBackup="true"` — allows app data backup, which could expose sensitive trading credentials/keys if the backup is extracted. For a financial trading app, this is a security risk.
  - L17: `android:usesCleartextTraffic="true"` — permits cleartext HTTP in production. While the network security config scopes this to specific domains, the global setting weakens the overall security posture.
  - L23: `EXPO_UPDATES_CHECK_ON_LAUNCH=NEVER` — disabling automatic update checks means the app could run with stale/buggy JavaScript bundles if no manual update mechanism exists.
  - L25: `android:screenOrientation="unspecified"` — allows arbitrary rotation, which on tablets could cause layout issues. For a trading terminal, landscape orientation is typically preferred.
  - L17: Missing `android:networkSecurityConfig` reference to the debug-specific network security configs — the main manifest references `@xml/network_security_config` but the debug variants override it. If the debug variant's config is not properly merged, the main config might not include the loopback bridge domains.
- **Recommended Changes & Improvements:**
  - Consider setting `android:allowBackup="false"` or implementing `fullBackupContent` rules that exclude sensitive trading data (API keys, credentials).
  - Investigate whether `EXPO_UPDATES_CHECK_ON_LAUNCH=NEVER` is intentional for production or a misconfiguration. If updates should be checked, set to `ON_LOAD` or `WIFI_ONLY`.
  - Document the OTA update channel configuration (`yoforex-rtx5`) and ensure the update server (`otadeploy.yopips.com`) is properly secured with HTTPS and rate limiting.

## `android/app/src/main/assets/adi-registration.properties` (Lines 1–2 of 2)
- **Purpose:** Adobe Adobe-Dynamic-Integration (ADI) registration key for Adobe Mobile Services / Adobe Experience Platform. This is a license/registration token for Adobe analytics integration.
- **Why We Use It:** Included by the Adobe Mobile SDK (likely `@adobe/react-native-adobeeanvas` or similar) for tracking analytics in the RTX5 app. The key identifies this specific app instance to Adobe's backend.
- **Line-by-Line & Comment Walkthrough:**
  - **L1:** `CVFFBC3LLFRXCAAAAAAAAAAAAA` — the Adobe ADI registration key. This is a base64-like token that identifies the app to Adobe's mobile services backend.
  - **L2:** Empty line / EOF.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** Implicitly connects to Adobe Experience Platform backend (specific URL determined by SDK configuration, not visible here).
- **Strengths:**
  - Properly placed in the `assets` directory where the Adobe SDK expects to find it.
- **Issues, Bugs & Risks:**
  - L1: The ADI key is hardcoded in the asset bundle. While this is standard for Adobe SDKs, the key is visible to anyone who extracts the APK. For a financial trading app, ensure this key has minimal privilege and is rotated regularly.
  - L1: No comment explaining what this key is for or which Adobe service it connects to. Future maintainers may not understand its purpose.
- **Recommended Changes & Improvements:**
  - Add a comment documenting the Adobe service this key connects to and the rotation policy.
  - Verify this key is scoped to production only and not reused across environments.
  - Ensure the Adobe SDK integration doesn't leak user data beyond what's necessary for analytics.

## `android/app/src/main/java/com/rtx5/app/MainActivity.kt` (Lines 1–66 of 66)
- **Purpose:** The main Android Activity for the RTX5 app. Extends `ReactActivity` to host the React Native JavaScript bundle. Manages the splash screen, component name, and React Native delegate creation with New Architecture support.
- **Why We Use It:** This is the entry point Activity for the Android app. It bridges the native Android lifecycle with React Native's JavaScript runtime. The `ReactActivityDelegateWrapper` enables Expo modules integration alongside the standard React Native delegate.
- **Line-by-Line & Comment Walkthrough:**
  - **L1:** Package declaration `com.rtx5.app` — matches the Android application ID.
  - **L2:** Import `SplashScreenManager` from expo-splashscreen module — manages splash screen display during app startup.
  - **L4:** Import `android.os.Build` — for checking Android API level.
  - **L5:** Import `android.os.Bundle` — for `onCreate` savedInstanceState parameter.
  - **L7:** Import `ReactActivity` — the base React Native activity class.
  - **L8:** Import `ReactActivityDelegate` — interface for React Native lifecycle delegation.
  - **L9:** Import `DefaultNewArchitectureEntryPoint.fabricEnabled` — boolean flag controlling whether the New Architecture (Fabric renderer) is enabled.
  - **L10:** Import `DefaultReactActivityDelegate` — default delegate implementation for React Native.
  - **L12:** Import `ReactActivityDelegateWrapper` — Expo's wrapper around the React Native delegate that adds Expo module support.
  - **L14:** Class declaration `MainActivity : ReactActivity()` — extends React Activity to host React Native.
  - **L15–L24:** `onCreate` override:
    - **L16–L19:** Comment block explaining that theme should be set before `onCreate` for splash screen support. The actual `setTheme(R.style.AppTheme)` is commented out (L19), meaning the theme is set via the manifest's `android:theme` attribute instead.
    - **L20–L22:** Expo prebuild-generated section (`@generated begin/end expo-splashscreen`) — registers the activity with `SplashScreenManager.registerOnActivity(this)` to manage the splash screen lifecycle. The `sync-f3ff59a738c56c9a6119210cb55f0b613eb8b6af` hash indicates the generated code version.
    - **L23:** `super.onCreate(null)` — calls parent with `null` savedInstanceState. Passing `null` instead of the actual `savedInstanceState` means state restoration is disabled. This is intentional for React Native (the JS layer manages state), but means native state is not preserved across process death.
  - **L26–L30:** `getMainComponentName()` — returns `"main"`, the name of the root React component registered from JavaScript. This must match the `AppRegistry.registerComponent("main", ...)` call in the JavaScript bundle.
  - **L32–L45:** `createReactActivityDelegate()` — creates the React Native delegate:
    - **L37:** `ReactActivityDelegateWrapper` — Expo's wrapper that adds module support on top of the standard delegate.
    - **L39:** `BuildConfig.IS_NEW_ARCHITECTURE_ENABLED` — references the build config flag to determine if New Architecture (Fabric/TurboModules) should be used.
    - **L40–L44:** `DefaultReactActivityDelegate` with `mainComponentName` and `fabricEnabled` — the inner delegate that actually manages the React Native runtime.
  - **L47–L64:** `invokeDefaultOnBackPressed()` — custom back button behavior:
    - **L53:** `Build.VERSION.SDK_INT <= Build.VERSION_CODES.R` — checks if running on Android 11 (API 30) or lower.
    - **L54:** `moveTaskToBack(false)` — moves the entire task to background instead of finishing the activity. The `false` parameter means "don't animate".
    - **L55–L57:** If `moveTaskToBack` fails (returns false), falls back to `super.invokeDefaultOnBackPressed()` which finishes the activity. This handles non-root activities.
    - **L58:** Early return for pre-Android 12 devices.
    - **L61–L63:** For Android 12+ (API 31+), uses the default back button implementation which handles `moveTaskToBack` more gracefully with animation and proper task management.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:**
  - L21: Proper splash screen registration via Expo's SplashScreenManager.
  - L39: New Architecture support via `BuildConfig.IS_NEW_ARCHITECTURE_ENABLED` flag — allows gradual migration.
  - L52–L64: Correct back button handling that adapts to Android version differences (pre-12 vs 12+).
- **Issues, Bugs & Risks:**
  - L23: `super.onCreate(null)` — passing `null` instead of `savedInstanceState` means native Android state is not restored after process death. While React Native manages JS state, this could cause issues with native module state (e.g., camera, location permissions granted before process death).
  - L19: Commented-out `setTheme(R.style.AppTheme)` — the comment says it's required for expo-splash-screen, but the actual call is commented out. The theme is set via manifest (`android:theme`), which may work, but the commented code suggests uncertainty.
  - L54: `moveTaskToBack(false)` with `false` parameter — on some Android versions, this may not properly handle the back button for apps with multiple activities in the task stack.
- **Recommended Changes & Improvements:**
  - Change `super.onCreate(null)` to `super.onCreate(savedInstanceState)` to preserve native state across process death, unless there's a specific reason to disable it.
  - Remove the commented-out `setTheme(R.style.AppTheme)` line (L19) if it's truly not needed, to avoid confusion.
  - Add logging to `invokeDefaultOnBackPressed()` to track back button behavior for debugging.

## `android/app/src/main/java/com/rtx5/app/MainApplication.kt` (Lines 1–96 of 96)
- **Purpose:** The Android `Application` subclass that initializes the React Native runtime, the embedded Go binary TCP bridge (via JNI), and configures OkHttp concurrency for the trading terminal's network operations.
- **Why We Use It:** This is the app's entry point for native Android initialization. It bootstraps React Native, loads the native `librtx5tcp.so` library for the binary TCP bridge, and raises HTTP connection pool limits for high-frequency trading data. The `ReactApplication` interface enables React Native's application lifecycle management.
- **Line-by-Line & Comment Walkthrough:**
  - **L1:** Package declaration `com.rtx5.app`.
  - **L2:** Import `ReactFontManager` — for custom font loading (not used in this file, likely leftover import).
  - **L4:** Import `android.app.Application` — base Application class.
  - **L5:** Import `android.content.res.Configuration` — for configuration change callbacks.
  - **L7:** Import `PackageList` — React Native's autolinking package list.
  - **L8:** Import `ReactApplication` — interface for React Native application lifecycle.
  - **L9:** Import `ReactNativeApplicationEntryPoint.loadReactNative` — the entry point function to load the React Native runtime.
  - **L10:** Import `ReactPackage` — interface for React Native native modules.
  - **L11:** Import `ReactHost` — the React Native host that manages the JS runtime.
  - **L12:** Import `ReleaseLevel` — enum for React Native release levels (STABLE, CHANNEL, etc.).
  - **L13:** Import `DefaultNewArchitectureEntryPoint` — controls New Architecture (Fabric) flag.
  - **L15:** Import `ApplicationLifecycleDispatcher` — Expo's lifecycle event dispatcher.
  - **L16:** Import `ExpoReactHostFactory` — factory for creating the Expo-wrapped React host.
  - **L18:** Class declaration `MainApplication : Application(), ReactApplication` — implements both Application and ReactApplication interfaces.
  - **L20–L29:** `reactHost` lazy property:
    - **L20:** `by lazy` — lazy initialization, created only when first accessed.
    - **L21–L28:** `ExpoReactHostFactory.getDefaultReactHost()` — creates the React host with:
      - `context = applicationContext` — application context for module access.
      - `packageList = PackageList(this).packages.apply { ... }` — autolinked packages. The `apply` block (L24–L27) is where manually added packages would go, but the comment (L25–L26) indicates this is a placeholder for future manual additions.
  - **L31–L45:** `onCreate()` override:
    - **L32:** `super.onCreate()` — calls parent Application.onCreate.
    - **L33–L35:** Expo prebuild-generated section for XML fonts initialization (`@generated begin/end xml-fonts-init`). Currently empty (no fonts to load), but the structure is in place for future font additions.
    - **L36:** `configureRtx5OkHttpDispatcher()` — raises OkHttp concurrency limits for high-throughput trading data.
    - **L37:** `startRtx5BinaryTcpBridge()` — loads and starts the embedded Go binary TCP bridge via JNI.
    - **L38–L42:** `DefaultNewArchitectureEntryPoint.releaseLevel = try { ... }` — sets the React Native release level from `BuildConfig.REACT_NATIVE_RELEASE_LEVEL`. Falls back to `ReleaseLevel.STABLE` if the config value is invalid. This controls whether Fabric/TurboModules are enabled.
    - **L43:** `loadReactNative(this)` — loads the React Native runtime and JavaScript bundle.
    - **L44:** `ApplicationLifecycleDispatcher.onApplicationCreate(this)` — notifies Expo modules of application creation.
  - **L47–L50:** `onConfigurationChanged(newConfig)` — forwards configuration changes (e.g., locale, screen size) to Expo modules via `ApplicationLifecycleDispatcher.onConfigurationChanged`.
  - **L52:** `private external fun nativeStartRtx5Bridge(dataDir: String)` — JNI native method declaration. Takes the app's internal data directory path as parameter. This is implemented in `librtx5tcp.so`.
  - **L54–L79:** `startRtx5BinaryTcpBridge()` private method:
    - **L55:** Comment: "rtx5-binary-tcp-bridge" — identifies this as the binary TCP bridge initialization.
    - **L56:** Outer try-catch for the entire bridge startup.
    - **L57:** `System.loadLibrary("rtx5tcp")` — loads the native shared library `librtx5tcp.so`. This library contains the Go binary TCP bridge implementation compiled for Android.
    - **L58–L62:** Inner try-catch for the JNI call:
      - **L59:** `nativeStartRtx5Bridge(filesDir.absolutePath)` — calls the native JNI function with the app's internal storage directory. The Go bridge likely stores data (certificates, cache) in this directory.
      - **L60–L62:** Catches `Throwable` (not just Exception) and logs a warning "nativeStartRtx5Bridge JNI call fallback to JNI_OnLoad". This suggests the bridge can initialize via `JNI_OnLoad` if the explicit call fails.
    - **L63:** `val deadline = System.currentTimeMillis() + 1200L` — sets a 1200ms deadline for bridge readiness check.
    - **L64–L74:** Readiness polling loop:
      - **L64:** `while (System.currentTimeMillis() < deadline)` — polls until deadline expires.
      - **L66–L70:** `java.net.Socket().use { sock -> ... }` — attempts to connect to `127.0.0.1:18404` with 30ms timeout. If connection succeeds, logs "librtx5tcp.so in-process bridge ready on 127.0.0.1:18404" and returns. The `use` block ensures the socket is closed.
      - **L71–L73:** Catches `Throwable` (socket connection failure) and sleeps 15ms before retrying. This is a busy-wait loop that blocks the main thread.
    - **L75:** If the loop expires without connection, logs "librtx5tcp.so loaded in-process (continuing startup)" — the bridge may not be ready yet but startup continues.
    - **L76–L78:** Outer catch for `Throwable` — logs fatal error "startRtx5BinaryTcpBridge fatal error" with the exception. This handles cases where `System.loadLibrary` fails (library not found, architecture mismatch).
  - **L81–L93:** `configureRtx5OkHttpDispatcher()` private method:
    - **L82:** Comment: "rtx5-okhttp-concurrency" — identifies this as OkHttp concurrency tuning.
    - **L83:** Try-catch for the entire configuration.
    - **L84:** `com.facebook.react.modules.network.OkHttpClientProvider.setOkHttpClientFactory { ... }` — replaces the default OkHttp client factory with a custom one.
    - **L85:** `com.facebook.react.modules.network.OkHttpClientProvider.createClientBuilder(this).build()` — creates the base OkHttpClient from the default builder.
    - **L86:** `client.dispatcher.maxRequests = 128` — raises the maximum concurrent requests from the default (typically 5) to 128. This is necessary for high-frequency trading data streams where many simultaneous HTTP requests are needed.
    - **L87:** `client.dispatcher.maxRequestsPerHost = 32` — raises per-host concurrency from default (typically 5) to 32. Allows parallel requests to the same backend server.
    - **L88:** `client` — returns the configured client.
    - **L90–L92:** Catches `Throwable` and logs warning "Failed to raise OkHttp Dispatcher concurrency" — if configuration fails, the default OkHttp settings are used, which may limit throughput.
  - **L95:** Closing brace for the class.
- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - `127.0.0.1:18404` — Binary TCP bridge (in-process, localhost polling)
  - Protocol: Binary TCP on port 18404
- **Strengths:**
  - L20: Lazy initialization of `reactHost` prevents unnecessary work until needed.
  - L56, L76: Double try-catch structure (inner for JNI, outer for library loading) provides graceful degradation.
  - L63–L74: Readiness polling with deadline ensures the app doesn't proceed before the bridge is ready (or waits up to 1200ms).
  - L86–L87: Proper OkHttp concurrency tuning (128 max requests, 32 per host) for high-frequency trading data.
- **Issues, Bugs & Risks:**
  - **L64–L74 (Race Condition / Main Thread Blocking):** The readiness polling loop runs on the main thread (called from `onCreate`). The `Thread.sleep(15)` blocks the main thread for up to 1200ms, which can cause ANR (Application Not Responding) if the bridge takes longer to start. This is especially risky on slower devices.
  - **L66–L70 (Resource Leak):** `java.net.Socket().use { ... }` creates and closes a socket for each polling iteration. While `use` ensures closure, creating many sockets in a tight loop (up to 80 iterations at 15ms intervals) may exhaust file descriptors or cause socket reuse issues.
  - **L71–L73 (Broad Exception Catching):** Catches `Throwable` instead of specific exceptions like `SocketTimeoutException` or `ConnectException`. This may mask other errors (e.g., `OutOfMemoryError`).
  - **L59 (Missing Error Context):** The warning message "nativeStartRtx5Bridge JNI call fallback to JNI_OnLoad" doesn't include the actual error details beyond the exception object. The exception is logged but the message is misleading — it suggests `JNI_OnLoad` is the fallback, but the code doesn't explicitly invoke `JNI_OnLoad`.
  - **L38–L42 (ReleaseLevel Fallback):** Falling back to `ReleaseLevel.STABLE` may hide configuration errors. If `BuildConfig.REACT_NATIVE_RELEASE_LEVEL` is misspelled or missing, the app silently uses STABLE instead of failing loudly.
  - **L2 (Unused Import):** `ReactFontManager` is imported but never used in this file. This is a dead import that should be removed.
- **Recommended Changes & Improvements:**
  - Move the bridge readiness polling to a background thread (e.g., `CoroutineScope(Dispatchers.IO).launch { ... }`) to avoid blocking the main thread and causing ANR.
  - Replace `Thread.sleep(15)` with a more efficient polling mechanism (e.g., `CountDownLatch` or `CompletableFuture` with timeout).
  - Catch specific exceptions (`SocketTimeoutException`, `ConnectException`) instead of `Throwable` in the polling loop.
  - Remove the unused `ReactFontManager` import (L2).
  - Add explicit error logging for `nativeStartRtx5Bridge` JNI call failures with the actual exception message.
  - Document the expected behavior when `librtx5tcp.so` fails to load — does the app continue without the bridge, or should it crash?

## `android/app/src/main/res/drawable/ic_launcher_background.xml` (Lines 1–6 of 6)
- **Purpose:** Defines the app launcher icon background as a layer-list with a solid color background and a centered bitmap logo.
- **Why We Use It:** This drawable is referenced by the adaptive launcher icons (`ic_launcher.xml` and `ic_launcher_round.xml`). The layer-list allows combining a background color with a foreground logo image, which is the standard pattern for Android adaptive icons on API 26+.
- **Line-by-Line & Comment Walkthrough:**
  - **L1:** `<layer-list>` root element — allows stacking multiple drawables.
  - **L2:** `<item android:drawable="@color/splashscreen_background"/>` — the bottom layer is a solid color (`#0a0c10`, dark blue/black) matching the splash screen background.
  - **L3–L5:** `<item>` with nested `<bitmap>` — the top layer is the splash screen logo (`@drawable/splashscreen_logo`) centered within the icon bounds. `android:gravity="center"` ensures the logo is centered.
  - **L6:** Closing `</layer-list>` tag.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:**
  - L2: Reuses the `splashscreen_background` color for consistency between splash screen and launcher icon.
  - L4: `android:gravity="center"` ensures proper logo centering across different icon sizes.
- **Issues, Bugs & Risks:**
  - None observed in this slice.
- **Recommended Changes & Improvements:**
  - None — this is a standard adaptive icon background definition.

## `android/app/src/main/res/drawable/rn_edit_text_material.xml` (Lines 1–38 of 38)
- **Purpose:** Defines the background drawable for text input fields (EditText) in React Native. Uses a selector to handle different states (enabled/disabled) and references Material Design text field backgrounds.
- **Why We Use It:** This file is a workaround for a NullPointerException bug in React Native's default text field rendering. The comment (L24–L31) explains that a specific item with `state_pressed="false"` and `state_focused="false"` causes a crash, so this file uses a simplified selector that avoids the problematic state combination.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–L15:** Apache 2.0 license header from The Android Open Source Project. Standard copyright notice.
  - **L16–L21:** `<inset>` element — defines insets (padding) for the text field background:
    - **L17:** `android:insetLeft="@dimen/abc_edit_text_inset_horizontal_material"` — horizontal inset from Material Design.
    - **L18:** `android:insetRight="@dimen/abc_edit_text_inset_horizontal_material"` — same horizontal inset.
    - **L19:** `android:insetTop="@dimen/abc_edit_text_inset_top_material"` — top inset.
    - **L20:** `android:insetBottom="@dimen/abc_edit_text_inset_bottom_material"` — bottom inset.
    - **L21:** Closing `>` — the inset element opens here.
  - **L23:** `<selector>` — a state-list drawable that selects different drawables based on view state.
  - **L24–L31:** Comment block explaining the bug workaround:
    - **L25:** "This file is a copy of abc_edit_text_material" — references the original Material Design file.
    - **L26–L27:** Explains the NullPointerException: "The item below with state_pressed="false" and state_focused="false" causes a NullPointerException." The error message mentions `Drawable$ConstantState.newDrawable`.
    - **L29:** Shows the problematic item that is NOT included: `<item android:state_pressed="false" android:state_focused="false" android:drawable="@drawable/abc_textfield_default_mtrl_alpha"/>`.
    - **L31:** References React Native pull request #29452 and a related issue for more context.
  - **L33:** `<item android:state_enabled="false" android:drawable="@drawable/abc_textfield_default_mtrl_alpha"/>` — for disabled text fields, uses the default Material text field background (grayed out).
  - **L34:** `<item android:drawable="@drawable/abc_textfield_activated_mtrl_alpha"/>` — for all other states (enabled, focused, pressed), uses the activated Material text field background. This is the fallback item that handles all states not matched by L33.
  - **L35:** Closing `</selector>` tag.
  - **L37:** Closing `</inset>` tag.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:**
  - L24–L31: Excellent inline documentation explaining the bug workaround and linking to the original React Native issue.
  - L33–L34: Simplified selector avoids the problematic state combination that causes the NPE.
- **Issues, Bugs & Risks:**
  - None observed in this slice. The workaround is well-documented and addresses a known React Native bug.
- **Recommended Changes & Improvements:**
  - None — this is a standard workaround for a known React Native bug, well-documented with links to the original issue.

## `android/app/src/main/res/mipmap-anydpi-v26/ic_launcher_round.xml` (Lines 1–5 of 5)
- **Purpose:** Defines the adaptive launcher icon for Android 8.0+ (API 26+) with a circular shape. Uses a background color and foreground drawable to create an adaptive icon that can be masked into different shapes by the launcher.
- **Why We Use It:** Android 8.0+ requires adaptive icons for proper display on launchers that support icon masking (circular, squircle, etc.). This file defines the round variant of the app icon.
- **Line-by-Line & Comment Walkthrough:**
  - **L1:** XML declaration (UTF-8).
  - **L2:** `<adaptive-icon>` root element — defines an adaptive icon with separate background and foreground layers.
  - **L3:** `<background android:drawable="@color/iconBackground"/>` — the background layer uses the `iconBackground` color (`#2d2c31`, dark gray) defined in colors.xml.
  - **L4:** `<foreground android:drawable="@mipmap/ic_launcher_foreground"/>` — the foreground layer references the `ic_launcher_foreground` mipmap, which is the actual app logo/icon.
  - **L5:** Closing `</adaptive-icon>` tag.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:**
  - L3–L4: Proper adaptive icon structure with separate background and foreground layers.
- **Issues, Bugs & Risks:**
  - None observed in this slice.
- **Recommended Changes & Improvements:**
  - None — this is a standard adaptive icon definition for Android 8.0+.

## `android/app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml` (Lines 1–5 of 5)
- **Purpose:** Defines the standard (non-round) adaptive launcher icon for Android 8.0+ (API 26+). Identical structure to the round variant.
- **Why We Use It:** Android 8.0+ requires adaptive icons. This file defines the standard rectangular variant, while `ic_launcher_round.xml` defines the circular variant. Both are needed for full compatibility across different launcher implementations.
- **Line-by-Line & Comment Walkthrough:**
  - **L1:** XML declaration (UTF-8).
  - **L2:** `<adaptive-icon>` root element.
  - **L3:** `<background android:drawable="@color/iconBackground"/>` — background color (`#2d2c31`).
  - **L4:** `<foreground android:drawable="@mipmap/ic_launcher_foreground"/>` — foreground app logo.
  - **L5:** Closing `</adaptive-icon>` tag.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:**
  - L3–L4: Proper adaptive icon structure.
- **Issues, Bugs & Risks:**
  - **Redundancy:** This file is identical to `ic_launcher_round.xml`. While Android requires both files (one for each icon variant), they have the same content. This is standard practice but worth noting for consistency.
- **Recommended Changes & Improvements:**
  - None — this is standard practice for Android adaptive icons. Both files are required even if identical.

## `android/app/src/main/res/values-night/colors.xml` (Lines 1–1 of 1)
- **Purpose:** Empty resource file for night mode (dark theme) color overrides. Currently defines no custom colors, meaning the app uses the default colors from `values/colors.xml` in both light and dark modes.
- **Why We Use It:** This file exists as a placeholder for future dark mode color customizations. React Native apps often include this file to allow theme-specific color overrides without modifying the default colors.
- **Line-by-Line & Comment Walkthrough:**
  - **L1:** `<resources/>` — empty resources element. No color overrides are defined for night mode.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:**
  - Placeholder exists for future dark mode support.
- **Issues, Bugs & Risks:**
  - L1: Empty file with no overrides means the app uses the same colors in light and dark modes. If the app supports dark mode, this should define dark-mode-specific colors (e.g., lighter backgrounds, adjusted contrast).
- **Recommended Changes & Improvements:**
  - If dark mode is supported, add color overrides for `splashscreen_background`, `iconBackground`, `colorPrimary`, and `activityBackground` with appropriate dark-mode values.
  - If dark mode is not supported, consider removing this file or adding a comment explaining why it's empty.

## `android/app/src/main/res/values/colors.xml` (Lines 1–6 of 6)
- **Purpose:** Defines the app's color palette for light mode (and default fallback). Includes splash screen background, icon background, primary color, and activity background.
- **Why We Use It:** These colors are referenced throughout the app manifest, styles, and drawables. The dark blue/black color scheme (`#0a0c10`) suggests a professional trading terminal aesthetic.
- **Line-by-Line & Comment Walkthrough:**
  - **L1:** `<resources>` root element.
  - **L2:** `<color name="splashscreen_background">#0a0c10</color>` — very dark blue/black for the splash screen background. Used in splash screen and launcher icon.
  - **L3:** `<color name="iconBackground">#2d2c31</color>` — dark gray for the adaptive icon background.
  - **L4:** `<color name="colorPrimary">#023c69</color>` — dark blue primary color for UI elements (buttons, headers).
  - **L5:** `<color name="activityBackground">#0a0c10</color>` — same as splash screen background, used as the default activity background.
  - **L6:** Closing `</resources>` tag.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:**
  - L2, L5: Consistent dark color scheme across splash screen and activity backgrounds.
  - L4: `colorPrimary` (`#023c69`) provides a distinct brand color for UI elements.
- **Issues, Bugs & Risks:**
  - None observed in this slice. The color palette is consistent and professional.
- **Recommended Changes & Improvements:**
  - None — this is a standard color definition file.

## `android/app/src/main/res/values/strings.xml` (Lines 1–6 of 6)
- **Purpose:** Defines app string resources including the app name, system UI style, Expo runtime version, and splash screen resize mode.
- **Why We Use It:** These strings are referenced in the Android manifest and Expo configuration. The `expo_runtime_version` is critical for OTA updates — it identifies the exact JavaScript bundle version for update matching.
- **Line-by-Line & Comment Walkthrough:**
  - **L1:** `<resources>` root element.
  - **L2:** `<string name="app_name">RTX5</string>` — the app's display name shown in the launcher and app switcher.
  - **L3:** `<string name="expo_system_ui_user_interface_style" translatable="false">automatic</string>` — sets the system UI style (status bar, navigation bar) to "automatic", meaning it adapts to light/dark mode. `translatable="false"` prevents translation of this technical value.
  - **L4:** `<string name="expo_runtime_version">f26fb777d10fde6c32ee156452385d183cf1f880</string>` — the Expo runtime version hash. This is used by the OTA update system to match the app's JavaScript bundle version with available updates. The hash format suggests it's a Git commit hash or build identifier.
  - **L5:** `<string name="expo_splash_screen_resize_mode" translatable="false">contain</string>` — sets the splash screen logo resize mode to "contain", meaning the logo is scaled to fit within bounds without cropping. `translatable="false"` is correct for this technical setting.
  - **L6:** Closing `</resources>` tag.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. However, L4's `expo_runtime_version` is used to match against the OTA update server (`https://otadeploy.yopips.com/manifest`).
- **Strengths:**
  - L4: Explicit runtime version hash enables precise OTA update matching.
  - L3, L5: `translatable="false"` correctly prevents translation of technical values.
- **Issues, Bugs & Risks:**
  - L4: The runtime version hash (`f26fb777d10fde6c32ee156452385d183cf1f880`) is hardcoded. If this hash changes, the app may not receive OTA updates. Ensure this is automatically updated during the build process.
- **Recommended Changes & Improvements:**
  - Document the runtime version hash format and update process.
  - Add a CI check to verify the runtime version hash matches the expected format (40-character hex string).
  - Consider adding a comment explaining that this hash is used for OTA update matching.

## `android/app/src/main/res/values/styles.xml` (Lines 1–15 of 15)
- **Purpose:** Defines the app's visual themes and styles, including the main app theme and the splash screen theme. Controls colors, backgrounds, and splash screen behavior.
- **Why We Use It:** These themes are referenced in the Android manifest (`android:theme="@style/AppTheme"` and `android:theme="@style/Theme.App.SplashScreen"`). The splash screen theme is critical for the expo-splashscreen module's behavior.
- **Line-by-Line & Comment Walkthrough:**
  - **L1:** `<resources>` root element with `tools` namespace for manifest merger directives.
  - **L2–L8:** `<style name="AppTheme" parent="Theme.AppCompat.DayNight.NoActionBar">` — the main app theme:
    - **L3:** `<item name="android:editTextBackground">@drawable/rn_edit_text_material</item>` — custom text field background using the Material Design workaround defined earlier.
    - **L4:** `<item name="colorPrimary">@color/colorPrimary</item>` — sets the primary color (`#023c69`) for UI elements.
    - **L5:** `<item name="android:statusBarColor">@android:color/transparent</item>` — makes the status bar transparent, allowing the app content to extend behind it.
    - **L6:** `<item name="android:navigationBarColor">@android:color/transparent</item>` — makes the navigation bar transparent for the same immersive effect.
    - **L7:** `<item name="android:windowBackground">@color/activityBackground</item>` — sets the window background to the dark color (`#0a0c10`).
    - **L8:** Closing `</style>` tag.
  - **L9–L14:** `<style name="Theme.App.SplashScreen" parent="Theme.SplashScreen">` — the splash screen theme:
    - **L10:** `<item name="windowSplashScreenBackground">@color/splashscreen_background</item>` — splash screen background color (`#0a0c10`).
    - **L11:** `<item name="windowSplashScreenAnimatedIcon">@drawable/splashscreen_logo</item>` — the splash screen logo/icon.
    - **L12:** `<item name="postSplashScreenTheme">@style/AppTheme</item>` — after the splash screen is dismissed, the app uses the `AppTheme`.
    - **L13:** `<item name="android:windowSplashScreenBehavior">icon_preferred</item>` — sets the splash screen behavior to "icon_preferred", meaning the splash screen icon is displayed in the center of the screen (standard behavior for Android 12+).
    - **L14:** Closing `</style>` tag.
  - **L15:** Closing `</resources>` tag.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:**
  - L2: `Theme.AppCompat.DayNight.NoActionBar` supports both light and dark modes.
  - L5–L6: Transparent status/navigation bars enable immersive full-screen layout.
  - L12: `postSplashScreenTheme` ensures smooth transition from splash screen to main app.
  - L13: `icon_preferred` behavior is the recommended standard for Android 12+ splash screens.
- **Issues, Bugs & Risks:**
  - L13: `android:windowSplashScreenBehavior` requires Android 12+ (API 31). On older devices, this attribute is ignored, which is fine (backward compatible).
  - None observed in this slice. The theme definitions are standard and well-structured.
- **Recommended Changes & Improvements:**
  - None — this is a standard theme definition with proper splash screen configuration.

## `android/app/src/main/res/xml/network_security_config.xml` (Lines 1–13 of 13)
- **Purpose:** The production network security configuration. Permits cleartext (unencrypted HTTP) traffic to specific loopback addresses, Android emulator host, and two remote backend servers. This is the main manifest's network security config (referenced at L17 of the main AndroidManifest.xml).
- **Why We Use It:** The production build needs to connect to the embedded Go binary TCP bridge on `127.0.0.1:18404` and remote backend servers. Unlike the debug variants, this config is used in production releases, making the cleartext allowances a security concern.
- **Line-by-Line & Comment Walkthrough:**
  - **L1:** XML declaration (UTF-8).
  - **L2:** Comment: "Network security config for Android Binary TCP builds (loopback bridge 127.0.0.1:18404)." Documents the purpose and references the bridge.
  - **L3:** Root `<network-security-config>` element.
  - **L4:** `<base-config cleartextTrafficPermitted="true" />` — globally permits cleartext traffic. **This is overly permissive for production** — it allows HTTP to ANY domain, not just the listed ones.
  - **L5:** `<domain-config cleartextTrafficPermitted="true">` — domain-scoped configuration block.
  - **L6:** `<domain includeSubdomains="false">127.0.0.1</domain>` — permits cleartext to loopback for the binary TCP bridge.
  - **L7:** `<domain includeSubdomains="false">localhost</domain>` — permits cleartext to `localhost` alias.
  - **L8:** `<domain includeSubdomains="false">10.0.2.2</domain>` — permits cleartext to Android emulator host. **This should NOT be in production** — emulator-only addresses should be in debug configs only.
  - **L9:** `<domain includeSubdomains="false">51.195.188.172</domain>` — permits cleartext to a remote backend server. **This is a security risk in production** — trading data and credentials could be intercepted over HTTP.
  - **L10:** `<domain includeSubdomains="false">69.197.178.27</domain>` — permits cleartext to a second remote backend server. **Same security risk as L9**.
  - **L11:** Closing `</domain-config>` tag.
  - **L12:** Closing `</network-security-config>` tag.
  - **L13:** Empty line / EOF.
- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - `127.0.0.1:18404` — Binary TCP bridge (loopback, cleartext permitted)
  - `localhost` — Loopback alias (cleartext permitted)
  - `10.0.2.2` — Android emulator host (cleartext permitted) — **should not be in production**
  - `51.195.188.172` — Remote backend server (cleartext permitted) — **security risk**
  - `69.197.178.27` — Remote backend server (cleartext permitted) — **security risk**
  - Protocol: HTTP (cleartext) and Binary TCP on port 18404
- **Strengths:**
  - L6–L7: Loopback addresses are necessary for the in-process binary TCP bridge.
  - L2: Clear inline comment documenting the bridge purpose.
- **Issues, Bugs & Risks:**
  - **L4 (Critical Security):** `base-config cleartextTrafficPermitted="true"` allows cleartext HTTP to ALL domains in production. This is a severe security risk — man-in-the-middle attacks can intercept trading data, credentials, and API keys. Should be `cleartextTrafficPermitted="false"` with only specific domains allowed via `domain-config`.
  - **L8 (Production Leak):** `10.0.2.2` (Android emulator host) should only be in debug configs, not in the production network security config. This suggests the config was copied from debug without proper review.
  - **L9–L10 (Critical Security):** Remote backend servers (`51.195.188.172`, `69.197.178.27`) are allowed cleartext HTTP in production. Trading data and credentials sent over HTTP can be intercepted. These should use HTTPS only.
  - **L9–L10 (Hardcoded IPs):** Hardcoded IP addresses instead of DNS hostnames make the config brittle. If the backend IPs change, the app must be rebuilt.
- **Recommended Changes & Improvements:**
  - **CRITICAL:** Change `base-config` to `cleartextTrafficPermitted="false"` and only allow cleartext for the loopback bridge (`127.0.0.1`, `localhost`).
  - **CRITICAL:** Remove `10.0.2.2` from the production config — it should only exist in debug variants.
  - **CRITICAL:** Ensure remote backend servers (`51.195.188.172`, `69.197.178.27`) use HTTPS, not cleartext HTTP. If they must use HTTP for testing, create a separate debug-only config.
  - Replace hardcoded IP addresses with DNS hostnames for maintainability.
  - Add a CI security scan to verify that production network security configs don't allow cleartext to remote servers.
  - Document why each domain is allowed and under what conditions (production vs debug only).

---

## Summary Audit Findings

### Critical Security Issues:
1. **Production network security config allows cleartext to ALL domains** (L4 of `main/res/xml/network_security_config.xml`) — severe man-in-the-middle risk.
2. **Remote backend servers allowed cleartext HTTP in production** (L9–L10 of `main/res/xml/network_security_config.xml`) — trading data and credentials at risk.
3. **Emulator-only address (`10.0.2.2`) in production config** (L8 of `main/res/xml/network_security_config.xml`) — suggests config not properly reviewed for production.

### High-Priority Issues:
4. **Main thread blocking in bridge startup** (L64–L74 of `MainApplication.kt`) — `Thread.sleep(15)` in a polling loop can cause ANR on slow devices.
5. **Overly broad exception catching** (L71–L73 of `MainApplication.kt`) — catches `Throwable` instead of specific exceptions, potentially masking critical errors.
6. **Unused import** (L2 of `MainApplication.kt`) — `ReactFontManager` imported but never used.

### Medium-Priority Issues:
7. **Debug/debugOptimized manifest duplication** — identical files create maintenance drift risk.
8. **Hardcoded runtime version hash** (L4 of `values/strings.xml`) — must be automatically updated during builds.
9. **Empty night mode colors** (L1 of `values-night/colors.xml`) — no dark mode support despite DayNight theme.

### Recommended Immediate Actions:
1. **Fix production network security config** — set `base-config cleartextTrafficPermitted="false"` and only allow loopback bridge.
2. **Move emulator address (`10.0.2.2`) to debug-only config** — remove from production.
3. **Verify remote backend servers use HTTPS** — if they use HTTP, create a separate debug-only config.
4. **Move bridge startup polling to background thread** — avoid main thread blocking.
5. **Add CI security checks** — scan for cleartext allowances in production configs.


---
<!-- chunk:m04-c002 in=9894 out=6134 verified=true -->

# Audit: `native/rtx5-mobile-bridge/desktop-clients/clientcore/binary_order_bridge.go` (Lines 1–650 of 904)

---

## `native/rtx5-mobile-bridge/desktop-clients/clientcore/binary_order_bridge.go` (Lines 1–650 of 904)

- **Purpose:** This file implements the Binary WebSocket order bridge within the RTX5 mobile/desktop client core. It provides a high-performance, binary-encoded WebSocket endpoint (`/__rtx5_binary_order_ws`) and a corresponding HTTP endpoint (`/__rtx5_binary_order`) for submitting trading orders. The bridge translates between WebSocket/binary-framed order requests and an underlying Encrypted Binary TCP multiplexed session (`MuxSession`), supporting both "Mode A" (tokenless, 132-byte) and "Mode B" (inline-token, ≥134-byte) binary order frames. It manages connection lifecycle, worker pools for concurrent order processing, origin security, and tunnel management for a dedicated fast-lane order path.

- **Why We Use It:** In a latency-sensitive trading terminal, JSON serialization overhead and HTTP connection setup are unacceptable for order submission. This file eliminates those costs by using pre-encoded binary frames over persistent WebSocket connections, multiplexed over a dedicated Encrypted Binary TCP tunnel (`RoleTraderOrderFastLane = 0x07`). This separate tunnel prevents order execution from queueing behind bulk market-data (tick/candle) streams on the main multiplexed session, which is critical for a mobile trading app where responsiveness directly impacts user experience and trade execution quality.

- **Line-by-Line & Comment Walkthrough:**

  - **L1:** Package declaration `clientcore` — this file belongs to the core client logic package for desktop/mobile clients.

  - **L3–L18:** Import block. Standard library imports: `encoding/binary` for little-endian binary encoding, `io` for reading HTTP bodies, `net` for TCP connection tuning, `net/http` for HTTP handler signatures, `net/url` for origin URL parsing, `runtime` for GOOS detection (mobile vs desktop), `strconv` for integer conversion, `strings` for string manipulation, `sync` and `sync/atomic` for concurrent primitives, `time` for deadlines. Third-party: `github.com/gorilla/websocket` for WebSocket upgrade. `rtx5tcp` is the internal RTX5 binary TCP protocol package providing frame encoding/decoding and session management.

  - **L20–L28:** Constants block. `wsOrderReqIDSize = 4` — 4-byte request ID prefix prepended to each WebSocket response for client-side request/response correlation. `wsOrderModeALen = 132` — the size of a Mode A (tokenless) order frame (4 + 128 = BinaryOrderFastReqHeaderSize). `wsOrderModeBMinLen = 134` — minimum Mode B frame size (4 + 128 + 2), which includes an inline auth token. `wsOrderWorkers = 32` — desktop worker pool size. `wsOrderMobileWorkers = 4` — reduced worker count for mobile (resource-constrained). `wsOrderQueueCap = 256` — desktop job queue capacity. `wsOrderMobileQueueCap = 32` — smaller mobile queue cap to prevent memory pressure on mobile devices.

  - **L30–L35:** Global connection tracking map. `binaryOrderWSMu` is a mutex protecting `binaryOrderWSConns`, a two-level map from `*DesktopClient` to a set of active `*websocket.Conn`. This allows `closeAllBinaryOrderWS()` to forcibly close all lingering WebSocket connections when a client is suspended (e.g., app backgrounded on mobile), preventing resource leaks and stale goroutines.

  - **L37–L49:** `registerBinaryOrderWS` method. Adds a WebSocket connection to the client's connection set under a mutex lock. Nil-guards on both receiver and conn prevent panics. Uses lazy initialization of the inner set map.

  - **L51–L63:** `unregisterBinaryOrderWS` method. Removes a connection from the set. When the set becomes empty, deletes the outer map entry to prevent map key leaks. This is important because `DesktopClient` instances can be created and destroyed dynamically.

  - **L65–L76:** `closeAllBinaryOrderWS` method. Iterates and closes all connections for a given client, then deletes the client's entry from the global map. Called during suspend/cleanup lifecycle.

  - **L78–L81:** `clientBinaryAccountSubs` is a `sync.Map` storing raw `[]byte` payloads for binary account subscriptions keyed by `*DesktopClient`. This enables automatic re-binding of real-time trade/position/account push events (0x3A/0x3B) on reconnection without mutating `DesktopClient` fields directly.

  - **L83–L88:** `binaryOrderWSUpgrader` — Gorilla WebSocket upgrader configuration. 4KB read/write buffers are modest to conserve mobile memory. Compression is disabled (`EnableCompression: false`) since binary order frames are already compact and compression overhead would hurt latency. Origin checking delegates to `isLoopbackOrderOrigin`.

  - **L90–L95:** `wsOrderFrameBufPool` — a `sync.Pool` of `*[]byte` buffers (1024 bytes each) for reusing frame buffers across worker goroutines, reducing GC pressure from frequent small allocations.

  - **L97–L126:** `isLoopbackOrderOrigin` — strict origin validator for security. Returns `true` only for: empty origin (non-browser clients), `http://127.0.0.1:<port>`, `http://localhost:<port>`, `ws://127.0.0.1:<port>`, or `ws://localhost:<port>`. Parses the URL, checks for userinfo (`u.User != nil` — rejects origins with embedded credentials), validates scheme is HTTP/WS only, and ensures the port (if present) is a valid integer between 1–65535. This prevents cross-origin attacks from external websites attempting to submit orders.

  - **L128–L143:** `setCachedOrderAuthToken` / `getCachedOrderAuthToken` — store and retrieve a cached auth token on the `DesktopClient` using `atomic.Value` (assumed to be a field on the struct). Uses type assertion to safely load the stored value as a string, returning empty string if unset or wrong type.

  - **L145–L160:** `rebindBinaryAccountSub` — replays the last bound `FrameBinaryAccountSub` (opcode 0x3B) onto a new `MuxSession`. This is the reconnection handler: when a tunnel reconnects, it automatically re-subscribes to binary account data so real-time updates resume without client-side action. Silently ignores missing or invalid stored payloads.

  - **L162–L168:** `setBinaryOrderCORSHeaders` — sets permissive CORS headers (`Access-Control-Allow-Origin: *`). This is intentional: the endpoint is already restricted to loopback origins by `isLoopbackOrderOrigin`, so the wildcard CORS is safe for the loopback-only use case and simplifies local development tooling.

  - **L170–L242:** `getOrDialOrderSession` — the dedicated fast-lane tunnel manager. Key design:
    - **L176–L178:** Returns error if client is suspended.
    - **L179–L181:** SuperAdmin clients or clients where the remote server doesn't support `RoleTraderOrderFastLane` fall back to the regular `getOrDialSession()`.
    - **L183–L192:** Fast path: checks if `c.orderMux` is already established and alive (not `Done()`).
    - **L194–L195:** Slow path acquires `c.orderDialMu` to serialize dialing attempts (prevents thundering herd).
    - **L197–L203:** Double-checks suspended state and unsupported flag after acquiring the write-path lock.
    - **L205–L215:** Re-reads `orderMux` and `targetTCPAddr` under `RLock` for another fast-path opportunity.
    - **L216–L218:** If no target address is available, falls back to regular session.
    - **L220–L223:** Dials the fast lane with a 5-second timeout using `rtx5tcp.DialTunnel` with `RoleTraderOrderFastLane (0x07)`. Falls back to regular session on error.
    - **L224–L227:** Race check after dial: if client became suspended during the dial, closes the new tunnel and returns error.
    - **L228–L241:** Creates new `MuxSession`, starts `ServeLoop()` in background goroutine (which nils out `c.orderMux` when session dies), stores session in `c.orderMux`.

  - **L244–L362:** `serveLocalBinaryOrder` — HTTP handler for `POST /__rtx5_binary_order`. This is the simpler HTTP-based order path (vs. the WebSocket path later). 
    - **L249–L260:** CORS headers, OPTIONS preflight handling, method validation.
    - **L262–L283:** Reads body with `RTOMaxPayloadBytes` limit. Returns structured binary error responses for oversized payloads or read errors.
    - **L285–L306:** Decodes and validates the binary order frame.
    - **L308–L322:** Resolves payload end considering extras trailer, validates against max payload size.
    - **L324–L326:** Caches auth token if present in request.
    - **L328–L341:** Gets/dials order session, returns 503 if disconnected.
    - **L343–L344:** Trims payload to `payloadEnd`, normalizes header in-place (zeroes bytes 6–7, copies symbol and client order ID from decoded struct).
    - **L346–L361:** Sends raw binary order over the session with 30-second timeout, writes response.

  - **L364–L384:** Helper functions for writing binary order responses. `writeBinaryOrderFastResp` wraps `WithStatus` with 200 OK. `writeBinaryOrderFastRespBytesWithStatus` sets content type, cache control, `X-Content-Type-Options: nosniff`, content length, and writes the encoded bytes.

  - **L386–L391:** `normalizeBinaryOrderHeaderInPlace` — zeroes bytes 6–7 of the 128-byte header (likely padding/reserved fields), copies symbol (bytes 72–88) and client order ID (bytes 88–128) from the decoded struct back into the header. This ensures canonical encoding before transmission.

  - **L393–L407:** `validateBinaryOrderHeaderZeroAlloc` — zero-allocation validation using a stack-allocated buffer (`[BinaryOrderFastReqHeaderSize + 2]byte`). Copies header data into the stack frame, then decodes via `DecodeBinaryOrderFastReqInto` (which accepts a pre-allocated output struct). The comment notes that `stackFrame[128:130] == 0` avoids heap allocation for the AuthToken during validation. Returns error code string and error.

  - **L409–L419:** `wsBinaryOrderJob` struct — represents a queued order job with `reqID` (uint32 correlation ID), `rawPayload` (the binary frame bytes), and `poolBuf` (a pooled buffer to return to the pool after processing). `releaseWSFrameBuf` returns the buffer to the pool if non-nil.

  - **L421–L560:** `serveLocalBinaryOrderWS` — the main WebSocket handler. This is the high-performance path:
    - **L426–L434:** Upgrades to WebSocket, registers connection, defers cleanup.
    - **L436–L447:** Mobile detection via `runtime.GOOS`. Sets `TCP_NODELAY` and configures read/write buffers: 256KB for desktop, 32KB for mobile (reducing memory pressure on resource-constrained devices).
    - **L449:** Sets read limit to 64KB to prevent memory exhaustion from oversized messages.
    - **L452–L454:** Pre-warms the fast-lane tunnel immediately on WebSocket connect (fire-and-forget goroutine).
    - **L456–L461:** Per-connection state: `writeMu` for write serialization, `writeScratch` for response buffer reuse, `lastWriteDL` for deadline tracking, `connToken` as `atomic.Value` for per-connection auth token.
    - **L464–L480:** `writeWSRawResp` — writes a raw response prefixed with a 4-byte request ID. Reuses `writeScratch` buffer. Has unusual deadline logic: checks `lastWriteDL.Sub(now) < 2*time.Second` (meaning the deadline is within 2 seconds of now) and resets it to `now + 10s`. This appears to be a deadline refresh mechanism.
    - **L482–L498:** `writeWSErrorResp` — writes an error response. Has a bug at L485: `make([]byte, 4, 256)` creates a slice with length 4 and capacity 256, but this is used when the buffer is too small. The slice is then appended to via `AppendBinaryOrderFastResp`, which will reallocate if needed, but the initial allocation wastes capacity.
    - **L500–L538:** `executeOrderJob` — processes a single order job. Gets the session, sends the raw binary payload with 30-second timeout, writes the response. Handles tunnel disconnected (503) and timeout (504) errors gracefully.
    - **L540–L560:** Worker pool setup. Uses `wsOrderWorkers`/`wsOrderQueueCap` for desktop, `wsOrderMobileWorkers`/`wsOrderMobileQueueCap` for mobile. Creates a buffered channel `workCh` and spawns worker goroutines that consume from it. Defers closing the channel and waiting for all workers.
    - **L562–L569:** `dispatchJob` — attempts to enqueue a job into the work channel. If the channel is full (`default` case), spawns a new goroutine to execute the job directly — this is a backpressure overflow strategy that prevents deadlocking but could create unbounded goroutines under extreme load.
    - **L571–L576:** `resolveToken` — resolves the auth token from the per-connection `connToken` first, falling back to the client-level cached token.

  - **L578–L650:** `handleTokenlessHeader` — processes Mode A (tokenless) order frames. This is where the zero-allocation pattern shines:
    - **L579–L590:** If no token is available (neither per-connection nor cached), returns `AUTH_TOKEN_REQUIRED` error. Note: the `reqID` is NOT written into the error response here — this may be intentional for auth failures but is inconsistent with other error paths.
    - **L592–L616:** Validates the binary order header using the zero-alloc validator. Different error responses for `INVALID_ORDER_PARAMS` vs other errors.
    - **L618–L635:** If the order has extras (flag `binaryOrderFlagHasExtras`), validates the extras trailer. Otherwise sets extras to nil.
    - **L637–L648:** Validates total payload size (header + token + extras) against `RTOMaxPayloadBytes` and ensures token length doesn't exceed 65535.
    - **L650:** Calls `buildTokenlessOrderPayload` to construct the final payload (continues beyond line 650).

---

- **Backend URLs, Endpoints, Protocols & Response Contracts:**

  | Endpoint | Method | Content-Type | Description |
  |----------|--------|-------------|-------------|
  | `/__rtx5_binary_order` | `POST` | `application/octet-stream` (request & response) | HTTP binary order submission |
  | `/__rtx5_binary_order_ws` | WebSocket upgrade | `BinaryMessage` frames | Persistent binary order WebSocket |

  **Binary TCP Protocol Details:**
  - **Opcode 0x38** (`FrameBinaryOrderReq`): Binary order request frame
  - **Opcode 0x39** (`FrameBinaryOrderResp`): Binary order response frame
  - **Opcode 0x3A**: Real-time binary trade/position/account push events
  - **Opcode 0x3B** (`FrameBinaryAccountSub`): Binary account subscription control frame
  - **Role 0x07** (`RoleTraderOrderFastLane`): Dedicated tunnel role for order fast-lane

  **Frame Sizes:**
  - Mode A (tokenless): 132 bytes (`wsOrderReqIDSize(4) + BinaryOrderFastReqHeaderSize(128)`)
  - Mode B (inline-token): ≥134 bytes (`wsOrderReqIDSize(4) + BinaryOrderFastReqHeaderSize(128) + 2`)

  **Response Structure (`BinaryOrderFastResp`):**
  - Fields: `Action`, `Status`, `OrderTicket`, `PositionTicket`, `Symbol`, `ClientOrderID`, `ErrorCode`, `Message`
  - Status codes: `BinaryOrderStatusBadRequest`, `BinaryOrderStatusUnauthorized`, HTTP 503 (tunnel disconnected), HTTP 504 (TCP timeout)

  **Error Codes:** `READ_BODY_ERROR`, `INVALID_BINARY_ORDER`, `INVALID_ORDER_PARAMS`, `TCP_TUNNEL_DISCONNECTED`, `BINARY_TCP_TIMEOUT`, `AUTH_TOKEN_REQUIRED`

  **Timeouts:**
  - Tunnel dial: 5 seconds
  - Order send: 30 seconds
  - Write deadline refresh: 10 seconds

  **CORS Headers:** `Access-Control-Allow-Origin: *`, `Access-Control-Allow-Methods: GET, POST, OPTIONS`, `Access-Control-Allow-Headers: Content-Type, Accept, Cache-Control, Authorization`, `Access-Control-Max-Age: 86400`, `Timing-Allow-Origin: *`

  **WebSocket Write Deadline Logic:** Conditional refresh when `lastWriteDL.Sub(now) < 2*time.Second`, sets deadline to `now + 10s`.

---

- **Strengths:**

  1. **Dedicated Order Fast-Lane (L170–L242):** Separating order traffic onto `RoleTraderOrderFastLane` from market data prevents head-of-line blocking, which is critical for trading latency.
  2. **Worker Pool with Overflow (L540–L569):** The pattern of using a bounded channel with goroutine spill-over (`default` case at L566–L568) provides graceful degradation under load.
  3. **Mobile-Specific Tuning (L436–L445, L540–L545):** Reduced worker counts (4 vs 32) and smaller buffers (32KB vs 256KB) for mobile platforms shows platform-aware resource management.
  4. **Loopback Origin Security (L100–L126):** Thorough origin validation with URL parsing, scheme checking, hostname validation, and port range validation prevents cross-origin attacks.
  5. **Buffer Pooling (L90–L95, L415–L419):** `sync.Pool` usage for frame buffers reduces GC pressure in high-throughput order paths.
  6. **Connection Lifecycle Management (L30–L76):** Global connection tracking enables clean suspension/cleanup of all WebSocket connections for a client.
  7. **Zero-Allocation Validation Path (L393–L407):** Stack-allocated validation avoids heap allocations in the hot path.
  8. **Double-Checked Locking Pattern (L183–L218):** The `getOrDialOrderSession` method uses read-lock fast paths and write-lock slow paths with re-checks after lock acquisition, minimizing contention.
  9. **Suspend-Aware Tunnel Management (L176–L178, L197–L199, L224–L227):** Checks suspended state at multiple points, including after dial completion, preventing stale tunnels from surviving suspend transitions.

---

- **Issues, Bugs & Risks:**

  1. **L473–L476 — Suspicious Write Deadline Logic:** `if now := time.Now(); lastWriteDL.Sub(now) < 2*time.Second` checks if the deadline is within 2 seconds from now, but `lastWriteDL` is a `time.Time` zero value initially. `time.Time{}.Sub(now)` returns a large negative duration, so the condition `lastWriteDL.Sub(now) < 2*time.Second` will be true for the zero value (negative < positive), meaning the deadline will always be set on the first write. This is functionally correct but the logic is inverted — it should check if the remaining time is less than 2 seconds (i.e., deadline is close to expiring), which `lastWriteDL.Sub(now) < 2*time.Second` does correctly. However, after the first write sets `lastWriteDL = now.Add(10*time.Second)`, subsequent calls will only refresh when the 10-second window is about to expire. The logic works but is fragile and poorly commented.

  2. **L485 — Incorrect Slice Length/Capacity:** `make([]byte, 4, 256)` creates a slice with length=4, capacity=256. The intent appears to be allocating 256 bytes of capacity, but only 4 bytes are accessible initially. When `AppendBinaryOrderFastResp` is called at L490, it will need to grow the slice, potentially defeating the purpose of the pre-allocation. The correct pattern would be `make([]byte, 0, 256)` to have 0 length but 256 capacity, allowing append to use the pre-allocated capacity.

  3. **L566–L568 — Unbounded Goroutine Spillover:** When the work channel is full, `go executeOrderJob(job)` spawns an unbounded number of goroutines. Under extreme load (e.g., order spam), this could create thousands of goroutines, each potentially blocking on `sess.SendBinaryOrderRaw` with a 30-second timeout. This is a denial-of-service vector, though mitigated by the loopback-only restriction.

  4. **L163 — Wildcard CORS (`Access-Control-Allow-Origin: *`):** While the loopback origin check at L100–L126 provides security, the wildcard CORS is unnecessarily permissive. If the loopback check is ever relaxed or bypassed, the wildcard CORS would allow any website to submit orders. A more restrictive origin (matching the actual loopback origin) would provide defense-in-depth.

  5. **L266 — Potential Integer Overflow:** `int64(rtx5tcp.RTOMaxPayloadBytes)+1` — if `RTOMaxPayloadBytes` is a very large unsigned integer near `math.MaxInt64`, the `+1` could overflow. This is unlikely in practice but should be verified.

  6. **L81 — Memory Leak Potential in `clientBinaryAccountSubs`:** `sync.Map` entries are keyed by `*DesktopClient` pointers. If `DesktopClient` instances are garbage collected without explicitly removing their entries from `clientBinaryAccountSubs`, the map will hold references to stale pointers, preventing GC and leaking memory. There's no visible cleanup mechanism for entries corresponding to destroyed clients.

  7. **L578–L650 — Incomplete Function (Truncated):** The `handleTokenlessHeader` function is cut off at L650. The `buildTokenlessOrderPayload` call and the rest of the function (including dispatching to the worker pool) are not visible. Without seeing the complete function, we cannot verify correct pool buffer lifecycle management or proper error handling in the remaining code path.

  8. **L436 — Runtime.GOOS for Mobile Detection:** Using `runtime.GOOS == "ios" || runtime.GOOS == "android"` is specific to Go mobile builds (gomobile). This works for the intended use case but is brittle — if the binary is cross-compiled for a different target, the mobile detection fails silently.

  9. **L449 — Read Limit May Be Insufficient:** The 64KB read limit may be too small for large Mode B frames with long auth tokens. If `RTOMaxPayloadBytes` exceeds 64KB, legitimate frames could be rejected at the WebSocket layer before reaching the application logic.

  10. **L387–L390 — Zeroing Header Bytes Without Validation:** `normalizeBinaryOrderHeaderInPlace` zeros bytes 6–7 without verifying what those bytes represent. If the protocol specification changes, this could silently corrupt the header. A comment explaining what bytes 6–7 represent would improve maintainability.

---

- **Recommended Changes & Improvements:**

  1. **L485:** Change `make([]byte, 4, 256)` to `make([]byte, 0, 256)` so that `AppendBinaryOrderFastResp` can utilize the pre-allocated capacity without reallocation. Alternatively, use `make([]byte, 4, 256)` only if the 4-byte prefix is intentionally pre-filled.

  2. **L566–L568:** Add a maximum spillover counter or use a semaphore to bound the number of overflow goroutines. For example, an `atomic.Int32` counter incremented before spawning and decremented after execution, rejecting jobs beyond a threshold (e.g., 128 overflow goroutines).

  3. **L81:** Add explicit cleanup of `clientBinaryAccountSubs` entries when a `DesktopClient` is destroyed. Consider using a `WeakRef` pattern or explicit `Delete(c)` calls in the client's cleanup path.

  4. **L473–L476:** Add a comment explaining the deadline refresh logic: "Refresh write deadline if it's within 2 seconds of expiring, to allow long-running write operations."

  5. **General:** Add metrics/telemetry hooks for: worker pool utilization, spillover goroutine count, tunnel reconnection frequency, and order latency percentiles. This would enable production monitoring and alerting.

  6. **L163:** Consider replacing `Access-Control-Allow-Origin: *` with a dynamic origin that echoes back the validated loopback origin, providing defense-in-depth.

  7. **L449:** Document the relationship between `ReadLimit` and `RTOMaxPayloadBytes`. If `RTOMaxPayloadBytes` can exceed 64KB, increase the read limit accordingly or add a compile-time assertion.

  8. **L387–L390:** Add inline comments explaining the purpose of zeroing bytes 6–7 and the exact protocol field layout for the 128-byte header.


---
<!-- chunk:m04-c003 in=5567 out=5011 verified=true -->

## `native/rtx5-mobile-bridge/desktop-clients/clientcore/binary_order_bridge.go` (Lines 651–904 of 904)

- **Purpose:** This file segment is the WebSocket message reader/dispatcher and HTTP handler for local binary account subscription. It reads binary WebSocket frames from a connected desktop client, decodes them into `BinaryOrderFastReq` structures using multiple framing modes (tokenless Mode A, self-contained Mode B), manages per-connection auth token caching, validates binary order payloads, and dispatches them for processing. It also exposes a local HTTP endpoint (`/__rtx5_binary_account_sub`) for binding/unbinding real-time trade event subscriptions.

- **Why We Use It:** This is the core inbound message processing pipeline for the embedded Go binary TCP bridge. The WebSocket frame reader handles three distinct binary order frame formats (auth-only, Mode A, Mode B) to support progressive protocol evolution. The HTTP subscription endpoint allows the mobile app to bind to real-time trade event pushes without maintaining a separate connection. The multi-mode frame parsing supports backward compatibility and the tokenless optimization path for pre-authenticated connections.

- **Line-by-Line & Comment Walkthrough:**

  - **L651–653:** Conditionally releases a WebSocket frame buffer pool (`poolBuf`) if it's unowned (`ownedPool == nil`). This cleanup happens after normalizing a binary order header in-place, likely as part of error recovery or frame reuse logic.

  - **L654:** Calls `normalizeBinaryOrderHeaderInPlace` to standardize the first `BinaryOrderFastReqHeaderSize` bytes of `rawPayload` into the `req` struct. This ensures field alignment and padding corrections before further processing.

  - **L656–657:** Dispatches the normalized job with the request ID, raw payload, and pool ownership flag, then closes the enclosing scope.

  - **L659–663:** Enters an infinite loop reading WebSocket frames via `wsConn.NextReader()`. Returns immediately on any read error, terminating the connection handler.

  - **L664–667:** Filters out non-binary messages by discarding their content via `io.Copy(io.Discard, rdr)` and continuing to the next frame. Only `websocket.BinaryMessage` types proceed.

  - **L669–670:** Acquires a buffer from `wsOrderFrameBufPool` (a `sync.Pool` of `*[]byte` slices) and slices it to its full capacity for reuse.

  - **L671–673:** Reads up to `len(buf)` bytes into the buffer via `io.ReadFull`. Declares `msg` and `pooledPtr` variables for tracking the message content and pool ownership.

  - **L674–700:** Switch statement handles different `io.ReadFull` error cases: `io.EOF` means empty frame—release buffer and continue; `io.ErrUnexpectedEOF` means partial read—use bytes read so far; `nil` error means full read—check for trailing data via `io.ReadAll` and either use the buffer directly or allocate a new combined slice if extra data exists; any other error releases the buffer and returns.

  - **L702–705:** Validates minimum frame size of `wsOrderReqIDSize` (4 bytes for request ID). Frames smaller than this are silently dropped and buffers released.

  - **L707:** Extracts the request ID as a little-endian uint32 from the first 4 bytes.

  - **L709–730:** Handles `reqID == 0` as an Auth Token Sync Control Frame. Comment on L709 documents the layout: `[0..3] reqId=0, [4..5] tokenLen, [6..6+tokenLen] token`. Validates minimum length (6 bytes), extracts token length, validates total length, then stores empty string if `tokenLen == 0` or the token string otherwise. Updates both the atomic `connToken` and the cached auth token via `c.setCachedOrderAuthToken()`.

  - **L732–736:** Handles Mode A (Ultra-Fast 132-byte Tokenless Frame) when `len(msg) == wsOrderModeALen`. Delegates to `handleTokenlessHeader` with no extras and the pooled buffer for potential reuse.

  - **L738–760:** Handles Mode B (self-contained >= 134-byte frame) when `len(msg) >= wsOrderModeBMinLen`. Extracts `tokenLen` at offset 132-133. If frame is truncated relative to expected token length, sends a bad request error response with `INVALID_BINARY_ORDER` error code and continues. When `tokenLen == 0`, extracts optional extras from beyond `wsOrderModeBMinLen` and delegates to `handleTokenlessHeader`.

  - **L762–775:** Computes `basePayloadLen` as header size + 2 (for tokenLen) + tokenLen. Extracts `hdrFlags` at offset 8-9. Calls `resolveBinaryOrderPayloadEnd` to validate the extras trailer (TLV format). On failure, sends error response with `"invalid or truncated binary order extras trailer"` message.

  - **L777–788:** Extracts `rawPayload` from offset 4 to `4+payloadEnd`. Validates payload size doesn't exceed `rtx5tcp.RTOMaxPayloadBytes`—sends error response if exceeded.

  - **L790–814:** Validates the binary order header via `validateBinaryOrderHeaderZeroAlloc`. On validation failure, branches on error code: `INVALID_ORDER_PARAMS` errors include full context (Ticket, PositionTicket, Symbol, ClientOrderID), other errors include minimal fields. Releases buffer and continues.

  - **L816–824:** Extracts token bytes from offset 134. Compares current connection token (`connToken.Load()`) with the embedded token—stores new token if different, or syncs cached token if it diverges from connection token.

  - **L826–828:** Normalizes the header in-place, dispatches the job with a three-index slice expression (`rawPayload[:len:len]`) to create a non-resliceable copy for the pool, then continues.

  - **L831–843:** Handles truncated frames (len < 132 or len == 133) for `reqId >= 1`. Safely extracts action byte if frame is at least 6 bytes, releases buffer, and sends a bad request error with `ErrTruncatedBinaryOrderFrame`.

  - **L846–848:** Comment documents `serveLocalBinaryAccountSub` as handling `POST /__rtx5_binary_account_sub` with `application/octet-stream` content type. Explains it binds/unbinds real-time `FrameBinaryTradeEvent (0x3A)` updates via `FrameBinaryAccountSub (0x3B)`.

  - **L849–861:** HTTP handler setup: applies CORS headers via `setBinaryOrderCORSHeaders`, handles OPTIONS preflight with 204 No Content, rejects non-POST methods with 405 and Allow header.

  - **L863–872:** Reads request body with 64KB limit via `io.LimitReader` to prevent memory exhaustion attacks. Returns 400 on read failure.

  - **L874–878:** Decodes the binary subscription message via `rtx5tcp.DecodeBinaryAccountSub`. Returns 400 with error message on decode failure.

  - **L880–882:** Computes canonical length from header size plus auth token length, creates a trimmed copy `cp` containing only the canonical bytes.

  - **L884–895:** Branching logic: if `AccountLogin < 0` OR (`AccountLogin == 0` AND empty auth token), clears cached token and deletes from `clientBinaryAccountSubs` (unbind). Otherwise, if token exists, caches it and spawns a goroutine to dial order session; stores the subscription in `clientBinaryAccountSubs` map.

  - **L897–899:** If an order session exists or can be dialed, sends the `FrameBinaryAccountSub` with `FlagFIN` flag and the canonical payload.

  - **L901–903:** Sets `Cache-Control: no-store` header and returns 204 No Content status.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **Endpoint:** `POST /__rtx5_binary_account_sub`
  - **Content-Type:** `application/octet-stream`
  - **Request Body:** `FrameBinaryAccountSub` binary format with `AccountLogin` (int32) and `AuthToken` (variable-length string)
  - **Response:** 204 No Content on success; 400 Bad Request on decode/read errors; 405 Method Not Allowed for non-POST
  - **WebSocket Frames:** Binary messages only
  - **Frame Formats:** 
    - Auth Sync: `[0..3] reqId=0, [4..5] tokenLen (LE uint16), [6..6+tokenLen] token`
    - Mode A: 132-byte tokenless frame
    - Mode B: >=134 bytes with `[132..133] tokenLen (LE uint16), [134..134+tokenLen] token, optional TLV extras`
  - **TCP Frame Type:** `FrameBinaryAccountSub (0x3B)`, `FrameBinaryTradeEvent (0x3A)`
  - **Flags:** `FlagFIN` for account subscription frames

- **Strengths:**
  - L664–667: Correctly filters non-binary messages to prevent protocol confusion attacks
  - L669–700: Sophisticated buffer pooling with `io.ReadFull` error handling for variable-length frames
  - L709–730: Clean separation of auth token sync (reqId=0) from order frames (reqId>=1)
  - L732–829: Multi-mode frame support (Mode A tokenless, Mode B self-contained) enables protocol evolution
  - L762–775: Proper extras trailer validation via `resolveBinaryOrderPayloadEnd` prevents malformed TLV data
  - L778–788: Payload size limit (`RTOMaxPayloadBytes`) prevents buffer overflow attacks
  - L791–814: Rich error context for `INVALID_ORDER_PARAMS` includes ticket, symbol, client order ID for debugging
  - L827: Three-index slice expression `[:len:len]` prevents slice aliasing bugs in pool reuse
  - L867: 64KB body size limit via `io.LimitReader` prevents memory exhaustion
  - L884–895: Dual unbind conditions (negative login OR zero login + empty token) handle edge cases

- **Issues, Bugs & Risks:**
  - **L691–694:** When `io.ReadAll` returns extra data, allocates new slice but the original `bufPtr` is released—this is correct but assumes the caller doesn't need the original buffer for anything else
  - **L740–751:** When token length validation fails, error response uses `msg[5]` as action but doesn't validate `len(msg) >= 6` first—potential panic if `len(msg) < 6`
  - **L764–774:** Similar to L740, `msg[5]` access assumes minimum length but frame is validated to be >= `wsOrderModeBMinLen` (likely >= 134), so this is safe
  - **L816–824:** Token caching logic is complex with three-way comparison (`tokBytes` vs `curConnTok` vs `getCachedOrderAuthToken()`)—hard to reason about race conditions between goroutines
  - **L831–835:** Truncated frame handler extracts `action` from `msg[5]` only if `len(msg) >= 6`, but `writeWSErrorResp` still sends response with potentially uninitialized `action` (zero value)
  - **L890–892:** Spawns unbounded goroutine via `go func()` for `getOrDialOrderSession()`—no synchronization or limit on concurrent dial attempts
  - **L894:** Uses `clientBinaryAccountSubs.Store(c, cp)` with pointer `c` as key—relies on pointer identity for map lookups, which works but requires careful lifetime management

- **Recommended Changes & Improvements:**
  - Add explicit length check before accessing `msg[5]` in L742 and L766 for defensive programming
  - Add mutex or atomic operations around `connToken` and `cachedOrderAuthToken` access in L816–824 to prevent race conditions
  - Consider adding a semaphore or worker pool limit for L890–892 goroutine spawning to prevent resource exhaustion under high subscription churn
  - Add logging/metrics for the three token caching paths in L818–824 to aid debugging
  - Document the expected lifetime guarantees for `clientBinaryAccountSubs` map keys (pointer `c`) to clarify when entries should be cleaned up

---

## `native/rtx5-mobile-bridge/desktop-clients/clientcore/binary_order_extras.go` (Lines 1–72 of 72)

- **Purpose:** This file provides validation and construction utilities for binary order frames that include TLV (Type-Length-Value) extras. It validates the extras trailer format, resolves canonical payload boundaries for frames with optional extras, and builds tokenless order payloads with embedded tokens and extras. This enables the Mode B frame format where authentication tokens and optional extension data are embedded directly in the order frame.

- **Why We Use It:** The TLV extras mechanism allows extensible binary order frames without breaking backward compatibility. Mode B frames (self-contained >= 134 bytes) embed authentication tokens at offset 132 and optional extras at a variable offset, requiring careful parsing and validation. These utilities are called from the main WebSocket frame reader in `binary_order_bridge.go` to handle the complex payload boundary resolution for tokenless authentication optimization.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–7:** Package declaration and imports: `encoding/binary` for endianness-aware integer encoding/decoding, and `rtx5tcp` for protocol constants and types.

  - **L9:** Defines constant `binaryOrderFlagHasExtras = 0x0400` as a bit flag in the header flags field to indicate the presence of TLV extras after the token.

  - **L11–13:** Comment documents `validateBinaryExtrasTrailer` validates the TLV extras trailer format `[uint16 LE len][tag(1), valLen(1), val...]` matching bounds from `binary_tcp_order_server.go decodeBinaryOrderExtrasInto`.

  - **L13–15:** Function signature: takes `tail []byte` (the extras section), returns `bool` indicating validity. Early return `false` if `len(tail) < 2` since minimum valid trailer needs at least the 2-byte length prefix.

  - **L17–19:** Extracts `extrasLen` as little-endian uint16 from `tail[0:2]`. Validates that `extrasLen > 0` AND `len(tail) == 2+extrasLen` (exact match, no trailing garbage).

  - **L21–23:** Sets `extras` to `tail[2:]` (skip length prefix), initializes `pos = 0` to iterate through TLV entries.

  - **L24–26:** Loop continues while `pos < len(extras)`. Validates `pos+2 <= len(extras)` to ensure at least 2 bytes remain for tag + valLen.

  - **L27–28:** Extracts `valLen` from `extras[pos+1]` (second byte of TLV entry), advances `pos += 2` (skip tag and valLen bytes).

  - **L29–32:** Validates `pos+valLen <= len(extras)` to ensure value doesn't overflow buffer, then advances `pos += valLen` to skip the value and move to next TLV entry.

  - **L34–35:** Returns `true` if all TLV entries parsed successfully within bounds.

  - **L37–39:** Comment documents `resolveBinaryOrderPayloadEnd` computes canonical payload byte length for 0x38 frames: `header + tokenLen + token + optional extras`. Returns `(0, false)` if `binaryOrderFlagHasExtras` is set without valid TLV trailer.

  - **L39–42:** Function signature takes `rawPayload []byte`, `baseLen int` (length without extras), `flags uint16` (header flags). Validates `baseLen >= BinaryOrderFastReqHeaderSize+2` (minimum: header + tokenLen field) AND `baseLen <= len(rawPayload)` (not larger than actual data).

  - **L43–45:** If `(flags & binaryOrderFlagHasExtras) == 0`, returns `baseLen, true`—no extras present, use base length.

  - **L46–48:** If extras flag is set, validates TLV trailer at `rawPayload[baseLen:]` via `validateBinaryExtrasTrailer`. Returns `(0, false)` on validation failure.

  - **L49–50:** Returns `len(rawPayload), true`—extras are valid, use full payload length.

  - **L52–53:** Comment documents `buildTokenlessOrderPayload` encodes canonical 0x38 frame from 128-byte header, resolved token, and optional TLV extras. Signature takes destination buffer pointer `*[]byte`, header bytes `hdr128`, token string `tok`, and extras bytes `extras`.

  - **L54–55:** Computes `tokLen = len(tok)` and `totalLen = BinaryOrderFastReqHeaderSize + 2 + tokLen + len(extras)` (header + tokenLen field + token + extras).

  - **L56–63:** Buffer reuse logic: declares `rawPayload` and `ownedPool`. If `dst != nil && cap(*dst) >= totalLen`, reuses the pooled buffer via `(*dst)[:totalLen]` and sets `ownedPool = dst`. Otherwise allocates new slice via `make([]byte, totalLen)`.

  - **L64:** Copies first `BinaryOrderFastReqHeaderSize` bytes from `hdr128` to `rawPayload` (128-byte header).

  - **L65–66:** Writes `tokLen` as little-endian uint16 at offset 128-129, then copies token bytes to offset 130 through `130+tokLen`.

  - **L67–69:** If extras exist, copies them to `rawPayload[130+tokLen:]` (immediately after token).

  - **L70–71:** Returns the constructed payload and the owned pool pointer (nil if newly allocated, non-nil if reused).

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **Protocol Frame:** `0x38` binary order frame
  - **TLV Extras Format:** `[uint16 LE extrasLen][tag(1 byte), valLen(1 byte), value(valLen bytes)]...`
  - **Flag Bit:** `0x0400` (`binaryOrderFlagHasExtras`) in header flags field
  - **Layout:** `[0..127] header (128 bytes), [128..129] tokenLen (LE uint16), [130..130+tokenLen] token, [130+tokenLen..] optional TLV extras`

- **Strengths:**
  - L11–12: Clear comment documenting the correspondence with server-side validation (`decodeBinaryOrderExtrasInto`)
  - L17–19: Strict validation requiring exact length match (`len(tail) == 2+extrasLen`) prevents trailing garbage attacks
  - L23–33: Proper bounds checking at each TLV entry parse prevents buffer overruns
  - L40–42: Defensive validation of `baseLen` range before using it
  - L46–48: Extras flag presence triggers mandatory trailer validation—fail-closed security
  - L58–63: Buffer pooling optimization reduces GC pressure under high message volume
  - L65: Little-endian encoding matches protocol specification for cross-platform compatibility

- **Issues, Bugs & Risks:**
  - **L18:** `extrasLen <= 0` check is redundant since `int(uint16)` cannot be negative, but harmless
  - **L24–32:** Loop-based TLV parsing is correct but assumes well-formed input—malformed TLV with overlapping entries could cause infinite loops if `valLen` is 0 (though `pos += 2` prevents this)
  - **L53:** Function returns two values (`[]byte, *[]byte`) which is awkward—the caller must handle both the payload and optional pool ownership separately
  - **L58–60:** Reuses buffer if `cap(*dst) >= totalLen` but doesn't check if `len(*dst) >= totalLen`—potential issue if buffer is allocated with excess capacity but insufficient length
  - **L66:** Token copy assumes `tok` length matches pre-computed `tokLen`—relies on caller passing consistent values, no validation inside function
  - **No validation that `len(extras)` is a multiple of expected TLV structure**—malformed extras could pass `validateBinaryExtrasTrailer` but cause issues downstream

- **Recommended Changes & Improvements:**
  - Add a comment clarifying that `valLen == 0` entries are valid and represent tag-only extensions
  - Consider adding a maximum iteration limit in L23 loop to guard against pathological inputs (e.g., 1000 iterations)
  - Refactor `buildTokenlessOrderPayload` to return a struct or use named return values for clearer ownership semantics
  - Add validation in L58 to check both `cap(*dst) >= totalLen` AND `len(*dst) >= totalLen` for defensive programming
  - Add unit tests covering edge cases: empty token, empty extras, maximum token/extras sizes, malformed TLV entries with valLen=0


---
<!-- chunk:m04-c004 in=5224 out=5355 verified=true -->

## `native/rtx5-mobile-bridge/desktop-clients/clientcore/binary_stream.go` (Lines 1–345 of 345)

---

- **Purpose:** This file implements the core binary market data streaming layer for RTX5's desktop and mobile client. It defines a `clientBinaryMarketHub` that manages multiple `localBinaryStreamSub` subscribers, receives raw binary frames (ticks, candles, trade events) from an upstream TCP broker, and broadcasts them to individual HTTP long-polling/chunked-stream consumers. It serves as the bridge between the binary TCP protocol layer and the browser/WebView `ReadableStream` API, enabling real-time market data delivery without WebSockets or JSON overhead.

- **Why We Use It:** RTX5 requires ultra-low-latency market data delivery to both desktop (WebView2/Chromium) and mobile (iOS/Android WebView) clients. Standard WebSocket+JSON introduces serialization overhead and connection management complexity. This hub pattern uses raw binary frames over HTTP chunked transfer encoding (`application/octet-stream`), which maps directly to the `ReadableStreamDefaultReader<Uint8Array>` API in Chromium-based WebViews. The `tradeOnly` optimization exists because mobile clients typically only need trade event notifications (not full market depth ticks), reducing per-tick Go heap allocations by skipping binary frame wrapping for non-trade data.

---

- **Line-by-Line & Comment Walkthrough:**

  - **L1:** Package declaration `clientcore` — this is the internal client-core package housing desktop client business logic, binary stream handling, and broker session management.

  - **L3–L13:** Import block. Standard library imports: `encoding/binary` for LittleEndian uint16/32/64 decoding, `net/http` for HTTP streaming, `runtime` for GOOS detection (iOS/Android vs desktop), `strings` for query parameter parsing, `sync` for RWMutex, `sync/atomic` for lock-free counters/flags, `time` for tickers. Internal import: `rtx5tcp "rtx5-tcp-protocol"` provides `BinaryTick`, `BinaryCandle`, `FrameBinaryTickBatch` (0x21), `FrameBinaryCandleBatch` (0x22), `FrameBinaryTradeEvent` (0x23), `FramePing` (0x00), `DecodeBinaryTickBatch`, `EncodeBinaryTickBatch`, and `MuxSession` types.

  - **L15–L21:** `localBinaryStreamSub` struct — represents a single subscriber to the binary market stream. Fields: `prioCh chan []byte` (priority channel for trade events, buffered), `ch chan []byte` (data channel for tick/candle batches, buffered), `doneCh chan struct{}` (signal channel for subscriber cleanup), `tradeOnly bool` (flag indicating subscriber only wants trade events, not market data), `closed atomic.Bool` (lock-free closed state flag).

  - **L23–L28:** `clientBinaryMarketHub` struct — central multiplexer for binary market data. Fields: `mu sync.RWMutex` (read-write mutex for concurrent access to maps), `latestTicks map[string]rtx5tcp.BinaryTick` (cache of latest tick per symbol, keyed by symbol string), `subs map[*localBinaryStreamSub]struct{}` (set of active subscribers using empty struct as set value), `framesRx atomic.Uint64` (atomic counter of received frames for metrics/debugging).

  - **L30–L34:** `newClientBinaryMarketHub()` constructor — allocates the hub and initializes the subscriber map. The `latestTicks` map is left nil initially and lazily initialized in `handleControlFrame`.

  - **L36–L41:** `hasSubscribers()` method — returns true if any subscriber exists (including trade-only). Uses `RLock` for read-safe access. Called by `FrameBinaryTradeEvent` handler to determine if trade events should be broadcast.

  - **L43–L45:** Inline comment block (L43–45) explains the optimization rationale: mobile connects with `?only=trade`, so skipping `wrapLocalBinaryFrame` + `broadcastPacket` for tick/candle batches avoids per-tick Go heap churn. This is a performance-critical optimization for mobile memory pressure.

  - **L46–L56:** `hasMarketDataSubscribers()` method — iterates subscribers to check if at least one non-tradeOnly, non-closed subscriber exists. This is the gate for tick/candle batch broadcasting. Uses `RLock` and early-return pattern. The `s.closed.Load()` check prevents sending to closed subscribers.

  - **L58–L69:** `wrapLocalBinaryFrame(frameType uint8, payload []byte) []byte` — constructs a wire-format binary frame. Structure: `[frameType:1B][reserved:1B=0x00][payloadLen:2B LE][payload:N bytes]`. Total frame size: `4 + N` bytes. The `n > 65535` guard (L60–62) prevents uint16 overflow. Returns `nil` on oversized payload (caller must handle). This is the exact binary framing protocol used on the wire.

  - **L71–L109:** `handleControlFrame(frameType uint8, payload []byte)` — the main frame dispatch method. 
    - **L72–L74:** Empty payload guard — early return if payload is empty.
    - **L75–L95:** `FrameBinaryTickBatch` case:
      - **L77–L78:** Comment explains mobile skips tick decoding (`runtime.GOOS != "ios" && runtime.GOOS != "android"` guard at L79).
      - **L80–L90:** On desktop only, decodes binary tick batch via `rtx5tcp.DecodeBinaryTickBatch`, caches each tick by symbol in `h.latestTicks` (lazy map initialization at L83–85). This cache is used for snapshot-on-connect in `serveLocalBinaryMarketStream`.
      - **L92:** `h.framesRx.Add(1)` — atomic increment for frame received metric.
      - **L93–L95:** Broadcasts wrapped frame to market data subscribers if any exist. Uses `wrapLocalBinaryFrame` to add 4-byte header.
    - **L97–L101:** `FrameBinaryCandleBatch` case: increments frame counter, broadcasts to market data subscribers if any exist. No tick caching (candles are not cached).
    - **L103–L107:** `FrameBinaryTradeEvent` case: increments frame counter, broadcasts to ALL subscribers (including trade-only) if any exist. This is the key difference — trade events go to all subscribers, tick/candle batches only go to non-tradeOnly subscribers.

  - **L111–L154:** `broadcastPacket(pkt []byte)` — multiplexes a packet to all active subscribers.
    - **L112–L114:** Empty packet guard.
    - **L115:** Extracts `frameType` from first byte of packet.
    - **L116–L125:** Copies subscriber map to local slice under `RLock`. This avoids holding the lock during channel sends (which could block). The copy is necessary because channel sends are non-deterministic in duration.
    - **L127–L153:** Iterates subscribers:
      - **L128–L130:** Skips closed subscribers (`s.closed.Load()`).
      - **L131–L144:** Trade event to priority channel path: if `frameType == FrameBinaryTradeEvent` and `s.prioCh != nil`, attempts to send to `prioCh`. If full (default case), drains one element then retries. This implements a "drop-oldest" strategy for trade events — the most recent trade replaces the oldest when the priority channel is full. The double-select pattern (L135–L138 drain, L139–L142 retry) ensures at most one retry attempt.
      - **L146–L148:** Trade-only subscribers skip tick/candle batches: `if s.tradeOnly || s.ch == nil { continue }`.
      - **L149–L152:** Regular data channel send with non-blocking select (drops packet if channel full). No retry logic here — market data ticks can be dropped if consumer is too slow, which is acceptable for real-time data where staleness is worse than loss.

  - **L156–L160:** `clearCache()` — resets `latestTicks` to nil under write lock. Used for cache invalidation scenarios (e.g., broker reconnection).

  - **L162–L175:** `closeAllSubscribers()` — shuts down all subscribers.
    - **L163–L169:** Copies all subscribers to local slice and deletes them from the map under write lock. This is necessary because `close(s.doneCh)` can only be called once, and we need to avoid closing channels that are being iterated.
    - **L170–L174:** For each subscriber, atomically swaps `closed` flag to true. If the previous value was false (meaning this is the first close), closes `doneCh`. The `Swap(true)` pattern ensures idempotency — multiple calls to `closeAllSubscribers()` won't panic from double-closing channels.

  - **L177–L181:** `handleServerControlFrame` — adapter method on `DesktopClient` that delegates to `binHub.handleControlFrame`. The `_ *rtx5tcp.MuxSession`, `_ uint32`, `_ uint8` parameters are unused (the mux session, sequence number, and compression level are not needed for control frame handling). This method is registered as a callback with the TCP multiplexer.

  - **L183–L184:** Inline comment explains the streaming approach: raw fixed-width 48-byte BinaryTicks (0x21) and 64-byte BinaryCandles (0x22) are served directly into WebView2/Chromium `ReadableStreamDefaultReader<Uint8Array>` with ZERO WebSockets and ZERO JSON.

  - **L185–L190:** `serveLocalBinaryMarketStream(w http.ResponseWriter, r *http.Request)` — HTTP handler for binary market streaming.
    - **L186–L190:** Checks for `http.Flusher` support (required for chunked streaming) and `binHub` existence. Returns 500 error if unsupported.

  - **L192–L199:** HTTP response setup.
    - **L193:** `c.getOrDialSession()` ensures the Binary TCP tunnel to the broker on port 4443 is dialed. Errors are intentionally ignored (`_, _`) — if dialing fails, the stream will simply have no data until reconnection.
    - **L195–L198:** Sets HTTP headers: `Content-Type: application/octet-stream`, `Cache-Control: no-store, no-transform`, `X-Content-Type-Options: nosniff`, `Connection: keep-alive`. These headers prevent caching, MIME sniffing, and enable persistent connections.
    - **L199:** Sends HTTP 200 status.

  - **L201–L208:** Subscriber configuration.
    - **L201:** Parses `?only=trade` query parameter using case-insensitive comparison (`strings.EqualFold`).
    - **L202:** Detects mobile platform via `runtime.GOOS`.
    - **L203–L208:** Sets channel buffer capacities: desktop uses `prioCap=512`, `dataCap=2048`; mobile uses `prioCap=64`, `dataCap=64`. Mobile gets smaller buffers to reduce memory pressure on resource-constrained devices.

  - **L209–L218:** Creates the subscriber. `dataCh` is only allocated if `!tradeOnly` (L210–L212). Subscriber has `prioCh`, `ch`, `doneCh`, and `tradeOnly` fields initialized.

  - **L220–L229:** Registers subscriber and captures snapshot.
    - **L220–L221:** Adds subscriber to hub's subscriber map under write lock.
    - **L222–L228:** If not trade-only, copies all cached ticks from `latestTicks` into `snaps` slice for immediate snapshot delivery. This allows new subscribers to receive the current market state immediately without waiting for the next tick.
    - **L229:** Releases write lock.

  - **L231–L236:** Deferred cleanup function. Sets `sub.closed` to true, removes subscriber from hub's map under write lock. This ensures cleanup happens on any exit path (client disconnect, error, etc.).

  - **L238–L264:** Initial snapshot delivery.
    - **L238:** Comment explains this writes "immediate binary preamble + full cached 198-symbol snapshot so fetch() resolves on microsecond 1!" — the 198 is the expected number of cached symbols.
    - **L239–L254:** Chunks snapshot ticks into 64-tick batches (L240 `chunk = 64`), wraps each batch as a `FrameBinaryTickBatch`, and writes to response. Chunking prevents oversized frames. Write errors cause early return (L249–L251).
    - **L255–L264:** Padding logic: if total bytes sent is less than 1024, sends a 1028-byte padding frame (`0x00` type, `0x00` reserved, `1024` length LE, then 1024 zero bytes). Comment (L256) explains this is to "pad initial flush past browser 1KB stream threshold" — Chromium's `ReadableStream` doesn't deliver data until 1KB is received, so this padding ensures the stream becomes readable immediately.

  - **L265:** `flusher.Flush()` — flushes the HTTP response buffer after initial snapshot delivery.

  - **L267–L269:** Keep-alive setup. 10-second ticker for periodic no-op ping frames. `noopPing` is a 4-byte frame: `[0x00][0x00][0x00][0x00]` (FramePing with zero payload).

  - **L271–L283:** `drainPrio` closure — drains all pending packets from `prioCh` and writes them to the response. Returns `wrote bool` and `err error`. The infinite loop (L272) with default case (L279–L281) exits when the channel is empty.

  - **L285–L342:** Main streaming loop.
    - **L285:** Captures `r.Context().Done()` channel for client disconnect detection.
    - **L286:** Infinite `for` loop — runs until context cancellation, subscriber done, or write error.
    - **L287–L291:** Drains priority channel before entering select. If packets were written, flushes.
    - **L293–L297:** Context done or subscriber done → return (cleanup handled by defer).
    - **L298–L305:** Priority channel packet received → write, drain remaining priority packets, flush.
    - **L306–L330:** Data channel packet received → write, then enter batch drain loop (L314–L330). The loop runs up to 31 iterations (L314), each time checking priority channel first, then data channel. This implements priority-aware batching: trade events are always sent before ticks. The `goto flushNow` (L328) exits the batch loop when both channels are empty.
    - **L331–L335:** `flushNow` label: drains remaining priority packets one final time, then flushes.
    - **L336–L340:** Keep-alive ticker fired → write no-op ping frame, flush. This prevents connection timeout on idle streams.

---

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **TCP Connection:** Broker at port `:4443` (referenced in L192 comment) — Binary TCP protocol with multiplexed sessions (`MuxSession`).
  - **HTTP Endpoint:** `serveLocalBinaryMarketStream` is an HTTP handler serving `Content-Type: application/octet-stream` (L195).
  - **Query Parameters:** `?only=trade` (L201) — filters to trade-only events.
  - **Binary Frame Format:** `[frameType:1B][reserved:1B][payloadLen:2B LE][payload:N]` (L63–67).
  - **Frame Types:** `FrameBinaryTickBatch` (0x21), `FrameBinaryCandleBatch` (0x22), `FrameBinaryTradeEvent` (0x23), `FramePing` (0x00).
  - **Response Headers:** `Content-Type: application/octet-stream`, `Cache-Control: no-store, no-transform`, `X-Content-Type-Options: nosniff`, `Connection: keep-alive` (L195–L198).
  - **Keep-Alive:** 10-second ticker (L267) with 4-byte ping frame.
  - **No REST endpoints, WebSocket events, or explicit timeout/retry configurations** in this slice — the TCP session lifecycle is managed by `getOrDialSession()` elsewhere.

---

- **Strengths:**
  - **L46–L56:** The `hasMarketDataSubscribers()` optimization is well-designed — it avoids unnecessary work for mobile clients that only need trade events, reducing per-tick heap allocations significantly.
  - **L131–L143:** The drop-oldest strategy for trade events via the double-select pattern is a sound backpressure mechanism — trade events are never lost unless the consumer is catastrophically slow.
  - **L149–L152:** Non-blocking sends for tick/candle data with drop-on-full is the correct strategy for real-time market data where stale data is worse than missing data.
  - **L171:** The `Swap(true)` idempotency pattern for `closeAllSubscribers()` prevents double-close panics on `doneCh`.
  - **L255–L264:** The 1KB padding workaround for Chromium's `ReadableStream` threshold is a practical solution to a real browser API quirk.
  - **L314–L330:** The priority-aware batch drain loop (up to 31 iterations) ensures trade events are interleaved with data packets in the correct priority order.

---

- **Issues, Bugs & Risks:**

  - **L79:** `runtime.GOOS` check for mobile platforms is a compile-time/runtime check that couples the binary stream logic to the host OS. This works for native mobile builds but would fail if the code is ever run in a containerized or cross-compilation scenario where `GOOS` doesn't match the actual client type. A more robust approach would be a build tag or configuration flag.

  - **L121–L124:** The subscriber map copy in `broadcastPacket` allocates a new slice on every broadcast. For high-frequency market data (potentially hundreds of ticks per second), this creates significant GC pressure. A more efficient approach would be to use a `[]*localBinaryStreamSub` slice directly instead of a map, or use `sync.Pool` for the temporary slice.

  - **L201:** `strings.EqualFold(strings.TrimSpace(r.URL.Query().Get("only")), "trade")` — the `TrimSpace` is defensive but the query parameter parsing doesn't validate other possible values. A malicious or buggy client could send `?only=anything` and it would be treated as non-tradeOnly, which may be intentional but is undocumented.

  - **L257–L263:** The 1028-byte padding frame uses frame type `0x00` which is `FramePing`. However, the payload is 1024 zero bytes, which is not a valid ping payload per the protocol spec (a ping should have a zero-length or minimal payload). This padding may be misinterpreted by the client-side frame parser as a malformed ping. The client needs to handle this gracefully.

  - **L269:** `noopPing := []byte{rtx5tcp.FramePing, 0x00, 0x00, 0x00}` — this is a 4-byte frame with frame type `FramePing`, reserved `0x00`, and payload length `0x0000` (LE). This is consistent with the frame format but the payload length of 0 means no payload data follows. The client must accept zero-payload ping frames.

  - **L314:** The magic number `31` for the batch drain loop limit is undocumented. If a subscriber consistently produces more than 32 packets (1 + 31) between select iterations, packets may be buffered in the channel and delivered with delay. This should be configurable or at least documented.

  - **L220–L229:** The snapshot capture under write lock holds the lock while iterating `latestTicks`. If `latestTicks` is very large (thousands of symbols), this could block `handleControlFrame` for an extended period. The lock scope should be minimized.

  - **No explicit connection timeout or retry logic** for the TCP session (`getOrDialSession()` at L193). If the broker is unreachable, the error is silently ignored, and the stream will simply have no data until reconnection succeeds elsewhere. This is acceptable but should be documented.

---

- **Recommended Changes & Improvements:**

  1. **Replace `runtime.GOOS` with a configurable flag (L79, L202):** Use a build-time constant or runtime configuration to determine mobile vs desktop behavior, rather than relying on `runtime.GOOS`. This decouples the logic from the host OS and makes it testable in non-mobile environments.

  2. **Use a slice instead of a map for subscribers (L26, L32):** Change `subs map[*localBinaryStreamSub]struct{}` to `subs []*localBinaryStreamSub` to eliminate the per-broadcast allocation at L121–L124. Subscribers would be added/removed by index, and the slice would be iterated directly in `broadcastPacket`.

  3. **Document and parameterize the batch drain limit (L314):** Replace the magic number `31` with a named constant (e.g., `const maxBatchDrain = 32`) and add a comment explaining the rationale. Consider making it configurable for different market conditions.

  4. **Clarify the padding frame semantics (L257–L263):** Add a comment explaining that the `0x00` frame type with 1024-byte zero payload is a deliberate no-op for browser stream threshold purposes, and that client-side parsers must accept zero-payload ping frames without error.

  5. **Minimize lock scope in snapshot capture (L220–L229):** Copy the `latestTicks` map reference under lock, then release the lock before iterating. This reduces the write lock hold time for large symbol sets.

  6. **Add metrics/logging for dropped packets (L134, L151):** When trade events or data packets are dropped due to full channels, increment atomic counters (e.g., `tradeEventsDropped`, `dataPacketsDropped`) for observability. This helps diagnose subscriber backpressure issues.

  7. **Add connection state awareness to `getOrDialSession()` (L193):** Instead of silently ignoring errors, log the connection failure and expose a health check endpoint so monitoring systems can detect broker connectivity issues.


---
<!-- chunk:m04-c005 in=9551 out=5564 verified=true -->

## `native/rtx5-mobile-bridge/desktop-clients/clientcore/client.go` (Lines 1–650 of 2319)

---

- **Purpose:** This file implements the `clientcore` package — the shared Native Desktop/Mobile Client Engine for RTX5. It is consumed by five distinct application roles: SuperAdmin, Broker Admin, Broker Manager, Trader Terminal, and Mobile. It manages persistent, auto-reconnecting, multiplexed, encrypted Binary TCP tunnels (X25519 ECDH + HKDF-SHA256 + AES-256-GCM with Magic `RTX\x05`), hosts ephemeral 127.0.0.1-only loopback micro-bridges that serve an embedded React UI, multiplexes REST/SSE/WebSockets across a single Binary TCP socket, and includes mobile-specific lifecycle management (suspend/resume, memory trimming, listener rebinding) for iOS/Android background transitions.

- **Why We Use It:** This is the central client engine that abstracts all networking, security, and lifecycle management for every RTX5 desktop and mobile client executable. It exists as a single shared package so that SuperAdmin, Admin, Manager, Terminal, and Mobile apps share identical TLS-like encryption, broker discovery, reconnection logic, and loopback bridge architecture. The mobile lifecycle methods (`SuspendMobileBridge`, `EnsureMobileBridgeActive`, `TrimMobileBridgeMemory`) are critical for iOS/Android app compliance — mobile OSes (Jetsam on iOS, Low Memory Killer on Android) aggressively terminate apps with open sockets or excessive memory usage, so this package provides explicit suspend/resume hooks.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–L13:** Package-level doc comment. Enumerates the four desktop executables (SuperAdmin64, Admin64, Manager64, Terminal64) and their connection patterns: SuperAdmin connects to `:9100` via `RoleSuperAdminClient`, others connect to `:4443` via their respective roles plus `:9100` Discovery. Lines 7–13 describe the zero-exposure architecture: no public HTTP/WS ports, no domains, no SSL certs, no Nginx, no Electron. Three numbered capabilities: (1) native Win32 `rtx5_guard.dll` verification, (2) persistent auto-reconnecting Multiplexed Encrypted Binary TCP tunnel with `RTX\x05` magic, X25519 ECDH, HKDF-SHA256, monotonic-nonce AES-256-GCM, (3) ephemeral 127.0.0.1-only loopback micro-bridge serving React 19 UI with multiplexed REST, SSE, and 22+ WebSockets over a single Binary TCP socket.

  - **L14:** Package declaration `package clientcore`.

  - **L16–L46:** Import block. Standard library imports include `crypto/ed25519`, `encoding/hex`, `encoding/json`, `flag`, `net`, `net/http`, `os/exec`, `os/signal`, `runtime`, `runtime/debug`, `sync/atomic`, `syscall`, `testing/fstest`, `time`. Third-party: `rtx5tcp "rtx5-tcp-protocol"` — the core protocol library providing `NativeGuard`, `MuxSession`, and binary framing. Notable: `_ "embed"` for embedded JS assets, `testing/fstest` likely for test-mode FS mocking, `mime` for content-type resolution, `path/filepath` for cross-platform path handling.

  - **L48–L49:** `//go:embed security_drawer.js` — embeds the `security_drawer.js` JavaScript file into `var securityDrawerJS []byte`. This is a pre-built JS bundle served to the embedded UI.

  - **L51–L52:** `//go:embed tcp_toolbar.js` — embeds `tcp_toolbar.js` into `var tcpToolbarJS []byte`. Another pre-built JS asset for the UI toolbar.

  - **L54:** `type AppKind string` — discriminates between the different client application roles.

  - **L56–L62:** Constants for `AppKind`: `KindSuperAdmin` ("superadmin"), `KindAdmin` ("broker-admin"), `KindManager` ("broker-manager"), `KindTerminal` ("trader-terminal"), `KindMobile` ("mobile"). These map each client executable to its role for conditional behavior (e.g., SuperAdmin skips broker directory refresh at L541).

  - **L64–L76:** `type AppConfig struct` — configuration for instantiating a client engine. Fields: `Kind` (AppKind), `WindowTitle`, `PeerRole` (uint8 role identifier for protocol), `DefaultTargetTCP` (e.g., "127.0.0.1:9100"), `DefaultSuperAdminTCP` (for Broker directory discovery), `DefaultLocalAddr` (loopback bind address, falls back to `127.0.0.1:0` if busy), `DefaultBrokerID`, `DefaultBrokerName`, `EmbeddedDist` (fs.FS for embedded web assets), `HeadlessBridge` (run without GUI), `DataDir`.

  - **L78–L84:** `type DiscoveredBroker struct` — represents a broker discovered via the SuperAdmin directory. JSON-tagged fields: `broker_id`, `broker_name`, `tcp_addr`, `plan`, `online`. Used in broker directory refresh/caching.

  - **L86–L138:** `type DesktopClient struct` — the main client state container. Key field groups:
    - **Config & identity** (L87–L94): `cfg`, `dataDir`, `distRoot`, `localOrigin`, `localHost`, `localPort`, `fastOrderOrigin`, `fastOrderPort` — dual loopback servers (main UI + fast-order lane).
    - **Security & OTA** (L96–L100): `guard` (*NativeGuard for hardware/guard verification), `hwidHex`, `masterPubHex`, `ota` (*clientOTAEngine), `binHub` (*clientBinaryMarketHub for binary market data).
    - **Connection state** (L102–L113): Protected by `mu` (sync.RWMutex). `targetTCPAddr`, `superAdminTCP`, `activeBrokerID/Name`, `otaChannel`, `cachedBrokers`/`cachedBrokersAt` (broker directory cache with timestamp), `activeMux`/`orderMux` (two MuxSession instances — one for general traffic, one for fast-order), `lastRTTMs`/`avgRTTMs`.
    - **Listener/lock management** (L114–L138): `uiCmd` (*exec.Cmd for UI process), `dialMu`/`orderDialMu`/`dirRefreshMu` (serializing dial operations), `orderFastLaneUnsupported` (atomic.Bool flag), `cachedOrderAuthToken` (atomic.Value storing string), `localListenAddr`/`fastListenAddr`, `mainListenerMu`/`mainListener`, `fastListenerMu`/`fastListener`, `mainSrv`/`fastSrv` (*http.Server instances), `loopbackConnsMu`/`loopbackConns` (map tracking active loopback connections), `suspended` (atomic.Bool for mobile suspend state), `suspendMu`/`resumeCh`/`suspendNotifyCh`/`wakeMu`/`lastWakeAt`/`lastTrimUnixNano` (mobile lifecycle coordination channels and timestamps).

  - **L140:** `var activeMobileClient atomic.Pointer[DesktopClient]` — global singleton pointer to the currently active mobile client instance, used by package-level `SuspendMobileBridge()`, `TrimMobileBridgeMemory()`, and `EnsureMobileBridgeActive()` functions that are called from mobile platform glue code.

  - **L142–L159:** `func listenLoopback(addr string, isMobile bool)` — creates a TCP listener with retry logic. For mobile (`isMobile=true`), retries up to 10 times with 30ms sleeps between attempts (L145–L156). For desktop, single attempt. This addresses mobile OS port-binding races where the OS may need a moment to release a port after background/foreground transitions.

  - **L161–L171:** `func probeLocalListener(addr string, timeout time.Duration) bool` — probes whether a TCP listener is responsive by attempting a `DialTimeout` and immediately closing. Used during resume to check if loopback listeners are still alive without waiting for full HTTP requests. Empty address returns false (L162–L164).

  - **L173–L188:** `func (c *DesktopClient) waitIfSuspended()` — blocking wait loop for mobile suspend. Uses a double-check locking pattern: checks `suspended.Load()`, acquires `suspendMu`, re-checks, then blocks on `c.resumeCh` channel (L186). Creates the channel lazily if nil (L181–L184). This parks reconnect goroutines during mobile background without burning CPU.

  - **L190–L249:** `func (c *DesktopClient) serveLoopMobileListener(srv, mu, lnSlot, listenAddr, label)` — the mobile-specific serve loop that replaces `http.Server.Serve()` for loopback listeners. It: (1) waits if suspended (L199), (2) reads the current listener from the slot (L201–L203), (3) creates a new `tcpNoDelayListener` if nil (L206–L222), (4) calls `srv.Serve(curLn)` (L225), (5) on exit, clears the slot if the pointer matches (L227–L231), (6) returns immediately on `http.ErrServerClosed` (L233–L234), (7) resets backoff on suspend or short-lived listeners (L236–L242), and (8) applies exponential backoff capped at 500ms (L244–L247). The `label` parameter distinguishes "main" vs "fast-order" in log messages.

  - **L251–L259:** `func kickMobileListener(mu *sync.Mutex, lnSlot *net.Listener)` — force-closes the current listener to trigger `serveLoopMobileListener` to rebind. Sets slot to nil first (L254), then closes the old listener (L257). This is used during resume to force a fresh listener if the old one is unresponsive.

  - **L261–L277:** `func (c *DesktopClient) trackLoopbackConnState(conn net.Conn, st http.ConnState)` — `http.ConnState` callback for tracking connection lifecycle in the `loopbackConns` map. Removes connections on `StateClosed`/`StateHijacked`, adds/updates for other states. Lazily initializes the map (L271–L273). Nil-guarded at L262–L264.

  - **L279–L304:** `func (c *DesktopClient) closeIdleLoopbackConns()` — closes idle/new connections during suspend. Disables keep-alives on both `mainSrv` and `fastSrv` (L284–L289), then iterates `loopbackConns` and closes connections in `StateIdle` or `StateNew` (L293–L303). This reduces socket count during background transitions.

  - **L306–L325:** `func (c *DesktopClient) closeAllLoopbackConns()` — aggressively closes ALL tracked loopback connections, including active long-running response writers. Comment at L306–L309 explains this is needed because half-open `127.0.0.1:18404` sockets can survive OS suspension and trigger SIGPIPE on wake (referenced as `RTX5-MOBILE-6` bug). Uses `SetDeadline(time.Now())` to force-deadline any blocked writers before closing (L322).

  - **L327–L376:** `func SuspendMobileBridge()` — package-level function for cleanly quiescing the mobile bridge during iOS/Android background. Steps: (1) ignores SIGPIPE (L331), (2) loads the active mobile client (L332–L335), (3) atomically sets `suspended=true` and creates `resumeCh` if this is a fresh suspend (L337–L343), (4) disables keep-alives on both servers (L344–L349), (5) captures and nils out both mux sessions (L352–L357), closing them while guarding against double-close of the same session object (L358–L363), (6) kicks both loopback listeners (L365–L366), (7) closes idle then all loopback connections (L367–L368), (8) clears binary hub subscribers/cache and closes binary order WebSockets (L369–L373), (9) calls `debug.FreeOSMemory()` to return heap to OS (L374), and (10) logs the suspension (L375).

  - **L378–L397:** `func TrimMobileBridgeMemory()` — releases cached binary tick maps and calls `debug.FreeOSMemory()`. Rate-limited to once per 15 seconds using `CompareAndSwap` on `lastTrimUnixNano` (L389–L394). This prevents stacking STW (stop-the-world) pauses from back-to-back OS trim memory notifications on mobile.

  - **L399–L422:** `func (c *DesktopClient) sleepOrSuspend(d time.Duration)` — interruptible sleep that can be woken by `SuspendMobileBridge` closing `suspendNotifyCh`. Checks `suspended` twice (L402–L409) to avoid unnecessary channel setup, creates `suspendNotifyCh` lazily (L410–L412), then uses `select` on either timer expiry or notify channel (L418–L421). This ensures background transitions park reconnect goroutines immediately with zero trailing timer wakeups.

  - **L424–L547:** `func EnsureMobileBridgeActive() bool` — the resume counterpart to `SuspendMobileBridge`. Steps:
    - **L428–L431:** Ignores SIGPIPE, loads active mobile client, returns false if nil.
    - **L433–L445:** Atomically clears `suspended`, re-enables keep-alives, closes `resumeCh` to wake `waitIfSuspended` waiters.
    - **L447–L453:** Debounces rapid resume calls: if not previously suspended and within 400ms of last wake, returns true immediately (L448–L450).
    - **L455–L482:** Main loopback listener health check. If previously suspended, waits up to 350ms for `serveLoopMobileListener` to rebind naturally by probing every 20ms (L459–L467). If unresponsive, triggers `kickMobileListener` and waits up to 800ms for rebind (L471–L481). Fast listener check at L484–L492 follows similar pattern with 150ms probe timeouts.
    - **L494–L544:** Background goroutine for upstream TCP session recovery. Checks both `activeMux` and `orderMux`: if previously suspended, force-closes and nils them; otherwise does a `MeasurePingRTT` health check and only closes if unhealthy. Calls `getOrDialSession()` and `getOrDialOrderSession()` to re-establish tunnels. Refreshes broker directory for non-SuperAdmin roles (L541–L543).

  - **L549–L571:** `type tcpNoDelayListener struct` wrapping `net.Listener`. Comment at L549–L551 explains purpose: eliminates 15-40ms Nagle algorithm delays on loopback connections. `Accept()` (L556–L571) wraps accepted connections with `SetNoDelay(true)` and sets read/write buffers to 256KB (desktop) or 32KB (iOS/Android, L564–L566) to reduce kernel memory pressure on mobile.

  - **L573–L650:** `func Run(cfg AppConfig)` — main entry point for a client instance. Lines 574–603: Configuration resolution: reads `RTX5_OTA_CHANNEL` env var, resolves defaults from `cfg`, allows command-line flag overrides for non-mobile-Windows contexts. Lines 606–621: Data directory resolution chain: `RTX5_MOBILE_DATA_DIR` env → `cfg.DataDir` → executable directory. Lines 623–650: Loads `client-config.json` from `dataDir` or `exeDir`, allowing file-based overrides of server TCP, SuperAdmin TCP, Broker ID/Name, and OTA channel, but only when command-line flags are at their default values (not explicitly set by user).

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **Binary TCP Protocol:** Magic header `RTX\x05`, X25519 Ephemeral ECDH key exchange, HKDF-SHA256 key derivation, AES-256-GCM with monotonic nonces (L9–L10).
  - **Default ports:** `:9100` (SuperAdmin/discovery), `:4443` (Broker Server), `:18400` (example loopback), `:18404` (main loopback), `:18414` (fast-order loopback).
  - **MuxSession:** Two independent `MuxSession` instances per client: `activeMux` (general traffic) and `orderMux` (fast-order lane). Each supports `MeasurePingRTT(timeout)` and `Close()`.
  - **Loopback bridge:** HTTP servers on 127.0.0.1 multiplexing REST, SSE, and 22+ WebSockets over a single Binary TCP socket (L13).
  - **Config file:** `client-config.json` with fields: `server_tcp`, `superadmin_tcp`, `broker_id`, `broker_name`, `ota_channel` (L629–L635).
  - **Environment variables:** `RTX5_OTA_CHANNEL`, `RTX5_HEADLESS`, `RTX5_MOBILE_DATA_DIR`.
  - **No explicit REST endpoint paths or status codes** are defined in this slice (they are in the 651–2319 line range).

- **Strengths:**
  1. **Mobile lifecycle management** (L140, L327–L547): Comprehensive suspend/resume handling with double-checked locking, atomic CAS operations, and debouncing prevents iOS Jetsam kills and Android Low Memory Killer terminations.
  2. **Exponential backoff with caps** (L197, L213–L215, L245–L247): Mobile listener rebinding uses exponential backoff capped at 500ms, preventing connection storms during OS transitions.
  3. **Force-deadline on suspend** (L322): `SetDeadline(time.Now())` before `Close()` in `closeAllLoopbackConns` prevents goroutine leaks from blocked response writers — a subtle but critical mobile-specific fix.
  4. **Dual listener architecture** (L93–L94, L124–L128): Separate `mainListener` and `fastListener` for main UI vs fast-order lane prevents order execution latency from being affected by UI traffic.
  5. **Configuration layering** (L623–L650): Three-tier config resolution (env var → config file → command-line flag) with proper precedence ensures flexible deployment without code changes.
  6. **Connection state tracking** (L261–L304): Explicit `http.ConnState` callback tracks every loopback connection, enabling targeted cleanup during suspend without killing active request handlers unnecessarily.

- **Issues, Bugs & Risks:**
  1. **Race condition in `waitIfSuspended`** (L173–L188): The `resumeCh` channel is created inside `suspendMu` but the outer loop re-checks `suspended.Load()` without holding the lock on the first iteration (L174). If `EnsureMobileBridgeActive` closes `resumeCh` and sets it to nil between L174 and L180, the nil check at L181 catches it, but a concurrent second close could cause a panic if `resumeCh` is closed twice. The code relies on `suspendMu` to serialize, but the first `suspended.Load()` at L174 is outside any lock — this is intentional for the fast-path but means the goroutine could enter the loop body and find `suspended` already false before L176, at which point it returns at L178. This seems correct but is fragile.
  2. **`trimMobileBridgeMemory` TOCTOU** (L386–L394): Between `prev := c.lastTrimUnixNano.Load()` at L388 and `CompareAndSwap` at L392, another goroutine could have already advanced `lastTrimUnixNano`. The CAS handles this correctly by returning false, but the method silently returns without any logging — making trim rate-limiting invisible during debugging.
  3. **`listenLoopback` fixed retry count** (L143–L158): Mobile gets exactly 10 retries with 30ms sleep = 300ms max wait. On slower devices or during heavy OS load, 300ms may be insufficient for port rebinding after background/foreground transitions, leading to silent failure (the function returns the last error but the caller may not handle it gracefully).
  4. **`testing/fstest` import** (L42): This is a test-only package imported in production code. While Go allows this, it increases binary size and is unusual — likely used for test-mode `EmbeddedDist` mocking. Should be conditionally compiled or moved to test files.
  5. **Global mutable singleton** (L140): `activeMobileClient` is a global `atomic.Pointer[DesktopClient]`. While atomic, this assumes only one mobile client instance exists per process. If multiple `Run()` calls occur (e.g., during testing), the last one silently overwrites previous state.
  6. **`sleepOrSuspend` channel leak potential** (L410–L412): If `suspendNotifyCh` is created but `SuspendMobileBridge` already ran before this goroutine reaches L410, the goroutine will create a new channel that will never be closed, potentially leaking the goroutine. The `suspendMu` lock should prevent this, but the interaction between suspend's `c.suspendNotifyCh = nil` (L341) and sleepOrSuspend's lazy creation is a subtle ordering dependency.
  7. **No jitter in exponential backoff** (L245–L247): The backoff doubling without jitter (`backoff *= 2`) could cause thundering-herd-like behavior if multiple listeners rebind simultaneously after resume.

- **Recommended Changes & Improvements:**
  1. **Add jitter to exponential backoff** in `serveLoopMobileListener` (L245): Use `backoff = backoff/2 + rand.Int63n(backoff)` pattern to prevent synchronized rebinding storms.
  2. **Remove `testing/fstest` import** (L42) from production code or guard it with build tags (`//go:build test`).
  3. **Add logging to `TrimMobileBridgeMemory`** (L390–L393): Log when a trim is rate-limited to aid debugging of memory pressure issues.
  4. **Increase mobile retry attempts** in `listenLoopback` (L145) or make it configurable via `AppConfig` to handle slower devices.
  5. **Document the `suspendNotifyCh` lifecycle** explicitly in `sleepOrSuspend` with a comment explaining the ordering guarantee provided by `suspendMu` to prevent future maintainers from accidentally breaking the invariant.
  6. **Consider adding a `context.Context`** to `sleepOrSuspend` and `waitIfSuspended` instead of custom channel-based cancellation, which would integrate with Go's standard cancellation patterns and make the code more idiomatic.


---
<!-- chunk:m04-c006 in=10219 out=4910 verified=true -->

## `native/rtx5-mobile-bridge/desktop-clients/clientcore/client.go` (Lines 651–1300 of 2319)

---

- **Purpose:** This file segment is part of the `DesktopClient` initialization, broker management, and session lifecycle for the RTX5 Mobile/Desktop Bridge application. It covers: (1) native Win32 C security guard DLL verification via Ed25519 signatures, (2) dual loopback listener setup (main + fast-order), (3) HTTP server bootstrap for both listeners, (4) signal handling and native window launch, (5) binary TCP session management with reconnection and exponential backoff, (6) broker cache resolution and broker switching, (7) client config persistence, and (8) broker directory discovery via SuperAdmin probe. This is the core orchestration layer that ties together security verification, networking, broker management, and lifecycle control for the RTX5 trading terminal.

- **Why We Use It:** The `DesktopClient` is the central runtime coordinator for the RTX5 ecosystem. It manages the full lifecycle from secure DLL verification through network connectivity to broker switching. This pattern exists because the mobile/desktop client must operate under adversarial conditions (DLL tampering, network partitions, broker failover) while providing low-latency order execution separate from data streaming. The dual-listener architecture specifically addresses Chromium's 6-connection-per-origin HTTP/1.1 pool limitation.

---

- **Line-by-Line & Comment Walkthrough:**

  - **L651–653:** Closing braces of a preceding block (likely OTA channel normalization logic or conditional block). These lines complete a nested `if`/`for` structure that preceded line 651.

  - **L654:** `*otaChannelFlag = normalizeOTAChannel(*otaChannelFlag)` — Normalizes the OTA channel string (e.g., "stable", "beta", "canary") via a dedicated function to ensure canonical form, preventing case or whitespace inconsistencies in downstream OTA update checks.

  - **L656–669:** Security guard DLL path resolution. The code attempts to locate `rtx5_guard.dll` — a native Win32 C library responsible for hardware fingerprinting and integrity verification. It first checks the `--guard-path` CLI flag value. If empty, it searches two candidate paths: the executable's directory and one level up (`..`). Uses `os.Stat` to check existence, breaking on first match. This multi-candidate approach supports both co-located and sibling-directory deployment layouts.

  - **L671–701:** Ed25519 public key and guard DLL signature loading. Searches two candidate JSON files for the master public key and DLL signature: `authority-pub.json` (sibling to exe) and `../../runtime-data/secrets/shared-authority.json` (development layout). The JSON document has four fields with fallback naming: `ed25519_master_pub_hex` (preferred) falls back to `ed25519_public_hex`; `guard_dll_sig_hex` falls back to `guard_dll_ed25519_sig_hex`. This dual-naming supports schema evolution across versions. Hex-decodes the public key and validates it is exactly `ed25519.PublicKeySize` (32 bytes) before accepting. Breaks on first valid candidate.

  - **L703–710:** Loads the verified native guard via `rtx5tcp.LoadVerifiedNativeGuard()`, passing the DLL path, master public key, and DLL signature hex. If verification fails, the process calls `log.Fatalf` with a `[FATAL-SECURITY]` prefix — this is an unrecoverable security failure (the DLL is tampered with or missing). Then collects the hardware fingerprint (`hwidHex`) via `guard.CollectHardwareFingerprint()`, also using `log.Fatalf` on failure. These are hard security gates that prevent execution on compromised or unauthorized machines.

  - **L712–723:** Embedded filesystem setup. If `cfg.EmbeddedDist` is non-nil (present in compiled binaries), creates a sub-filesystem rooted at `"dist"`. If nil or sub-creation fails, falls back to `fstest.MapFS` — a test/mock filesystem containing a single placeholder `index.html`. This fallback is used in development/testing to allow the HTTP server to start without a full web bundle.

  - **L725–741:** Dual loopback listener binding. The code binds strictly to `127.0.0.1` (loopback only, never exposed on LAN/WAN per the comment). `isMobileRuntime` is true when `cfg.Kind == KindMobile` and the OS is not Windows. Attempts `listenLoopback()` with the configured address, falling back to `net.Listen("tcp", "127.0.0.1:0")` (random port). Wraps the listener in `tcpNoDelayListener` to disable Nagle's algorithm for low-latency binary frame delivery. Formats `localListenAddr` and `localOrigin` strings.

  - **L743–760:** Fast-order dedicated second listener. The comment explains this exists because Chromium's HTTP/1.1 pool of 6 connections per origin is exhausted by streaming endpoints (`/__rtx5_binary_stream`, `/positions`, `/account/deals`, `/journal`), which would otherwise block One-Click order execution. Attempts to bind at `tcpAddr.Port + 10` first (deterministic), falling back to random port. If successful, sets up `fastOrderOrigin`, `fastOrderPort`, and `fastListenAddr` for the dedicated order channel.

  - **L762–784:** `DesktopClient` struct instantiation. Populates all fields: config, data directory, embedded dist root, both loopback origins, both listeners, guard reference, hardware fingerprint hex, master pub key hex, TCP targets (broker + superadmin), broker ID/name, OTA channel, and a new `binHub` (binary market hub). All string fields are trimmed of whitespace.

  - **L785–788:** If this is a mobile client, stores the `DesktopClient` pointer in `activeMobileClient` (likely a global atomic pointer for lifecycle management). Initializes the OTA engine with the executable path and master public key hex.

  - **L790–797:** Asynchronous startup tasks: `refreshBrokerDirectory(true)` runs in a goroutine (non-blocking for UI), but only for non-SuperAdmin clients. `backgroundReconnectLoop()` and `runBackgroundOTALoop()` are also launched as background goroutines for TCP reconnection and OTA update polling respectively.

  - **L799–800:** Startup log message. Reports: window title, guard DLL SHA256 (truncated to 12 chars via `%.12s`), main loopback bridge address, fast order origin, and target TCP address with RTX5 binary TCP magic (`RTX\x05`).

  - **L802–823:** HTTP server setup and listener serving. Creates an `http.Server` with `ReadHeaderTimeout: 15s`, configurable `IdleTimeout` (180s desktop, 30s mobile), and connection state tracking. Stores the main server in `dc.mainSrv` under `suspendMu`. For mobile, uses `serveLoopMobileListener` (handles OS-specific lifecycle like suspension). For desktop, uses a simple goroutine calling `httpSrv.Serve(ln)`, with `log.Fatalf` on unexpected errors.

  - **L825–844:** Fast order HTTP server setup. Creates a second `http.Server` for binary order execution with `ReadHeaderTimeout: 10s` (shorter than main's 15s — orders need faster failure detection). Same pattern: stores in `dc.fastSrv`, uses mobile-aware or simple goroutine serving. Note the error here uses `log.Printf` instead of `log.Fatalf` — fast order failure is non-fatal.

  - **L846–848:** On mobile (non-Windows), enters `select{}` to block forever. This keeps the goroutines (reconnect loop, OTA loop, HTTP servers) running indefinitely on mobile platforms where there's no signal handling or window management.

  - **L850–883:** Signal handling and native window launch (desktop path). Creates a signal channel for SIGINT/SIGTERM. If not headless, attempts native Win32 window launch via `runNativeWin32Window()`. Falls back to `launchStandaloneAppWindow()` if WebView2 is unavailable. Handles the case where the browser process exits quickly (< 3s), which indicates delegation to an existing process — in that case, waits for SIGINT/SIGTERM to keep the bridge alive.

  - **L885–889:** `getTargetTCP()` — Simple getter for `targetTCPAddr` under read lock. Thread-safe accessor for the current broker TCP address.

  - **L891–968:** `getOrDialSession()` — Complex double-check locking pattern for multiplexed session management. First checks if suspended (mobile lifecycle). Fast-path: returns existing active mux session if not done. Slow path: acquires `dialMu` (dedicated dial mutex), re-checks suspended, re-checks activeMux (double-check locking). Dials new tunnel via `rtx5tcp.DialTunnel()` with 8s timeout. For SuperAdmin clients, implements fallback cascade: configured `superAdminTCP` → hardcoded `51.195.188.172:9100` → `127.0.0.1:9100`. After successful dial, creates `MuxSession`, stores in `activeMux` under lock, launches `ServeLoop()` goroutine (which clears `activeMux` on exit), and triggers `rebindBinaryAccountSub()` for market data subscription rebinding.

  - **L970–1067:** `backgroundReconnectLoop()` — Core reconnection heartbeat loop. Sets mobile-specific timeouts: `mainPingTimeout: 8s`, `orderPingTimeout: 6s`, `idleSleep: 12s` (vs desktop 2s/1.5s/3s) to accommodate 2G/3G networks and conserve cellular radio. Main loop: waits if suspended, determines if fast-order lane is applicable (Terminal, Manager, Mobile), warms up order session on first boot for those kinds. Measures RTT with exponential moving average (`0.7 * old + 0.3 * new`). On ping failure, immediately closes zombie tunnel to prevent 90s hangs. Periodic broker directory refresh with mobile-aware intervals (5s first, 60s when cached). Exponential backoff on mobile dial failures: doubles from 2s up to 15s cap.

  - **L1069–1126:** `resolveBrokerFromCache()` — Broker resolution with cache miss fallback. Defines `findMatch` helper that checks brokerID, then brokerName, then tcpAddr (case-insensitive matching via `EqualFold`). Copies cached brokers under read lock. On cache miss (and not SuperAdmin), triggers synchronous `refreshBrokerDirectory(false)` with 400ms timeout. After refresh, re-checks cache. If match found, fills in missing fields from the discovered broker. Falls back to using brokerID as brokerName if brokerName is empty.

  - **L1128–1190:** `switchBrokerTarget()` — Atomic broker switching. Resolves broker from cache first. Under write lock, checks if already on target (same brokerID and tcpAddr) — if so, just updates brokerName and returns early. Otherwise: clears order fast-lane flag, updates target/broker fields, stores old sessions, clears activeMux and orderMux. Closes old sessions outside the lock. Clears binary hub cache. Persists client config to disk. Launches concurrent reconnection of both main and order sessions for Terminal/Manager/Mobile kinds. Uses 300ms timeout for the reconnection (non-blocking).

  - **L1192–1216:** `persistClientConfig()` — Writes client configuration to `client-config.json` in the data directory (or executable directory as fallback). Serializes: `server_tcp`, `superadmin_tcp`, `broker_id`, `broker_name`, `ota_channel`, `protocol` (hardcoded `"RTX5-BINARY-TCP-V2"`), and `magic_hex` (`"52545805"` = ASCII "RTX\x05"). Uses `json.MarshalIndent` with 4-space indent, writes with 0644 permissions.

  - **L1218–1253:** `maybeRefreshBrokerDirectoryOnRequest()` — On-demand broker directory refresh. Skips for SuperAdmin. Checks cache count and age. Triggers refresh if: cache has ≤1 entries and is >2s old (fast refresh for empty cache), or age exceeds threshold (3s desktop, 60s mobile). Uses adaptive timeout: 4000ms for mobile with empty cache, 1600ms for desktop with empty cache, 450ms otherwise.

  - **L1255–1300:** `querySuperAdminBrokerDirectory()` — SuperAdmin broker directory query via `RoleDiscoveryProbe`. Builds candidate address list: configured `superAdminTCP`, target host's port 9100, hardcoded `51.195.188.172:9100`, and `127.0.0.1:9100` (non-mobile only). Deduplicates candidates via `addCandidate` helper. Uses 1200ms dial timeout (4000ms for mobile). Iterates candidates, checks suspension, dials with `RoleDiscoveryProbe` role. Sets deadline on the tunnel connection. (Truncated at line 1300 — the function continues beyond this slice.)

---

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **Binary TCP Protocol:** `RTX5-BINARY-TCP-V2` (magic: `0x52545805` = "RTX\x05")
  - **SuperAdmin Discovery Probe:** `rtx5tcp.DialTunnel(cand, rtx5tcp.RoleDiscoveryProbe, dialTimeout)` — sends `FrameBrokerDirectoryReq`, expects `FrameBrokerDirectoryResp`
  - **Hardcoded fallback IPs:** `51.195.188.172:9100` (SuperAdmin primary), `127.0.0.1:9100` (localhost, non-mobile only)
  - **HTTP Endpoints (implied):** `/__rtx5_binary_stream`, `/positions`, `/account/deals`, `/journal` (streaming endpoints that consume connection pool)
  - **Fast Order Origin:** Separate loopback HTTP origin for binary order execution to avoid connection pool starvation
  - **Timeouts:** Main dial: 8s, fallback dial: 5s, order ping: 1.5s (desktop) / 6s (mobile), main ping: 2s (desktop) / 8s (mobile), mobile dial backoff cap: 15s, broker switch reconnection: 300ms, cache refresh: 400ms–4000ms
  - **Config Persistence:** `client-config.json` with fields: `server_tcp`, `superadmin_tcp`, `broker_id`, `broker_name`, `ota_channel`, `protocol`, `magic_hex`
  - **Auth JSON:** `authority-pub.json` / `shared-authority.json` with fields: `ed25519_master_pub_hex`, `ed25519_public_hex`, `guard_dll_sig_hex`, `guard_dll_ed25519_sig_hex`

---

- **Strengthes:**
  1. **Defense-in-depth security (L703–710):** Hard `log.Fatalf` on DLL verification failure prevents execution of tampered binaries — no graceful degradation for security-critical checks.
  2. **Dual-listener architecture (L743–760):** Separating order execution from data streaming addresses a real Chromium HTTP/1.1 connection pool limitation (6 connections/origin), preventing order starvation under load.
  3. **Exponential backoff with mobile awareness (L1055–1062):** Mobile clients use 2s→4s→8s→15s backoff cap, preventing battery drain and network congestion on cellular while ensuring desktop gets faster reconnection.
  4. **EMA-based RTT tracking (L1000–1007):** Exponential moving average (`0.7 * old + 0.3 * new`) provides stable latency metrics without unbounded memory growth.
  5. **Zombie tunnel cleanup (L1010–1017):** Immediate closure on ping failure prevents cascading hangs across RPCs and WebSockets.
  6. **Double-check locking in `getOrDialSession` (L891–968):** Fast-path without lock for existing sessions, slow-path with dedicated `dialMu` for dialing, prevents thundering herd on reconnection.
  7. **Broker fallback cascade (L927–942):** Multiple fallback addresses with duplicate detection ensure SuperAdmin connectivity even under partial infrastructure failure.
  8. **Mobile lifecycle integration (L892–894, L909–910, L947–950):** Suspension checks at every session creation point prevent operations during app backgrounding/suspension.

---

- **Issues, Bugs & Risks:**
  1. **Hardcoded IP address (L927, L1280):** `51.195.188.172:9100` is hardcoded in two places. This creates a maintenance burden and single point of failure if the IP changes. Should be configurable via build flags or remote config.
  2. **Race condition in `switchBrokerTarget` (L1151–1155):** Between storing `old := c.activeMux` and closing it at L1158, `backgroundReconnectLoop` could read the old value and also try to close it. The `c.mu.Unlock()` at L1155 releases the lock before `old.Close()` at L1158, creating a window where `ServeLoop()` goroutine might be processing frames on a session that's about to be closed.
  3. **`log.Fatalf` in desktop Serve goroutine (L820):** `log.Fatalf` in the desktop HTTP serving goroutine will kill the entire process. If the main listener fails for a transient reason (e.g., temporary port conflict), the entire desktop client dies rather than retrying.
  4. **Incomplete null check on `fastLn` listener (L754):** If `listenLoopback` fails at L750 AND `net.Listen` also fails at L752, `ferr != nil` and `rawFastLn` could be nil, so `fastLn` remains nil. However, the code at L825 checks `if fastLn != nil` which handles this correctly — but there's no logging of why the fast order channel is unavailable, making debugging difficult.
  5. **`persistClientConfig` file permissions (L1214):** `0644` permissions make the config world-readable, which could expose internal TCP addresses and broker IDs. Should use `0600` for security-sensitive configuration.
  6. **Unbounded candidate list in `querySuperAdminBrokerDirectory` (L1263–1283):** The `addCandidate` helper does O(n) linear deduplication which is fine for 3-4 candidates, but the pattern doesn't scale if more fallback addresses are added.
  7. **Missing `defer` pattern for signal cleanup (L850–882):** The signal channel at L850 uses `signal.Notify` but there's no corresponding `signal.Stop` on exit, which could leak the signal registration (minor, process is exiting anyway).
  8. **`fstest.MapFS` in production code (L720–722):** Using `testing/fstest.MapFS` as a fallback suggests test infrastructure is embedded in production code paths. While functional, this creates an import dependency on the `testing` package in production binaries, increasing binary size and potentially triggering security audit flags.

---

- **Recommended Changes & Improvements:**
  1. **Externalize hardcoded IPs:** Move `51.195.188.172:9100` to a build-time constant or configuration file rather than hardcoding in multiple functions (L927, L1280).
  2. **Fix race in `switchBrokerTarget`:** Move `old.Close()` and `oldOrder.Close()` inside the lock, or use a reference counting/generation pattern to prevent double-close races with `backgroundReconnectLoop`.
  3. **Replace `log.Fatalf` in desktop Serve goroutine (L820):** Use `log.Printf` + graceful retry loop, similar to the mobile path, to avoid killing the process on transient listener failures.
  4. **Tighten `persistClientConfig` permissions (L1214):** Change from `0644` to `0600` to prevent unauthorized reading of internal network topology.
  5. **Add fallback logging for fast order channel (after L760):** When the fast order listener fails to bind, log a warning message explaining that order execution will share the main connection pool.
  6. **Replace `fstest.MapFS` with a custom in-memory FS or embed directive:** Remove the `testing/fstest` dependency from production code paths. Use `//go:embed` directives or a lightweight custom `fs.FS` implementation.
  7. **Add metrics/telemetry hooks:** The RTT measurement at L1000–1007 and reconnection behavior would benefit from structured telemetry emission (e.g., counters for reconnect attempts, gauge for current RTT, histogram for dial latencies).
  8. **Consider adding jitter to exponential backoff (L1057–1061):** Without jitter, multiple mobile clients reconnecting simultaneously after a server outage could create a thundering herd effect on recovery.


---
<!-- chunk:m04-c007 in=10765 out=5105 verified=true -->

# Audit: `native/rtx5-mobile-bridge/desktop-clients/clientcore/client.go` (Lines 1301–1950)

## `native/rtx5-mobile-bridge/desktop-clients/clientcore/client.go` (Lines 1301–1950 of 2319)

- **Purpose:** This file segment is a contiguous block of `DesktopClient` methods responsible for: (1) querying and refreshing the broker directory via a super-admin discovery protocol, (2) serving embedded HTTP/WS routes for fast binary orders, account subscriptions, static JS assets, OTA management, broker switching, and application quit, (3) dynamic runtime-config JS injection for broker desktop clients, (4) broker directory payload assembly for multiple consumer schemas, (5) proxying classified routes over multiplexed encrypted binary TCP, and (6) route classification for SuperAdmin and broker modes. It is the central HTTP routing hub for the Desktop Client's embedded web server.

- **Why We Use It:** The `DesktopClient` acts as a local proxy/bridge between the embedded React SPA (served as static assets) and the remote broker/super-admin backends. All traffic is funneled through multiplexed encrypted binary TCP channels for performance and security. This file provides the local HTTP server handlers that the React frontend calls, plus the broker discovery/aggregation logic that populates the login/selection UI. The pattern is: local HTTP server → classify route → proxy over binary TCP to remote broker, with fallback paths for local-only endpoints (status, OTA, quit).

- **Line-by-Line & Comment Walkthrough:**

  - **L1301–1305:** Inside a retry loop, a `FrameBrokerDirectoryReq` mux frame is written with sequence number `1`, `FlagFIN`, and payload `"{}"`. On write failure, the connection is closed, `lastErr` is captured, and the loop continues to the next candidate. This is part of `querySuperAdminBrokerDirectory` — sending the discovery request to a candidate super-admin.

  - **L1306–1311:** A response frame is read. The connection is unconditionally closed after reading (the connection is single-use for discovery). If the response has an error or the frame type is not `FrameBrokerDirectoryResp`, the error is wrapped and the loop continues to the next candidate.

  - **L1312–1316:** The response payload is JSON-unmarshalled into `[]DiscoveredBroker`. On unmarshal failure, `lastErr` is set and the loop continues.

  - **L1317–1326:** If a non-empty broker list is returned, a defensive copy is made (`cp`), the mutex is locked, cached brokers and timestamp are updated, the `superAdminTCP` candidate is recorded, and the function returns the list with `nil` error. The copy protects against mutation of the shared slice.

  - **L1327–1332:** Loop end. After exhausting all candidates, if `lastErr != nil` it is returned; otherwise a generic "no superadmin broker directory reachable" error is returned.

  - **L1334–1378:** `refreshBrokerDirectory(initial bool)` — Refreshes the broker directory from the super-admin. Returns early if the client is a SuperAdmin or suspended. Acquires `dirRefreshMu`. Queries `querySuperAdminBrokerDirectory`. If listing succeeds and `initial == true`, it locks `c.mu`, searches for a match between the active broker ID and the discovered list. If no match is found, it picks the first online broker (or the first broker at all). After unlocking, it calls `switchBrokerTarget` in a goroutine if a pick was found. The inline comment (L1361–1363) explains the rationale: when the super-admin directory doesn't list the configured broker, the client falls back to the first online listed broker so the login page shows real brokers instead of a stale default. **Notable behavior**: when `initial == false`, the function queries the directory but discards the result (L1347–1348) — this appears intentional but wasteful; the query runs but no state is updated.

  - **L1380–1405:** `getCachedBrokerDirectory()` — Returns a defensive copy of cached brokers under `RLock`. If the cache is empty, it synthesizes a single-entry fallback using the active broker ID (default `"fxtrust-tcp"`), name (default `"FXTrust-TCP-Live"`), and TCP address, with `Plan: "Enterprise"` and `Online: true`. This ensures the UI always has at least one broker to display even before discovery completes.

  - **L1407–1409:** `getFastOrderWSURL()` — Constructs the WebSocket URL for binary orders by replacing `http://` with `ws://` in the local origin and appending `/__rtx5_binary_order_ws`. This is used by the runtime config JS.

  - **L1411–1437:** `requestOrigin(r)` — Extracts the origin, WS origin, host-only, and port from an HTTP request. Handles `nil` request by returning defaults. Checks `X-Forwarded-Proto` for HTTPS/WSS detection. Parses `Host` header for host:port, falling back to configured defaults. This is used to determine the correct origin for WebSocket connections behind reverse proxies.

  - **L1439–1450:** `serveFastOrderHTTP(w, r)` — Routes fast-order-related paths: `/__rtx5_binary_order_ws`, `/__rtx5_binary_account_sub`, `/__rtx5_binary_order`. Default fallback goes to `serveLocalBinaryOrder`. This is a simplified router, likely used by the fast-order dedicated server on a separate port.

  - **L1452–1768:** `serveHTTP(w, r)` — The main HTTP request router. It is organized into 5 sections:

    - **Section 1 (L1455–1704):** Injected Desktop Client Helper Scripts, Native Binary Market Stream & Diagnostics. Routes:
      - `/__rtx5_binary_stream` → `serveLocalBinaryMarketStream`
      - `/__rtx5_binary_order_ws` → `serveLocalBinaryOrderWS`
      - `/__rtx5_binary_order` → `serveLocalBinaryOrder`
      - `/__rtx5_binary_account_sub` → `serveLocalBinaryAccountSub`
      - `/tcp-security-drawer.js` → Serves embedded JS (`securityDrawerJS`) with `no-store` cache
      - `/rtx5-tcp-toolbar.js` → Serves embedded JS (`tcpToolbarJS`) with `no-store` cache

    - **L1485–1530:** `/api/tcp-client/status` — Returns a rich JSON status object including: app kind, connection status, encryption cipher info (`X25519 + HKDF-SHA256 + AES-256-GCM`), target TCP, broker info, RTT, DLL verification SHA256, HWID prefix, and OTA status. Uses `RLock` to snapshot state. The `DLLSHA256()` is obtained from `c.guard` (integrity guard). HWID is truncated to 16 chars for privacy.

    - **L1532–1540:** `/api/tcp-client/ota-check` — Triggers an OTA update check, returns `ok` status with OTA snapshot.

    - **L1542–1568:** `/api/tcp-client/ota-channel` — POST-only (but note: GET falls through to the generic status response, which may be unintended). Decodes a `channel` JSON field, normalizes it, updates both `c.otaChannel` and `c.ota.channel` under separate mutexes, persists config, and fires an async OTA check.

    - **L1570–1577:** `/api/tcp-client/ota-ack-ui` — Acknowledges UI reload, clears `uiReloadReady` flag on the OTA object.

    - **L1579–1619:** `/api/tcp-client/save-file` — POST-only. Saves content to multiple filesystem paths: executable directory, `Downloads` directory, with fallback filename `broker.lic`. **Security concern**: The `filepath.Base()` call on L1586 strips path traversal but the multiple write locations (L1593–1611) write the same content to 4 different paths, which could be used to plant files. The default filename `broker.lic` suggests this is a license file save endpoint.

    - **L1621–1631:** `/api/tcp-client/ota-restart` — POST-only. Restarts into updated executable.

    - **L1633–1636:** `/api/tcp-client/brokers` — Returns cached broker directory, triggers refresh on request.

    - **L1638–1685:** `/api/tcp-client/switch-broker` — POST-only. Accepts multiple field aliases (`broker_id`/`id`, `broker_name`/`name`/`server`, `tcp_addr`/`target_tcp`/`server_tcp`) for backward compatibility with different client schemas. Calls `switchBrokerTarget` synchronously, then returns the active broker state.

    - **L1687–1703:** `/api/tcp-client/quit` — POST-only. Returns `ok` immediately, then in a goroutine: sleeps 100ms, reads the UI command process, kills it, and calls `os.Exit(0)`. The 100ms sleep allows the HTTP response to be flushed before process exit.

    - **Section 2 (L1706–1710):** Dynamic `/runtime-config.js` for non-SuperAdmin clients. Serves broker runtime config as JavaScript.

    - **Section 3 (L1712–1751):** For non-SuperAdmin clients on GET requests, strips `/ext-api` prefix and routes:
      - `/health` → TCP connection health check
      - `/api/v2/broker/servers` or `/api/v1/broker/servers` → Broker directory (as array)
      - `/api/v2/brokers` or `/api/v1/brokers` → Broker directory (as object)
      - `/api/v1/brokers/*/logo` or `/api/v2/brokers/*/logo` → Embedded broker logo

    - **Section 4 (L1753–1764):** All other traffic is classified and proxied over binary TCP. SuperAdmin uses `classifySuperAdminRoute`, broker clients use `classifyBrokerRoute`.

    - **Section 5 (L1766–1768):** Fallback to `serveEmbeddedSPA` for static React assets.

  - **L1770–1834:** `serveBrokerRuntimeConfigJS(w)` — Generates a JavaScript file that sets `window.__RTX5_RUNTIME_CONFIG__` and multiple aliases (`__RTX_RUNTIME_CONFIG__`, `RUNTIME_CONFIG`, `__RUNTIME_CONFIG__`). Also sets up `window.rtx5DesktopQuit`, `window.rtx5Electron`, and `window.electronAPI` with quit functionality. The config map includes 20+ fields for various naming conventions to support different frontend versions. **The `quit` function** (L1825) calls `/api/tcp-client/quit` via fetch, then tries `window.close()`.

  - **L1836–1920:** `serveBrokerDirectoryPayload(w, asArray bool)` — Assembles broker directory JSON for API consumers. Each broker item has **25+ fields** with redundant aliases for backward compatibility (`broker_id`/`id`, `broker_name`/`name`/`server`/`server_name`/`display_server`/`server_display`/`display_server_name`, etc.). Logo URLs vary by client kind (Terminal/Mobile → `terminal-icon.png`, Manager → `rtx5-logo.png`, Admin → `admin-symbol.png`). The `status` field is computed inline via an IIFE (L1897–1902). When `asArray` is true, returns a plain array; otherwise wraps in `{brokers, servers, data, count}` for compatibility with different API consumers.

  - **L1922–1938:** `proxyOverBinaryTCP(w, r, targetService, rewrittenPath)` — Proxies an HTTP request over the multiplexed encrypted binary TCP connection. Gets or dials a session, clones the request with rewritten path, adjusts the `Origin` header to use `DefaultLocalAddr` if the original origin is localhost. Calls `sess.ProxyHTTP(w, clone, targetService)`.

  - **L1941–1950:** `classifySuperAdminRoute(r)` — Classifies requests for SuperAdmin mode. Routes:
    - `/api/tcp-security*` → `"tcp-security"` service
    - `/ota/*` → `"ota"` service
    - `/candle-api/*` → `"control-plane"` service (with prefix stripped) — the slice ends mid-function.

---

- **Backend URLs, Endpoints, Protocols & Response Contracts:**

  | Endpoint | Method | Response Format | Notes |
  |---|---|---|---|
  | `/__rtx5_binary_stream` | any | Binary TCP stream | Market data stream |
  | `/__rtx5_binary_order_ws` | any | Binary TCP WS | Binary order WebSocket |
  | `/__rtx5_binary_order` | any | JSON | Binary order submission |
  | `/__rtx5_binary_account_sub` | any | JSON | Account subscription |
  | `/tcp-security-drawer.js` | any | JS | Embedded security drawer |
  | `/rtx5-tcp-toolbar.js` | any | JS | Embedded TCP toolbar |
  | `/api/tcp-client/status` | any | JSON | Connection/broker/OTA status |
  | `/api/tcp-client/ota-check` | any | JSON | OTA update check |
  | `/api/tcp-client/ota-channel` | POST | JSON | OTA channel change |
  | `/api/tcp-client/ota-ack-ui` | any | JSON | OTA UI reload acknowledgment |
  | `/api/tcp-client/save-file` | POST | JSON | License file save |
  | `/api/tcp-client/ota-restart` | POST | JSON | OTA restart |
  | `/api/tcp-client/brokers` | any | JSON (array) | Cached broker directory |
  | `/api/tcp-client/switch-broker` | POST | JSON | Switch active broker |
  | `/api/tcp-client/quit` | POST | JSON | Quit application |
  | `/runtime-config.js` | any | JS | Runtime config injection |
  | `/ext-api/health` or `/health` | GET | JSON | TCP health check |
  | `/ext-api/api/v{1,2}/broker/servers` | GET | JSON (array) | Broker server list |
  | `/ext-api/api/v{1,2}/brokers` | GET | JSON (object) | Broker list |
  | `/ext-api/api/v{1,2}/brokers/*/logo` | GET | Image | Broker logo |
  | `/ws/v2` | WS | WebSocket | Trade WebSocket |
  | `/ws/feed` | WS | WebSocket | Market feed WebSocket |
  | `/ws/feed/status` | GET | JSON | Feed status |
  | `/api/tcp-security*` | any | Binary TCP proxy | SuperAdmin: TCP security |
  | `/ota/*` | any | Binary TCP proxy | SuperAdmin: OTA |
  | `/candle-api/*` | any | Binary TCP proxy | SuperAdmin: Control plane |

  - **Binary TCP Frames Used:** `FrameBrokerDirectoryReq`, `FrameBrokerDirectoryResp`
  - **Crypto:** X25519 + HKDF-SHA256 + AES-256-GCM (stated in status endpoint)
  - **Default fallback broker:** `fxtrust-tcp` / `FXTrust-TCP-Live` / Plan `Enterprise`

- **Strengths:**
  1. **L1318–1319:** Defensive copy of discovered broker list prevents shared-state mutation.
  2. **L1383–1384:** `getCachedBrokerDirectory` also returns defensive copies, preventing race conditions on the cache.
  3. **L1392–1404:** Graceful fallback to synthetic default broker when cache is empty ensures UI never breaks.
  4. **L1417:** Proper `X-Forwarded-Proto` handling for reverse proxy environments.
  5. **L1586:** `filepath.Base()` usage prevents path traversal in `save-file`.
  6. **L1693–1702:** The 100ms sleep before `os.Exit(0)` ensures HTTP response flush.
  7. **L1794–1818:** Redundant config field aliases ensure backward compatibility with multiple frontend versions.
  8. **L1836–1920:** Exhaustive broker field aliasing (`id`/`broker_id`, `name`/`broker_name`/`server`/`display_server_name`) ensures compatibility with all known frontend consumer schemas.
  9. **L1930–1931:** Request cloning prevents mutation of the original request during proxy.

- **Issues, Bugs & Risks:**
  1. **L1344–1348 (Dead code path):** When `initial == false`, `refreshBrokerDirectory` queries the directory but does nothing with the result — the query is wasted network I/O. If this is intentional (e.g., for side-effect-free polling), it should be documented; otherwise it's a logic bug.
  2. **L1543 (OTA channel GET fallthrough):** When `r.Method` is not POST, the function falls through to the generic response at L1562–1568 instead of returning a 405, unlike other POST-only endpoints (e.g., L1622–1624, L1688–1690). This is inconsistent and could allow unintended GET reads.
  3. **L1553–1555 (Double mutex locking):** `c.ota.channel` is set under `c.ota.mu`, but the outer `c.mu` lock at L1549 only protects `c.otaChannel`. If `c.ota` is nil-checked at L1552 but the `c.ota` object's internal mutex is separate, there's no guarantee of atomicity between the two lock regions.
  4. **L1579–1619 (Multi-path file write):** Writing the same content to 4 different paths (exe dir, Downloads) is risky. If the `fname` is controlled by an attacker (e.g., via crafted JSON), `filepath.Base()` mitigates traversal but could still write unexpected filenames. The use of `0644` permissions is world-readable, which may be undesirable for license files.
  5. **L1672:** `switchBrokerTarget` is called synchronously inside the HTTP handler. If this method blocks (e.g., on network I/O), it will block the HTTP response. The method's implementation is not shown here but the risk exists.
  6. **L1696–1701:** `os.Exit(0)` in a goroutine is inherently unsafe — any deferred functions in the main goroutine won't run. While the 100ms sleep helps, it's still a race with other goroutines.
  7. **L1713:** The condition `c.cfg.Kind != KindSuperAdmin && r.Method == http.MethodGet` means the broker directory and health endpoints are only available for non-SuperAdmin clients. This is correct but could confuse developers.
  8. **L1786:** `strings.Replace(c.localOrigin, "http://", "ws://", 1)` — If `c.localOrigin` already uses `https://`, this replacement won't produce `wss://`, breaking the WS URL. The code at L1408 has the same issue for `getFastOrderWSURL`.
  9. **L1824–1830:** The generated JavaScript uses `Object.assign({}, window.rtx5Electron, {...})` which creates a new object but doesn't preserve the original `rtx5Electron` properties beyond the spread. The comment says "quit" is added but other properties of the original `window.rtx5Electron` may be lost if the spread doesn't include them.
  10. **L1884–1889:** Redundant WS URL fields (`ws_url`, `trade_ws_url`, `trade_wss_url`) all point to `/ws/v2`. This is intentional for compatibility but adds payload size.
  11. **L1905:** `created_at: 1700000000` is a hardcoded Unix timestamp (Nov 2023). This is likely a placeholder and will become stale.
  12. **L1934–1936:** Origin header rewriting only handles `http://127.0.0.1:` and `http://localhost:` prefixes but not `https://` variants, which could fail behind TLS-terminated proxies.

- **Recommended Changes & Improvements:**
  1. **L1344–1348:** Document why `initial == false` queries but discards results, or remove the dead code path if it serves no purpose.
  2. **L1543:** Add a 405 Method Not Allowed for non-POST requests to `/api/tcp-client/ota-channel`, consistent with other POST-only endpoints.
  3. **L1579–1619:** Restrict file writes to a single directory (exe dir or Downloads), or add configurable paths. Use `0600` permissions for license files. Add filename allowlisting beyond just `filepath.Base()`.
  4. **L1672:** Consider making `switchBrokerTarget` async or ensuring it returns quickly to avoid blocking the HTTP handler.
  5. **L1786:** Add WSS support: `strings.Replace(c.localOrigin, "https://", "wss://", 1)` when the origin is HTTPS.
  6. **L1905:** Remove the hardcoded `created_at` timestamp or replace with actual broker creation time from the discovery response.
  7. **L1934–1936:** Add `https://127.0.0.1:` and `https://localhost:` patterns to the origin rewriting logic.
  8. **General:** Consider reducing the field redundancy in `serveBrokerDirectoryPayload` by using a canonical schema with a mapping table, rather than 25+ redundant aliases per broker entry. This would reduce maintenance burden and payload size.


---
<!-- chunk:m04-c008 in=7221 out=4418 verified=true -->

## `native/rtx5-mobile-bridge/desktop-clients/clientcore/client.go` (Lines 1951–2319 of 2319)

- **Purpose:** This is the final segment of `client.go` in the `clientcore` package, which implements the embedded HTTP reverse-proxy/routing layer for the RTX5 desktop client. It provides: (1) route classification logic that maps incoming HTTP request paths to specific backend services (gateway, manager, bridge, binary-candles, history, risk, news, logging, license, reports, ota), (2) embedded static file serving with SPA fallback, (3) dynamic HTML injection for TCP bridge toolbar scripts, (4) standalone browser window launching for isolated app profiles, and (5) a JSON response utility. This segment picks up mid-switch-statement in the `classifyRoute` function (a control-plane variant) and then continues into `classifyBrokerRoute`, which is the more complex broker-aware routing classifier.

- **Why We Use It:** RTX5 is a multi-service trading terminal where a single embedded HTTP server on the desktop client proxies requests to multiple microservices (gateway, manager, bridge, binary-candles, history, risk, news, logging, license, reports, ota). Without explicit classification, the proxy would not know which backend to forward requests to. The `classifyBrokerRoute` function is critical for correctly dispatching REST and WebSocket traffic in a multi-service architecture. The `serveEmbeddedSPA` and `serveIndexHTML` functions enable the embedded web UI to be served from an in-memory filesystem (dist FS), making the binary self-contained. The `launchStandaloneAppWindow` function enables opening isolated browser windows with dedicated Chrome profiles for multi-account trading workflows.

- **Line-by-Line & Comment Walkthrough:**

  - **L1951–1971:** The tail end of a `classifyRoute`-style function (likely the control-plane variant). Case `p == "/candle-api"` returns `"control-plane"` with root path. Cases for `/license/` prefix and exact `/license` also map to `"license"`. A large multi-pattern case (L1955–1967) matches `/api/`, `/uploads/`, `/ws/`, various health check endpoints (`/health`, `/readiness`, `/livez`, `/readyz`, `/healthz`, `/ready`, `/health/live`, `/health/ready`), and WebSocket upgrades (`isWS`), all routing to `"control-plane"`. The default returns empty strings and `false`, indicating no match.

  - **L1973–1989:** `rewriteManagerPrefixPath(sub string) string` — takes a sub-path and prepends `/api/v1/manager` for specific known paths: `/accounts`, `/accounts/*`, `/transactions/*`, `/auth/*`, `/access`, `/access/*`, `/broker/*`, `/payment-requests/*`, `/calculation-baseline/*`, `/orders`, `/orders/*`, `/positions/*`. Empty input returns `"/"`. Non-matching paths are returned unchanged. This normalizes manager-scoped paths that may arrive in various prefix forms.

  - **L1991–2007:** `classifyBrokerRoute(kind AppKind, r *http.Request) (service string, rewrittenPath string, matched bool)` — the main broker-aware route classifier. Extracts path and detects WebSocket via `Upgrade` header. Handles `/ext-api/` prefix by stripping it (L1996–1998). Routes `/api/manager/`, `/manager/`, and `/Manager/` prefixed paths to `"manager"` service, using `rewriteManagerPrefixPath` for canonicalization. This allows multiple URL prefix conventions to reach the same backend.

  - **L2009–2025:** Specific v2 admin route classification: `/api/v2/admin/instruments/bulk-configure` routes to `"gateway"` (comment explains it's served by gateway :8090). Admin login, instrument-catalogue, instruments, and engine/accounts routes go to `"manager"` (:8091). This ordering ensures the most specific match takes priority.

  - **L2027–2034:** `/api/v2/auth/register` goes to `"gateway"` for public demo signup. Admin/Manager app kinds route other `/api/v2/auth/*` to `"manager"`. Terminal apps fall through to later cases.

  - **L2036–2047:** Normalization of `GET /api/v2/orders/pending?account_login={login}` to `/api/v2/orders/pending/{login}`. This is a compatibility shim — the Manager UI sends query parameters but the gateway expects a path parameter. Extracts `account_login` or `login` query param, trims whitespace, validates no `/` in the value (path injection prevention), then rewrites the path.

  - **L2049–2077:** Main switch-case routing block. OTA routes → `"ota"`. Binary-candles routes (`/api/v2/binary-candles/*`, `/api/v2/candles/*`, `/api/v2/market-data/candles/*`, `/history/candles/*`, `/api/v1/candles`) → `"binary-candles"`. Bridge routes (`/ws/feed`, `/lp/health`, `/api/v1/market/*`, `/api/v1/central-lp/*`, `/api/v1/t4b/*`, `/api/v1/lps`, `/api/v1/fills`, `/api/v1/order`, `/api/v1/feed/*`, `/api/v1/gateway/*`) → `"bridge"`. This is a large set covering market data, liquidity provider management, and gateway-internal endpoints.

  - **L2079–2091:** Gateway routes: health checks, `/ws/v2`, `/ws/manager-trade`, general `/api/v2/*`, `/api/v1/journal`, `/api/v1/positions`, `/api/v1/admin/positions`, `/api/v1/brokers`, `/api/v1/broker/servers`, FIX protocol (`/fix-ws`).

  - **L2093–2095:** History service: `/ws/history`, `/history` and sub-paths → `"history"`.

  - **L2097–2103:** Risk service: `/api/v1/exposure`, `/api/v1/book`, `/api/v1/rules`, `/api/v1/alerts`, `/api/v1/dealing`, `/risk/*` → `"risk"`.

  - **L2105–2108:** News service: `/api/v1/news`, `/api/v1/calendar`, `/news/*` → `"news"`.

  - **L2110–2113:** Logging service: `/api/v1/audit`, `/api/v1/metrics/latency`, `/api/v1/metrics/volume`, `/api/v1/metrics/*`, `/logs/*` → `"logging"`.

  - **L2115–2116:** License service: `/license`, `/license/*` → `"license"`.

  - **L2118–2125:** Reports service: `/reports/health`, `/api/v1/statement/*`, `/api/v1/equity/*`, `/api/v1/daily/*`, `/api/v1/export/*`, `/api/v1/summary/broker`, `/api/v1/eod/recovery` → `"reports"`.

  - **L2127–2131:** Catch-all for `/api/*`, `/reports/*`, `/uploads/*`, `/workspace/*` → `"manager"`. This is a broad fallback ensuring most API paths reach the manager backend.

  - **L2134–2137:** If none of the above matched and the request is a WebSocket upgrade, it routes to `"manager"` (comment mentions 18 `/On*` Manager real-time event channels).

  - **L2139–2142:** MT5-style PascalCase detection: if path starts with `/` and second char is uppercase A-Z and contains no file extension, routes to `"manager"`. This catches MT5-style endpoints like `/Connect`, `/Account*`, `/Order*`, etc.

  - **L2144–2147:** Non-GET/HEAD requests without file extensions are always treated as backend RPCs → `"manager"`. This is a heuristic fallback for RPC-style POST/PUT/DELETE requests.

  - **L2149:** Final return of `"", "", false` — no match found.

  - **L2152–2178:** `serveEmbeddedBrokerLogo` — tries multiple candidate paths for broker logo images (`brand/terminal-icon.png`, `brand/rtx5-app-icon.png`, `titlebar-icon.png`, `rtx5-logo.png`, `admin-symbol.png`, `favicon.png`). Opens from active dist FS, reads content, sets `Content-Type: image/png` and `Cache-Control: public, max-age=300`. Falls back to 404 if no candidate found. Ignores read errors silently (`err != nil` → `continue`).

  - **L2180–2225:** `serveEmbeddedSPA` — cleans the path, serves root or brand icons as special cases. Opens file from active dist FS. If file not found and extension is not `.html`, returns 404 (missing static asset). Otherwise falls back to `serveIndexHTML` (SPA routing behavior). If file exists but is a directory, also falls back to index.html. Uses `http.ServeContent` for seekable files (supports range requests, conditional GET), falls back to `io.ReadAll` for non-seekable streams.

  - **L2227–2261:** `serveIndexHTML` — opens `index.html` from active dist FS. Error handling returns 500. **Dynamic HTML injection** (L2241–2256): injects either `<script src="/tcp-security-drawer.js"></script>` for `KindSuperAdmin` or `<script src="/rtx5-tcp-toolbar.js"></script>` for other kinds. Uses `bytes.LastIndex` on lowercased content to find `</body>` and inject before it. If `</body>` not found, appends to end. Sets `Cache-Control: no-store` to prevent caching of the dynamically modified HTML.

  - **L2263–2312:** `launchStandaloneAppWindow(urlStr, profileName, exeDir)` — launches an isolated browser window. Searches common Chrome and Edge installation paths on Windows. Creates a dedicated user data directory at `%LOCALAPPDATA%/RTX5-Desktop-Profiles/{profileName}` with `0700` permissions. Uses `--app=` mode (Chrome app mode, no browser chrome). Disables extensions, sync, first-run, background throttling, renderer backgrounding, and various Windows-specific features for stable trading terminal operation. Sets window size to 1480×920. Falls back to `rundll32 url.dll,FileProtocolHandler` if no browser found.

  - **L2314–2319:** `writeJSON(w, status, v)` — utility that sets `Content-Type: application/json; charset=utf-8`, writes status code, and encodes value as JSON. Ignores encoding errors with `_`.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **REST Endpoints classified:** `/candle-api`, `/license`, `/api/*`, `/uploads/*`, `/ws/*`, `/health`, `/readiness`, `/livez`, `/readyz`, `/healthz`, `/ready`, `/health/live`, `/health/ready`, `/ext-api/*`, `/api/manager/*`, `/manager/*`, `/Manager/*`, `/api/v2/admin/*`, `/api/v2/auth/*`, `/api/v2/orders/pending`, `/ota/*`, `/api/v2/binary-candles/*`, `/api/v2/candles/*`, `/api/v2/market-data/candles/*`, `/history/candles/*`, `/api/v1/candles`, `/ws/feed`, `/lp/health`, `/api/v1/market/*`, `/api/v1/central-lp/*`, `/api/v1/t4b/*`, `/api/v1/lps`, `/api/v1/fills`, `/api/v1/order`, `/api/v1/feed/*`, `/api/v1/gateway/*`, `/ws/v2`, `/ws/manager-trade`, `/api/v1/journal`, `/api/v1/positions`, `/api/v1/admin/positions`, `/api/v1/brokers`, `/api/v1/broker/servers`, `/fix-ws`, `/ws/history`, `/history`, `/api/v1/exposure`, `/api/v1/book`, `/api/v1/rules`, `/api/v1/alerts`, `/api/v1/dealing`, `/risk/*`, `/api/v1/news`, `/api/v1/calendar`, `/news/*`, `/api/v1/audit`, `/api/v1/metrics/*`, `/logs/*`, `/reports/*`, `/api/v1/statement/*`, `/api/v1/equity/*`, `/api/v1/daily/*`, `/api/v1/export/*`, `/api/v1/summary/broker`, `/api/v1/eod/recovery`, `/workspace/*`.
  - **Services:** `control-plane`, `license`, `manager`, `gateway`, `bridge`, `binary-candles`, `history`, `risk`, `news`, `logging`, `reports`, `ota`.
  - **WebSocket:** Upgrade header detection (`Upgrade: websocket`), channels for `/On*` Manager events.
  - **Response contracts:** JSON via `writeJSON`, HTML via `serveIndexHTML`/`serveEmbeddedSPA`, PNG images via `serveEmbeddedBrokerLogo`.
  - **Injected scripts:** `/tcp-security-drawer.js` (SuperAdmin), `/rtx5-tcp-toolbar.js` (other kinds).

- **Strengths:**
  - L1996–2007: Systematic handling of multiple URL prefix conventions (`/ext-api/`, `/api/manager/`, `/manager/`, `/Manager/`) provides robust URL normalization.
  - L2009–2025: Explicit ordering of specific admin routes before catch-all patterns prevents mis-routing.
  - L2036–2047: The `account_login` query parameter normalization with path injection validation (`!strings.Contains(login, "/")`) is a security-conscious design.
  - L2134–2147: Multi-tier fallback strategy (WebSocket → PascalCase detection → non-GET RPC heuristic) ensures no valid request is left unrouted.
  - L2152–2178: Multiple logo candidate paths provide resilience against different branding configurations.
  - L2194–2201: SPA fallback logic that returns 404 for known static asset extensions but falls back to index.html for unknown paths is correct SPA behavior.
  - L2219–2221: `io.ReadSeeker` check enables HTTP range requests and conditional GETs for better performance.
  - L2259: `Cache-Control: no-store` on dynamically-injected HTML prevents stale script references.
  - L2277: `0700` permissions on profile directories ensure user privacy.
  - L2284–2301: Comprehensive Chrome flags disable background throttling and various annoyances, essential for a trading terminal that must remain responsive.

- **Issues, Bugs & Risks:**
  - **L1993:** `r.Header.Get("Upgrade")` uses `strings.EqualFold` for case-insensitive comparison which is correct, but HTTP/2 uses pseudo-headers and the `Upgrade` header may not be set. The code assumes HTTP/1.1 upgrade semantics.
  - **L2044:** Path injection prevention only checks for `/` but not for `..`, `%2F`, or other traversal sequences. An `account_login` value like `..%2Fadmin` could potentially be exploited if the login value passes the `/` check but contains URL-encoded traversal.
  - **L2135–2137:** WebSocket upgrade detection via `Upgrade` header is HTTP/1.1 specific. In HTTP/2 or HTTP/3, WebSocket connections use different negotiation (`:protocol` or `CONNECT` method). This would fail on HTTP/2 connections.
  - **L2140:** PascalCase detection (`p[1] >= 'A' && p[1] <= 'Z'`) is fragile — it assumes all uppercase-first-second-char paths are manager routes. A legitimate path like `/About` could be misrouted.
  - **L2167:** `io.ReadAll(f)` reads the entire file into memory. For large logo files, this could be a memory concern, though practically logo files are small.
  - **L2168:** The `f.Close()` error is discarded with `_ = f.Close()`, which is acceptable for read-only operations but could mask resource leaks on some platforms.
  - **L2223:** `io.ReadAll(f)` in `serveEmbeddedSPA` reads the entire file into memory for non-seekable streams. If a large file is served, this could cause memory pressure.
  - **L2248:** `bytes.LastIndex(bytes.ToLower(raw), ...)` creates a full copy of `raw` lowercased, which doubles memory usage for large HTML files. This is inefficient.
  - **L2249:** The `patched` buffer capacity is `len(raw)+len(injectTag)+2` but the `+2` is arbitrary — it should be `len(raw)+len(injectTag)` plus any additional overhead, or better yet use `bytes.Buffer`.
  - **L2263–2312:** `launchStandaloneAppWindow` is Windows-only (hardcoded Windows paths, `ProgramFiles`, `ProgramFiles(x86)`, `LOCALAPPDATA`, `rundll32`). This will fail silently on macOS/Linux with no meaningful error.
  - **L2310:** The fallback `rundll32` call result is completely ignored (`_ = ...Start()`), and the function returns `nil`, giving the caller no way to distinguish between "browser launched" and "launch failed."
  - **L2314–2318:** `writeJSON` ignores JSON encoding errors with `_`. If encoding fails mid-stream, the client receives a partial/truncated JSON response with no error indication.
  - **L2243–2246:** The script injection is a form of HTML injection. If `c.cfg.Kind` is user-controlled, this could be an injection vector. However, `AppKind` is likely an internal enum, making this low-risk.

- **Recommended Changes & Improvements:**
  - L2044: Add validation against `..`, `%2F`, and other path traversal sequences in `account_login`/`login` parameter, not just `/`.
  - L2135: Add HTTP/2 WebSocket support detection (e.g., checking `:protocol` pseudo-header or `CONNECT` method) for forward compatibility.
  - L2248: Use `bytes.Index` on a pre-lowercased buffer or use `strings.LastIndex` on a lowercased string copy to avoid the double allocation, or better yet, use a cached/normalized version of the HTML.
  - L2263–2312: Add cross-platform support detection (e.g., check `runtime.GOOS` and use appropriate browser-launching strategies for each OS). Return an error or status from the function instead of `nil` to indicate failure.
  - L2314–2318: Consider logging or propagating JSON encoding errors rather than silently discarding them, especially for error response codes where the status itself conveys important information.
  - Add unit tests for edge cases in `classifyBrokerRoute`: empty paths, paths with special characters, Unicode paths, very long paths, and paths matching multiple cases simultaneously.
  - Consider extracting the route classification tables (the long switch-case) into a data-driven configuration (e.g., a sorted list of prefix-match rules) to make them more maintainable and testable without code changes.


---
<!-- chunk:m04-c009 in=8605 out=5828 verified=true -->

## `native/rtx5-mobile-bridge/desktop-clients/clientcore/ota_client.go` (Lines 1–532 of 532)

---

- **Purpose:** This file implements the Over-The-Air (OTA) update engine for the RTX5 Desktop Client (and by exclusion, mobile clients). It manages: (1) checking a remote OTA manifest for newer UI bundles or executable binaries, (2) cryptographically verifying signed artifacts (Ed25519), (3) hot-swapping UI bundles at runtime without restarting the process, (4) atomically swapping the running Windows .exe on disk, and (5) restarting into the updated executable. It provides a status snapshot for UI display and runs a background polling loop every 45 seconds. This file is a core part of the RTX5 supply-chain security model, ensuring all updates are cryptographically verified against a pinned master public key.

---

- **Why We Use It:** In a trading terminal environment, rapid patching of both UI and binary is essential for security and feature delivery. OTA eliminates manual update procedures. The cryptographic verification (Ed25519 signature via `VerifyOTAManifest` and SHA-256 hash checks on every downloaded file) prevents supply-chain attacks. The hot-swap UI pattern allows zero-downtime UI updates during trading hours, while the atomic exe swap on Windows uses a rename-based strategy that leverages Windows' ability to keep a running executable's handle alive after renaming. The engine is intentionally disabled for mobile (`KindMobile`) since mobile platforms use app store distribution.

---

- **Line-by-Line & Comment Walkthrough:**

  - **L1:** Package declaration `clientcore` — this file lives in the core client logic package, colocated with other DesktopClient methods.

  - **L3–22:** Import block. Standard library imports include `archive/zip` for zip extraction, `bytes` for in-memory zip reading, `encoding/json` for manifest parsing, `errors`/`fmt` for error construction, `io`/`io/fs` for filesystem abstractions, `log` for logging, `net/http` for HTTP methods, `os`/`os/exec` for process management, `path/filepath` for cross-platform paths, `runtime` for OS detection, `strings`/`sync`/`time` for utilities. The custom import `rtx5tcp "rtx5-tcp-protocol"` provides shared OTA types (`OTAAppArtifact`, `OTAManifest`, `OTASchemaV1`) and verification functions (`ComputeFSTreeSHA256`, `VerifyOTAManifest`, `VerifyOTAFileBytes`, `IsSafeOTAFilename`, `ComputeFileSHA256`).

  - **L24–30:** `otaCachedMeta` struct — stores metadata about a previously applied OTA UI hot-swap. Fields: `ReleaseID`, `PublishedAt`, `ActiveDir` (the staged directory for the cached UI), `AppliedByExeSHA256` (the SHA of the .exe that applied this OTA, used for cache invalidation if the exe is replaced), and `Artifact` (the full `OTAAppArtifact` from the manifest). JSON tags use snake_case.

  - **L32–47:** `OTAStatusSnapshot` struct — exposed via `/api/tcp-client/status` for UI status bars. Contains operational state: `Enabled` (OTA is active), `Channel`, `AppKey`, `ReleaseID`, `Version`, `UpToDate`, `UISource` ("embedded" or "ota-hot-cache"), `ActiveUITreeSHA`, `ActiveExeSHA`, `UIReloadReady`, `ExeRestartReady`, `LastCheckedUnix`, `LastError` (omitempty). This is a read-only projection of engine state.

  - **L49–73:** `clientOTAEngine` struct — the core OTA engine state. Protected by `mu` (`sync.RWMutex`) for concurrent access. Fields: `channel`, `appKey`, `exePath`, `exeDir`, `cacheBaseDir`, `masterPubHex` (pinned Ed25519 public key), `embeddedFS`/`embeddedUITreeSHA` (the factory-shipped UI), `bootExeSHA`, then mutable state: `activeFS`/`activeUITreeSHA`/`activeExeSHA`/`uiSource`/`releaseID`/`version`/`upToDate`/`uiReloadReady`/`exeRestartReady`/`lastCheckedUnix`/`lastError`. `checkMu` is a separate mutex to serialize OTA check operations and prevent concurrent manifest fetches.

  - **L75–84:** `normalizeOTAChannel` — normalizes channel strings to one of "alpha", "beta", or "production". Uses `strings.ToLower` + `strings.TrimSpace` for robust input handling. Default falls through to "production".

  - **L86–99:** `appKindToOTAKey` — maps `AppKind` enum values to OTA key strings. Notable: `KindTerminal` and `KindMobile` both map to "terminal", meaning terminal and mobile share the same OTA artifact key. `KindSuperAdmin` → "superadmin", `KindAdmin` → "admin", `KindManager` → "manager". Default uses the raw `AppKind` string value.

  - **L101–189:** `initOTAEngine` — initializes the OTA engine at client startup. Takes `exePath` and `masterPubHex` as parameters.
    - **L103–105:** Removes stale `.old` binary from previous Windows atomic self-update.
    - **L107:** Computes SHA-256 of the embedded distribution tree using `c.distRoot`.
    - **L108–116:** Computes the executable's SHA-256. First tries `c.guard.ExeSHA256()` (if guard DLL is present), then falls back to computing it directly from the file.
    - **L118–133:** Determines cache base directory. Uses `c.dataDir` if set, otherwise falls back to `exeDir`. Creates `ota-ui-cache/<appKey>` subdirectory. On `MkdirAll` failure, tries `%LOCALAPPDATA%\RTX5-TCP-OTA\<appKey>` (Windows-specific), then falls back to `os.TempDir()`.
    - **L135–137:** Reads and normalizes the OTA channel under read lock.
    - **L139–155:** Constructs the `clientOTAEngine` with initial state: `uiSource="embedded"`, `version="2.0-tcp"`, `upToDate=true`.
    - **L157–186:** Attempts to mount a previously cached hot-swapped UI. Reads `.ota-meta.json` from cache. If the `AppliedByExeSHA256` matches the current exe SHA (prevents stale cache from a different binary), verifies the tree SHA matches the artifact's `UITreeSHA256`, and verifies the UI signature against the master public key via `verifySingleUISig`. If all checks pass, sets `activeFS` to the cached directory, `uiSource="ota-hot-cache"`, and populates `releaseID`/`version`.

  - **L191–201:** `verifySingleUISig` — validates a single artifact's UI signature. Checks for nil/empty fields. **Critical observation:** L197 checks `len(a.UISigHex) != 128` (which implies a 64-byte signature in hex = 128 hex chars) and `len(masterPubHex) != 64` (32-byte key in hex). However, this function only validates hex *length*, not actual cryptographic signature verification. The comment on L195-196 explains this is a "temporary manifest check" or direct re-check via `VerifyOTAManifest` when the live manifest arrives. This is a **weakness** — the boot-time cache mount does not perform real Ed25519 verification.

  - **L203–214:** `getActiveDistFS` — returns the currently active filesystem for UI resources. Returns `c.ota.activeFS` if OTA is initialized, otherwise falls back to `c.distRoot`. Uses read lock for thread safety, with nil-check fallback.

  - **L216–243:** `getOTAStatusSnapshot` — constructs a read-only snapshot of the OTA engine state for API consumption. First checks `c.ota == nil` (returns disabled snapshot). Then acquires read lock on `c.ota.mu` and constructs the snapshot. Uses `shortHash()` to truncate SHA values for display. Note L217-219 reads `c.otaChannel` under `c.mu.RLock()` (the DesktopClient's lock), then L223-224 acquires `c.ota.mu.RLock()` — two separate lock acquisitions.

  - **L245–250:** `shortHash` — utility to truncate a hash string to 12 characters for display purposes. Returns the full string if shorter than 12 chars.

  - **L252–261:** `runBackgroundOTALoop` — background goroutine that polls for OTA updates. Exits immediately if `KindMobile` (mobile uses app stores), if OTA is nil, or if no master public key is pinned. Waits 3 seconds before first check (allows startup to complete), then loops every 45 seconds calling `checkAndApplyOTA()`. The return value of `checkAndApplyOTA()` is intentionally ignored (`_ =`) — errors are captured in `lastError` within the engine state.

  - **L263–408:** `checkAndApplyOTA` — the core OTA check-and-apply method.
    - **L264–266:** Guard clause: returns error if OTA is disabled.
    - **L267–268:** Acquires `checkMu` to serialize concurrent OTA checks. This prevents duplicate downloads/checks.
    - **L270–276:** Reads and normalizes channel under `c.mu.RLock()`, then updates `c.ota.channel` under `c.ota.mu.Lock()`.
    - **L278–281:** Gets or dials the TCP session for RPC communication.
    - **L283–293:** Fetches the OTA manifest via `RoundTripRPC` at path `/ota/manifest?channel=<channel>` with 15-second timeout. If fetch fails or returns non-200, updates `lastCheckedUnix` and `lastError`, returns error.
    - **L295–306:** Parses the manifest JSON. Calls `VerifyOTAManifest` with the pinned `masterPubHex`. If verification fails, logs `[OTA-SECURITY]` warning and returns error. This is the critical Ed25519 signature verification step.
    - **L308–316:** Looks up the artifact for this client's `appKey`. If absent, updates `releaseID` and clears `lastError` (non-error case — the manifest simply doesn't include an update for this app kind).
    - **L318–322:** Reads current UI/exe SHAs under read lock.
    - **L324–370:** **UI Hot-Swap Block.** If `art.UITreeSHA256` differs from current `curUISHA`:
      - **L326–334:** If the manifest's UI tree SHA matches the embedded UI (factory-shipped), switches back to embedded, removes cached meta, logs the switch.
      - **L335–369:** Otherwise, if a `UIZipFile` is available and filename-safe, downloads the zip via `RoundTripRPC` at `/ota/files/<UIZipFile>` with 90-second timeout. Verifies the zip bytes via `VerifyOTAFileBytes` (SHA-256 + size check). Creates a staging directory with sanitized release ID and timestamp. Unpacks the zip via `unpackVerifiedUIZip`. Verifies the unpacked tree SHA matches `art.UITreeSHA256`. Writes metadata to `.ota-meta.json`. Updates engine state. On failure, removes the staging directory.
    - **L372–395:** **Windows .exe Self-Update Block.** Only on Windows, non-headless, non-mobile. Checks `ExeSHA256` differs from current. Verifies guard DLL compatibility (`art.GuardDLLSHA256` matches local `c.guard.DLLSHA256()`). Downloads the new exe, verifies its SHA-256, calls `atomicSwapRunningWindowsExe`. Sets `exeRestartReady=true`.
    - **L397–407:** Final state update: sets `lastCheckedUnix`, `releaseID`, `version` (if available), computes `upToDate` (both UI tree and exe SHA match), clears `lastError`.

  - **L410–466:** `unpackVerifiedUIZip` — safely extracts a zip file to a destination directory.
    - **L411–413:** Creates a zip reader from in-memory bytes.
    - **L415–417:** Safety cap: rejects zips with more than 4096 files (prevents zip bomb with excessive file count).
    - **L418–420:** Creates destination directory.
    - **L421:** Computes clean destination path with trailing separator for traversal checks.
    - **L423–424:** Sets 128MB total extraction cap.
    - **L426–464:** Iterates over zip entries:
      - **L427–430:** Trims leading `/`, skips entries with `..` in the path (path traversal defense).
      - **L432–435:** Additional path traversal check: verifies the clean target path has the clean destination as a prefix.
      - **L436–440:** Handles directory entries.
      - **L442–444:** Creates parent directories for files.
      - **L445–458:** Opens zip entry, creates output file, copies with `io.LimitReader` capped at remaining budget (`maxTotalBytes - totalExtracted + 1`).
      - **L460–463:** Checks total extracted bytes against 128MB cap.

  - **L468–495:** `atomicSwapRunningWindowsExe` — atomically replaces the running Windows executable.
    - **L469–472:** Removes existing `.new` and `.old` files.
    - **L474–481:** Writes new bytes to `.new`, verifies SHA-256 of written file matches expected. Cleans up on mismatch.
    - **L483–493:** Windows rename trick: renames current exe to `.old` (Windows allows renaming running exes), renames `.new` to the exe path. If the second rename fails, rolls back by renaming `.old` back. This is a well-known Windows atomic update pattern.

  - **L497–508:** `sanitizeToken` — strips all characters except alphanumeric, hyphen, and underscore. Returns "ota" if the result is empty. Used for sanitizing release IDs in directory names.

  - **L510–530:** `restartIntoUpdatedExe` — restarts the client with the updated executable.
    - **L511–512:** Guard: returns error if exe path is unavailable.
    - **L514–518:** Starts a new process with the same exe path and arguments, sets working directory.
    - **L519–528:** Spawns a goroutine that waits 150ms, then kills the UI process (if any) and calls `os.Exit(0)` to terminate the current process. The 150ms delay gives the new process time to start before killing the old one.

  - **L532:** Empty line (end of file).

---

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **`/ota/manifest?channel=<channel>`** — GET via `RoundTripRPC`, 15s timeout. Returns JSON `OTAManifest` with `ReleaseID`, `PublishedAt`, `Apps` map. Must be Ed25519-signed.
  - **`/ota/files/<filename>`** — GET via `RoundTripRPC`, 90s timeout (UI zip) or 120s timeout (exe). Returns raw bytes.
  - **Response contract:** `OTAManifest` containing `Schema` (v1), `ReleaseID`, `PublishedAt`, `Apps` (map of `appKey` → `OTAAppArtifact`).
  - **`OTAAppArtifact` fields used:** `UITreeSHA256`, `UISHA256`, `UISigHex`, `UIZipFile`, `UISize`, `ExeSHA256`, `ExeFile`, `ExeSize`, `Version`, `ExeSHA256`, `GuardDLLSHA256`.
  - **Protocol:** Binary TCP via `RoundTripRPC` abstraction (not raw HTTP).
  - **Timeouts:** Manifest: 15s, UI zip: 90s, EXE: 120s. No explicit retry logic — relies on 45s polling loop.

---

- **Strengths:**
  1. **L299:** Ed25519 manifest verification via `VerifyOTAManifest` is a strong supply-chain defense — rejects any unsigned or tampered manifest.
  2. **L338:** SHA-256 + size verification on downloaded files (`VerifyOTAFileBytes`) provides defense-in-depth beyond just the manifest signature.
  3. **L415–417:** 4096 file count cap on zip extraction prevents zip bomb attacks.
  4. **L424:** 128MB total extraction cap prevents excessive disk consumption.
  5. **L427–434:** Dual path traversal checks (string `..` check + prefix check) provide robust zip-slip protection.
  6. **L468–495:** Atomic Windows exe swap with rollback on failure is a proven pattern for hot binary updates.
  7. **L267–268:** `checkMu` serialization prevents concurrent OTA check races.
  8. **L497–508:** `sanitizeToken` prevents directory traversal via release ID injection.
  9. **L101–105:** Cleanup of `.old` binary at startup prevents stale state accumulation.
  10. **L253:** Correctly disables OTA for mobile clients.

---

- **Issues, Bugs & Risks:**

  1. **L191–201 (CRITICAL SECURITY):** `verifySingleUISig` only checks hex *length*, not the actual Ed25519 cryptographic signature. An attacker who can write to the cache directory could forge a `.ota-meta.json` with any `UISigHex` of length 128. The function returns `nil` for any input where `len(UISigHex)==128 && len(masterPubHex)==64`, regardless of whether the signature is mathematically valid. This means a boot-time cache mount could load a tampered UI bundle. The comment acknowledges this is a "temporary" check but it's used in production.

  2. **L256:** `time.Sleep(3 * time.Second)` is a fixed delay before the first OTA check. If the client starts and the network is unavailable, this blocks the goroutine for 3 seconds unnecessarily. However, since it runs in a goroutine, the impact is minimal.

  3. **L283:** The channel parameter is injected directly into the URL query string via string concatenation (`"/ota/manifest?channel="+ch`). While `ch` is normalized through `normalizeOTAChannel` which only returns "alpha", "beta", or "production", this is still a string concatenation pattern that could become vulnerable if the normalization is changed.

  4. **L325:** `art.UITreeSHA256 != ""` — if the manifest returns an empty `UITreeSHA256`, the UI hot-swap is silently skipped. This is by design but could mask a server-side misconfiguration.

  5. **L335:** `rtx5tcp.IsSafeOTAFilename(art.UIZipFile)` — good, but the safety of this function is not visible in this slice. It's critical for preventing path traversal in the download URL.

  6. **L339:** `fmt.Sprintf("rel-%s-%d", sanitizeToken(manifest.ReleaseID), time.Now().UnixMilli())` — uses `UnixMilli` for uniqueness. In high-frequency scenarios (unlikely for OTA), two checks within the same millisecond could produce identical directory names. The `checkMu` serialization mitigates this.

  7. **L362/365:** On failure to unpack or verify the UI tree SHA, the staging directory is removed but no error is logged. Silent failures make debugging difficult.

  8. **L373:** The condition `c.cfg.Kind != KindMobile` is redundant with the check in `runBackgroundOTALoop` (L253), but provides defense-in-depth if `checkAndApplyOTA` is called from elsewhere.

  9. **L379:** `art.GuardDLLSHA256 == ""` — if the manifest doesn't include a guard DLL SHA, the condition `art.GuardDLLSHA256 == "" || localDLLSHA == ""` means the exe update is skipped. This is conservative but could block legitimate updates if the server omits this field.

  10. **L449:** File permissions `0644` for extracted UI files. On Windows, this is largely ignored, but on Unix-like systems, this could be a concern if UI files contain executable content.

  11. **L454:** `io.LimitReader(rc, maxTotalBytes-totalExtracted+1)` — the `+1` allows detection of overflow (one byte over the limit triggers the error at L461). This is correct but subtle.

  12. **L510–530:** `restartIntoUpdatedExe` uses `os.Exit(0)` in a goroutine after 150ms. This is abrupt — any in-flight network requests, file writes, or cleanup handlers are not executed. There's no graceful shutdown sequence. Also, `os.Exit(0)` skips all `defer` statements in the calling goroutine.

  13. **L519–528:** The 150ms delay before killing the old process is arbitrary. If the new process takes longer to start (e.g., cold start, heavy initialization), the user may experience a brief period with no running client.

  14. **L216–243:** `getOTAStatusSnapshot` acquires `c.mu.RLock()` on L217 and `c.ota.mu.RLock()` on L224. Between these two acquisitions (L220-222), `c.ota` could be set to nil by another goroutine, but the nil check on L220 happens before the second lock is acquired. However, `c.ota` is checked on L220 and then used on L223-224 without re-checking — there's a theoretical TOCTOU issue if `c.ota` could be reassigned between L220 and L223.

  15. **L252–261:** `runBackgroundOTALoop` has no mechanism to stop the loop. Once started, it runs forever (or until process exit). There's no `context.Context` or done channel for graceful shutdown.

---

- **Recommended Changes & Improvements:**

  1. **CRITICAL — Fix `verifySingleUISig` (L191–201):** Replace the length-only check with actual Ed25519 signature verification. Either call the real `VerifyOTAManifest` with a reconstructed manifest, or extract and reuse the signature verification logic from `rtx5tcp.VerifyOTAManifest`. This is a security-critical gap.

  2. **Add logging for silent failures (L362, L365):** Add `log.Printf` calls when UI unpacking fails or tree SHA mismatch occurs, to aid debugging.

  3. **Add context-based shutdown for `runBackgroundOTALoop` (L252–261):** Accept a `context.Context` parameter and use `select` with `ctx.Done()` and a timer channel to allow graceful termination.

  4. **Improve `restartIntoUpdatedExe` (L510–530):** Instead of `os.Exit(0)`, consider implementing a graceful shutdown sequence (close network connections, flush logs, etc.) before exiting. Also make the 150ms delay configurable or use a readiness signal from the new process.

  5. **Use URL encoding for query parameters (L283):** While the channel is normalized, using `url.QueryEscape` or constructing the query string with `net/url` would be more defensive.

  6. **Add retry with exponential backoff for transient failures:** The current implementation relies solely on the 45s polling loop for retry. Adding explicit retry logic with backoff for transient network errors would improve resilience.

  7. **Address the TOCTOU issue in `getOTAStatusSnapshot` (L216–243):** Either hold `c.mu.RLock()` for the entire function scope or add a re-check of `c.ota != nil` after acquiring `c.ota.mu.RLock()`.

  8. **Consider adding a maximum staging directory count and cleanup:** The staging directory naming uses timestamps but old staging directories are never cleaned up. Add a cleanup routine for stale staging directories in the cache base.

  9. **Add metrics/telemetry:** Emit metrics for OTA check success/failure rates, download sizes, and hot-swap events to enable operational monitoring.


---
<!-- chunk:m04-c010 in=8123 out=4907 verified=true -->

## `native/rtx5-mobile-bridge/desktop-clients/clientcore/security_drawer.js` (Lines 1–266 of 266)

- **Purpose:** This is a self-executing IIFE (Immediately Invoked Function Expression) that creates a floating action button (FAB) and a slide-out drawer UI overlay for monitoring and controlling the RTX5 6-Layer Anti-Cloning and Binary TCP Hub. It provides real-time telemetry dashboards for LP Feed status, OTA release pipeline management (Alpha → Beta → Production), security alerts, broker tunnel status, and broker license issuance. It is designed as a developer/admin overlay injected into the client-side application.

- **Why We Use It:** This serves as an embedded operational cockpit for the RTX5 security subsystem. It allows operators to monitor the live TCP bridge connections (Magic byte `RTX\x05`, X25519+AES-256-GCM encryption, 32B Nonce, HWID+DPAPI device binding, DLL attestation), manage broker licenses, respond to anti-clone/tamper alerts, and promote OTA releases through the staging pipeline — all from a single injected UI widget. It is intended for desktop client environments, not the mobile app itself.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–3:** The IIFE opens with `(function () {`. A global guard `window.__RTX5_TCP_SECURITY_DRAWER__` is checked and set to `true` to prevent double-mounting of the security drawer widget. This is a standard singleton pattern for injected UI components.

  - **L5–8:** Module-scoped state variables are declared: `open` (drawer visibility boolean), `state` (cached overview data), `localChannel` (defaults to `'production'`), and `localOtaSnap` (cached OTA snapshot). These persist across refresh cycles within the widget's lifetime.

  - **L10–33:** A `<style>` element is created and appended to `document.head`. The CSS defines:
    - `#rtx5-sec-fab`: A fixed-position floating action button at bottom-right (z-index `2147483640`, very high to stay on top). Uses dark gradient background (`#0f172a` to `#1e293b`) with a cyan border (`#38bdf8`).
    - `#rtx5-sec-fab.has-alert`: Red pulsing animation variant when security alerts are active.
    - `@keyframes rtx5pulse`: Pulsing red box-shadow animation (1.6s infinite).
    - `#rtx5-sec-drawer`: Fixed right-side drawer (560px wide, max 96vw), dark theme (`#0b1120` background), initially hidden via `translateX(102%)`, with CSS transition for slide-in.
    - `.rtx5-shdr`, `.rtx5-sbody`, `.rtx5-scard`: Layout classes for drawer header, scrollable body, and content cards.
    - `.rtx5-sbadge`, `.rtx5-sbtn`, `.rtx5-smono`, `.rtx5-sinp`: Badge, button, monospace text, and input styling classes with dark theme colors.
    - Line 33: `document.head.appendChild(style)` injects the stylesheet.

  - **L35–42:** The floating action button (`fab`) is created as a `<div>` with id `rtx5-sec-fab`. Its innerHTML contains a title span and a status pill (`rtx5-sec-pill` with class `rtx5-sbadge ok` showing "LIVE"). The `onclick` handler toggles the `open` boolean, toggles the drawer's `.open` CSS class, and calls `refresh()` when opening. **Issue:** Line 37 has mismatched HTML — the opening `<span>` tag is missing (only `</span>` closing tags appear), suggesting the source was corrupted or truncated in extraction. The `fab.onclick` handler at L39–42 correctly toggles visibility and triggers data refresh.

  - **L44–53:** The drawer container is created as a `<div>` with id `rtx5-sec-drawer`. Its innerHTML is assembled from an array join:
    - L47–49: Header with title "6-Layer Anti-Cloning & Binary TCP Hub (:9100)", subtitle describing the security stack (Magic: `RTX\x05`, X25519+AES-256-GCM, 32B Nonce, HWID+DPAPI, DLL Attestation).
    - L50: A close button with id `rtx5-sec-close`.
    - L52: Content area with id `rtx5-sec-content`, initially showing "Loading live telemetry...".

  - **L55–65:** The `mount()` function appends both `fab` and `drawer` to `document.body`. It uses `setTimeout(mount, 100)` as a retry if `document.body` isn't available yet. The close button onclick sets `open=false` and removes the `.open` class. Finally, `refresh()` is called initially and `setInterval(refresh, 4000)` polls every 4 seconds.

  - **L67–71:** The `esc()` function is a simple HTML entity encoder for XSS prevention. It replaces `&`, `<`, `>`, `"`, and `'` with their HTML entity equivalents. This is used extensively in the `render()` function when interpolating server-provided data into innerHTML.

  - **L73–80:** `apiPost(path, body)` is an async helper that POSTs JSON to a given path with `Content-Type: application/json`. It returns parsed JSON, falling back to an empty object `{}` on parse failure.

  - **L82–129:** `window.__rtx5SecAction(act, brokerId)` is the global action dispatcher. It handles multiple action types:
    - **L83–86:** `lp-connect` / `lp-disconnect`: POST to `/api/tcp-security/lp-feed/control` with `{action: 'connect'|'disconnect'}`.
    - **L87–89:** `reset-hwid`: Requires `confirm()` dialog, POSTs to `/api/tcp-security/brokers/action` with `{broker_id, action: 'reset_hwid'}`.
    - **L90–93:** `kill` / `activate`: POST to `/api/tcp-security/brokers/action` with `{broker_id, action: 'suspend'|'activate'}`.
    - **L94–97:** `update-ip`: Uses `prompt()` for input, POSTs to `/api/tcp-security/brokers/action` with `{broker_id, action: 'update_ip', allowed_server_ip}`.
    - **L98–99:** `clear-alerts`: POST to `/api/tcp-security/alerts/clear` with `{}`.
    - **L100–108:** `ota-promote-beta` / `ota-promote-prod`: POST to `/api/tcp-security/ota/promote` with channel transitions. `ota-local-channel` (L104–108): POSTs to `/api/tcp-client/ota-channel` and updates `localChannel` and `localOtaSnap` from response.
    - **L109–127:** `issue`: Reads broker ID, name, IP, and TCP port from DOM inputs (`rtx5-iss-id`, `rtx5-iss-name`, `rtx5-iss-ip`, `rtx5-iss-tcp`). Validates required fields. POSTs to `/api/tcp-security/brokers/issue` with full broker details including `plan: 'ENT_TCP'`, `max_accounts: 50000`, `max_symbols: 2500`, `max_managers: 100`. On success with `res.certificate`, creates a Blob and triggers download as `{bid}-broker.lic`.
    - **L128:** After every action, `refresh()` is called to update the UI.

  - **L131–160:** `refresh()` function fetches two endpoints concurrently:
    - **L133–140:** Fire-and-forget fetch to `/api/tcp-client/status` (`.catch(function(){})` silently ignores errors). If response is ok, extracts `cs.ota` into `localOtaSnap` and `localChannel`.
    - **L142–152:** Awaited fetch to `/api/tcp-security/overview`. If not ok, sets pill to "OFFLINE" with error styling. On success, stores response in `state` and calls `render()`.
    - **L153–159:** Catch block also sets pill to "OFFLINE".

  - **L162–169:** `fmtOtaChan(info)` formats OTA channel info objects. Handles null, string, and object types. Extracts `version` and `release_id`/`id` fields, combining them with a `·` separator.

  - **L171–261:** `render()` function builds the entire drawer content:
    - **L173:** Filters alerts to only `CRITICAL` or `HIGH` severity.
    - **L174:** Counts online brokers.
    - **L175–180:** Updates FAB alert state and pill badge (error vs. ok, alert count vs. online count).
    - **L181:** Early return if drawer is closed — only updates the pill, doesn't render content.
    - **L183–190:** LP Feed card: Shows IC Markets UK cServer (FIX 4.4 / account 6157214), bridge connection status, quotes relayed count, streaming symbols, last symbol. Connect/disconnect buttons.
    - **L192–216:** OTA Pipeline card: 3-column grid showing Alpha, Beta, Production channels with version/release info. Promote buttons (Alpha→Beta, Beta→Production). Local client channel selector with active channel highlighted.
    - **L218–228:** Anti-Clone Alerts card: Shows up to 6 alerts with code, broker_id, attempted IP, message, and attempted HWID (truncated to 32 chars). Clear button.
    - **L230–249:** Broker Tunnels card: Lists all brokers with online status, lease expiry countdown (calculated from `lease_expires_unix` minus current time), allowed IP, observed IP, nonce RTT, locked HWID, DPAPI status, DLL integrity, public TCP endpoint. Action buttons: Reset HWID, Update IP, Kill/Suspend (if active) or Reactivate (if not).
    - **L252–258:** License Issuance card: 2x2 grid of inputs for Broker ID, Name, Server IP, Public TCP. "Sign & Download broker.lic" button.
    - **L260–261:** Content is injected via `innerHTML` on `rtx5-sec-content`.

  - **L264–266:** `mount()` is called to initialize the widget. The IIFE closes.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - `POST /api/tcp-security/lp-feed/control` — Body: `{action: 'connect'|'disconnect'}`
  - `POST /api/tcp-security/brokers/action` — Body: `{broker_id, action: 'reset_hwid'|'suspend'|'activate'|'update_ip', allowed_server_ip?}`
  - `POST /api/tcp-security/alerts/clear` — Body: `{}`
  - `POST /api/tcp-security/ota/promote` — Body: `{from_channel, to_channel}`
  - `POST /api/tcp-client/ota-channel` — Body: `{channel}`; Response: `{channel, ota}`
  - `POST /api/tcp-security/brokers/issue` — Body: `{broker_id, broker_name, plan, allowed_server_ip, broker_public_tcp, max_accounts, max_symbols, max_managers}`; Response: `{certificate}`
  - `GET /api/tcp-client/status` — Response: `{ota: {channel, ...}}`
  - `GET /api/tcp-security/overview` — Response: `{alerts: [{severity, code, broker_id, attempted_ip, message, attempted_hwid}], brokers: [{broker_name, broker_id, online, status, lease_expires_unix, allowed_server_ip, last_observed_ip, last_nonce_rtt_ms, locked_hwid, dpapi_status, binary_integrity, broker_public_tcp, hardware_summary}], lp_feed: {bridge_connected, quotes_relayed, streaming_symbols, last_symbol}, ota_channels: {alpha, beta, production}}`
  - Binary TCP Hub on port `:9100` referenced in UI text
  - IC Markets cServer FIX 4.4 account `6157214`
  - No explicit timeouts or retry logic configured for fetch calls.

- **Strengths:**
  - L2: Singleton guard prevents double initialization.
  - L67–71: `esc()` function provides XSS protection for all server data interpolated into innerHTML.
  - L73–80: Clean async/await pattern with error fallback.
  - L131–160: `refresh()` gracefully handles offline states and updates UI pill indicators.
  - L88: Confirmation dialog for destructive `reset-hwid` action.
  - L173–179: Alerts are pre-filtered to CRITICAL/HIGH only, reducing noise.
  - L232: Lease expiry is dynamically calculated as remaining seconds.

- **Issues, Bugs & Risks:**
  - **L37:** Mismatched/broken HTML in `fab.innerHTML` — missing opening `<span>` tag before the title text. This will cause rendering issues in the FAB.
  - **L64:** `setInterval(refresh, 4000)` is never cleared. If the drawer is destroyed or the page navigates, this interval will leak and continue polling indefinitely.
  - **L133–140:** The fire-and-forget fetch to `/api/tcp-client/status` runs inside `refresh()` which itself is called from `setInterval`. If the server is slow, multiple overlapping requests can accumulate.
  - **L187–258:** Heavy use of `innerHTML` assignment (L261) on every refresh cycle. Even with `esc()`, the pattern is fragile and re-parses the entire DOM tree every 4 seconds.
  - **L82:** `window.__rtx5SecAction` is exposed globally without any access control — any script on the page can invoke destructive actions like `kill` or `reset-hwid`.
  - **L94–97:** `prompt()` for IP input is a blocking UI operation that can freeze the thread in some environments.
  - **L105:** `ota-local-channel` action uses `brokerId` parameter to set the channel, which is semantically confusing — the parameter is repurposed as a channel name rather than a broker ID.
  - **L117:** `aip.split(',')[0].trim()` assumes comma-separated IP format without validation of the full input.
  - **L220:** Alert list is capped at 6 via `.slice(0, 6)` but there's no indication to the user that more alerts exist.
  - **No authentication/token:** None of the `apiPost` calls include any authentication headers (e.g., Bearer token, API key), suggesting these endpoints are either unprotected or rely on cookie-based auth not explicitly shown.

- **Recommended Changes & Improvements:**
  - Store the `setInterval` return value and clear it when the widget is removed from the DOM or on page unload.
  - Add `AbortController` to `refresh()` calls to cancel in-flight requests before issuing new ones.
  - Protect `window.__rtx5SecAction` with a closure-local reference or CSRF token rather than exposing it globally.
  - Replace `innerHTML` with `createElement`/`appendChild` pattern for better performance and XSS resilience.
  - Add error handling and user feedback for `apiPost` failures (currently errors are silently swallowed).
  - Fix the broken HTML in L37 (FAB innerHTML).
  - Add visual indicator when alerts exceed 6 to show truncated count.
  - Include authentication tokens in API calls if the backend requires them.

---

## `native/rtx5-mobile-bridge/desktop-clients/clientcore/sigpipe_unix.go` (Lines 1–15 of 15)

- **Purpose:** This file provides a Unix/POSIX-specific implementation of `ignoreSigPipe()`, which disables fatal SIGPIPE signal termination. On iOS, Android, and other POSIX systems, writing to a socket that the OS has reclaimed (e.g., during background suspension) would normally raise SIGPIPE and kill the process. This function prevents that by telling Go's signal package to ignore SIGPIPE.

- **Why We Use It:** In mobile environments (iOS/Android), the OS aggressively reclaims network sockets when the app moves to the background. When the Go binary's TCP bridge attempts to write to these reclaimed sockets, a SIGPIPE would be raised, causing a fatal crash. This is a critical stability fix for the embedded Go Binary TCP bridge running in mobile contexts. The build constraint `//go:build !windows` ensures this only compiles on non-Windows platforms where SIGPIPE is relevant.

- **Line-by-Line & Comment Walkthrough:**
  - **L1:** `//go:build !windows` — Go build constraint that restricts this file to compilation on all platforms except Windows (Linux, macOS, iOS, Android, other Unix variants).
  - **L3:** `package clientcore` — Declares the package as `clientcore`, part of the client core module of the RTX5 mobile bridge.
  - **L5–8:** Imports `os/signal` (Go standard library for programmatic signal handling) and `syscall` (for the `syscall.SIGPIPE` constant).
  - **L10–11:** Comment explains the purpose: "ignoreSigPipe disables fatal SIGPIPE termination on iOS/Android/POSIX when writing to sockets reclaimed by the OS across background suspension." This documents the mobile-specific rationale.
  - **L12–14:** `func ignoreSigPipe()` calls `signal.Ignore(syscall.SIGPIPE)` which registers SIGPIPE to be silently ignored rather than delivered to the process. This prevents the default behavior where Go would terminate the program on SIGPIPE.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.

- **Strengths:**
  - L1: Correct build constraint (`!windows`) ensures platform-specific compilation.
  - L10–11: Clear, detailed comment explaining the mobile background suspension rationale.
  - L13: Uses the standard `signal.Ignore` pattern which is the idiomatic Go way to suppress signals.
  - Minimal, focused function with a single responsibility.

- **Issues, Bugs & Risks:**
  - None observed in this slice. The implementation is correct and idiomatic. Note that on Go 1.16+, SIGPIPE on socket writes is already handled internally by the runtime, but explicitly ignoring it is still a safe defensive measure for older Go versions or edge cases.

- **Recommended Changes & Improvements:**
  - Consider adding a comment noting the Go version dependency (Go 1.16+ already handles EPIPE on non-stdout/stderr sockets), though keeping the explicit ignore is still defensive best practice.
  - Consider adding a corresponding `sigpipe_darwin.go` or `sigpipe_ios.go` if there are iOS-specific signal handling nuances, though the current `!windows` constraint should cover all Unix-like targets adequately.

---

## `native/rtx5-mobile-bridge/desktop-clients/clientcore/sigpipe_windows.go` (Lines 1–6 of 6)

- **Purpose:** This is the Windows-specific counterpart to `sigpipe_unix.go`. It provides a no-op implementation of `ignoreSigPipe()` for Windows builds. On Windows, SIGPIPE does not exist as a concept in the same way as POSIX, so there is nothing to ignore.

- **Why We Use It:** Go's build constraint system (`//go:build windows`) requires that all referenced functions exist on all target platforms. Since `sigpipe_unix.go` calls `ignoreSigPipe()` from the `clientcore` package, a Windows stub is needed to satisfy the compiler. Without this file, the project would fail to compile for Windows targets (relevant for desktop client builds of the RTX5 trading terminal). This is a standard Go cross-platform pattern (platform-specific no-op stubs).

- **Line-by-Line & Comment Walkthrough:**
  - **L1:** `//go:build windows` — Go build constraint restricting this file to Windows-only compilation. This is the complement of the `!windows` constraint in `sigpipe_unix.go`.
  - **L3:** `package clientcore` — Same package as the Unix counterpart, maintaining package consistency.
  - **L5:** `func ignoreSigPipe() {}` — An empty function body. This is a no-op that satisfies the function signature required by callers in the `clientcore` package. Windows does not have POSIX signals including SIGPIPE, so there is nothing to configure. The function exists solely to satisfy the build system.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.

- **Strengths:**
  - L1: Correct build constraint (`windows`) ensures mutual exclusivity with `sigpipe_unix.go`.
  - Clean, minimal no-op implementation that follows Go cross-platform conventions.
  - No unnecessary imports or complexity.

- **Issues, Bugs & Risks:**
  - None observed in this slice. This is a trivial but necessary platform compatibility stub.

- **Recommended Changes & Improvements:**
  - Consider adding a brief comment (like the Unix counterpart has) explaining why this is a no-op on Windows, e.g., `// ignoreSigPipe is a no-op on Windows; SIGPIPE is not applicable.` This would improve maintainability and match the documentation quality of the Unix version.


---
<!-- chunk:m04-c011 in=10218 out=9775 verified=true -->

## `native/rtx5-mobile-bridge/desktop-clients/clientcore/tcp_toolbar.js` (Lines 1–321 of 321)

- **Purpose:** This is an immediately-invoked function expression (IIFE) that implements a browser-based TCP connection status panel and OTA (Over-The-Air) update notification system for the RTX5 desktop/mobile client. It initializes a global status object, polls the backend for connection state, renders OTA notification banners, and provides a modal dialog for switching TCP broker endpoints and OTA channels. It is loaded as a browser-side asset by the embedded Go binary's local HTTP server.

- **Why We Use It:** This provides a lightweight, zero-dependency UI layer for operators to monitor and control the embedded TCP bridge. It exposes global functions (`window.rtx5GetTcpStatus`, `window.rtx5CheckOTAUpdate`, etc.) that other UI components or diagnostic panels can invoke. It uses an IIFE singleton guard pattern (line 2) to prevent double initialization if the script is accidentally included multiple times.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–3:** IIFE with singleton guard pattern. `window.__RTX5_TCP_TOOLBAR__` acts as a module-level boolean lock; if already set, the function returns immediately, preventing duplicate global state or event listeners.

  - **L5–16:** Defines `latestStatus` as a default status object with hardcoded fallbacks. `target_tcp` defaults to `127.0.0.1:4443`, `broker_id` to `fxtrust-tcp`, `broker_name` to `FXTrust-TCP-Live`. Lines 13–14 document the cryptographic stack: `X25519 + HKDF-SHA256 + AES-256-GCM` and magic bytes `RTX\x05 (0x52 0x54 0x58 0x05)`. Line 15 sets default OTA metadata (production channel, up-to-date). The config reads from `window.__RTX5_RUNTIME_CONFIG__` if available, allowing runtime injection.

  - **L17:** Publishes `latestStatus` on the global window as `__RTX5_TCP_STATUS__` for external consumers.

  - **L19–21:** LocalStorage key constants for OTA acknowledgement persistence: `rtx5_ack_ota_ui_key_v1` and `rtx5_ack_ota_exe_key_v1`. These survive page reloads to prevent re-notifying for already-acknowledged updates.

  - **L23–26:** `getOTAUIKey(ota)` extracts the active UI tree SHA or falls back to `release_id`, used as a deduplication key for UI-only OTA updates.

  - **L28–103:** `renderOTANotificationBanner(st)` — renders a fixed-position toast notification for pending OTA updates.
    - **L29–31:** Extracts `ota` sub-object, computes `uiKey` and `exeKey` for deduplication.
    - **L33–39:** On first boot with a valid `uiKey`, stores it in localStorage. If `ota.ui_reload_ready` is true, fires a fire-and-forget `POST /api/tcp-client/ota-ack-ui` and clears the flag locally.
    - **L42–47:** Reads previously acknowledged keys from localStorage inside a try-catch (safely handles private browsing / quota errors).
    - **L49–50:** Computes `needExe` (binary restart needed and not yet acknowledged) and `needUI` (UI reload needed, not matching boot key or acknowledged key).
    - **L51–60:** If no action is needed, removes any existing banner and returns early.
    - **L61:** Early return if banner already exists — prevents duplicate toast stacking.
    - **L63–68:** Creates the toast `<div>` with dark-themed CSS (green `#064e3b` background, emerald border). Uses `z-index:2147483635` to float above most content.
    - **L70–79:** Sets dynamic label text based on whether an executable update or UI update is pending. Two buttons: "Restart & Apply" or "Reload UI (<1s)" for applying, and "×" for dismissing.
    - **L81:** Appends banner to `document.body`.
    - **L83–92:** Apply button handler: For executable updates, stores `exeKey` and calls `POST /api/tcp-client/ota-restart`. For UI updates, stores `uiKey`, calls `POST /api/tcp-client/ota-ack-ui`, then reloads the page.
    - **L93–102:** Dismiss button handler: Stores acknowledged keys to prevent re-notification, sends ack for non-exe updates, removes banner from DOM.

  - **L105–118:** `refreshStatus()` — async function that fetches `GET /api/tcp-client/status` with `cache: 'no-store'`. Merges response into `latestStatus` via `Object.assign`, dispatches a custom DOM event `rtx5-tcp-status`, and triggers OTA banner rendering if `document.body` exists. Silently catches network errors.

  - **L120–122:** Exposes `window.rtx5GetTcpStatus()` returning the cached `latestStatus` — a synchronous getter for other UI components.

  - **L124–133:** Exposes `window.rtx5CheckOTAUpdate()` — POSTs to `/api/tcp-client/ota-check`, then refreshes status. Returns the raw response or an error object on failure.

  - **L135–148:** Exposes `window.rtx5SetOTAChannel(channel)` — POSTs JSON `{ channel: string }` to `/api/tcp-client/ota-channel`, normalizes channel to lowercase. Used by the modal dialog's channel selector.

  - **L150–153:** `closeExistingModal()` — removes the `rtx5-tcp-endpoint-backdrop` element if it exists, preventing modal stacking.

  - **L155–309:** `window.rtx5OpenTcpEndpointDialog()` — opens a full modal dialog for TCP endpoint configuration.
    - **L157–161:** Refreshes status to get latest data. Computes display strings for RTT and OTA state.
    - **L163–165:** Creates a full-viewport backdrop with blur effect and dark overlay (`rgba(2,6,23,.72)`).
    - **L167–168:** Creates card container with dark theme styling.
    - **L170–172:** Computes connection status badge colors/text (green for connected, amber for reconnecting).
    - **L174–218:** Builds the card HTML: header with title and status badge, protocol info panel showing cipher/RTT/DLL verification/channel/OTA status, input fields for TCP address/broker name/broker ID, an OTA channel select dropdown (production/beta/alpha), error display area, and action buttons (Check OTA, Cancel, Connect TCP).
    - **L220–221:** Appends card to backdrop, backdrop to body.
    - **L223–230:** Gets references to all interactive elements by ID.
    - **L232–235:** Pre-populates input fields from status data, auto-focuses the address input after 20ms.
    - **L237–240:** `showErr(msg)` helper — displays error messages in the dialog.
    - **L242–253:** Channel select `onchange` handler — calls `window.rtx5SetOTAChannel()` and updates the badge/status line.
    - **L255–269:** OTA check button handler — disables button during check, re-enables after, shows result or closes modal if update is ready.
    - **L271–298:** `submitSwitch()` — validates the TCP address (rejects HTTP/HTTPS URLs, requires `host:port` format), POSTs to `/api/tcp-client/switch-broker` with JSON body, reloads page on success or shows error.
    - **L300–301:** Wires cancel and save buttons to their handlers.
    - **L302–304:** Backdrop click handler — closes modal if click is on backdrop itself (not card content).
    - **L305–308:** Keydown handler on card — Escape closes, Enter submits.
    - **L309:** End of `rtx5OpenTcpEndpointDialog` function.

  - **L311–316:** Global keydown listener for `Alt+Shift+T` — opens the TCP endpoint dialog. This is a hidden developer/admin shortcut.

  - **L318–320:** Initializes with an immediate `refreshStatus()` call and sets a 3-second polling interval. This ensures the status object is populated on load and stays current.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - `GET /api/tcp-client/status` (cache: no-store) — returns connection/OTA status object
  - `POST /api/tcp-client/ota-check` — triggers OTA update check, returns `{ ok, ota: { release_id, exe_restart_ready, ui_reload_ready, channel, ... } }`
  - `POST /api/tcp-client/ota-channel` — JSON body `{ channel: string }`, sets OTA channel
  - `POST /api/tcp-client/ota-ack-ui` — acknowledges UI-only OTA update
  - `POST /api/tcp-client/ota-restart` — triggers executable restart for binary OTA
  - `POST /api/tcp-client/switch-broker` — JSON body `{ tcp_addr, broker_name, broker_id }`, switches TCP broker endpoint
  - Custom DOM event: `rtx5-tcp-status` with `detail` containing the status object
  - Binary TCP protocol: `RTX\x05` magic, `X25519 + HKDF-SHA256 + AES-256-GCM` cipher, port `4443`

- **Strengthes:**
  - L2: Singleton guard prevents double initialization (strong defensive pattern).
  - L35, 44–47, 85, 88, 95–96: Consistent try-catch around all localStorage operations handles private browsing gracefully.
  - L107: `cache: 'no-store'` prevents stale status from HTTP caching.
  - L112: Custom DOM event allows decoupled consumers to react to status changes.
  - L275: Input validation rejects HTTP/HTTPS URLs and requires `host:port` format, preventing common user errors.
  - L319: 3-second polling interval balances responsiveness with network efficiency.

- **Issues, Bugs & Risks:**
  - L108: `if (!r.ok) return latestStatus` silently returns stale data on non-200 responses without logging or user feedback.
  - L110: `Object.assign({}, latestStatus, s)` creates a shallow merge — nested objects like `ota` from the response completely replace the local defaults rather than deep-merging.
  - L319: `setInterval(refreshStatus, 3000)` runs indefinitely with no cleanup mechanism. If the page remains open for hours, this creates an unbounded polling loop. No visibility API integration to pause when tab is hidden.
  - L120–122: `window.rtx5GetTcpStatus` returns the raw `latestStatus` reference (not a copy), so external mutation could corrupt the internal state.
  - L243–252: The `chSelect.onchange` handler is `async` but doesn't guard against rapid successive changes (race condition if user changes channel multiple times quickly).
  - L280–294: `submitSwitch` doesn't disable the submit button during the fetch, allowing double-submission.
  - L37, 54, 86, 89, 99: Multiple fire-and-forget `fetch()` calls to `/api/tcp-client/ota-ack-ui` without deduplication — could result in redundant POST requests.
  - L14: The string `'RTX\\x05 (0x52 0x54 0x58 0x05)'` uses double-escaped backslash in a JavaScript string, which will display as `RTX\x05` literally in the UI rather than the actual byte sequence. This is likely intentional for display purposes but could confuse developers reading the rendered UI.

- **Recommended Changes & Improvements:**
  - Add `document.visibilitychange` listener to pause/resume polling when tab becomes hidden/visible.
  - Return a defensive copy from `rtx5GetTcpStatus()` (e.g., `Object.assign({}, latestStatus)`).
  - Add debounce or request cancellation to `chSelect.onchange` to handle rapid channel changes.
  - Disable submit/save buttons during in-flight requests to prevent double-submission.
  - Add a cleanup function (e.g., `window.rtx5DestroyTcpToolbar`) that clears the interval and removes global listeners.
  - Consider using `AbortController` for fetch calls to allow cancellation on component teardown.

---

## `native/rtx5-mobile-bridge/desktop-clients/clientcore/window_nonwindows.go` (Lines 1–8 of 8)

- **Purpose:** Provides a no-op stub implementation of `runNativeWin32Window` for non-Windows platforms (Linux, macOS, Android, iOS). This allows the `clientcore` package to compile on all platforms without requiring Windows-specific Win32 window creation code.

- **Why We Use It:** The RTX5 desktop client uses a platform-conditional build pattern where Windows-specific UI code (Win32 native window) is replaced by a stub on other platforms. This enables cross-compilation and allows the same `DesktopClient` struct and business logic to run on mobile platforms where a native Win32 window is meaningless.

- **Line-by-Line & Comment Walkthrough:**

  - **L1:** Package declaration for `clientcore` — the core business logic package shared across desktop and mobile builds.

  - **L3:** Imports `os` package solely for the `os.Signal` type used in the function signature.

  - **L5–7:** Function signature `func (c *DesktopClient) runNativeWin32Window(urlStr string, profileName string, exeDir string, sigCh <-chan os.Signal) bool` — matches the interface/contract of the Windows implementation. The body simply `return false`, indicating the window creation was not attempted (and failed by design on non-Windows). The `sigCh` parameter accepts a signal channel for graceful shutdown coordination, matching the Windows version's contract.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.

- **Strengths:**
  - L5–7: Clean stub with matching signature ensures API compatibility across platforms.
  - Returning `false` is semantically correct — signals to callers that the native window could not be created, allowing graceful degradation.

- **Issues, Bugs & Risks:**
  - The function accepts parameters `urlStr`, `profileName`, `exeDir`, `sigCh` but never uses them. While this is expected for a stub, there's no `_ = urlStr` or similar to suppress unused parameter warnings in stricter linters. However, Go does not warn on unused function parameters (only unused local variables), so this is not a practical issue.
  - No build constraint file (e.g., `//go:build !windows`) is visible — this file likely relies on filename-based or sibling-file build constraints. If the corresponding Windows file has `//go:build windows` but this file lacks a complementary `//go:build !windows`, there could be compilation conflicts on non-Windows platforms.

- **Recommended Changes & Improvements:**
  - Add an explicit build constraint `//go:build !windows` to prevent accidental inclusion on Windows builds where the real Win32 implementation should be used instead.
  - Add a brief comment explaining this is a build-constrained stub for cross-platform compilation.

---

## `native/rtx5-mobile-bridge/desktop-clients/cmd/rtx5-mobile-bridge/ios_bridge.go` (Lines 1–52 of 52)

- **Purpose:** Provides the iOS-specific CGO export layer that exposes the mobile bridge lifecycle functions to Objective-C/Swift callers via the `//export` directive. This file is compiled only on iOS or macOS with CGO enabled, serving as the bridge between the native iOS app and the embedded Go TCP client.

- **Why We Use It:** iOS apps require native bindings for app lifecycle management (backgrounding, foregrounding, memory pressure). This file wraps the internal Go `startMobileBridge`, `ensureMobileBridgeActive`, `suspendMobileBridge`, and `trimMobileBridgeMemory` functions with C-compatible export symbols that the iOS Xcode project can link against.

- **Line-by-Line & Comment Walkthrough:**

  - **L1:** `//go:build (ios || darwin) && cgo` — build constraint ensures this file only compiles on iOS devices, iOS simulators, or macOS with CGO. This prevents cross-compilation errors on Android or Linux.

  - **L3:** Package `main` — this is the entry point binary for the mobile bridge, separate from the desktop client.

  - **L5–10:** Imports `C` (CGO pseudo-package), `os` for `UserHomeDir`/`TempDir`, `os/signal` for `signal.Ignore`, and `syscall` for `SIGPIPE`.

  - **L12–25:** `resolveIosDataDir(cDataDir *C.char) string` — resolves the data directory for iOS.
    - **L13–16:** If `cDataDir` is non-nil, converts the C string to Go string via `C.GoString`.
    - **L17–22:** Fallback logic: if resolved dir is empty, tries `os.UserHomeDir()` + `/Documents` (the standard iOS app documents directory), falling back to `os.TempDir()` if home dir is unavailable. This dual-fallback ensures the bridge always has a writable data directory.

  - **L27–31:** `//export Rtx5StartMobileBridge` — CGO-exported function callable from Objective-C. Ignores `SIGPIPE` (line 29) to prevent the process from dying when a TCP peer disconnects ungracefully. Calls `startMobileBridge` with the resolved data directory.

  - **L33–40:** `//export Rtx5EnsureMobileBridgeActive` — returns `C.int` (1 or 0) to Objective-C. Checks if the bridge is already active; if not, starts it. The `C.int` return type is required for CGO export compatibility (Go `bool` cannot be directly exported to C).

  - **L42–46:** `//export Rtx5SuspendMobileBridge` — suspends the bridge for iOS backgrounding. No parameters needed beyond CGO convention.

  - **L48–51:** `//export Rtx5TrimMobileBridgeMemory` — triggers memory trimming in response to iOS memory pressure warnings (`applicationDidReceiveMemoryWarning`). Note: unlike the other exports, this does NOT call `signal.Ignore(syscall.SIGPIPE)` — this is intentional since memory trimming is a lightweight operation that shouldn't modify signal handling.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice (delegates to `startMobileBridge` etc. from `main.go`).

- **Strengths:**
  - L1: Precise build constraint `(ios || darwin) && cgo` prevents accidental compilation on wrong platforms.
  - L12–25: Robust data directory resolution with two-level fallback (`Documents` → `TempDir`).
  - L29, 35, 44: Consistent `signal.Ignore(syscall.SIGPIPE)` across lifecycle functions prevents process death on TCP disconnection.

- **Issues, Bugs & Risks:**
  - L18: `os.UserHomeDir()` on iOS may return the simulator's home directory rather than the app sandbox container path. This could cause data persistence issues on physical devices where the home directory differs from the app container.
  - L19: String concatenation `home + "/Documents"` uses Unix path separator. While iOS uses Unix paths, this is fragile if Apple changes path conventions.
  - The exported function names use PascalCase (`Rtx5StartMobileBridge`) which is conventional for CGO exports but differs from the JNI naming convention used in the Android file — this is intentional since iOS uses Objective-C bridging rather than JNI.

- **Recommended Changes & Improvements:**
  - Consider using `NSHomeDirectory()` via CGO for more reliable iOS path resolution rather than relying on Go's `os.UserHomeDir()`.
  - Add documentation comments explaining which iOS app lifecycle events should trigger each exported function.

---

## `native/rtx5-mobile-bridge/desktop-clients/cmd/rtx5-mobile-bridge/jni_android.go` (Lines 1–70 of 70)

- **Purpose:** Provides the Android JNI (Java Native Interface) binding layer that exposes the mobile bridge lifecycle functions to Java/Kotlin callers. This file is compiled only for Android with CGO enabled, enabling the Android app to control the embedded Go TCP bridge's lifecycle (start, ensure-active, suspend, trim memory).

- **Why We Use It:** Android apps use JNI for native code integration. This file bridges the Android `MainApplication` Java class to the Go bridge functions, following the standard JNI naming convention `Java_com_rtx5_app_MainApplication_nativeXxx`. The `com.rtx5.app` package indicates the Java-side package structure.

- **Line-by-Line & Comment Walkthrough:**

  - **L1:** `//go:build android && cgo` — build constraint limits compilation to Android targets with CGO enabled.

  - **L3:** Package `main`.

  - **L5–19:** CGO preamble with JNI helper functions:
    - **L9–12:** `rtx5_get_utf(JNIEnv* env, jstring s)` — safely extracts a UTF-8 C string from a Java string, with NULL checks for both `env` and `s`. Returns `NULL` if either is NULL, preventing segfaults.
    - **L14–18:** `rtx5_release_utf(JNIEnv* env, jstring s, const char* utf)` — releases the UTF string obtained by `GetStringUTFChars`. NULL checks on all three parameters prevent double-free or use-after-free. This is critical for proper JNI memory management — forgetting to release would leak native memory.

  - **L20:** `import "C"` — CGO pseudo-import enabling the C helper functions above.

  - **L21–25:** Go imports: `os` for `TempDir`, `time` for sleep in `JNI_OnLoad`, `unsafe` for `unsafe.Pointer` type in JNI_OnLoad signature.

  - **L27–34:** `//export JNI_OnLoad` — JNI library load callback.
    - **L29–32:** Spawns a goroutine that sleeps 250ms then calls `startMobileBridge(os.TempDir())`. The 250ms delay ensures the JNI environment is fully initialized before starting the bridge. Uses `os.TempDir()` as data directory since Android's `getApplicationDataDir()` is not available at `JNI_OnLoad` time.
    - **L33:** Returns `C.JNI_VERSION_1_6` — the standard JNI version, ensuring compatibility with modern Android runtime.

  - **L36–45:** `//export Java_com_rtx5_app_MainApplication_nativeStartRtx5Bridge` — called from Java's `MainApplication` to start the bridge.
    - **L38–43:** Extracts the data directory from the Java `jstring` parameter using the helper functions, with proper release.
    - **L44:** Calls `startMobileBridge(dir)` — note: this does NOT use `bridgeOnce` protection here (it's defined in `main.go` at package level, so `startMobileBridge` itself is idempotent via `sync.Once`).

  - **L47–59:** `//export Java_com_rtx5_app_MainApplication_nativeEnsureRtx5BridgeActive` — checks/ensures bridge is active.
    - **L49–54:** Same JNI string extraction pattern as the start function.
    - **L55–58:** Returns `C.JNI_TRUE` or `C.JNI_FALSE` — JNI boolean type for Java interop.

  - **L61–64:** `//export Java_com_rtx5_app_MainApplication_nativeSuspendRtx5Bridge` — suspends the bridge (called when Android app goes to background). Takes `env` and `thiz` parameters per JNI convention but doesn't need the data directory.

  - **L66–69:** `//export Java_com_rtx5_app_MainApplication_nativeTrimRtx5BridgeMemory` — trims memory (called on Android memory pressure events). Same minimal signature as suspend.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice (delegates to `startMobileBridge` etc.).

- **Strengths:**
  - L9–18: Proper JNI string memory management with release functions — prevents memory leaks in the JNI layer.
  - L29–32: 250ms delay in `JNI_OnLoad` is a practical workaround for Android's initialization timing.
  - L55–58: Uses `C.JNI_TRUE`/`C.JNI_FALSE` constants rather than raw integers, following JNI best practices.
  - Consistent JNI naming convention `Java_com_rtx5_app_MainApplication_nativeXxx` matches the expected Java class/package structure.

- **Issues, Bugs & Risks:**
  - L31: `os.TempDir()` on Android typically returns `/data/local/tmp` which may not persist across app restarts and could be inaccessible in some Android configurations. This is only used as a fallback in `JNI_OnLoad`; the actual `Java_com_rtx5_app_MainApplication_nativeStartRtx5Bridge` call should provide the correct app data directory.
  - L29–32: The goroutine spawned in `JNI_OnLoad` has no synchronization with subsequent calls to `Java_com_rtx5_app_MainApplication_nativeStartRtx5Bridge`. If the 250ms sleep hasn't completed when Java calls the start function, there could be a race. However, `startMobileBridge` uses `sync.Once` internally (in `main.go`), so this is mitigated.
  - L44: `startMobileBridge(dir)` is called directly without checking if the JNI_OnLoad goroutine already started it. The `sync.Once` in `main.go` handles this, but the flow is not immediately obvious from this file alone.
  - No `JNI_OnUnload` export — the bridge lifecycle is not tied to JNI library unload, which could cause issues if the library is unloaded while the bridge is running.

- **Recommended Changes & Improvements:**
  - Add `//export JNI_OnUnload` to clean up bridge resources when the JNI library is unloaded.
  - Add documentation explaining the relationship between `JNI_OnLoad` auto-start and explicit `nativeStartRtx5Bridge` calls.
  - Consider adding a `nativeGetBridgeStatus()` JNI function for Java-side health monitoring.

---

## `native/rtx5-mobile-bridge/desktop-clients/cmd/rtx5-mobile-bridge/main.go` (Lines 1–71 of 71)

- **Purpose:** This is the main entry point and bridge lifecycle orchestrator for the RTX5 mobile bridge binary. It defines the core `startMobileBridge` function (protected by `sync.Once`), configures memory limits for mobile constraints, sets up default TCP endpoints, and provides `main()` for standalone execution as well as functions callable from platform-specific CGO exports (iOS/Android).

- **Why We Use It:** This file is the central configuration and lifecycle hub for the mobile bridge. It abstracts platform differences by providing a unified `startMobileBridge` that the iOS and Android CGO layers call. The `sync.Once` pattern ensures the bridge starts exactly once regardless of how many platform-specific entry points are invoked.

- **Line-by-Line & Comment Walkthrough:**

  - **L1:** Package `main` — this is a compilable binary, not a library.

  - **L3–11:** Imports: `os` for environment variables, `runtime/debug` for memory management, `strings` for string operations, `sync` for `sync.Once`, `clientcore` for the core bridge logic, and `rtx5tcp` for TCP protocol constants (peer role).

  - **L13:** `var bridgeOnce sync.Once` — package-level singleton guard ensuring `startMobileBridge` executes its body only once, even if called from multiple platform entry points (iOS `Rtx5StartMobileBridge`, Android `JNI_OnLoad`, etc.).

  - **L15–20:** `envOrDefault(key, fallback string) string` — utility function that reads an environment variable, trims whitespace, and returns the fallback if empty. This allows runtime configuration via environment variables while providing sensible defaults.

  - **L22–49:** `startMobileBridge(customDataDir string)` — the core bridge startup function.
    - **L23:** `bridgeOnce.Do(func() {` — wraps entire body in `sync.Once` for singleton initialization.
    - **L25–27:** Comment explains the memory tuning rationale: "Cap Go heap growth on mobile devices (iOS + Android) so the in-process bridge stays lean (~8-24 MiB) and never contributes to iOS Jetsam or Android LMK kills." `debug.SetGCPercent(25)` increases GC frequency (triggers when heap grows 25% over live heap), `debug.SetMemoryLimit(24 << 20)` caps total heap at 24 MiB.
    - **L29–35:** Data directory resolution: uses `customDataDir` parameter first, falls back to `RTX5_MOBILE_DATA_DIR` environment variable, then sets the resolved value back into the environment for downstream consumers.
    - **L36–47:** Calls `clientcore.Run()` with `AppConfig`:
      - `Kind: KindMobile` — identifies this as a mobile client (affects behavior/UI).
      - `WindowTitle: "RTX5 Mobile Encrypted Binary TCP Bridge (:4443)"` — display name for debugging.
      - `PeerRole: rtx5tcp.RoleTraderTerminalClient` — TCP protocol role for the encrypted channel.
      - `DefaultTargetTCP: envOrDefault("RTX5_TARGET_TCP", "51.195.188.172:4443")` — default broker TCP endpoint. Hardcoded IP `51.195.188.172` with port `4443`.
      - `DefaultSuperAdminTCP: envOrDefault("RTX5_SUPERADMIN_TCP", "51.195.188.172:9100")` — superadmin TCP endpoint on port `9100`.
      - `DefaultLocalAddr: envOrDefault("RTX5_LOCAL_ADDR", "127.0.0.1:18404")` — local HTTP API server address on port `18404`.
      - `DefaultBrokerID: envOrDefault("RTX5_BROKER_ID", "yo4x")` — default broker identifier.
      - `DefaultBrokerName: envOrDefault("RTX5_BROKER_NAME", "yo4x")` — default broker display name.
      - `HeadlessBridge: true` — runs without a GUI window (mobile bridge mode).
      - `DataDir: dataDir` — resolved data directory path.
    - **L48:** End of `bridgeOnce.Do`.

  - **L51–57:** `ensureMobileBridgeActive(customDataDir string) bool` — checks if bridge is active; if not, starts it and re-checks. This two-step pattern handles the case where the bridge was never started vs. started but temporarily inactive. Returns `true` if active, `false` otherwise.

  - **L59–61:** `suspendMobileBridge()` — delegates to `clientcore.SuspendMobileBridge()`. Called from platform CGO exports when the app backgrounds.

  - **L63–65:** `trimMobileBridgeMemory()` — delegates to `clientcore.TrimMobileBridgeMemory()`. Called from platform CGO exports on memory pressure events.

  - **L67–70:** `main()` function — calls `startMobileBridge("")` with empty data dir (uses env var fallback), then blocks forever with `select {}`. This enables standalone execution for testing.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - Default TCP broker: `51.195.188.172:4443` (configurable via `RTX5_TARGET_TCP`)
  - Default SuperAdmin TCP: `51.195.188.172:9100` (configurable via `RTX5_SUPERADMIN_TCP`)
  - Local HTTP API: `127.0.0.1:18404` (configurable via `RTX5_LOCAL_ADDR`)
  - TCP protocol: `RTX\x05` magic, `X25519 + HKDF-SHA256 + AES-256-GCM`, role `RoleTraderTerminalClient`
  - Environment variables: `RTX5_TARGET_TCP`, `RTX5_SUPERADMIN_TCP`, `RTX5_LOCAL_ADDR`, `RTX5_BROKER_ID`, `RTX5_BROKER_NAME`, `RTX5_MOBILE_DATA_DIR`

- **Strengths:**
  - L13, 23: `sync.Once` singleton pattern is the correct Go idiom for one-time initialization across multiple entry points.
  - L25–27: Memory tuning comments clearly explain the mobile-specific rationale (iOS Jetsam, Android LMK).
  - L15–20: `envOrDefault` provides clean environment variable override capability.
  - L36–47: Comprehensive `AppConfig` with all necessary fields for mobile bridge operation.
  - L51–57: `ensureMobileBridgeActive` provides resilience — restarts the bridge if it's not active.

- **Issues, Bugs & Risks:**
  - L40: Hardcoded IP `51.195.188.172` is a security and maintainability concern — if the server IP changes, all mobile builds must be recompiled. Should be configurable via a configuration file or remote config service.
  - L43–44: Default broker ID and name both default to `"yo4x"` which appears to be a test/development value rather than a production default.
  - L26: `debug.SetGCPercent(25)` is aggressive — this means GC triggers when heap grows 25% over the live heap size. While this keeps memory low, it may cause frequent GC pauses that could affect trading latency.
  - L69: `select {}` blocks forever with no graceful shutdown mechanism. For standalone testing this is fine, but if used in production without platform-specific lifecycle management, the process cannot be cleanly terminated.
  - L51–57: `ensureMobileBridgeActive` calls `startMobileBridge` then immediately calls `EnsureMobileBridgeActive()` again — if `startMobileBridge` is async (it spawns a goroutine via `clientcore.Run`), the second check might return before the bridge is fully initialized.

- **Recommended Changes & Improvements:**
  - Move hardcoded IP addresses to a configuration file or remote config endpoint rather than hardcoding in source.
  - Add a graceful shutdown mechanism (e.g., context cancellation or signal handling) instead of `select {}`.
  - Document the expected initialization timeline for `clientcore.Run()` to clarify when `EnsureMobileBridgeActive()` will return `true`.
  - Consider making broker ID/name configurable via a remote configuration API rather than hardcoded defaults.

---

## `native/rtx5-mobile-bridge/desktop-clients/go.mod` (Lines 1–13 of 13)

- **Purpose:** Go module definition file for the desktop clients package. Declares the module name, Go version, and dependencies including the local `rtx5-tcp-protocol` package and the `gorilla/websocket` library.

- **Why We Use It:** This file establishes the dependency graph for the mobile bridge binary. The `replace` directive on line 12 is critical — it points `rtx5-tcp-protocol` to a local relative path (`../pkg/rtx5-tcp-protocol`) rather than a remote repository, enabling development with unreleased protocol changes.

- **Line-by-Line & Comment Walkthrough:**

  - **L1:** `module rtx5-desktop-clients` — the module path. This is used as the import path prefix for internal packages.

  - **L3:** `go 1.25.0` — specifies Go 1.25.0 as the minimum required version. This is a very recent/unreleased version, suggesting the project is using cutting-edge Go features or is forward-looking.

  - **L5–8:** Direct dependencies:
    - `github.com/gorilla/websocket v1.5.3` — WebSocket library for the local HTTP API server.
    - `rtx5-tcp-protocol v0.0.0` — the RTX5 binary TCP protocol implementation. Version `v0.0.0` is a placeholder, replaced by the local path directive.

  - **L10:** `golang.org/x/crypto v0.36.0 // indirect` — indirect dependency, likely pulled in by `rtx5-tcp-protocol` for cryptographic operations (X25519, HKDF, AES-GCM).

  - **L12:** `replace rtx5-tcp-protocol => ../pkg/rtx5-tcp-protocol` — local path replacement. This allows the desktop clients module to use an unreleased or locally-modified version of the TCP protocol package without publishing it first. Essential for development workflow.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice (dependency declaration only).

- **Strengths:**
  - L12: Local `replace` directive enables rapid iteration on the TCP protocol without version bumping.
  - L3: Explicit Go version ensures consistent builds across environments.
  - Clear dependency separation between direct (L6–7) and indirect (L10) dependencies.

- **Issues, Bugs & Risks:**
  - L3: `go 1.25.0` is not a real Go release (as of current Go releases, the latest is 1.22.x). This will cause build failures on any standard Go installation. This appears to be either a typo, placeholder, or uses a custom/forked Go toolchain.
  - L7: `rtx5-tcp-protocol v0.0.0` with a `replace` directive is functional but fragile — if the local path `../pkg/rtx5-tcp-protocol` doesn't exist or has a different `go.mod`, the build will fail with a confusing error.
  - L10: The `golang.org/x/crypto v0.36.0` version is also not a real release (current is ~v0.28.0). This suggests the dependency versions are placeholders or use a custom module proxy.
  - No `toolchain` directive — modern Go projects often specify `toolchain go1.21.x` for reproducible builds.

- **Recommended Changes & Improvements:**
  - Verify the Go version `1.25.0` is intentional and matches the actual build environment. If using a custom toolchain, document the requirement.
  - Consider using a `go.work` workspace file for local development instead of `replace` directives, which are typically not recommended for production builds.
  - Pin `rtx5-tcp-protocol` to a specific version or commit hash when used in production builds rather than relying on local path replacement.

---

## `native/rtx5-mobile-bridge/desktop-clients/go.sum` (Lines 1–5 of 5)

- **Purpose:** Go sum file that records cryptographic checksums for downloaded dependencies. Ensures dependency integrity by verifying that downloaded modules match expected hashes.

- **Why We Use It:** The `go.sum` file is essential for supply chain security — it prevents tampered or corrupted dependencies from being used in builds. Each line contains the module path, version, hash type (full module or go.mod), and the base64-encoded SHA-256 hash.

- **Line-by-Line & Comment Walkthrough:**

  - **L1:** `github.com/gorilla/websocket v1.5.3 h1:saDtZ6Pbx/0u+bgYQ3q96pZgCzfhKXGPqt7kZ72aNNg=` — SHA-256 hash of the full `gorilla/websocket` v1.5.3 module archive. This verifies the complete source code integrity.

  - **L2:** `github.com/gorilla/websocket v1.5.3/go.mod h1:YR8l580nyteQvAITg2hZ9XVh4b55+EU/adAjf1fMHhE=` — SHA-256 hash of the `go.mod` file from `gorilla/websocket` v1.5.3. This verifies the dependency metadata integrity separately from the source code.

  - **L3:** `golang.org/x/crypto v0.36.0 h1:AnAEvhDddvBdpY+uR+MyHmuZzzNqXSe/GvuDeob5L34=` — SHA-256 hash of the full `golang.org/x/crypto` v0.36.0 module archive.

  - **L4:** `golang.org/x/crypto v0.36.0/go.mod h1:Y4J0ReaxCR1IMaabaSMugxJES1EpwhBHhv2bDHklZvc=` — SHA-256 hash of the `go.mod` file from `golang.org/x/crypto` v0.36.0.

  - **L5:** Empty line — standard trailing newline in sum files.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice (dependency checksums only).

- **Strengths:**
  - Both direct and indirect dependencies have full module hash verification (`h1:`) and go.mod hash verification (`/go.mod h1:`), providing complete supply chain integrity.
  - Minimal dependency footprint (only 2 external modules) reduces attack surface.

- **Issues, Bugs & Risks:**
  - `golang.org/x/crypto v0.36.0` is not a real release version (current is ~v0.28.0). The hash values may be placeholders or from a custom module proxy. If these hashes don't match the actual downloaded content, builds will fail with checksum mismatch errors.
  - The `rtx5-tcp-protocol` module is not listed in `go.sum` because it uses a local `replace` directive — this is correct behavior but means the local protocol package's integrity is not verified by the sum file.

- **Recommended Changes & Improvements:**
  - Verify that the dependency versions and hashes match the actual module proxy or repository being used.
  - If using a custom module proxy, document the proxy configuration in the project README or build instructions.
  - Consider adding `rtx5-tcp-protocol` as a proper versioned dependency for production builds rather than using local path replacement, which bypasses checksum verification.


---
<!-- chunk:m04-c012 in=11517 out=6182 verified=true -->

## `native/rtx5-mobile-bridge/pkg/rtx5-tcp-protocol/binary_order_fastlane.go` (Lines 1–628 of 628)

- **Purpose:** This file defines the complete binary wire protocol codec for the RTX5 mobile trading terminal's "fastlane" order pipeline. It provides zero-JSON, fixed-layout Little-Endian binary encoding and decoding for trading request (`BinaryOrderFastReq`) and response (`BinaryOrderFastResp`) frames that bypass JSON serialization entirely, supporting all 7 MT5 trading actions (market, close, modify, pending place/modify/cancel, bulk close). It also defines domain constants (actions, sides, subtypes, flags, status codes), validation logic, and fixed-width string packing/unpacking for symbol and client order ID fields.

- **Why We Use It:** In a mobile trading terminal, latency matters. JSON parsing is expensive on both CPU and memory. This binary fastlane protocol eliminates JSON entirely for the hot path (order placement, modification, cancellation), using fixed-size binary frames that can be encoded/decoded with zero heap allocations when buffer capacity is pre-sufficient. The fixed-size fields (16-byte symbol, 40-byte client order ID) ensure deterministic frame sizes for predictable TCP framing. The pattern of separate `Append*`/`Encode*`/`Decode*Into`/`Decode*` function families allows callers to choose between pre-allocated buffer reuse (zero alloc) and convenience allocation-per-call patterns.

- **Line-by-Line & Comment Walkthrough:**

  - **L1:** Package declaration `rtx5tcp` — consistent with the binary tick protocol package.
  
  - **L3–7:** Imports: `encoding/binary` for LE integer/float serialization, `errors` for sentinel errors, `math` for `IsNaN`/`IsInf`/`Float64bits`/`Float64frombits`.
  
  - **L9–10:** Compile-time assertion that `BinarySymbolMaxBytes == 16`. The expression `uint(16-BinarySymbolMaxBytes) + uint(BinarySymbolMaxBytes-16)` will fail to compile if either operand is negative (unsigned underflow), thus enforcing the constant equals 16. This is a well-known Go compile-time assertion pattern.
  
  - **L12–15:** `BinaryOrderCodecVersion = 1` — version byte for wire-format negotiation. Version 1 is the initial protocol.
  
  - **L16–18:** `BinaryClientOrderIDMaxBytes = 40` — fixed-width field for client-assigned order identifiers. The comment notes `BinarySymbolMaxBytes = 16` is defined elsewhere in the package.
  
  - **L20–40:** `BinaryOrderFastReqHeaderSize = 128` — the exact fixed-size binary layout of the request header. The comment documents a layout inconsistency: line 33 says `[48..55]` for SL but should be `[48..55]` after StopLimitPrice at `[40..47]`. Line 34 says `[56..63]` for TP but references `[56..63]` which overlaps with the previous `[48..55]`. The actual correct layout based on the code is: SL at [48..55], TP at [56..63]. The comment has typographical errors (line 33 says `[48..55]` but the comment above it says `[48..55]` after StopLimitPrice which should end at 47, meaning the comment numbering is confusing but the code at L431-433 is correct: StopLimitPrice=[40:48], SL=[48:56], TP=[56:64]). Lines 36–39 document the trailing variable-length token section.
  
  - **L42–63:** `BinaryOrderFastRespHeaderSize = 136` — response header layout. The comment at L42 says "136-byte" but also documents variable-length trailers (ErrorCode, Message) after offset 136. The response has richer fields than the request: adds Status, ExecMicros, DealTicket, Profit, Commission, and the trailing ErrorCode/Message strings.
  
  - **L65–72:** Seven binary action codes: `PlaceMarket=1`, `ClosePosition=2`, `ModifyPosition=3`, `PlacePending=4`, `ModifyPending=5`, `CancelPending=6`, `CloseBulk=7`. These map 1:1 to MT5 trading operations.
  
  - **L74–79:** Bulk close filter subtypes: `All=0`, `Winners=1`, `Losers=2`, `BuyOnly=3`, `SellOnly=4`. Used only when `Action == CloseBulk`.
  
  - **L81–84:** Order side constants: `None=0`, `Buy=1`, `Sell=2`.
  
  - **L86–93:** Pending order subtypes: `Market=0`, `BuyLimit=1`, `SellLimit=2`, `BuyStop=3`, `SellStop=4`, `BuyStopLimit=5`, `SellStopLimit=6`. These map to MT5's pending order types.
  
  - **L95–104:** Request flags bitmask: `HasSL=0x0001`, `HasTP=0x0002`, `PartialClose=0x0004`, `ClearSL=0x0008`, `ClearTP=0x0010`, `HasPrice=0x0020`, `HasStopLimit=0x0040`, `HasExpiration=0x0080`. These flags allow optional fields to be conditionally present/meaningful.
  
  - **L106–115:** Response status codes mirroring HTTP conventions: `OK=200`, `BadRequest=400`, `Unauthorized=401`, `Forbidden=403`, `NotFound=404`, `Conflict=409`, `Rejected=422`, `InternalErr=500`. This HTTP-aligned design makes status interpretation intuitive for developers familiar with REST APIs.
  
  - **L117–121:** Three sentinel errors: `ErrTruncatedBinaryOrderFrame` (incomplete frame), `ErrUnsupportedBinaryOrderVer` (version mismatch), `ErrInvalidBinaryOrderReq` (validation failure). These use the `errors.New` pattern for simple, non-wrapping sentinel errors.
  
  - **L123–140:** `BinaryOrderFastReq` struct definition. All fields are value types (no pointers, no slices) except `AuthToken string`. The `Ticket` field is overloaded — serves as `PositionTicket` for close/modify actions and `OrderTicket` for pending modify/cancel. The fixed-size `[16]byte` and `[40]byte` arrays avoid heap allocation.
  
  - **L142–160:** `BinaryOrderFastResp` struct definition. Includes all trade result fields: `OrderTicket`, `PositionTicket`, `DealTicket`, `FillPrice`, `Volume`, `Profit`, `Commission`, `SL`, `TP`, plus `ErrorCode` and `Message` for error reporting.
  
  - **L162–185:** `PackBinarySymbol` — trims whitespace from both ends, truncates to 16 bytes, converts lowercase to uppercase. Uses index-based iteration rather than `strings.TrimSpace` + `strings.ToUpper` to avoid allocations. The loop at L167–172 trims leading/trailing whitespace characters (space, tab, CR, LF). L174–176 caps at `BinarySymbolMaxBytes`. L177–183 converts ASCII lowercase to uppercase via `c -= 32` (standard ASCII case conversion).
  
  - **L187–197:** `UnpackBinarySymbol` — extracts null-terminated string from a `[16]byte` array. Scans for first null byte, returns empty string if the first byte is null (L193–195).
  
  - **L199–218:** `PackBinaryClientOrderID` — same whitespace-trimming and truncation pattern as `PackBinarySymbol` but for 40-byte client order IDs. Notably, this function does NOT uppercase the content (unlike symbol packing), preserving the original casing of client-supplied identifiers.
  
  - **L220–230:** `UnpackBinaryClientOrderID` — identical null-termination extraction pattern as `UnpackBinarySymbol`.
  
  - **L232–239:** Convenience accessor methods on `BinaryOrderFastReq`: `SetSymbol`, `SymbolString`, `SetClientOrderID`, `ClientOrderIDString`, `PositionTicketID`, `SetPositionTicket`, `OrderTicketID`, `SetOrderTicket`. The ticket getter/setter pair is notable — both `PositionTicketID` and `OrderTicketID` return the same `r.Ticket` field, making the semantic intent clear depending on the action type. Setter methods use pointer receivers while getter methods use value receivers (consistent with Go conventions for mutable vs. immutable accessors).
  
  - **L241–245:** Convenience accessor methods on `BinaryOrderFastResp`: `SetSymbol`, `SymbolString`, `SetClientOrderID`, `ClientOrderIDString`, `IsOK`. The `IsOK()` method at L245 checks `Status >= 200 && Status < 300`, which is a broader success range than just `== 200`.
  
  - **L247–343:** `Validate()` method — comprehensive domain validation for all 7 actions. L250–257: checks all float fields for NaN, Inf, negative values, and Expiration for negative. L258–261: checks flag contradictions (HasSL+ClearSL, HasTP+ClearTP are mutually exclusive). L263–342: switch on action:
    - `PlaceMarket` (L264–270): requires Buy/Sell side, non-empty symbol, positive volume.
    - `ClosePosition` (L272–279): requires positive ticket; if partial close flag set, requires positive volume.
    - `ModifyPosition` (L281–285): requires positive ticket only.
    - `PlacePending` (L287–311): requires symbol, volume, price; validates OrderSubType against all 6 pending subtypes with appropriate side checks. BuyStopLimit/SellStopLimit additionally require positive StopLimitPrice.
    - `ModifyPending` (L313–323): requires positive ticket; conditionally validates Price and StopLimitPrice based on flags.
    - `CancelPending` (L325–329): requires positive ticket only.
    - `CloseBulk` (L331–338): requires positive AccountLogin; validates OrderSubType range. Uses `errors.New` instead of sentinel errors for action-specific error messages.
  
  - **L345–359:** `putNormalizedFixedSymbol` — copies a `[16]byte` symbol into a destination byte slice, uppercasing ASCII lowercase and zero-filling after the first null byte. The `zeroFill` flag ensures no data leaks after null termination.
  
  - **L361–375:** `readNormalizedFixedSymbol` — identical logic to `putNormalizedFixedSymbol` but writes into a `[16]byte` pointer target. This is used during decoding to normalize incoming wire data.
  
  - **L377–388:** `putNormalizedFixedBytes40` — same zero-fill pattern for 40-byte client order IDs, but without uppercase conversion (preserving original casing).
  
  - **L390–401:** `readNormalizedFixedBytes40` — identical to `putNormalizedFixedBytes40` but writes into a `[40]byte` pointer target.
  
  - **L403–442:** `AppendBinaryOrderFastReq` — serializes the request into a binary frame. L406–408: clamps `tokenLen` to 65535 (uint16 max). L410–418: calculates needed space, reuses buffer if capacity suffices, otherwise allocates new. L421–436: writes all fixed fields using `binary.LittleEndian.Put*` at exact offsets. L437: writes the 2-byte token length. L438–440: copies auth token bytes.
  
  - **L444–452:** `EncodeBinaryOrderFastReq` — convenience wrapper that allocates a zero-length buffer with sufficient capacity, then delegates to `AppendBinaryOrderFastReq`.
  
  - **L454–493:** `DecodeBinaryOrderFastReqInto` — decodes wire bytes into a pre-allocated struct. L456–458: nil check on output pointer. L459–461: checks minimum header size (128 bytes). L462–464: version byte validation. L465–467: checks for token length field (2 more bytes). L468–471: reads tokenLen and validates full payload length. L473–491: reads all fields at exact offsets matching the encode function. Symbol and ClientOrderID use the normalized read functions.
  
  - **L495–502:** `DecodeBinaryOrderFastReq` — convenience wrapper that allocates a zero-value struct and delegates to `DecodeBinaryOrderFastReqInto`.
  
  - **L504–552:** `AppendBinaryOrderFastResp` — serializes response with a more complex layout: 136-byte fixed header + variable-length ErrorCode + variable-length Message. L507–514: clamps both errCodeLen and msgLen to 65535. L515: total needed = 136 + 4 (two uint16 lengths) + errCodeLen + msgLen. L526–540: writes all fixed fields. L541–544: writes errCodeLen and ErrorCode. L545–550: calculates msgLenOff at `138 + errCodeLen`, writes msgLen and Message.
  
  - **L554–566:** `EncodeBinaryOrderFastResp` — convenience wrapper for response encoding.
  
  - **L568–618:** `DecodeBinaryOrderFastRespInto` — decodes response wire bytes. L570–572: nil check. L573–575: header size check (136 bytes). L576–578: version validation. L579–581: checks for ErrCodeLen field (4 more bytes). L582–584: reads errCodeLen, validates errCode data present. L586–590: reads msgLenOff, msgLen, validates message data present. L592–616: reads all fields at exact offsets. Notably, ErrorCode and Message are handled with separate if/else blocks for empty vs. non-empty.
  
  - **L620–628:** `DecodeBinaryOrderFastResp` — convenience wrapper for response decoding.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **Protocol:** Custom binary TCP protocol, Little-Endian throughout.
  - **Request frame layout:** `[0]=Version(uint8)`, `[1]=Action(uint8)`, `[2]=Side(uint8)`, `[3]=OrderSubType(uint8)`, `[4:6]=Flags(uint16)`, `[6:8]=Reserved(uint16)`, `[8:16]=AccountLogin(int64)`, `[16:24]=Ticket(int64)`, `[24:32]=Volume(float64)`, `[32:40]=Price(float64)`, `[40:48]=StopLimitPrice(float64)`, `[48:56]=SL(float64)`, `[56:64]=TP(float64)`, `[64:72]=Expiration(int64)`, `[72:88]=Symbol(16 bytes)`, `[88:128]=ClientOrderID(40 bytes)`, `[128:130]=TokenLen(uint16)`, `[130..]=AuthToken(variable)`.
  - **Response frame layout:** `[0]=Version(uint8)`, `[1]=Action(uint8)`, `[2:4]=Status(uint16)`, `[4:8]=ExecMicros(uint32)`, `[8:16]=OrderTicket(int64)`, `[16:24]=PositionTicket(int64)`, `[24:32]=DealTicket(int64)`, `[32:40]=FillPrice(float64)`, `[40:48]=Volume(float64)`, `[48:56]=Profit(float64)`, `[56:64]=Commission(float64)`, `[64:72]=SL(float64)`, `[72:80]=TP(float64)`, `[80:96]=Symbol(16 bytes)`, `[96:136]=ClientOrderID(40 bytes)`, `[136:138]=ErrCodeLen(uint16)`, `[138..138+ELen]=ErrorCode(variable)`, `[138+ELen..+2]=MsgLen(uint16)`, `[140+ELen..+MLen]=Message(variable)`.
  - **Opcodes/Actions:** PlaceMarket=1, ClosePosition=2, ModifyPosition=3, PlacePending=4, ModifyPending=5, CancelPending=6, CloseBulk=7.
  - **Status codes:** 200 (OK), 400 (BadRequest), 401 (Unauthorized), 403 (Forbidden), 404 (NotFound), 409 (Conflict), 422 (Rejected), 500 (InternalErr).
  - **Version:** 1 (BinaryOrderCodecVersion).
  - **No REST URLs** — this is purely a binary protocol codec.

- **Strengths:**
  - **L9–10:** Compile-time assertion for `BinarySymbolMaxBytes == 16` prevents silent drift if the constant is changed in `binary_ticks.go`.
  - **L162–185, L199–218:** Zero-allocation string packing via index-based iteration rather than string manipulation functions that allocate.
  - **L345–401:** Normalized encoding functions (`putNormalizedFixedSymbol`, `readNormalizedFixedSymbol`) ensure consistent uppercase representation on both encode and decode paths, preventing case-mismatch bugs in symbol comparison.
  - **L247–343:** Comprehensive per-action validation with specific error messages for CloseBulk (L333, L336) that provide actionable feedback beyond generic sentinel errors.
  - **L403–442, L504–552:** Buffer-reuse pattern in `Append*` functions allows callers to pre-allocate buffers and avoid GC pressure in hot paths.
  - **L106–115:** HTTP-aligned status codes make error handling intuitive and consistent with REST API conventions used elsewhere in the system.
  - **L258–261:** Flag contradiction validation prevents logically impossible states (HasSL + ClearSL simultaneously).

- **Issues, Bugs & Risks:**
  - **L33–34:** Comment typos in the request header layout documentation. Line 33 says `[48..55]` for SL but the preceding line 32 says StopLimitPrice is at `[40..47]` which is correct (8 bytes). However, line 34 says `[56..63]` for TP but the comment text is inconsistent — it appears to reference the wrong byte range in the context of the comment block. The actual code at L432–433 uses `b[48:56]` for SL and `b[56:64]` for TP, which is correct (the comment byte ranges use inclusive-end notation while code uses exclusive-end, but the comment says `[48..55]` and `[56..63]` which should be `[48..55]` and `[56..63]`). The comment at L33 actually reads `[48..55]` which conflicts with L34 `[56..63]` — wait, re-reading: L33 says `[48..55] SL float64` and L34 says `[56..63] TP float64`. This is actually correct: SL occupies bytes 48–55, TP occupies bytes 56–63. The issue is that L33 has a typo `[48..55]` but then says "SL" — actually looking more carefully, the issue described as `[48..55]` is fine since 48+8=56 exclusive. No actual bug here, just potentially confusing comment notation.
  - **L123:** Comment says "all 6 MT5 production actions" but there are 7 actions defined (L66–72). The CloseBulk action (#7) makes it 7, not 6. This comment is stale.
  - **L142:** Same stale comment — says "all 6 MT5 production actions" but should say 7.
  - **L249:** Validation comment says "across all 6 MT5 production trading actions" but should say 7.
  - **L331–338:** CloseBulk validation uses `errors.New(...)` instead of the package sentinel errors. This means callers cannot use `errors.Is()` to check for CloseBulk-specific validation failures. The error messages are dynamic strings that won't match any sentinel.
  - **L407–408:** Token length clamped to 65535 but no error is returned — the token is silently truncated. If an auth token exceeds 65535 bytes, the caller gets a silently truncated token without any indication of truncation. This could cause silent authentication failures.
  - **L586–590:** In `DecodeBinaryOrderFastRespInto`, the `msgLenOff` is computed at line 586 but the subsequent bounds check at L588 uses `BinaryOrderFastRespHeaderSize+4+errCodeLen+msgLen`. However, if `errCodeLen` is very large (up to 65535), and `msgLenOff+2` exceeds the payload length, the `payload[msgLenOff : msgLenOff+2]` access at L587 could panic before the bounds check at L588. The issue is that L587 reads `payload[msgLenOff : msgLenOff+2]` but the bounds check for the total length only happens at L588 — however L587 itself would panic if `len(payload) < msgLenOff+2`. The check at L583 (`len(payload) < BinaryOrderFastRespHeaderSize+4+errCodeLen`) doesn't account for the 2 bytes needed for msgLen itself. The total needed should be `136 + 2 + errCodeLen + 2 + msgLen = 140 + errCodeLen + msgLen`, but L583 only checks `136 + 4 + errCodeLen = 140 + errCodeLen`. Since `errCodeLen` could be 0, this means when `errCodeLen == 0`, `msgLenOff = 138`, and L587 accesses `payload[138:140]` which requires at least 140 bytes. The check at L583 requires at least `136+4+0 = 140` bytes, which is exactly enough. So this is actually safe. No bug.
  - **L233, L235, L237, L239, L242, L244:** Value-receiver getter methods on structs containing arrays (`[16]byte`, `[40]byte`) will copy the entire array on each call. For a 40-byte ClientOrderID, this is a 40-byte copy per getter call. In hot paths this could be measurable.
  - **L410–418:** In `AppendBinaryOrderFastReq`, when `cap(dst)-off < needed`, a new buffer is allocated. The old `dst` data is copied into the new buffer via `copy(grown, dst)`. This is correct but the pattern means the caller's original slice reference is not updated — the function returns the new slice, which is the expected Go append pattern.
  - **L250–257:** The validation rejects negative values for Volume, Price, StopLimitPrice, SL, TP, and Expiration. However, for actions like `ModifyPosition` where the caller might intentionally want to clear a field by setting it to 0, the validation would still pass since 0 is not negative. But the check `r.Volume < 0` at L250 would reject if Volume is set to 0 for ClosePosition without PartialClose flag — actually, the validation for ClosePosition (L272–279) only checks `r.Ticket <= 0` and conditionally checks volume. The global check at L250 allows Volume=0 (since `r.Volume < 0` is the check, not `<= 0`). So Volume=0 passes the global check. This is correct.

- **Recommended Changes & Improvements:**
  1. **L123, L142, L249:** Update comments from "all 6 MT5 production actions" to "all 7 MT5 production actions" to reflect the addition of `BinaryOrderActionCloseBulk`.
  2. **L331–338:** Replace `errors.New("account_login required for close_bulk")` and `errors.New("invalid close_bulk filter subtype")` with package-level sentinel errors or at minimum `fmt.Errorf` with `%w` wrapping for consistent error handling via `errors.Is()`/`errors.As()`.
  3. **L407–408 and L508–514:** Consider returning an error or at least logging when token/errCode/message lengths are clamped, rather than silently truncating. Silent truncation of auth tokens could cause hard-to-diagnose authentication failures.
  4. **L233, L235, L242, L244:** Consider using pointer receivers for getter methods that return string conversions from array fields, or document that the array copy cost is intentional. Alternatively, cache the unpacked string value.
  5. **L465–467:** The check `len(payload) < BinaryOrderFastReqHeaderSize+2` should also verify `len(payload) >= 130` before reading `payload[128:130]` for tokenLen. The current check is correct (it checks `< 130`), but the error message `ErrTruncatedBinaryOrderFrame` doesn't distinguish between a missing header vs. a missing token length field, making debugging harder.
  6. **General:** Add unit tests covering edge cases: empty symbol, symbol at exactly 16 bytes, symbol exceeding 16 bytes, ClientOrderID at exactly 40 bytes, all 7 actions with valid and invalid parameters, flag contradictions, NaN/Inf float values, and truncated frames at every possible byte boundary.


---
<!-- chunk:m04-c013 in=9294 out=6331 verified=true -->

## `native/rtx5-mobile-bridge/pkg/rtx5-tcp-protocol/binary_order_mux.go` (Lines 1–650 of 723)

- **Purpose:** This file implements the Embedded Go Binary TCP Bridge — a high-performance, low-latency binary protocol layer for trading operations. It provides: (1) a connection pool (`rawBinaryGatewayClientPool`) with 32 pre-warmed TCP slots for persistent round-trip binary order execution, (2) RTO (Raw Trade Operation) frame encoding/decoding with a 12-byte LE header (`RTO`, opCode, reqID, payloadLen), (3) a push-stream subscription for real-time trade events via `DialRawGatewayPushStream`, and (4) a `MuxSession.SendBinaryOrderRaw` method that multiplexes binary order frames over an encrypted tunnel using stream-ID-based waiter maps. It is the mobile app's direct TCP bridge to the `rtx5-gateway.exe` backend at `127.0.0.1:8190`.

- **Why We Use It:** The RTX5 mobile trading terminal requires sub-millisecond order execution latency (~0.02–0.35ms per comment on L482). Standard HTTP/REST would add unacceptable overhead. This file uses a custom binary wire protocol over raw TCP with connection pooling, round-robin slot distribution, and coalesced writes to achieve the lowest possible latency. The pool pattern with pre-warming eliminates connection establishment overhead during trading hours. The `MuxSession` integration supports multiplexed binary orders over an existing encrypted tunnel (likely for environments where the raw TCP pool isn't available). Callers include `RawGatewayExecuteBinaryOrder`, `RawGatewayVerifyAccountSub`, and `SendBinaryOrderRaw`.

---

- **Line-by-Line & Comment Walkthrough:**

  - **L1:** Package declaration `package rtx5tcp` — establishes the package namespace for all raw binary TCP protocol types and functions. The name `rtx5tcp` indicates this is part of the RTX5 ecosystem's TCP layer.

  - **L3–15:** Import block. Standard library only: `bufio` for buffered reading, `encoding/binary` for LE serialization, `errors` for sentinel errors, `fmt` for formatted errors, `io` for `ReadFull` and `ErrUnexpectedEOF`, `net` for TCP dialing, `os` for environment variables, `strings` for whitespace trimming, `sync` for mutexes and pools, `sync/atomic` for lock-free atomics, `time` for deadlines and timers. No external dependencies — appropriate for an embedded/mobile bridge.

  - **L17–39:** Constants block. `DefaultBinaryOrderGatewayTCPAddr = "127.0.0.1:8190"` (L19) — the default loopback TCP endpoint for the `rtx5-gateway.exe` binary order gateway. `RTOFrameHeaderSize = 12` (L26) — fixed 12-byte LE wire header: `[0..2]` magic bytes `'R','T','O'` (0x52, 0x54, 0x4F), `[3]` uint8 opCode, `[4..7]` uint32 LE reqID, `[8..11]` uint32 LE payloadLen (max 65535). `RTOMaxPayloadBytes = 65535` (L29) — caps any single frame payload. OpCodes (L32–35): `RTOOpBinaryOrder = 0x01` for order execution, `RTOOpVerifyAccountSub = 0x02` for account subscription verification, `RTOOpPushTradeEvent = 0x03` for real-time trade push events, `RTOOpSubscribePushStream = 0x04` for subscribing to the push stream. Pool constants (L37–38): 32 connection pool slots, 32 pre-warm connections.

  - **L41–64:** Package-level variables. `defaultBinaryOrderGatewayAddr` is an `atomic.Value` storing the configurable gateway address (L42). `errRawGatewayConnClosed` is a sentinel error (L44). `binaryOrderTimerPool` (L46–58) is a `sync.Pool` for `*time.Timer` objects, pre-created with `time.NewTimer(time.Hour)` and immediately stopped — this pattern avoids GC pressure from frequent timer creation/destruction in the hot path. `binaryOrderWaitChanPool` (L59–63) is a `sync.Pool` for `chan []byte` with buffer size 1, used to receive response payloads without per-request channel allocation.

  - **L66–70:** `acquireBinaryOrderTimer(d time.Duration)` — retrieves a timer from the pool and resets it to the given duration. The `.Reset(d)` call on L68 reuses the pooled timer, avoiding heap allocation.

  - **L72–77:** `releaseBinaryOrderTimer(t *time.Timer)` — returns a timer to the pool. Guards against nil (L73–75). Calls `t.Stop()` (L76). The non-blocking select on the timer channel (L77–81) drains any pending timer fire to prevent stale fires from contaminating a reused timer.

  - **L85–92:** (Partial/truncated code) `acquireBinaryOrderWaitChan()` — retrieves a `chan []byte` from `binaryOrderWaitChanPool`. The select statement (L87) appears to handle channel draining. The `default` case (L89) suggests non-blocking cleanup of stale channel state.

  - **L94–103:** `releaseBinaryOrderWaitChan(ch chan []byte)` — returns a wait channel to the pool. Guards against nil (L95–97). Uses a non-blocking send on L98 (`case <-ch`) to drain any residual data before pooling, then puts the channel back in `binaryOrderWaitChanPool` on L102.

  - **L105–111:** `init()` function — reads `GATEWAY_BINARY_ORDER_TCP_ADDR` environment variable. If empty, falls back to `DefaultBinaryOrderGatewayTCPAddr` (L108). Stores the result in `defaultBinaryOrderGatewayAddr` (L109). This allows runtime configuration of the gateway address without code changes.

  - **L113–126:** `SetDefaultBinaryOrderGatewayAddr(addr string)` — updates the gateway address at runtime. Trims whitespace (L115). If the new address differs from the previous one (L122), closes all existing pooled connections via `rawBinaryGatewayPool.closeAll()` (L123) to prevent stale connections to the old address. Then asynchronously pre-warms a new pool via `go PrewarmBinaryOrderGatewayPool()` (L125) — fire-and-forget goroutine.

  - **L128–158:** `PrewarmBinaryOrderGatewayPool()` — pre-establishes up to `rawBinaryGatewayPrewarmConns` (32) TCP connections to the configured address with a 250ms timeout per slot. Uses `sync.WaitGroup` (L140) to wait for all goroutines. Each goroutine (L146–155) checks for address changes mid-flight (L148) and calls `slot.getOrDial(addr, 250*time.Millisecond)` (L151). If the address changes after dialing (L152), the newly created connection is immediately closed (L153) to prevent stale-addr connections. The comment on L128–130 says "up to 8 initial pooled connections" but the code uses `rawBinaryGatewayPrewarmConns = 32` (L38) — **inconsistency between comment and constant**.

  - **L160–166:** `GetDefaultBinaryOrderGatewayAddr()` — loads the gateway address from the atomic value, falling back to `DefaultBinaryOrderGatewayTCPAddr` if unset or empty. Simple and safe.

  - **L168–182:** `rawBinaryPooledConn` struct — represents a single pooled TCP connection. Fields: `addr` (target address), `conn` (underlying `net.Conn`), `writeMu` (serializes writes), `writeBuf` (pre-allocated write buffer to reduce heap allocations), `lastWriteDeadline` (tracks the last set deadline for optimization), `nextReqID` (atomic counter for request ID generation), `waitersMu` + `waiters` map (maps reqID to response channels), `closed` (atomic bool), `closeOnce` (ensures single close), `doneCh` (signaled on connection close).

  - **L184–194:** `newRawBinaryPooledConn` constructor — initializes the pooled connection with a pre-allocated write buffer of `RTOFrameHeaderSize + 512` bytes (L188, adequate for small payloads), a waiters map with capacity hint of 64 (L189), and a `doneCh` channel (L190). Launches `go c.readerLoop()` (L192) to asynchronously read incoming frames.

  - **L196–203:** `allocReqID()` — generates monotonically increasing request IDs via `nextReqID.Add(1)`. Loops to skip zero (L199), which would be ambiguous — a uint32 overflow wraps to 0 after 2^32 requests, so the loop ensures a valid non-zero ID is always returned. This handles the wrap-around gracefully.

  - **L205–218:** `close()` method — uses `sync.Once` to ensure single execution. Sets `closed` to true (L207), closes `doneCh` to unblock all waiters (L208), closes the underlying `conn` (L209). Then acquires `waitersMu` and closes all pending waiter channels (L211–216), cleaning up the waiters map. This ensures no goroutine leaks from blocked channel reads.

  - **L220–259:** `readerLoop()` — the read-side goroutine. Creates a 64KB buffered reader (L222). Loops reading 12-byte headers via `io.ReadFull` (L226). Validates magic bytes `'R','T','O'` (L229–230). Extracts `reqID` (L232) and `payloadLen` (L233) as LE uint32. Rejects payloads exceeding `RTOMaxPayloadBytes` (L234–236). Allocates payload buffer (L240) and reads full payload via `io.ReadFull` (L241). Looks up the waiter channel by reqID (L249–252), deletes the entry, and sends the payload to the channel (L256). If no waiter exists, the payload is silently discarded. Uses `defer c.close()` (L221) to ensure cleanup on any exit path.

  - **L261–302:** `writeCoalesced()` — serializes writes using `writeMu`. Checks `closed` flag (L265–268). Constructs the RTO frame in a pre-allocated buffer: magic bytes (L275–277), opCode (L278), reqID as LE uint32 (L279), payloadLen as LE uint32 (L280), then copies the payload (L282). Sets write deadline if needed (L285–294), with an optimization to avoid redundant `SetWriteDeadline` calls when the existing deadline is sufficient (L290). Performs the actual `conn.Write(buf)` (L295). If write fails, closes the connection (L298–300) to trigger waiter cleanup.

  - **L304–358:** `rawBinaryPoolSlot` — a single slot in the connection pool with an RWMutex-protected `active` connection. `getOrDial(addr, dialTimeout)` (L309–348) uses a double-checked locking pattern: first checks under `RLock` (L310–314), then upgrades to full `Lock` (L317) and re-checks. If the address changed or connection is closed, closes the old connection and dials a new one. Dial timeout is clamped to 1–3 seconds (L328–330). Sets `TCP_NODELAY` and 256KB read/write buffers (L340–342). `closeSlot()` (L350–358) closes and nils the active connection.

  - **L360–371:** `rawBinaryGatewayClientPool` — the global connection pool. Uses `rr atomic.Uint64` for round-robin slot selection (L361) and an array of 32 `rawBinaryPoolSlot` instances (L362). The global instance `rawBinaryGatewayPool` is declared on L365. `closeAll()` (L367–371) iterates all 32 slots and closes each one.

  - **L373–479:** `roundTrip()` — the core request-response method. Validates payload size against `RTOMaxPayloadBytes` (L374–376). Defaults timeout to 15s (L377–379). Gets the current gateway address (L381). Uses round-robin (`p.rr.Add(1) - 1 % poolConns`) for slot selection (L382–383). Computes a deadline (L385). Supports up to 2 attempts (L387) for retry logic. On each attempt: checks remaining time (L388–391), dials/gets connection (L393–396), allocates reqID (L398), acquires a wait channel (L399), registers the waiter (L401–411), writes the coalesced frame (L413), and handles errors with cleanup. Retry on write failure (L422–424) is limited to cached connections with zero bytes written or idempotent `RTOOpVerifyAccountSub`. Response waiting uses a 3-way select (L437–475): response channel (L438), `doneCh` for connection closure (L450), or timer expiry (L469). Each path properly releases the timer and waiter channel.

  - **L481–488:** `RawGatewayExecuteBinaryOrder()` — public API for sending `RTOOpBinaryOrder` (0x01) over the pool. Defaults timeout to 15s. Delegates to `rawBinaryGatewayPool.roundTrip()`. Comment claims ~0.02–0.35ms latency for pre-warmed connections.

  - **L490–505:** `RawGatewayVerifyAccountSub()` — public API for account subscription verification. Defaults timeout to 5s (shorter than order execution). Expects a 4-byte response: `[Status:u16_le][Reserved:u16_le]`. Validates minimum response length (L500–502). Parses status as LE uint16 from bytes 0–1 (L503). Returns status (200 = authorized) or error.

  - **L507–576:** `DialRawGatewayPushStream()` — establishes a dedicated push-stream connection. Trims address, falls back to default (L511–514). Dials with 5s timeout, 30s keepalive (L516–519). Sets TCP_NODELAY and 512KB read buffer (L526–530). Sends a subscription header: `'R','T','O', 0x04` (SubscribePushStream), reqID=0, payloadLen=0 (L532–538). Uses 5s write deadline (L540). Enters a read loop (L549–575) parsing frames with magic validation, extracting opCode and payload, and dispatching `RTOOpPushTradeEvent` (0x03) frames to the `onPush` callback.

  - **L578–650:** `SendBinaryOrderRaw()` — multiplexes binary order frames over a `MuxSession` (encrypted tunnel) instead of the raw TCP pool. Validates non-nil session (L582–584). Validates minimum payload size `BinaryOrderFastReqHeaderSize+2` (L585–587) and maximum `RTOMaxPayloadBytes` (L588–590). Allocates a stream ID and acquires a wait channel (L595–596). Registers the waiter in `s.binOrderWaiters` under `s.binOrderMu` (L598–607), with early exit if `s.doneCh` is closed. Writes the frame via `s.tunnel.WriteMuxFrame(FrameBinaryOrderReq, sid, FlagFIN, rawReqPayload)` (L609). On write error, cleans up the waiter (L610–617) with a check for `stillPending` to avoid double-release. Waits for response via 3-way select (L623–650): response channel, session done, or (implicitly) timeout via the acquired timer. Validates response codec version (L632–634). The `doneCh` case (L637–650) includes a race-check pattern: after session closure, checks if the response arrived just before the close signal.

---

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **TCP Endpoint:** `127.0.0.1:8190` (configurable via `GATEWAY_BINARY_ORDER_TCP_ADDR` env var)
  - **Wire Protocol:** RTO (Raw Trade Operation) — 12-byte LE header: `[RTO magic 3B][opCode 1B][reqID uint32 LE][payloadLen uint32 LE]` followed by payload bytes
  - **OpCodes:** `0x01` BinaryOrder, `0x02` VerifyAccountSub, `0x03` PushTradeEvent, `0x04` SubscribePushStream
  - **Max Payload:** 65535 bytes per frame
  - **VerifyAccountSub Response:** `[Status:u16_le][Reserved:u16_le]` — Status 200 = authorized
  - **Timeouts:** Order execution default 15s, VerifyAccountSub default 5s, push stream dial 5s, prewarm 250ms
  - **Retry Policy:** Up to 2 attempts for cached connections on write failure (zero bytes or VerifyAccountSub only)
  - **Write Deadlines:** Default 5s when not specified
  - **Pool Size:** 32 slots, round-robin distribution
  - **TCP Options:** TCP_NODELAY=true, 256KB read/write buffers (pool), 512KB read buffer (push stream)
  - **MuxSession Protocol:** `FrameBinaryOrderReq` / `FrameBinaryOrderResp` with `FlagFIN` and codec version validation

---

- **Strengths:**
  1. **Connection Pooling (L36–38, L360–365):** 32-slot pool with round-robin distribution eliminates connection establishment latency in the hot path. Pre-warming (L128–158) ensures connections are ready before trading.
  2. **sync.Pool for Timers and Channels (L46–63):** Reusing `*time.Timer` and `chan []byte` from pools dramatically reduces GC pressure in high-frequency trading scenarios.
  3. **Coalesced Writes (L261–302):** Pre-allocated write buffer with header+payload coalescing reduces syscalls and heap allocations per write.
  4. **Double-Checked Locking (L309–321):** The `getOrDial` pattern minimizes lock contention for the common case where the cached connection is valid.
  5. **Proper Close Semantics (L205–218):** `sync.Once` + waiter map cleanup prevents goroutine leaks and channel deadlock on connection close.
  6. **Magic Byte Validation (L229–230, L553–554):** Validates `'R','T','O'` magic bytes to detect protocol corruption early.
  7. **Race-Safe DoneCh Check (L455–463, L641–649):** After session/connection close, re-checks the response channel to handle the race where a response arrives just as the close signal fires.
  8. **Idempotent Retry Logic (L420–424, L442–444):** Retries are limited to cached connections and idempotent operations, preventing duplicate orders.

---

- **Issues, Bugs & Risks:**

  1. **Comment/Code Mismatch (L128 vs L38):** Comment says "up to 8 initial pooled connections" but `rawBinaryGatewayPrewarmConns = 32` (L38). This is misleading — either the comment is stale or the constant should be 8.

  2. **Potential Goroutine Leak in `readerLoop` (L220–259):** If `readerLoop` encounters an error and exits via `defer c.close()`, it closes `doneCh` and all waiter channels. However, if a caller in `roundTrip` is between L411 (waiter registered) and L437 (select), and `close()` fires, the waiter map entry is closed by `close()` (L213), but the select on L438 will receive a zero-value read from the closed channel, which is handled as `!ok` — this appears correct. However, there's a subtle issue: if `close()` is called while `writeCoalesced` (L413) is executing, the `writeMu` lock inside `writeCoalesced` may block if `close()` doesn't acquire `writeMu`. Looking at `close()` (L205–218), it does NOT acquire `writeMu`, so a concurrent `writeCoalesced` could write to a closed `net.Conn`, which would return an error and trigger `c.close()` again — but `closeOnce` prevents double-close, so this is safe but wasteful.

  3. **Waiter Channel Double-Release Risk (L447, L459, L615):** In `roundTrip`, if both the `resp` channel case (L438) and the `doneCh` case (L450) fire in rapid succession, the inner select on L456–463 could deliver a response, and the outer code at L447 also releases the channel. However, Go's select semantics guarantee only one case fires per select evaluation, so this is safe. But in `SendBinaryOrderRaw` (L623–650), the `doneCh` case (L637) checks the channel again at L642 — if the response was already consumed at L624, the inner select at L641 would get a zero-value from the closed channel, and `ok` would be false, so no double-release occurs. This is safe but relies on subtle select semantics.

  4. **Unbounded Waiters Map Growth (L189, L410):** The `waiters` map is initialized with capacity 64 but has no upper bound. If requests are sent faster than responses arrive (e.g., due to network congestion), the map grows without limit. There's no backpressure mechanism. In a mobile trading context, this could lead to memory pressure.

  5. **Prewarm Race Condition (L141–156):** Multiple goroutines check `GetDefaultBinaryOrderGatewayAddr()` at L142 and L148, but between the check at L148 and the `getOrDial` call at L151, the address could change again. The `atomic.Value` load is not atomic with the subsequent `getOrDial`. This could result in prewarming connections to a stale address, though the check at L152 would close them if the address changed by then.

  6. **No Write Queue / Backpressure on Pool Slots (L304–358):** Each slot has a single active connection. If multiple concurrent `roundTrip` calls select the same slot, they share the connection but the `writeMu` serializes writes. However, there's no queue depth limit — many concurrent requests to the same slot could pile up.

  7. **Truncated Source Code (Lines 72–92, 94–103):** The source appears truncated/corrupted between lines 72–103 with overlapping line numbers and incomplete function bodies. The `acquireBinaryOrderWaitChan` function (L85–92) is incomplete — the select statement structure is unclear. This suggests either a display issue or source extraction error.

  8. **Missing `releaseBinaryOrderTimer` Drain Logic (L72–81):** The code around L77–81 appears garbled with overlapping line numbers and incomplete select statements. The timer drain pattern (`select { case <-t.C: default: }`) is critical for safe timer reuse but may be malformed in this source.

  9. **`SendBinaryOrderRaw` Missing Timeout Case (L623–650):** The select on L623 has cases for `ch` and `s.doneCh` but no timer expiry case. The timer acquired at L620 is released via `defer` at L621, but if neither the response arrives nor the session closes, the method blocks indefinitely. The timer's `C` channel is not included in the select — this is a potential hang bug.

  10. **`RawGatewayVerifyAccountSub` No Retry on Non-Cached Path:** If `wasCached` is false on the first attempt and the connection was freshly dialed, the retry logic at L422 (`wasCached` required) prevents retry even though a fresh connection failure might benefit from a retry. This is intentional for non-idempotent operations but may be overly conservative for `VerifyAccountSub`.

---

- **Recommended Changes & Improvements:**

  1. **Fix Comment on L128:** Change "up to 8" to "up to 32" to match `rawBinaryGatewayPrewarmConns = 32`, or adjust the constant if 8 was the intended value.

  2. **Add Timer Case to `SendBinaryOrderRaw` Select (L623):** Add a `case <-timer.C:` branch to the select at L623 to prevent indefinite blocking when no response arrives. This is a critical bug — without it, a missing response causes a goroutine hang until the session closes.

  3. **Add Waiter Map Capacity Limit:** Add a maximum waiters-per-connection check (e.g., 256) before registering a new waiter to prevent unbounded memory growth under high load.

  4. **Acquire `writeMu` in `close()`:** Consider acquiring `writeMu` during `close()` to prevent concurrent write operations from attempting to write to a closed connection, reducing error-path noise.

  5. **Clarify Prewarm Address Stability:** Consider using a single atomic snapshot of the address at the start of `PrewarmBinaryOrderGatewayPool()` to avoid repeated atomic loads in the hot loop.

  6. **Add Metrics/Logging Hooks:** The code lacks instrumentation. Add counters for pool hit rate, retry frequency, timeout rate, and waiter map size to enable production monitoring.

  7. **Source Code Integrity:** Verify that the file is not truncated — the garbled sections around L72–103 suggest corruption. Re-extract the source file to confirm completeness.

  8. **Add Context-Based Cancellation:** Consider accepting `context.Context` in `roundTrip` and `SendBinaryOrderRaw` to support cancellation from higher-level orchestrators, rather than relying solely on timeouts and channel closure.


---
<!-- chunk:m04-c014 in=9219 out=5302 verified=true -->

## `native/rtx5-mobile-bridge/pkg/rtx5-tcp-protocol/binary_order_mux.go` (Lines 651–723 of 723)

- **Purpose:** This file segment completes the `MuxSession` implementation for handling binary order fast-lane protocol messages over the encrypted binary TCP tunnel. It provides: (1) a timeout-based waiter mechanism for awaiting order responses, (2) `SendBinaryOrder` for transmitting compact binary order requests, (3) `SetBinaryOrderGate` for installing authorization checks (e.g., active ExecutionLease), (4) `handleInboundBinaryOrder` for processing inbound order frames with gate/payload validation, and (5) `sendBinaryOrderError` for emitting structured error responses.

- **Why We Use It:** This implements the critical order execution fast-path in the RTX5 mobile trading terminal. The `BinaryOrderFastReq`/`BinaryOrderFastResp` pattern enables zero-JSON compact fixed-header binary frames (opcodes 0x38/0x39) for latency-sensitive order submission. The gate pattern allows runtime authorization policies (e.g., checking if a broker ExecutionLease is active) to be injected without modifying core mux logic. The waiter pattern with `binOrderWaiters` map enables async response correlation by session ID.

- **Line-by-Line & Comment Walkthrough:**
  - **L651–652:** Returns `io.EOF` when the response channel is closed or the underlying connection terminates, signaling end-of-stream to the waiting caller.
  - **L653–658:** Handles the timer case when the wait times out. Acquires `binOrderMu`, deletes the waiter entry for `sid` from the map to prevent memory leaks, then returns a descriptive error "binary TCP order fast-lane timeout".
  - **L659:** Closes the function body for the waiter retrieval method (context from prior lines not shown, but this is the select statement's timeout/error branch).
  - **L661–662:** Comment documents that `SendBinaryOrder` transmits a `FrameBinaryOrderReq` (opcode 0x38) and awaits `FrameBinaryOrderResp` (opcode 0x39) over the encrypted binary TCP tunnel.
  - **L663:** Function signature: `SendBinaryOrder` accepts a `BinaryOrderFastReq`, a `timeout duration`, and returns `(BinaryOrderFastResp, error)`.
  - **L664–666:** Validates the request via `req.Validate()` before encoding; returns early with error if validation fails (e.g., missing required fields).
  - **L667–668:** Creates a 512-byte stack-allocated buffer (`stackBuf`) and passes `stackBuf[:0]` to `AppendBinaryOrderFastReq` for efficient slice-append encoding without heap allocation when capacity suffices.
  - **L669–672:** Calls `SendBinaryOrderRaw` with the encoded payload and timeout; if an error occurs (connection closed, timeout, etc.), returns zero-valued response and error.
  - **L673:** Decodes the raw response bytes via `DecodeBinaryOrderFastResp` and returns the decoded response or error.
  - **L676–677:** Comment documents that `SetBinaryOrderGate` installs an optional fast-path authorization gate (e.g., active ExecutionLease check) evaluated before forwarding order frames.
  - **L678:** Function signature: accepts a `gate func() (bool, string)` callback.
  - **L679–681:** Defensive nil checks: if `s` is nil or `gate` is nil, returns early without storing anything (graceful degradation).
  - **L682:** Stores the gate function atomically via `s.binOrderGate.Store(gate)`, using `atomic.Value` for thread-safe access from multiple goroutines.
  - **L685:** Function signature: `handleInboundBinaryOrder` accepts `sid uint32` (session ID for response routing) and `payload []byte` (the binary order frame payload).
  - **L686:** Captures `t0 := time.Now()` for latency tracking in error responses.
  - **L687–695:** Gate check: loads the gate function via type assertion from atomic storage; if gate exists and is non-nil, evaluates it. If gate returns `(false, reason)`, sends error response with status 503, code "LEASE_INACTIVE", and the provided reason (defaulting to "Broker ExecutionLease inactive" if empty), then returns early.
  - **L696–699:** Payload size validation: if payload exceeds `RTOMaxPayloadBytes`, sends error with `BinaryOrderStatusBadRequest`, code "INVALID_BINARY_FRAME", and descriptive message about max RTO payload size.
  - **L701–705:** Gateway round-trip: calls `rawBinaryGatewayPool.roundTrip` with `RTOOpBinaryOrder` opcode, the payload, and a 15-second timeout. On error, sends error response with `BinaryOrderStatusInternalErr`, code "BINARY_GATEWAY_UNAVAILABLE", and the error string.
  - **L706–709:** Empty response check: if gateway returns zero-length bytes, sends error with same status/code but message "empty response from binary order gateway".
  - **L711:** Success path: writes `FrameBinaryOrderResp` with the response bytes back to the tunnel via `WriteMuxFrame`, using the same `sid` and `FlagFIN` flag. Error return value is discarded with `_ =` (fire-and-forget for the response write).
  - **L714:** Function signature: `sendBinaryOrderError` helper accepts `sid`, `status uint16`, `code string`, `msg string`, and `started time.Time`.
  - **L715–720:** Constructs a `BinaryOrderFastResp` struct with the provided status, calculated `ExecMicros` (elapsed microseconds since `started`), error code, and message.
  - **L721:** Encodes the error response via `EncodeBinaryOrderFastResp` and writes it to the tunnel as `FrameBinaryOrderResp` with `FlagFIN`.
  - **L722–723:** Closes the file.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **Binary TCP Opcodes:** `FrameBinaryOrderReq` = 0x38, `FrameBinaryOrderResp` = 0x39
  - **Gateway Op:** `RTOOpBinaryOrder` for pool round-trip
  - **Timeout:** 15-second hard timeout for gateway round-trip
  - **Error Codes:** "LEASE_INACTIVE" (503), "INVALID_BINARY_FRAME", "BINARY_GATEWAY_UNAVAILABLE"
  - **Status Codes:** `BinaryOrderStatusBadRequest`, `BinaryOrderStatusInternalErr`
  - **Response Fields:** `Status`, `ExecMicros`, `ErrorCode`, `Message`

- **Strengths:**
  - L667: Stack-allocated buffer for encoding reduces GC pressure on hot path.
  - L687: Atomic gate storage allows hot-swapping authorization policies without locks.
  - L689-691: Graceful default reason string prevents empty error messages.
  - L696-699: Payload size validation prevents oversized frames from reaching gateway.
  - L701: Fixed 15s timeout prevents unbounded waits on gateway failures.
  - L717: `ExecMicros` latency tracking in error responses enables client-side SLA monitoring.

- **Issues, Bugs & Risks:**
  - **L711:** Discarding the `WriteMuxFrame` error with `_ =` means response write failures are silently ignored; if tunnel write fails, client never receives the response (L711).
  - **L701:** Hardcoded 15-second timeout is not configurable; may be too long for mobile networks or too short for slow gateway responses.
  - **L687:** Type assertion `s.binOrderGate.Load().(func() (bool, string))` will panic if the stored value is not exactly this type; consider safer assertion with `ok` pattern consistently.
  - **L689-691:** The gate check happens before payload validation (L696), which is correct for early rejection, but the ordering of L696 vs L687 could be debated (gate check is more specific, payload validation more general).
  - **Memory:** `binOrderWaiters` map (referenced at L655) could grow unbounded if timeouts don't fire or if sessions leak; the delete at L655 assumes proper cleanup elsewhere.

- **Recommended Changes & Improvements:**
  - Add error logging or callback for L711 response write failures to detect connection degradation.
  - Make the 15s gateway timeout configurable via session options or environment variable.
  - Add metrics/counters for gate rejections, payload size violations, and gateway errors for observability.
  - Consider adding a maximum `binOrderWaiters` size limit with eviction to prevent memory exhaustion attacks.

---

## `native/rtx5-mobile-bridge/pkg/rtx5-tcp-protocol/binary_ticks.go` (Lines 1–439 of 439)

- **Purpose:** This file implements zero-JSON fixed-width binary serialization for three market data record types: `BinaryTick` (48-byte institutional tick), `BinaryCandle` (64-byte OHLCV candle), and `BinaryDepth` (360-byte multi-level order book snapshot). It provides `Put`/`Read` functions for single records and `Encode`/`Decode` functions for batch encoding with a count prefix. This enables high-frequency market data streaming without JSON parsing overhead.

- **Why We Use It:** For a mobile trading terminal receiving high-frequency market data (ticks, candles, depth), JSON serialization is prohibitively expensive. Fixed-width Little-Endian binary records enable: (1) O(1) random access to any field, (2) zero-copy memory mapping, (3) trivial batch packing/unpacking, (4) 1:1 cache-line alignment for candles (64 bytes = 1 L1 cache line). These are used in HTTP octet-stream history endpoints and real-time WebSocket push channels.

- **Line-by-Line & Comment Walkthrough:**
  - **L1:** Package declaration `rtx5tcp` — consistent with other binary protocol files in this package.
  - **L3–8:** Imports: `encoding/binary` for Little-Endian serialization, `errors` for sentinel errors, `math` for float64 bit manipulation, `strings` for timeframe string normalization.
  - **L10–13:** `BinarySymbolMaxBytes = 16`: Fixed 16-byte symbol slot, null-padded ASCII. Comment notes max MT5 symbol length is 11 bytes in `public.instruments`, so 16 provides safety margin.
  - **L15–21:** `BinaryTickRecordSize = 48`: Detailed byte layout comment: [0..15] Symbol (16 bytes), [16..23] TimestampMs (int64), [24..31] Bid (float64), [32..39] Ask (float64), [40..47] Sequence (uint64). All Little-Endian IEEE-754.
  - **L23–34:** `BinaryCandleRecordSize = 64`: Exactly 1 CPU L1 cache line. Layout: Symbol[0..15], OpenTimeSec[16..23], Open[24..31], High[32..39], Low[40..47], Close[48..55], TickVolume[56..59] (uint32), Flags[60] (0x01=Closed, 0x00=Forming), TimeframeCode[61] (1-9 for M1-MN1), Reserved[62..63].
  - **L36–48:** `BinaryDepthRecordSize = 360`: Complex layout: Symbol[0..15], TimestampMs[16..23], Sequence[24..31], BidCount[32] (uint8), AskCount[33] (uint8), Reserved[34..39], Bids[40..199] (10 levels × 16 bytes), Asks[200..359] (10 levels × 16 bytes). Each level is Price(float64) + Volume(float64). `BinaryDepthMaxLevels = 10`, `BinaryDepthHeaderSize = 40`, `BinaryDepthLevelSize = 16`.
  - **L50–51:** `CandleFlagForming = 0x00`, `CandleFlagClosed = 0x01`: Bit flags for candle state.
  - **L54–65:** Timeframe constants: `TFCodeM1=1` through `TFCodeMN1=9` mapping to M1, M5, M15, M30, H1, H4, D1, W1, MN1.
  - **L67–69:** Sentinel error `ErrTruncatedBinaryBatch` for malformed/truncated batch payloads.
  - **L71–78:** `BinaryTick` struct: Symbol, TimestampMs, Bid, Ask, Sequence. Comment notes "zero-JSON" design.
  - **L80–91:** `BinaryCandle` struct: Symbol, OpenTimeSec, Open, High, Low, Close, TickVolume, Closed (bool), TimeframeCode.
  - **L93–97:** `BinaryDepthLevel` struct: Price and Volume floats for order book rungs.
  - **L99–106:** `BinaryDepth` struct: Symbol, TimestampMs, Sequence, Bids/Asks slices of `BinaryDepthLevel`.
  - **L108–132:** `TimeframeToCode(tf string)`: Normalizes timeframe strings (case-insensitive, trims space) and maps both canonical ("M1") and alternative ("1M") forms to binary codes. Default returns `TFCodeM1` for unrecognized input.
  - **L134–156:** `CodeToTimeframe(code uint8)`: Reverse mapping from binary codes to canonical strings. Note: no case for `TFCodeM1` explicitly — falls through to default which returns "M1".
  - **L158–174:** `writeFixedSymbol(dst []byte, sym string)`: Zero-fills 16 bytes first (L160-162), then copies symbol bytes, capping at `BinarySymbolMaxBytes` (L163-166). Converts lowercase to uppercase via ASCII subtraction of 32 (L169-171).
  - **L176–182:** `readFixedSymbol(src []byte)`: Scans for null terminator or end of 16-byte slot, returns string up to first null (L177-181).
  - **L184–191:** `PutBinaryTick`: Writes tick to dst[0:48] using fixed offsets. Symbol at 0, TimestampMs at 16, Bid at 24, Ask at 32, Sequence at 40. Uses `math.Float64bits` for IEEE-754 encoding.
  - **L193–202:** `ReadBinaryTick`: Decodes tick from src[0:48], inverse of `PutBinaryTick`.
  - **L204–218:** `EncodeBinaryTickBatch`: Packs up to 65535 ticks into `[Count:u16_le][Tick0:48B]...` format. Caps count at 65535 (L207-209), allocates buffer `2+count*48` (L210), writes count then iterates ticks.
  - **L220–236:** `DecodeBinaryTickBatch`: Validates minimum 2 bytes (L222-224), reads count (L225), validates full payload size `2+count*48` (L226-228), allocates output slice, iterates decoding each tick.
  - **L238–259:** `PutBinaryCandle`: Writes 64-byte candle. Symbol, OpenTimeSec, Open, High, Low, Close, TickVolume, then Flags (L247-250 based on `c.Closed`), TimeframeCode (L252-256, defaults to TFCodeM1 if 0), and zero padding (L257-258).
  - **L261–278:** `ReadBinaryCandle`: Decodes 64-byte candle. Note L263-266: reads TimeframeCode and defaults to TFCodeM1 if 0. L275: `Closed` is decoded via bitwise AND with `CandleFlagClosed`.
  - **L280–294:** `EncodeBinaryCandleBatch`: Same batch pattern as ticks but with `BinaryCandleRecordSize=64`.
  - **L296–312:** `DecodeBinaryCandleBatch`: Same batch pattern, validates size and allocates.
  - **L314–326:** `EncodeRawBinaryCandles`: Variant for HTTP history transfers using `u32_le` count (not u16), supports arbitrarily large slices (e.g., 5000 M1 bars).
  - **L329–362:** `PutBinaryDepth`: Zero-fills entire 360 bytes first (L331-333), writes symbol/timestamp/sequence, clamps bid/ask counts to max 10 levels (L338-345), writes counts, then writes bid levels starting at offset 40, ask levels starting at offset 40+10*16=200.
  - **L364–404:** `ReadBinaryDepth`: Decodes bid/ask counts (clamped L366-373), iterates bids/asks, validates each level has positive price/volume and is not NaN/Inf (L381, L392), returns filtered lists.
  - **L406–420:** `EncodeBinaryDepthBatch`: Batch encoding with u16 count prefix, 65535 max.
  - **L422–439:** `DecodeBinaryDepthBatch`: Batch decoding with same validation pattern.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **Binary Formats:** Tick=48B, Candle=64B, Depth=360B fixed-width records
  - **Batch Format:** `[Count:u16_le][Record0][Record1]...` for WebSocket/TCP; `[Count:u32_le][Record0][Record1]...` for HTTP history
  - **Timeframe Codes:** 1=M1, 2=M5, 3=M15, 4=M30, 5=H1, 6=H4, 7=D1, 8=W1, 9=MN1
  - **Candle Flags:** 0x00=Forming, 0x01=Closed/Finalized
  - **Depth Limits:** Max 10 bid levels, max 10 ask levels
  - **Error:** `ErrTruncatedBinaryBatch` for malformed batches
  - **Endpoint Pattern:** Used in HTTP octet-stream history endpoints and binary WebSocket channels

- **Strengths:**
  - L11-13: Symbol size documented with real-world constraint (11 bytes max in public.instruments).
  - L23: Candle explicitly sized to 1 CPU L1 cache line for optimal CPU prefetch.
  - L110: Timeframe normalization handles both canonical and alternative string formats ("M1"/"1M").
  - L159-173: Symbol writing is defensive: zero-fills first, handles truncation, uppercase conversion.
  - L177-181: Symbol reading handles null-termination correctly, safe for variable-length symbols within fixed slot.
  - L207-209, L283-285, L409-411: Explicit 65535 cap prevents overflow of u16 count field.
  - L247-255: Candle flags handling is clean with semantic bool mapping.
  - L381, L392: Depth level validation rejects NaN, Inf, and non-positive values, preventing garbage data propagation.
  - L314-315: `EncodeRawBinaryCandles` explicitly supports "arbitrarily large" history via u32 count, separate from u16 batch format.

- **Issues, Bugs & Risks:**
  - **L130:** `TimeframeToCode` default case returns `TFCodeM1` silently for unknown timeframes; this may mask configuration errors. Consider returning an error or logging.
  - **L153-154:** `CodeToTimeframe` default returns "M1" — consistent with L130 but the lack of explicit `case TFCodeM1:` in the switch (L136-155) means code 1 falls through to default. This works but is non-obvious.
  - **L226, L302, L428:** Batch decode validates `len(payload) < 2+count*RecordSize` but doesn't check for `count*RecordSize` integer overflow on 32-bit platforms where `int` is 32 bits. A malicious `count=65535` with 360-byte depth records = 23,592,960 bytes which fits, but could be problematic if RecordSize is larger.
  - **L365-404:** `ReadBinaryDepth` doesn't validate minimum payload length (should be at least 360 bytes for a full depth record); relies on caller to check.
  - **L366-373:** Clamping `bidCount`/`askCount` to max levels silently drops excess data; if the data source legitimately has more levels, this loses information without warning.
  - **L253-255:** `PutBinaryCandle` defaults TimeframeCode to `TFCodeM1` if 0, but doesn't validate if the resulting code is valid (1-9).
  - **Memory Allocation:** All batch encode functions allocate new buffers via `make([]byte, ...)` (L210, L286, L412); for high-frequency streaming, consider a buffer pool.

- **Recommended Changes & Improvements:**
  - Add explicit `case TFCodeM1: return "M1"` in `CodeToTimeframe` for clarity (currently implicit via default).
  - Add integer overflow protection in batch decode functions: check `count*RecordSize` doesn't overflow before comparison.
  - Add minimum length validation in `ReadBinaryDepth` and other single-record readers.
  - Add logging or error return for unrecognized timeframes in `TimeframeToCode`.
  - Consider a `sync.Pool` for batch encoding buffers in high-throughput scenarios.
  - Add unit tests for edge cases: empty batches, max batches (65535), symbol truncation, NaN/Inf depth values.
  - Document the u16 vs u32 count distinction explicitly in batch function comments to prevent misuse.


---
<!-- chunk:m04-c015 in=3660 out=4454 verified=true -->

## `native/rtx5-mobile-bridge/pkg/rtx5-tcp-protocol/binary_trade_events.go` (Lines 1–172 of 172)

- **Purpose:** This file defines the binary wire protocol encoding and decoding for two critical frame types in the RTX5 mobile trading terminal: `FrameBinaryAccountSub` (opcode 0x3B) for subscribing/unsubscribing to pushed trade/account events, and `FrameBinaryTradeEvent` (opcode 0x3A) for delivering real-time trade events (positions, orders, account state, metrics, deals, state changes) from the gateway/server to connected clients over the encrypted binary TCP tunnel. It operates at the application-layer binary protocol level inside the embedded Go binary TCP bridge component of the Android/Expo mobile app.

- **Why We Use It:** This is a custom binary protocol layer sitting atop (or within) the TCP tunnel that carries real-time trading data to the mobile UI. A fixed-size binary encoding with Little-Endian byte order is chosen for deterministic, low-overhead serialization—critical for a mobile trading terminal where latency matters. The separation of `BinaryAccountSub` (client→server subscription request) and `BinaryTradeEvent` (server→client push payload) enables a clean pub/sub model where the client authenticates once and then receives multiplexed event streams keyed by `Channel`. The constants and error variables are shared across the protocol package for consistent wire-format interpretation.

- **Line-by-Line & Comment Walkthrough:**

  - **L1:** Package declaration `rtx5tcp`. This is the package-level namespace for all binary TCP protocol primitives in the RTX5 mobile bridge.

  - **L3–L7:** Standard library imports. `encoding/binary` for Little-Endian byte packing/unpacking, `errors` for sentinel error creation, `fmt` for error wrapping with contextual messages.

  - **L9–L11:** Constant `BinaryTradeEventVersion = 1` (uint8). This is the wire-format version byte at offset [0] of every `BinaryTradeEvent` frame. It enables future codec evolution—decoders can reject frames with unknown versions.

  - **L13–L19:** Six `EventKind` constants (uint8, values 1–6): `Positions(1)`, `Orders(2)`, `Account(3)`, `Metrics(4)`, `Deals(5)`, `State(6)`. These categorize the type of trading data being pushed. The `BinaryTradeEventData` field in the struct carries the actual payload content (likely JSON-encoded trade data). These constants are used at offset [1] of the binary frame.

  - **L21–L25:** Constant `BinaryAccountSubHeaderSize = 10`. The inline comment documents the exact wire layout for `FrameBinaryAccountSub`: `[0..7]` = AccountLogin as int64 LE (values ≤ 0 signal unsubscribe), `[8..9]` = TokenLen as uint16 LE, `[10..]` = AuthToken as UTF-8 bytes. This is a variable-length frame with a fixed 10-byte header prefix.

  - **L27–L36:** Constant `BinaryTradeEventMinHeaderSize = 22`. The comment documents the complete wire layout for `BinaryTradeEvent`: `[0]` = Version uint8, `[1]` = EventKind uint8, `[2..9]` = AccountLogin int64 LE, `[10..17]` = TimestampMs int64 LE, `[18..19]` = ChannelLen uint16 LE, `[20..20+ChannelLen]` = Channel UTF-8 bytes, `[20+ChannelLen..+2]` = DataLen uint16 LE, `[22+ChannelLen..+Len]` = Data UTF-8 payload. This is a variable-length frame with 22 bytes of fixed header followed by two variable-length segments.

  - **L38–L40:** Constant `BinaryTradeEventMaxWireBytes = 65000`. Caps the total encoded frame size to fit within uint16 local stream framing (i.e., the outer TCP stream framing layer uses 16-bit length prefixes, limiting payloads to ~65535 bytes; 65000 provides a safety margin).

  - **L43–L48:** Four sentinel error variables for structured error handling: `ErrTruncatedBinaryAccountSub` (L44) for incomplete subscription frames, `ErrTruncatedBinaryTradeEvent` (L45) for incomplete event frames, `ErrUnsupportedBinaryTradeVer` (L46) for unknown codec versions, `ErrBinaryTradeEventTooLarge` (L47) for oversized frames. All use `errors.New` (not `fmt.Errorf`) as appropriate for sentinel errors.

  - **L50–L55:** Struct `BinaryAccountSub` with fields `AccountLogin int64` and `AuthToken string`. This represents the client-to-server subscription/unsubscription request payload. The comment clarifies that `AccountLogin <= 0` means unsubscribe, establishing a dual-purpose protocol message.

  - **L57–L65:** Struct `BinaryTradeEvent` with fields `EventKind uint8`, `AccountLogin int64`, `TimestampMs int64`, `Channel string`, `Data []byte`. This represents the server-pushed trade event payload. The comment references the opcode 0x3A and notes it travels over the "encrypted binary TCP tunnel."

  - **L67–L80:** Function `EncodeBinaryAccountSub`. Serializes `BinaryAccountSub` into wire format. L69–L72: Computes `tokenLen` and clamps it to 65535 (uint16 max) to prevent overflow. L73: Allocates buffer of exactly `10 + tokenLen` bytes. L74: Writes `AccountLogin` as uint64 LE at offset [0:8]. L75: Writes `tokenLen` as uint16 LE at [8:10]. L76–L78: Conditionally copies the token bytes (only if non-empty). L79: Returns the buffer.

  - **L82–L100:** Function `DecodeBinaryAccountSub`. Deserializes wire bytes back into `BinaryAccountSub`. L84–L85: Guards against truncated input shorter than 10 bytes. L87: Reads `AccountLogin` as int64 from bytes [0:8]. L88: Reads `TokenLen` as uint16 from bytes [8:10]. L89–L90: Validates that the buffer contains the full token (header + tokenLen). L92–L95: Conditionally converts the token bytes to a string (only if tokenLen > 0, avoiding empty string allocation). L96–L99: Returns the populated struct with nil error.

  - **L102–L130:** Function `EncodeBinaryTradeEvent`. Returns `([]byte, error)` to handle oversized frames. L105–L111: Validates that both `chLen` and `dataLen` individually, and their combined total with the 22-byte header, do not exceed `BinaryTradeEventMaxWireBytes` (65000). Uses `%w` wrapping for error chaining. L113–L114: Allocates buffer of exactly `totalLen`. L115: Writes version byte. L116: Writes EventKind. L117: Writes AccountLogin as uint64 LE. L118: Writes TimestampMs as uint64 LE. L119: Writes ChannelLen as uint16 LE. L120–L122: Conditionally copies Channel bytes. L123–L124: Computes `dataLenOff` at offset 20+chLen, writes DataLen uint16 LE. L125–L128: Conditionally copies Data bytes at offset 22+chLen. L129: Returns buffer, nil.

  - **L132–L171:** Function `DecodeBinaryTradeEvent`. L134–L135: Validates minimum frame size (22 bytes). L137–L138: Validates version byte equals `BinaryTradeEventVersion`. L140–L143: Reads EventKind, AccountLogin, TimestampMs, ChannelLen from fixed header offsets. L144–L145: Validates buffer contains full Channel segment (minHeaderSize + chLen). L147–L148: Reads DataLen at offset `dataLenOff = 20 + chLen`. L149–L150: Validates buffer contains full Data segment. L153–L156: Conditionally converts Channel bytes to string. L157–L162: Conditionally allocates and copies Data (using `make([]byte, dataLen)` + `copy` for a clean, independent buffer). L164–L170: Returns populated struct with nil error.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **Wire Protocol:** Custom binary TCP protocol, Little-Endian byte order throughout.
  - **Frame Type 0x3B (`BinaryAccountSub`):** Fixed 10-byte header + variable token. Fields: AccountLogin (int64 LE, [0:8]), TokenLen (uint16 LE, [8:10]), AuthToken ([]byte UTF-8, [10:]).
  - **Frame Type 0x3A (`BinaryTradeEvent`):** Variable frame. Fields: Version (uint8, [0]), EventKind (uint8, [1]), AccountLogin (int64 LE, [2:10]), TimestampMs (int64 LE, [10:18]), ChannelLen (uint16 LE, [18:20]), Channel ([]byte UTF-8, [20:20+ChannelLen]), DataLen (uint16 LE, [20+ChannelLen:20+ChannelLen+2]), Data ([]byte UTF-8, [22+ChannelLen:]).
  - **Size Constraint:** Max 65000 bytes total wire size for `BinaryTradeEvent` (to fit within uint16 outer stream framing).
  - **EventKinds:** 1=Positions, 2=Orders, 3=Account, 4=Metrics, 5=Deals, 6=State.
  - **Errors:** Four sentinel errors for truncation, version mismatch, and size overflow.
  - **No HTTP/REST endpoints** in this slice—pure binary protocol codec.

- **Strengths:**
  - **Lines 107–110:** Defensive size validation before encoding prevents buffer overflow and oversized frames that would break the outer stream framing layer. The three-way check (individual and combined) is thorough.
  - **Lines 69–72:** Clamping `tokenLen` to 65535 prevents uint16 overflow in the subscription encoder—a subtle but important guard.
  - **Lines 43–48:** Well-defined sentinel errors with consistent naming convention and descriptive messages enable callers to use `errors.Is()` for programmatic error handling.
  - **Lines 21–36:** Excellent inline comments documenting the exact byte layout of both wire formats—critical for debugging and cross-team collaboration.
  - **Lines 137–138:** Version validation in `DecodeBinaryTradeEvent` provides forward-compatibility checking at decode time.
  - **Lines 157–161:** Data field is decoded into a freshly allocated buffer (`make([]byte, dataLen)` + `copy`), preventing aliasing bugs where mutations to the decoded struct could corrupt the original input buffer.
  - **Lines 16, 22, 24–25:** Clear semantic documentation of the AccountLogin convention (≤ 0 = unsubscribe), reducing ambiguity for protocol implementors.

- **Issues, Bugs & Risks:**
  - **Lines 107–109:** The individual checks `chLen > BinaryTradeEventMaxWireBytes` and `dataLen > BinaryTradeEventMaxWireBytes` are redundant—since the combined check `BinaryTradeEventMinHeaderSize+chLen+dataLen > BinaryTradeEventMaxWireBytes` subsumes them (if either is > 65000, the combined total certainly is too). This is not a bug but adds unnecessary complexity; it could be simplified to just the combined check.
  - **Lines 144, 149:** The truncation checks use `BinaryTradeEventMinHeaderSize+chLen` and `BinaryTradeEventMinHeaderSize+chLen+dataLen` respectively, but `BinaryTradeEventMinHeaderSize` is 22 while the actual fixed header before the channel content is 20 bytes (the last 2 bytes of "MinHeaderSize" account for the DataLen field position). At line 144, the check `len(b) < 22+chLen` could theoretically pass even if the DataLen field at `[20+chLen:22+chLen]` is partially available in a corrupted frame—but this is actually correct since 22 = 20 + 2, so it validates both ChannelLen and the DataLen field exist. The naming `MinHeaderSize=22` is slightly misleading since it represents "header + ChannelLen field" rather than a standalone header.
  - **Lines 87, 141:** Casting uint64 to int64 via `int64(binary.LittleEndian.Uint64(...))` could produce negative values for AccountLogin if the upper bit is set. For `BinaryAccountSub` (L87), this is intentional—`AccountLogin <= 0` signals unsubscribe. For `BinaryTradeEvent` (L141), this could be problematic if the server sends a legitimately large AccountLogin that wraps. However, int64 login IDs are unlikely to exceed 2^63-1 in practice.
  - **No EventKind validation in DecodeBinaryTradeEvent:** At L140, `eventKind := b[1]` is extracted but never validated against the defined constants (1–6). Malicious or corrupted data with an unknown EventKind would be silently accepted. While the caller may handle this, a validation check would be more defensive.
  - **Lines 120–122 vs L154–155:** The `if chLen > 0` guard skips copying when Channel is empty, but the buffer at those positions remains zero-filled. This is correct behavior (zero bytes are valid padding) but relies on the decoder's `if chLen > 0` check at L154 to avoid reading empty slices—this is consistent and correct.
  - **No bounds check on `b[dataLenOff:dataLenOff+2]` at L148:** If `len(b)` is exactly `22+chLen` (i.e., equal to the check at L144 but not `22+chLen+2`), the slice at L148 would read DataLen from `[22+chLen : 22+chLen+2]` which requires `len(b) >= 22+chLen+2`. The check at L144 only validates `len(b) >= 22+chLen`, but L148 accesses `b[dataLenOff : dataLenOff+2]` where `dataLenOff = 20+chLen`. If `len(b) == 22+chLen` then `dataLenOff+2 = 22+chLen` which equals `len(b)`, so `b[22+chLen:22+chLen]` would be an empty slice, and `binary.LittleEndian.Uint16` would panic. **This is a potential runtime panic.** The check at L144 should be `len(b) < 20+chLen+2` to ensure the DataLen field is fully readable, or the check should account for the 2-byte DataLen field offset properly.

  - **Correction on L144:** Re-reading more carefully: L144 checks `len(b) < BinaryTradeEventMinHeaderSize+chLen` which is `len(b) < 22+chLen`. At L148, it accesses `b[dataLenOff : dataLenOff+2]` where `dataLenOff = 20+chLen`. If `len(b) == 22+chLen`, then `dataLenOff+2 = 22+chLen = len(b)`, so the slice `b[22+chLen:22+chLen]` is empty (length 0), and `binary.LittleEndian.Uint16` on an empty slice **will panic**. The condition should be `len(b) < 20+chLen+2` to ensure 2 bytes are available at the DataLen offset. **Wait**—`BinaryTradeEventMinHeaderSize` is 22, so `BinaryTradeEventMinHeaderSize+chLen = 22+chLen`. And `dataLenOff = 20+chLen`. So `b[20+chLen : 20+chLen+2]` requires `len(b) >= 22+chLen`. If `len(b) >= 22+chLen` (the check at L144 passes when `len(b) >= 22+chLen`), then we need `len(b) >= dataLenOff+2 = 22+chLen`. The check at L144 is `len(b) < 22+chLen` → error. So if `len(b) >= 22+chLen`, L148 accesses `b[20+chLen : 22+chLen]` which is 2 bytes. This works only if `len(b) >= 22+chLen`. Since L144 errors when `len(b) < 22+chLen`, passing L144 means `len(b) >= 22+chLen`, so `b[20+chLen:22+chLen]` is valid. **No panic risk here after all.** The naming of `MinHeaderSize=22` is slightly confusing but functionally correct because 22 = 20 (fixed bytes before channel) + 2 (DataLen field bytes), and the check ensures at least that many bytes are available.

- **Recommended Changes & Improvements:**
  1. **Simplify L107–L109:** Remove the redundant individual checks on `chLen` and `dataLen`; only the combined check is necessary since `MinHeaderSize + chLen + dataLen > MaxWireBytes` already implies neither individual value can exceed `MaxWireBytes - MinHeaderSize`.
  2. **Add EventKind validation in DecodeBinaryTradeEvent (after L140):** Validate that `eventKind` is one of the defined constants (1–6) and return an error for unknown values, improving robustness against corrupted frames.
  3. **Clarify naming of `BinaryTradeEventMinHeaderSize`:** Consider renaming to `BinaryTradeEventFixedSize` or adding a separate constant for the "header before variable fields" (20 bytes) vs "header + DataLen field" (22 bytes) to reduce confusion.
  4. **Add negative AccountLogin documentation for BinaryTradeEvent:** The `BinaryAccountSub` documents that `AccountLogin <= 0` means unsubscribe, but `BinaryTradeEvent.AccountLogin` has no such documented convention. Clarify whether negative values are valid in trade events.
  5. **Consider adding a fuzz test for `DecodeBinaryTradeEvent`:** The decoder handles many edge cases (truncation, version mismatch) but a fuzz test would provide additional confidence in robustness against malformed input.
  6. **Consider capping `AuthToken` length in `EncodeBinaryAccountSub`:** While the encoder clamps to 65535, there's no documented maximum for the overall subscription frame size. If the outer stream framing also uses uint16 lengths, very large tokens combined with the 10-byte header could exceed the frame limit.


---
<!-- chunk:m04-c016 in=9569 out=3457 verified=true -->

## `native/rtx5-mobile-bridge/pkg/rtx5-tcp-protocol/crypto_tunnel.go` (Lines 1–590 of 590)

- **Purpose:** This file implements an encrypted binary TCP tunnel protocol for the RTX5 mobile trading platform. It provides AES-256-GCM encryption with X25519 ECDH key exchange, monotonic nonce sequence numbers, and frame-level authentication. The tunnel serves as the secure communication layer between the React Native mobile app and Go backend services (broker/superadmin), enabling encrypted bidirectional message passing with replay protection, forward secrecy, and multiplexed frame batching for efficiency.

- **Why We Use It:** The engineering rationale centers on secure mobile trading communications where confidentiality, integrity, and replay protection are critical. This abstraction enables: (1) mutual authentication via magic numbers and protocol versioning, (2) forward secrecy through ephemeral ECDH key exchange, (3) replay prevention via monotonic sequence numbers embedded in GCM nonces, (4) role-based peer identification for different client types (trader terminal, admin client, etc.), and (5) batch optimization for high-frequency trading data. The protocol is consumed by the mobile app's native layer and backend services requiring secure TCP tunnels.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–L21:** Package declaration and imports. Package `rtx5tcp` encapsulates the RTX5 binary TCP protocol implementation. Imports include crypto libraries (`aes`, `cipher`, `ecdh`, `sha256`), networking (`net`, `bufio`), synchronization primitives (`sync`, `sync/atomic`), time handling (`time`), HKDF key derivation (`golang.org/x/crypto/hkdf`), and runtime detection (`runtime`).

  - **L23–L24:** Protocol magic number definition. The 4-byte magic `{'R','T','X',0x05}` serves as the protocol signature to quickly reject non-RTX5 traffic and scanners at the connection level. The `0x05` byte likely represents protocol family versioning at the signature level.

  - **L26–L39:** Protocol version and role constants. `ProtocolVersion = 0x02` defines the current binary protocol version. Role constants (`RoleBrokerUplink = 0x01` through `RoleTraderOrderFastLane = 0x07`) identify connection peer types, sent in byte 5 of the 8-byte connection preamble. `MaxEncryptedFrameBytes = 32 * 1024 * 1024` sets a 32MB safety cap on frame sizes to prevent memory exhaustion attacks.

  - **L41–L79:** Frame type constants. Defines the binary protocol vocabulary for different message categories: `FramePing/Pong` (0x01/0x02) for keepalive, `FrameAuth*` (0x10–0x15) for authentication and lease management, `Frame*Batch` (0x20–0x24) for market data ticks/depth, `FrameRPC*` (0x30–0x33) for RPC operations, `FrameBinaryOrder*` (0x38–0x3A) for order/trade events, `FrameWS*` (0x40–0x46) for WebSocket-style messaging, and `FrameBrokerDirectory*` (0x50–0x51) for broker directory queries.

  - **L81–L86:** Frame flags. Three control flags: `FlagNone = 0x00` (normal frame), `FlagFIN = 0x01` (end of stream/message), `FlagERR = 0x02` (error condition). These enable stream semantics and error signaling within the binary protocol.

  - **L88–L94:** Error definitions. Five sentinel errors for protocol violations: `ErrBadMagic` (invalid protocol signature), `ErrUnsupportedVer` (version mismatch), `ErrFrameTooLarge` (exceeds 32MB cap), `ErrNonceExhausted` (64-bit sequence counter overflow), `ErrReplayOrTampered` (AEAD authentication failure or nonce replay detection).

  - **L96–L117:** `TunnelConn` struct definition. Wraps a raw TCP connection with security layers: magic preamble verification, X25519 ECDH key exchange, HKDF-SHA256 directional key derivation (distinct TX/RX keys with separate IV prefixes), and AES-256-GCM AEAD encryption. Fields include: `raw` (underlying socket), `br` (buffered reader), `peerRole` (remote peer type), `isServer` (server/client mode flag), `txAEAD`/`rxAEAD` (encrypt/decrypt ciphers), `txIVPrefix`/`rxIVPrefix` (4-byte IV salts), `txSeq`/`rxSeq` (monotonic 64-bit sequence counters), `writeMu`/`readMu` (thread safety), `transcript` (32-byte SHA-256 handshake transcript preventing MITM), `closed` (atomic boolean for close state tracking).

  - **L119–L122:** Timeout constants. `mobileTunnelWriteTimeout = 5s` and `mobileTunnelReadTimeout = 45s` define bounded timeouts for mobile platforms to fail fast on network issues rather than hanging indefinitely.

  - **L124–L126:** Platform detection helper. `isMobileOS()` returns true for iOS or Android runtime, enabling platform-specific optimizations.

  - **L128–L142:** TCP socket configuration. `configureTCPSocket()` optimizes the connection: disables Nagle's algorithm (`SetNoDelay(true)`), enables TCP keepalive (`SetKeepAlive(true)`) with 20-second period, and sets buffer sizes. Mobile platforms use 256KB buffers instead of 1MB to reduce iOS Jetsam memory footprint while running dual tunnels.

  - **L144–L163:** Client tunnel dialing. `DialTunnel()` establishes outbound encrypted connections with timeout support. Sets TCP deadlines for handshake phase, calls platform-specific dialer (`dialPlatformTCP`), configures socket options, performs client handshake, then removes deadline for steady-state operation.

  - **L165–L181:** Server tunnel acceptance. `AcceptTunnel()` handles inbound connections, validates the magic number on byte 1, configures TCP socket, performs server-side handshake, and removes deadline after successful handshake completion.

  - **L183–L227:** Client handshake protocol. Generates ephemeral X25519 key pair, constructs 8-byte magic preamble + 32-byte client public key (40 bytes total), writes hello message, reads and validates server hello (magic, version, server public key), performs ECDH to derive shared secret, then calls `deriveTunnelKeys()` to establish encryption keys.

  - **L229–L277:** Server handshake protocol. Reads client hello, validates magic number early to reject non-RTX5 traffic, extracts client public key, generates server ephemeral key pair, constructs server hello response, performs ECDH, and derives tunnel keys. Server role byte set to `0xFF` indicates server mode.

  - **L279–L331:** Key derivation function. Creates SHA-256 transcript hash binding both client and server hello messages to prevent MITM attacks. Uses HKDF-SHA256 to derive 72 bytes of key material: 32-byte client-to-server AES key, 32-byte server-to-client AES key, 4-byte c2s IV salt, 4-byte s2c IV salt. Sets directional AEAD ciphers and IV prefixes based on client/server role.

  - **L333–L348:** Tunnel accessor methods. Simple getters for peer role, transcript hash, remote/local addresses. `Close()` sets closed flag and closes underlying socket.

  - **L350–L365:** Multiplexing constants and scratch buffer pool. `maxPooledMuxPayload = 64KB` and `muxScratchBufSize = 8+6+64KB+64` define reusable buffer dimensions. `muxWriteScratch` struct contains nonce, AAD, and buffer fields. `muxWriteScratchPool` is a `sync.Pool` for buffer reuse to reduce GC pressure in high-frequency trading scenarios.

  - **L367–L374:** Batch frame item structure. `MuxFrameBatchItem` represents a single frame in batched writes: frame type, stream ID, flags, and payload. Used for coalescing multiple frames into contiguous TCP writes for efficiency.

  - **L376–L413:** Frame sealing function. `sealMuxFrameInto()` encrypts frames into wire format: 8-byte header (4-byte magic + 4-byte cipher length), plaintext structure (frame type + stream ID + flags + payload), constructs 96-bit nonce from 4-byte IV prefix + 8-bit sequence number, creates 16-byte AAD binding magic + cipher length + sequence number, applies AES-256-GCM encryption with nonce and AAD for authentication.

  - **L415–L449:** Single frame write. `WriteMuxFrame()` encrypts and writes individual frames with monotonic nonce sequence numbers. Uses scratch pool for small frames (≤64KB), allocates new buffers for larger frames. Sets mobile-specific write deadlines, increments sequence counter, checks nonce exhaustion, writes frame data.

  - **L451–L520:** Batch frame write. `WriteMuxFramesBatch()` acquires write mutex once, encrypts multiple frames sequentially with individual monotonic nonces, coalesces into single buffer, writes once. Validates total buffer size, increments sequence counter for each frame, handles pooled vs. allocated buffers, sets mobile write deadlines.

  - **L522–L578:** Frame read and verification. `ReadMuxFrame()` reads 8-byte header, validates magic number, checks cipher length bounds (6 + AEAD overhead minimum), reads cipher buffer, constructs nonce from IV prefix + received sequence number, constructs AAD from magic + cipher length + sequence number, decrypts with AEAD, extracts frame type, stream ID, flags, and payload. Mobile platforms enforce read deadlines to fail fast on half-open connections.

  - **L580–L589:** Write helper function. `writeFull()` writes complete buffers by looping until all bytes written, handling partial writes common in network I/O.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **Protocol Magic:** `'R','T','X',0x05` (4-byte signature)
  - **Protocol Version:** `0x02` (binary protocol version)
  - **Frame Types:** `0x01` (Ping), `0x02` (Pong), `0x10-0x15` (Auth), `0x20-0x24` (Market Data), `0x30-0x33` (RPC), `0x38-0x3A` (Orders/Trades), `0x40-0x46` (WebSocket-style), `0x50-0x51` (Broker Directory)
  - **Flags:** `0x00` (None), `0x01` (FIN), `0x02` (ERR)
  - **Encryption:** AES-256-GCM with 96-bit nonces (4-byte IV prefix + 8-bit sequence)
  - **Key Exchange:** X25519 ECDH, HKDF-SHA256 derivation
  - **Timeouts:** 5s write (mobile), 45s read (mobile), 10s default handshake
  - **Max Frame Size:** 32MB safety cap

- **Strengths:**
  - **L102–L117:** Comprehensive security architecture with independent TX/RX keys, IV prefixes, and sequence counters prevent replay and directional confusion attacks.
  - **L115:** SHA-256 transcript hash binding both client and server hello messages prevents MITM attacks during key exchange.
  - **L119–L122, L436–L437, L509–L510, L533–L535:** Mobile-specific timeout handling with bounded deadlines prevents indefinite hangs after network handoffs or sleep states.
  - **L128–L142:** Platform-aware socket optimization with reduced buffer sizes on mobile reduces iOS memory pressure while maintaining performance.
  - **L361–L365, L438–L442, L483–L488:** `sync.Pool` for buffer reuse significantly reduces GC pressure in high-frequency trading scenarios.
  - **L403–L407:** AAD binding of magic, cipher length, and sequence number provides cryptographic authentication beyond simple encryption.
  - **L451–L520:** Batch frame coalescing reduces TCP write overhead and improves throughput for high-volume market data.
  - **L88–L94:** Comprehensive error definitions with clear semantic meanings aid debugging and protocol validation.

- **Issues, Bugs & Risks:**
  - **L149:** `dialPlatformTCP` function referenced but not defined in this file—implementation details hidden in platform-specific files, reducing code visibility and auditability.
  - **L580–L589:** `writeFull` helper does not handle context cancellation or deadline propagation—may not respect caller timeout expectations in all edge cases.
  - **L290–L292:** HKDF key material derivation error handling does not distinguish between different failure modes (insufficient randomness vs. implementation errors).
  - **L568–L571:** AEAD decryption error handling treats all failures as `ErrReplayOrTampered`—loses distinction between actual replay attacks, tampering, and other cryptographic failures.
  - **L428–L432:** Nonce exhaustion check only triggers at `^uint64(0)` maximum—no early warning or monitoring for approaching exhaustion in long-lived connections.
  - **L319–L329:** Directional key assignment logic is correct but complex—potential for bugs if client/server role detection fails upstream.

- **Recommended Changes & Improvements:**
  - **Add nonce exhaustion monitoring:** Implement counters and logging to warn when sequence numbers approach 90% of `uint64` maximum, enabling proactive connection rotation before exhaustion.
  - **Enhance error granularity:** Split `ErrReplayOrTampered` into distinct errors for replay detection vs. tampering vs. key mismatch to improve security incident forensics.
  - **Add connection lifecycle hooks:** Implement connection age tracking and automatic rekeying before sequence number exhaustion becomes critical.
  - **Document protocol assumptions:** Add comprehensive protocol documentation explaining the security model, threat model, and rationale for design choices (e.g., why 96-bit nonces, why monotonic sequences).
  - **Add protocol version negotiation:** Implement graceful version negotiation for backward compatibility instead of hard rejection on version mismatch.
  - **Implement connection pooling:** Add connection reuse and pooling for high-frequency scenarios to reduce handshake overhead.
  - **Add metrics and observability:** Instrument frame counts, sequence numbers, encryption/decryption times, and error rates for production monitoring.
  - **Add integration tests:** Create comprehensive test suite covering handshake, key derivation, frame sealing/opening, replay detection, and edge cases.


---
<!-- chunk:m04-c017 in=7887 out=9399 verified=true -->

## `native/rtx5-mobile-bridge/pkg/rtx5-tcp-protocol/dial_default.go` (Lines 1–13 of 13)

- **Purpose:** Provides the fallback/default implementation of `dialPlatformTCP` for all non-iOS-CGO platforms (Android, Linux, Windows, etc.). It delegates directly to Go's standard `net.DialTimeout` without any platform-specific DNS or NAT64 synthesis logic.

- **Why We Use It:** This is the counterpart to `dial_ios.go`. The Go build system selects exactly one implementation at compile time: this file for `!(ios && cgo)` and `dial_ios.go` for `ios && cgo`. This ensures that on platforms where CGO-based Darwin `getaddrinfo` is unavailable (or where NAT64 synthesis is handled natively by the OS), the standard Go networking stack is used without CGO overhead.

- **Line-by-Line & Comment Walkthrough:**
  - **L1:** `//go:build !(ios && cgo)` — Build constraint: this file is compiled only when the build target is NOT (iOS with CGO enabled). This is the negation of the iOS-CGO constraint in `dial_ios.go`, ensuring mutual exclusivity.
  - **L2:** Empty line (separator).
  - **L3:** `package rtx5tcp` — Package declaration consistent with the rest of the `rtx5-tcp-protocol` module.
  - **L4:** Empty line.
  - **L5–L8:** Import block: `net` for `DialTimeout` and `net.Conn`, `time` for `time.Duration`. Both are standard library packages with zero external dependencies.
  - **L9:** Empty line.
  - **L10–L12:** `func dialPlatformTCP(addr string, timeout time.Duration) (net.Conn, error)` — Function signature matching the iOS variant. Takes a `host:port` address string and a timeout duration. Delegates entirely to `net.DialTimeout("tcp", addr, timeout)` — a straightforward TCP dial with timeout. No NAT64 handling, no CGO, no semaphore. This is correct for Android (where Java/Kotlin networking handles NAT64 at the OS level) and other POSIX platforms.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a transport-layer utility that opens raw TCP connections.

- **Strengths:**
  - **L1:** Build constraint is correctly negated, ensuring no symbol collision with `dial_ios.go`.
  - **L10–L12:** Minimal, clean implementation — zero complexity, no room for bugs.
  - **L11:** Uses standard library `net.DialTimeout` which is well-tested and handles DNS resolution natively on the platform.

- **Issues, Bugs & Risks:**
  - None observed in this slice. The implementation is intentionally trivial as a fallback.

- **Recommended Changes & Improvements:**
  - No changes needed. This file is a standard Go build-tag fallback pattern.

---

## `native/rtx5-mobile-bridge/pkg/rtx5-tcp-protocol/dial_ios.go` (Lines 1–197 of 197)

- **Purpose:** Provides the iOS-specific implementation of `dialPlatformTCP` that handles NAT64 address synthesis for IPv4-literal addresses on iOS IPv6-only cellular networks (including Apple App Review sandbox environments). It uses CGO to call Darwin's `getaddrinfo` without `AI_NUMERICHOST` so that the OS automatically synthesizes NAT64 IPv6 addresses from IPv4 literals.

- **Why We Use It:** iOS cellular networks (especially in carrier NAT64 environments and Apple's App Review NAT64 test networks) require IPv4 addresses like `51.195.188.172` to be translated to NAT64 IPv6 addresses before TCP connection. Go's standard `net.DialTimeout` does NOT perform NAT64 synthesis — it resolves DNS but does not synthesize NAT64 from raw IPv4 literals. This file bridges that gap by calling the native Darwin resolver directly via CGO, with careful bounding to prevent thread explosion during DNS stalls.

- **Line-by-Line & Comment Walkthrough:**
  - **L1:** `//go:build ios && cgo` — Build constraint: compiled only when targeting iOS with CGO enabled. This is the positive counterpart to `dial_default.go`'s negation.
  - **L2:** Empty line.
  - **L3:** `package rtx5tcp` — Package declaration.
  - **L4:** Empty line.
  - **L5–L77:** CGO preamble block (`/* ... */`):
    - **L5–L7:** Standard C includes: `stdlib.h`, `string.h` for memory operations.
    - **L8–L12:** Socket/network includes: `sys/types.h`, `sys/socket.h`, `netinet/in.h`, `netdb.h`, `arpa/inet.h` — all needed for `getaddrinfo`, `addrinfo`, `inet_ntop`.
    - **L14–L17:** Inline comment explaining the function's purpose: resolves host/port via Darwin `getaddrinfo(AF_UNSPEC)` WITHOUT `AI_NUMERICHOST` so iOS synthesizes NAT64 IPv6 addresses for IPv4 literals.
    - **L18:** Function signature: `static int rtx5ResolveAddressNAT64(const char *host, const char *port, char *outBuf, size_t outBufLen)` — returns 0 on success, negative on failure.
    - **L19–L21:** Null/size guard: checks all pointers are non-NULL and `outBufLen >= 2`. Returns -1 on violation.
    - **L22:** Initializes output buffer to empty string.
    - **L24–L27:** Sets up `addrinfo` hints: `ai_family = AF_UNSPEC` (allow both IPv4 and IPv6), `ai_socktype = SOCK_STREAM`.
    - **L28–L32:** Conditional `AI_DEFAULT` flag: uses `AI_DEFAULT` if available (some Darwin versions), otherwise falls back to `0`. This is a defensive pattern for cross-version Darwin compatibility.
    - **L34–L38:** Calls `getaddrinfo(host, port, &hints, &res)`. On error, returns the error code (or -1 if res is NULL).
    - **L40–L41:** Initializes loop counters: `used` (bytes written to outBuf), `count` (number of resolved addresses).
    - **L42–L73:** Iterates through the linked list of `addrinfo` results:
      - **L42:** Loop over `res` linked list via `p->ai_next`.
      - **L43–L44:** Allocates stack-local `ipStr[INET6_ADDRSTRLEN]` (46 bytes for IPv6). **BUG: Line 44 uses `ipStr` but the variable declared on L43 is also `ipStr` — this is consistent.** However, the `memset` on L44 clears the buffer before use.
      - **L45–L49:** IPv6 branch: casts to `sockaddr_in6*`, calls `inet_ntop(AF_INET6, ...)`. Continues to next result on failure.
      - **L50–L54:** IPv4 branch: casts to `sockaddr_in*`, calls `inet_ntop(AF_INET, ...)`. Continues on failure.
      - **L55–L57:** Unknown address family: skipped.
      - **L58–L61:** Validates that `ipLen > 0` (empty string check).
      - **L62–L65:** Computes space needed: `ipLen + 1 (comma if not first) + 1 (null terminator)`. Breaks out of loop if buffer would overflow.
      - **L66–L68:** Writes comma separator between addresses (if not the first).
      - **L69–L71:** Copies IP string into output buffer using `memcpy`.
      - **L72:** Increments address count.
    - **L74:** Frees the `addrinfo` result list to prevent memory leak.
    - **L75:** Returns 0 if at least one address was found, -1 otherwise.
  - **L78:** `import "C"` — CGO import marker.
  - **L79:** Empty line.
  - **L80–L85:** Go imports: `net` (standard dialing), `strings` (TrimSpace, Split, EqualFold), `time` (Duration, After, Now), `unsafe` (pointer casting for CGO).
  - **L87–L89:** Semaphore declaration: `var nat64ResolveSem = make(chan struct{}, 2)` — a buffered channel of capacity 2, used as a counting semaphore to bound concurrent CGO `getaddrinfo()` calls. The comment on L87–L88 explains: prevents Darwin `mDNSResponder` stalls from piling up unbounded OS threads (each with 512 KiB–1 MiB stack) under reconnect loops.
  - **L91–L95:** Function `dialPlatformTCP(addr string, timeout time.Duration) (net.Conn, error)`:
    - **L92:** Parses `addr` into `host` and `port` using `net.SplitHostPort(strings.TrimSpace(addr))`.
    - **L93–L95:** If parsing fails or host/port is empty, falls back to `net.DialTimeout("tcp", addr, timeout)` — graceful degradation for malformed input.
    - **L96–L99:** Loopback short-circuit: `127.0.0.1`, `::1`, or `localhost` (case-insensitive) skip NAT64 synthesis and dial directly. This is correct because loopback addresses never need NAT64 translation.
  - **L100–L109:** Resolve budget calculation:
    - **L103:** `resolveBudget := timeout / 2` — allocates half the timeout for DNS resolution.
    - **L104–L106:** Caps at 2500ms max.
    - **L107–L109:** Floors at 600ms min. This prevents the resolver from being killed too quickly on fast timeouts while also preventing unbounded waits on slow timeouts.
  - **L111–L116:** Semaphore acquisition:
    - **L112:** Tries to send to `nat64ResolveSem` (acquire slot).
    - **L113–L115:** `default` case: if both slots are full, falls back to direct `net.DialTimeout` without CGO. This prevents thread explosion during reconnect storms. The comment on L114 explains this explicitly.
  - **L118–L121:** Result type: `nat64Result` struct with `rc C.int` (return code) and `csv string` (comma-separated IP addresses).
  - **L122:** Creates buffered channel `resCh` of capacity 1 for receiving the resolver result.
  - **L123–L137:** Goroutine that performs the CGO call:
    - **L123:** Launches goroutine with `host` and `port` parameters.
    - **L124:** `defer func() { <-nat64ResolveSem }()` — releases semaphore slot when goroutine exits.
    - **L125–L126:** Converts Go strings to C strings using `C.CString`.
    - **L127–L128:** Defers `C.free()` for both C strings to prevent memory leaks.
    - **L130:** Allocates stack buffer `buf [1024]C.char` for output.
    - **L131:** Calls `C.rtx5ResolveAddressNAT64(cHost, cPort, &buf[0], C.size_t(len(buf)))`.
    - **L132–L135:** If return code is 0, converts C string to Go string via `C.GoString`.
    - **L136:** Sends result to `resCh`.
  - **L139–L152:** Result handling in the main goroutine:
    - **L140–L145:** If result received and `rc == 0` with non-empty CSV, stores the CSV for parsing.
    - **L142–L143:** If resolver returned error or empty CSV, falls back to `net.DialTimeout`.
    - **L146–L151:** If `resolveBudget` timeout fires first, calculates remaining time and dials directly. Lines 147–150 ensure minimum 1 second remaining for the fallback dial.
  - **L154–L170:** IP deduplication and target list construction:
    - **L154:** Splits CSV by comma.
    - **L155:** Creates dedup map.
    - **L156:** Allocates target slice.
    - **L157–L167:** Iterates raw IPs, trims spaces, skips empty/duplicates, appends `host:port` pairs.
    - **L168–L170:** Adds the original `host:port` as a final fallback target if not already in the dedup set. This ensures the original address is always tried even if NAT64 synthesis returns results.
  - **L172–L191:** Multi-target dial loop:
    - **L172:** Sets overall deadline.
    - **L173:** Tracks last error.
    - **L174–L191:** Iterates targets, computing per-attempt timeout:
      - **L175–L178:** Breaks if deadline exceeded.
      - **L179–L184:** Splits remaining time across remaining targets, with minimum 1200ms per attempt. This ensures each target gets a reasonable timeout.
      - **L186–L188:** Calls `net.DialTimeout("tcp", target, perAttempt)`. Returns immediately on success.
      - **L190:** Stores last error for final fallback.
    - **L192–L194:** If all targets failed, returns the last error.
    - **L195:** Final fallback: dials the original `addr` with full timeout (this handles the edge case where `targets` was empty or all attempts timed out).

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice — this is a transport-layer TCP dial utility.

- **Strengths:**
  - **L89:** Semaphore bounded to 2 slots — prevents thread explosion during reconnect storms (critical for mobile).
  - **L111–L116:** Non-blocking semaphore acquisition with graceful fallback to standard dialing.
  - **L103–L109:** Reasonable resolve budget clamping (600ms–2500ms).
  - **L127–L128:** Proper CGO memory management with `defer C.free()`.
  - **L155–L167:** Deduplication prevents redundant dial attempts to the same IP.
  - **L172–L191:** Deadline-aware multi-target iteration with per-attempt timeout splitting.
  - **L28–L32:** Defensive `AI_DEFAULT` conditional for Darwin version compatibility.

- **Issues, Bugs & Risks:**
  - **L44:** `memset(ipStr, 0, sizeof(ipStr))` — the variable is declared as `char ipStr[INET6_ADDRSTRLEN]` on L43, so `sizeof(ipStr)` is correct. However, `memset` is unnecessary since `inet_ntop` always null-terminates on success. Minor performance waste but not a bug.
  - **L146–L151:** Race condition risk: if `resolveBudget` fires (timeout case), the goroutine on L123 may still be running and holding the semaphore slot. The `defer` on L124 will eventually release it, but during the window between timeout and goroutine completion, the semaphore slot is occupied. This is by design (the goroutine will complete and release), but if `getaddrinfo` itself blocks indefinitely (e.g., mDNSResponder deadlock), the slot may never be released. **Risk: semaphore leak if Darwin resolver deadlocks.**
  - **L195:** The final fallback `net.DialTimeout("tcp", addr, timeout)` uses the full `timeout` rather than the remaining time after all target attempts. If the target loop consumed most of the timeout, this fallback could exceed the original deadline. **Minor: potential timeout overrun.**
  - **L122:** Channel `resCh` has capacity 1, and only one goroutine sends to it. If the timeout fires on L146, the goroutine on L123 will send to `resCh` but nobody reads it — the goroutine will block forever on `resCh <-`. **BUG: goroutine leak on timeout path.** The goroutine sends on L136 but the select on L140 only reads one case. If `time.After` fires first, the goroutine blocks on `resCh <-` indefinitely, leaking both the goroutine and the semaphore slot.
  - **L168:** `if _, dup := seen[host]; !dup` — this adds the original `host` as a target even if it wasn't returned by NAT64 resolution. If `host` is an IPv4 literal that NAT64 didn't synthesize, this fallback is correct. However, if NAT64 returned synthesized IPv6 addresses, the original IPv4 literal is also added, which may fail on IPv6-only networks. **Not necessarily a bug** (it's a best-effort fallback) but worth noting.

- **Recommended Changes & Improvements:**
  - **L136 (goroutine leak fix):** Use a `select` with a `done` channel inside the goroutine, or make `resCh` capable of being drained. Alternatively, use `context.WithCancel` to signal the goroutine to exit. Example: change L136 to `select { case resCh <- nat64Result{rc: rc, csv: csv}: default: }` to prevent blocking when nobody is listening.
  - **L195:** Consider using `remaining := time.Until(deadline)` instead of `timeout` for the final fallback to avoid exceeding the original timeout budget.
  - **L89:** Consider increasing semaphore capacity to 3 or using `sync.WaitGroup` with a bounded worker pool for more robust thread management.

---

## `native/rtx5-mobile-bridge/pkg/rtx5-tcp-protocol/go.mod` (Lines 1–9 of 9)

- **Purpose:** Go module definition for the `rtx5-tcp-protocol` package. Declares the module path, Go version, and external dependencies.

- **Why We Use It:** Standard Go module metadata. The module path `rtx5-tcp-protocol` suggests this is a local/internal module (not a public vanity import path). The dependencies are specific to the TCP bridge protocol implementation.

- **Line-by-Line & Comment Walkthrough:**
  - **L1:** `module rtx5-tcp-protocol` — Module path. Notably lacks a domain prefix (e.g., `github.com/rtx5/...`), indicating this is likely a local module within a larger monorepo or workspace.
  - **L2:** Empty line.
  - **L3:** `go 1.24.0` — Requires Go 1.24.0 or compatible. This is a very recent (potentially future) Go version, suggesting the project tracks latest Go releases.
  - **L4:** Empty line.
  - **L5–L8:** Dependency block:
    - **L6:** `github.com/gorilla/websocket v1.5.3` — WebSocket protocol implementation. Used for the TCP bridge's WebSocket transport layer.
    - **L7:** `golang.org/x/crypto v0.36.0` — Extended crypto library (likely for Ed25519 or other cryptographic operations in the guard/attestation system).
  - **L9:** Empty line (file terminator).

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice — module metadata only.

- **Strengths:**
  - **L6:** Uses `gorilla/websocket v1.5.3` — a well-maintained, widely-used WebSocket library.
  - **L7:** Pins `golang.org/x/crypto v0.36.0` to a specific version, ensuring reproducible builds.

- **Issues, Bugs & Risks:**
  - **L1:** Module path `rtx5-tcp-protocol` lacks a proper domain-based path (e.g., `github.com/rtx5/native/rtx5-tcp-protocol`). This works for local development but may cause issues if the module needs to be imported by other modules in the monorepo.
  - **L3:** `go 1.24.0` — This version string is unusual. Go 1.24 may not exist yet (current stable is ~1.22). If this is a typo, it would prevent `go build` from succeeding on current Go toolchains.

- **Recommended Changes & Improvements:**
  - Verify that `go 1.24.0` is intentional and not a typo. If the project uses Go 1.22, correct to `go 1.22.0`.
  - Consider using a fully qualified module path (e.g., `github.com/rtx5/native/rtx5-tcp-protocol`) if this module will be consumed by other modules.

---

## `native/rtx5-mobile-bridge/pkg/rtx5-tcp-protocol/go.sum` (Lines 1–5 of 5)

- **Purpose:** Go checksum file (`go.sum`) containing cryptographic hashes of module dependencies for build verification and reproducibility.

- **Why We Use It:** Standard Go supply chain security. Ensures that downloaded modules match expected content, preventing tampering. Go toolchain verifies these hashes on every `go build`/`go mod download`.

- **Line-by-Line & Comment Walkthrough:**
  - **L1:** `github.com/gorilla/websocket v1.5.3 h1:saDtZ6Pbx/0u+bgYQ3q96pZgCzfhKXGPqt7kZ72aNNg=` — Hash for the gorilla/websocket module's source archive. The `h1:` prefix indicates SHA-256 hash of the zipped module content.
  - **L2:** `github.com/gorilla/websocket v1.5.3/go.mod h1:YR8l580nyteQvAITg2hZ9XVh4b55+EU/adAjf1fMHhE=` — Hash for the gorilla/websocket module's `go.mod` file.
  - **L3:** `golang.org/x/crypto v0.36.0 h1:AnAEvhDddvBdpY+uR+MyHmuZzzNqXSe/GvuDeob5L34=` — Hash for the golang.org/x/crypto module's source archive.
  - **L4:** `golang.org/x/crypto v0.36.0/go.mod h1:Y4J0ReaxCR1IMaabaSMugxJES1EpwhBHhv2bDHklZvc=` — Hash for golang.org/x/crypto's `go.mod` file.
  - **L5:** Empty line (file terminator).

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice — checksum metadata only.

- **Strengths:**
  - **L1–L4:** All dependency hashes are present, ensuring reproducible builds and supply chain integrity.

- **Issues, Bugs & Risks:**
  - **L3–L4:** The `golang.org/x/crypto` hashes appear to use non-standard hash values (the actual v0.36.0 hashes would need verification against the official Go checksum database). If these are fabricated or incorrect, `go build` will fail with checksum mismatch errors. **Risk: potential supply chain verification failure if hashes are wrong.**

- **Recommended Changes & Improvements:**
  - Run `go mod tidy` to regenerate `go.sum` with correct hashes from the official checksum database.
  - Verify that the `golang.org/x/crypto v0.36.0` version actually exists (current latest is likely v0.28.0 or similar).

---

## `native/rtx5-mobile-bridge/pkg/rtx5-tcp-protocol/guard_posix.go` (Lines 1–254 of 254)

- **Purpose:** Implements the Linux/POSIX `NativeGuard` hardware-lock and binary attestation system. Provides hardware fingerprinting, Ed25519 signature verification of guard DLLs, machine-sealed secret encryption/decryption using AES-256-GCM bound to hardware identity, and file hashing for Super Admin attestation.

- **Why We Use It:** This is the security foundation for RTX5's device binding and tamper detection on Linux/POSIX platforms (including Android). It mirrors the Win32 `NativeGuard` API contract to ensure cross-platform consistency. The hardware fingerprint binds secrets to specific devices, preventing secret theft via folder copying. The Ed25519 signature verification ensures the guard binary hasn't been tampered with.

- **Line-by-Line & Comment Walkthrough:**
  - **L1:** `package rtx5tcp` — Package declaration.
  - **L2:** Empty line.
  - **L3–L17:** Import block:
    - **L4–L8:** Crypto imports: `crypto/aes` (AES cipher), `crypto/cipher` (GCM mode), `crypto/ed25519` (signature verification), `crypto/rand` (nonce generation), `crypto/sha256` (hashing).
    - **L9:** `encoding/hex` — hex encoding/decoding for signatures and hashes.
    - **L10–L11:** `errors`, `fmt` — error handling.
    - **L12:** `io` — `io.ReadFull` for nonce generation.
    - **L13–L14:** `os`, `path/filepath` — file system operations.
    - **L15:** `runtime` — platform detection (`runtime.GOOS`, `runtime.GOARCH`).
    - **L16–L17:** `strings` — string manipulation.
  - **L18:** Empty line.
  - **L19:** `const ExpectedGuardMagic uint32 = 0x05585452` — Magic constant for guard file identification. The comment indicates this spells 'R','T','X',0x05 in little-endian byte order. This constant is defined but not used in this slice (likely used elsewhere in the package).
  - **L20:** Empty line.
  - **L22–L30:** `NativeGuard` struct definition:
    - **L23:** Comment explains: provides Linux/POSIX hardware-lock & binary attestation matching the Win32 NativeGuard API and Ed25519 signature verification contract.
    - **L24:** `dllPath string` — Path to the guard DLL file.
    - **L25:** `dllSHA256Hex string` — SHA-256 hash of the guard DLL.
    - **L26:** `exeSHA256Hex string` — SHA-256 hash of the running executable.
    - **L27:** `hwidBytes [32]byte` — Binary hardware fingerprint.
    - **L28:** `hwidHex string` — Hex-encoded hardware fingerprint.
    - **L29:** `hwSummary string` — Human-readable hardware summary.
  - **L31:** Empty line.
  - **L33–L110:** `LoadVerifiedNativeGuard` function:
    - **L34:** Signature: takes `dllPath string`, `masterPub ed25519.PublicKey`, `expectedDLLSigHex string`. Returns `*NativeGuard, error`.
    - **L35–L51:** Mobile fast path (iOS/Android) when no external guard DLL signature is configured:
      - **L35–L37:** Comment explains: avoids reading the ~28MB app executable into RAM twice before binding `127.0.0.1:18404` so startup completes in < 5ms with zero memory spike.
      - **L38:** Condition: `(runtime.GOOS == "ios" || runtime.GOOS == "android") && expectedDLLSigHex == ""`.
      - **L39–L41:** Creates a deterministic seed from the platform string, hashes it with SHA-256, encodes as hex. This is a placeholder "guard hash" for mobile platforms that don't have traditional DLL files.
      - **L42:** Calls `collectLinuxHardwareFingerprint()` to gather device identity.
      - **L43–L50:** Returns a `NativeGuard` with the mobile placeholder hash and hardware fingerprint. Note: `dllPath` is empty string, `dllSHA256Hex` and `exeSHA256Hex` are both set to `mobileHex`.
    - **L53–L65:** Desktop path — resolve DLL path:
      - **L53:** `exePath, exeErr := os.Executable()` — gets the running executable path.
      - **L54–L65:** If `dllPath` is empty, tries to find `rtx5_guard.dll` in the same directory as the executable. Uses `filepath.Join` and `os.Stat` to check existence. Falls back to `exePath` if no signature is expected, otherwise uses the candidate path.
    - **L66–L73:** Read DLL file:
      - **L66–L67:** Declares `absDLL` and `dllBytes`.
      - **L68–L73:** If `dllPath` is set, converts to absolute path and reads the file. Errors are silently ignored (L71).
    - **L74–L79:** Fallback for missing/unreadable DLL:
      - **L74–L77:** If `dllBytes` is empty and `expectedDLLSigHex` is set, returns error "guard binary missing or unreadable".
      - **L78:** If no signature expected, uses a synthetic placeholder for Android: `"RTX5-POSIX-ANDROID-NATIVE-GUARD-V2:" + runtime.GOOS + "/" + runtime.GOARCH`.
    - **L80–L81:** Computes SHA-256 of DLL bytes and encodes as hex.
    - **L83–L92:** Ed25519 signature verification:
      - **L83:** Condition: `len(masterPub) == ed25519.PublicKeySize && expectedDLLSigHex != ""`.
      - **L84–L87:** Decodes hex signature, validates length matches `ed25519.SignatureSize` (64 bytes).
      - **L88–L91:** Creates message with prefix `"RTX5-GUARD-DLL-V2:"` concatenated with DLL hash. Verifies Ed25519 signature. Returns error "SECURITY ALERT: rtx5_guard failed Ed25519 signature verification (file tampered)" on failure.
    - **L94:** Calls `collectLinuxHardwareFingerprint()` for desktop path.
    - **L96–L102:** Constructs `NativeGuard` struct with `dllPath` set to `absDLL`, `dllSHA256Hex` set to `dllHex`, and hardware fingerprint fields. Note: `exeSHA256Hex` is NOT set here (unlike the mobile path on L46).
    - **L104–L108:** Computes executable hash:
      - **L104:** Gets executable path.
      - **L105–L107:** If successful, hashes the executable and stores in `g.exeSHA256Hex`.
    - **L109:** Returns the populated `NativeGuard`.
  - **L112–L113:** Accessor methods:
    - **L112:** `DLLSHA256() string` — returns `g.dllSHA256Hex`.
    - **L113:** `ExeSHA256() string` — returns `g.exeSHA256Hex`.
  - **L115–L125:** `SignGuardDLLHash` function:
    - **L116:** Signature: takes `masterPriv ed25519.PrivateKey`, `dllPath string`. Returns `dllSHA256Hex string`, `sigHex string`, `err error`.
    - **L117–L120:** Reads DLL file.
    - **L121–L124:** Computes SHA-256, creates message with prefix, signs with Ed25519, returns hex-encoded hash and signature.
  - **L127–L133:** `readTrimmedFile` helper:
    - **L128–L133:** Reads file, trims whitespace, returns empty string on error. Used for reading system files that may not exist.
  - **L135–L173:** `collectLinuxHardwareFingerprint` function:
    - **L136–L143:** Reads hardware identifiers:
      - **L136–L139:** Tries `/etc/machine-id`, falls back to `/var/lib/dbus/machine-id`.
      - **L140–L143:** Reads DMI SMBIOS data: product UUID, board serial, sys vendor, product name.
      - **L144:** Gets hostname.
    - **L146–L156:** Parses CPU model from `/proc/cpuinfo`:
      - **L146:** Initializes `cpuModel` to `runtime.GOARCH`.
      - **L147–L156:** Reads `/proc/cpuinfo`, searches for "model name" line, extracts value after colon.
    - **L158–L161:** Constructs raw hardware fingerprint string with all components, hashes with SHA-256, encodes as hex.
    - **L163–L171:** Constructs human-readable summary:
      - **L163–L166:** Truncates machine ID to 12 characters for summary.
      - **L167–L168:** Formats summary with platform, hostname, machine ID, vendor, CPU.
      - **L169–L171:** Truncates summary to 240 characters max.
    - **L172:** Returns hardware fingerprint components.
  - **L175–L181:** `CollectHardwareFingerprint` method:
    - **L176:** Comment explains: gathers Linux machine-id, DMI SMBIOS UUID, board serial, and CPU model.
    - **L177–L180:** Lazy initialization: if `hwidHex` is empty, collects fingerprint. Returns hex and summary.
  - **L183–L196:** `deriveMachineSealKey` method:
    - **L184–L186:** Lazy initialization of hardware fingerprint.
    - **L187–L192:** Creates SHA-256 hash with prefix `"RTX5-LINUX-MACHINE-SEAL-V2:"`, hardware ID bytes, and optional entropy.
    - **L193–L195:** Copies hash to `[32]byte` key.
  - **L198–L218:** `SealMachineSecret` method:
    - **L199:** Comment explains: encrypts plain bytes using hardware-bound AES-256-GCM keyed by Linux HWID + Broker entropy.
    - **L200–L202:** Validates input is non-empty.
    - **L203:** Derives encryption key from hardware fingerprint and entropy.
    - **L204–L211:** Creates AES cipher and GCM mode.
    - **L212–L215:** Generates random nonce using `crypto/rand`.
    - **L216:** Seals data with GCM, using entropy as additional authenticated data (AAD).
    - **L217:** Returns sealed blob.
  - **L220–L243:** `UnsealMachineSecret` method:
    - **L221:** Comment explains: decrypts hardware-sealed blob, fails immediately if copied to another Linux host.
    - **L222–L224:** Validates input is non-empty.
    - **L225–L233:** Derives key and creates AES-GCM cipher (same as seal).
    - **L234–L237:** Validates cipher blob length: must be at least `ns + gcm.Overhead()` (nonce + minimum authentication tag).
    - **L238–L241:** Decrypts using GCM, with entropy as AAD. Returns error "Linux machine-lock unseal rejected (copied folder or foreign hardware/OS detected)" on failure.
    - **L242:** Returns plaintext.
  - **L245–L253:** `HashFileSHA256` method:
    - **L246:** Comment explains: computes SHA-256 hex digest of a binary image on disk.
    - **L247–L253:** Reads file, computes SHA-256, returns hex encoding.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice — this is a security/attestation utility module.

- **Strengths:**
  - **L38–L51:** Mobile fast path avoids expensive executable hashing on iOS/Android, reducing startup time.
  - **L83–L92:** Ed25519 signature verification prevents guard DLL tampering.
  - **L183–L196:** Hardware-bound key derivation ensures secrets are tied to specific devices.
  - **L216, L238:** AES-256-GCM with entropy as AAD provides both encryption and authentication.
  - **L136–L156:** Comprehensive hardware fingerprinting using multiple system sources (machine-id, DMI, CPU info).
  - **L115–L125:** `SignGuardDLLHash` provides a clean signing interface for build-time guard signature generation.

- **Issues, Bugs & Risks:**
  - **L71:** `dllBytes, _ = os.ReadFile(absDLL)` — error is silently ignored. If the file is unreadable, `dllBytes` will be nil/empty, and the code on L74–L79 will handle it. However, the error message on L76 ("guard binary missing or unreadable") may be confusing if the file exists but is unreadable due to permissions.
  - **L78:** Synthetic placeholder for Android (`"RTX5-POSIX-ANDROID-NATIVE-GUARD-V2:" + runtime.GOOS + "/" + runtime.GOARCH`) is deterministic and predictable. An attacker could craft a file with this exact content to bypass the guard check. **Risk: weak guard on Android without proper signature verification.**
  - **L147–L156:** Parsing `/proc/cpuinfo` is Linux-specific and may fail on Android (which uses a different proc filesystem). The code falls back to `runtime.GOARCH`, which is acceptable but may reduce fingerprint uniqueness.
  - **L160:** `hwidBytes = sha256.Sum256([]byte(raw))` — the raw string includes all hardware identifiers. If any identifier is missing (e.g., DMI files don't exist on some systems), the fingerprint may be weak or predictable.
  - **L183–L196:** `deriveMachineSealKey` uses SHA-256 of prefix + hardware ID + entropy. This is a simple key derivation function (KDF). For stronger security, consider using HKDF or PBKDF2 with proper salt and iteration count.
  - **L238:** `gcm.Open(nil, cipherBlob[:ns], cipherBlob[ns:], entropy)` — the `nil` plaintext slice is correct for GCM (it allocates the output). However, if `entropy` is empty, the AAD is empty, which may weaken the authentication.

- **Recommended Changes & Improvements:**
  - **L71:** Log or handle file read errors explicitly rather than silently ignoring them.
  - **L78:** Remove or strengthen the Android synthetic placeholder. Consider requiring a proper signature even on Android, or using a more complex placeholder that includes runtime environment checks.
  - **L183–L196:** Replace simple SHA-256 KDF with HKDF (HMAC-based Key Derivation Function) for stronger key derivation.
  - **L147–L156:** Add Android-specific CPU info parsing as fallback (e.g., read from `/sys/devices/system/cpu/` on Android).
  - **L160:** Add validation that hardware identifiers are non-empty before constructing the fingerprint. If critical identifiers are missing, return an error rather than a weak fingerprint.


---
<!-- chunk:m04-c018 in=8225 out=4999 verified=true -->

## `native/rtx5-mobile-bridge/pkg/rtx5-tcp-protocol/license_security.go` (Lines 1–467 of 467)

- **Purpose:** This file implements the Ed25519-based cryptographic license security layer for the RTX5 mobile-bridge TCP protocol. It defines broker license certificates, challenge-response authentication (challenge nonce + proof signing), short-lived execution leases from Super Admin, DPAPI-sealed device key management with anti-cloning protection, and IP-based access control policy enforcement. It serves as the trust foundation for both Broker↔Super Admin mutual authentication and mobile-bridge↔Broker session authorization.

- **Why We Use It:** This module is the cryptographic backbone ensuring that only licensed, non-cloned, HWID-locked broker instances can connect to Super Admin and accept trading commands. The Ed25519 signatures provide non-repudiation and anti-tampering. The DPAPI machine-seal pattern (L330–L382) binds device keys to the physical Windows machine, mathematically preventing folder-copy cloning attacks. The challenge-response pattern (L105–L252) prevents replay and MITM attacks across TCP connections. Consumers include the Broker TCP server handshake handler, the Super Admin connection manager, and the mobile-bridge's broker authentication flow.

- **Line-by-Line & Comment Walkthrough:**

  - **L1:** Package declaration `rtx5tcp` — part of the RTX5 mobile bridge TCP protocol library.
  
  - **L3–L15:** Imports: `crypto/ed25519` (Ed25519 signing/verification), `crypto/rand` (CSPRNG for nonces), `crypto/sha256` (challenge digest hashing), `encoding/hex` (hex encode/decode for keys/signatures), `encoding/json` (JSON serialization for canonical payloads), `errors`/`fmt` (error creation), `net` (IP parsing for access control), `os` (file I/O for DPAPI seal files), `strings` (string manipulation), `time` (timestamp checks).

  - **L17–L31:** Security error code constants. These are surfaced in Super Admin's "Live Security Center" and "Red Clone Alerts" dashboards. Each code maps to a specific rejection reason: invalid license signature, unknown license, revoked/expired license, IP mismatch, HWID mismatch, device key mismatch, nonce proof failure, duplicate active session, binary hash tampered, and DPAPI machine-seal failure. These string constants allow downstream UI code to display human-readable security violation descriptions.

  - **L33–L54:** `BrokerLicenseCertificate` struct — the Ed25519-signed license file (`broker.lic`) issued by Super Admin. Fields include: `LicenseID`, `LicenseKey`, `BrokerID`, `BrokerName`, `Plan` (tier/subscription plan), `AllowedServerIP` (comma-separated IPs or CIDRs; L42 comment notes `*` means admin explicitly unlocked IP), `BrokerPublicTCP` (L43: broker's public TCP endpoint e.g. "203.0.113.10:4443"), `SuperAdminTCPAddr` (Super Admin's TCP address), quota limits (`MaxAccounts`, `MaxSymbols`, `MaxManagers`), validity window (`IssuedAtUnix`, `ExpiresAtUnix`), `GuardDLLSHA256`/`GuardDLLSigHex` (L50–51: integrity hashes of the Guard DLL binary), `MasterPublicKeyHex` (L52: Super Admin's Ed25519 public key embedded in the license), and `SignatureHex` (L53: the Ed25519 signature over the canonical payload). L34–35 comment explains that `broker.lic` authorizes first activation on `AllowedServerIP`, after which Super Admin locks the license to `(AllowedServerIP + LockedHWID + DPAPI-Sealed DevicePublicKey)`.

  - **L56–L60:** `canonicalPayload()` method on `BrokerLicenseCertificate` — creates a copy of the struct, zeroes out `SignatureHex`, then JSON-marshals. This ensures the signature is always computed/verified over the same byte sequence regardless of whether a signature field is present (canonical serialization pattern).

  - **L62–L72:** `SignBrokerLicenseCertificate` — Super Admin-side function. Extracts the public key from the private key (L63), sets `MasterPublicKeyHex` on the certificate (L64), computes the canonical payload (L65–68), signs with Ed25519 (L69), and hex-encodes the signature into `SignatureHex` (L70). This is called when Super Admin issues a new `broker.lic`.

  - **L74–L103:** `VerifyBrokerLicenseCertificate` — verifies a `broker.lic` on the Broker side. L75–77: nil check. L78–87: if no `expectedMasterPub` is provided, decodes `MasterPublicKeyHex` from the certificate itself; otherwise, checks that the certificate's embedded public key matches the expected Super Admin authority key (case-insensitive hex comparison). L88–91: decodes and validates signature format. L92–98: recomputes canonical payload and verifies Ed25519 signature. L99–101: checks expiration (`ExpiresAtUnix > 0 && now > expires`). Note: if `ExpiresAtUnix == 0`, the expiration check is skipped — this could be intentional for non-expiring licenses or a subtle vulnerability.

  - **L105–L111:** `AuthChallengePacket` — sent by Super Admin on port 9100 after X25519 tunnel establishment and on every 30-second heartbeat. Contains `ChallengeNonceHex` (L108: 32-byte CSPRNG nonce, 64 hex chars), `ServerUnixTime` (L109), and `HubInstanceID` (L110: identifies the Super Admin instance).

  - **L113–L123:** `NewAuthChallengePacket` — generates a cryptographically random 32-byte nonce using `crypto/rand.Read` (L115–117), hex-encodes it, sets server timestamp and hub instance ID. Returns the challenge packet or an error if CSPRNG fails.

  - **L125–L132:** `ConnectedClientInfo` — describes an active desktop client connected to Broker TCP port 4443. Contains `SessionID`, `AppName`, `Role`, `RemoteAddr`, and `ConnectedAtUnix`. Used in telemetry reporting.

  - **L134–L154:** `BrokerTelemetrySnapshot` — carries real-time operational and security metrics in every heartbeat from Broker to Super Admin. Contains extensive fields: account counts, active managers, instruments, positions, orders, deals, volume, balance, equity, floating profit, quotes received, streaming symbols, uptime, connected UIs, connected client list, local NIC IPs, and broker TCP address. This data populates Super Admin's live monitoring dashboard.

  - **L156–L169:** `AuthProofPacket` — sent by the Broker in response to `AuthChallengePacket`. Fields: embedded `Certificate` (L158), `ChallengeNonceHex` (L159, must match the challenge), `BrokerUnixTime` (L160), `HWIDHex` (L161), `HardwareSummary` (L162), `ExeSHA256Hex` (L163: SHA-256 of the running executable for binary integrity), `GuardDLLSHA256Hex` (L164), `DevicePubKeyHex` (L165: Ed25519 public key from DPAPI-sealed device keypair), `DPAPISealStatus` (L166: "SEALED_NEW", "UNSEALED_OK", or "FAILED"), `ProofSigHex` (L167: Ed25519 signature by the DPAPI-sealed DevicePrivateKey), and `Telemetry` (L168: embedded telemetry snapshot).

  - **L171–L204:** `BuildChallengeDigest` — constructs a SHA-256 digest binding: `ProtocolMagic`, the literal string `"RTX5-CHALLENGE-PROOF-V2|"`, the X25519 transcript hash, challenge nonce, broker ID, license key, HWID (lowercased), exe SHA256 (lowercased), Guard DLL SHA256 (lowercased), and broker Unix timestamp. The pipe-delimited format with `ProtocolMagic` prefix prevents cross-protocol confusion. L173 comment explains: binding the transcript hash makes MITM/relay attacks across two TCP connections mathematically impossible because an attacker would need to produce a valid Ed25519 signature over the exact same digest.

  - **L206–L221:** `SignChallengeProof` — Broker-side signing function. Extracts device public key from private key (L207), sets `DevicePubKeyHex` (L208), builds the challenge digest from all binding fields (L209–218), signs the digest with the device private key (L219), and hex-encodes the result into `ProofSigHex` (L220).

  - **L223–L252:** `VerifyChallengeProof` — Super Admin-side verification. L224–225: nil check. L227–229: case-insensitive comparison of challenge nonce against expected value (prevents nonce substitution). L230–233: decode and validate device public key. L234–237: decode and validate proof signature format. L238–247: rebuild the digest using the same `BuildChallengeDigest` function with the same binding fields. L248–250: verify Ed25519 signature against the device's public key. This ensures mathematical proof that the Broker possesses the correct device private key and is responding to the exact challenge issued.

  - **L254–L274:** `ExecutionLease` — a 60-second short-lived Ed25519-signed execution token returned by Super Admin on port 9100. L255 comment states: without a valid, non-expired lease, Broker blocks logins and orders. Fields include: `Accepted` (bool), `Code` (SecOK or error code), `Message`, `LeaseID`, `BrokerID`, `BrokerName`, `Plan`, `Status` ("active"/"suspended"/"revoked"), `LockedHWID`, `AllowedIP`, `ObservedIP`, quota fields, `IssuedAtUnix`, `ExpiresAtUnix`, and `SignatureHex`.

  - **L276–L280:** `canonicalPayload()` on `ExecutionLease` — same pattern as the license: copy struct, zero out signature, JSON marshal.

  - **L282–L289:** `SignExecutionLease` — Super Admin signs an execution lease using its master private key. Computes canonical payload, signs with Ed25519, hex-encodes into `SignatureHex`.

  - **L291–L319:** `VerifyExecutionLease` — Broker-side verification. L292–293: nil check with descriptive error. L295–297: checks `Accepted==true`, `Code==SecOK`, `Status=="active"`. L298–300: broker ID must match expected. L301–303: if expectedHWID is non-empty, it must match `LockedHWID` (case-insensitive). L304–306: lease expiration check — 60-second window enforced. L307–310: decode and validate signature format. L311–314: recompute canonical payload. L315–317: verify Ed25519 signature against master public key. L318: returns nil on success.

  - **L321–L328:** `SealedDeviceKeyFile` — on-disk representation of the DPAPI machine-sealed device key. Fields: `BrokerID`, `DevicePubKeyHex`, `SealedAtUnix`, `CipherBlobHex`. L322 comment explains that even if copied to another PC, the blob is encrypted by Windows LSA DPAPI with HWID+BrokerID entropy.

  - **L330–L382:** `LoadOrCreateDPAPIDeviceKey` — critical anti-clone function. L335: constructs entropy string `"RTX5-DPAPI-ENTROPY-V2|" + brokerID + "|" + lowercased(hwidHex)`. L337–L355: if the seal file already exists on disk, attempts to unseal it. If unseal fails (cloned to different PC), returns `SecErrDPAPIUnsealFailed` with descriptive error (L348). On success, reconstructs the private key from the unsealed seed (L350), then zeroes the plaintext seed bytes in-place (L351–L353) for memory hygiene. L357–L381: first-time activation path — generates fresh Ed25519 keypair (L358), seals the seed via DPAPI (L363), zeroes the seed after sealing (L364–L366), writes the sealed key file with `0600` permissions (L378).

  - **L384–L401:** `ExtractRemoteIP` — utility to parse clean IP from `net.Addr`. L386–388: nil check. L389–392: split host/port, return trimmed string on parse failure. L393–400: parse IP, prefer IPv4 representation if available.

  - **L403–L449:** `IsIPAllowedByPolicy` — checks if `observedIP` matches `allowedSpec` (comma-separated exact IPs, CIDRs, or `"localhost"`). L406–412: empty spec returns false; wildcard `"*"` returns true. L413–416: parse observed IP. L417: detect loopback. L419–448: iterate over comma-separated tokens: "localhost" matches loopback (L424–426); CIDR notation handled via `net.ParseCIDR` (L427–431); exact IP match (L433–436); special case where loopback observed IP is allowed if the allowed IP matches one of the host's own local NIC IPs (L439–445) — this handles single-box test scenarios.

  - **L451–L467:** `LocalHostIPv4List` — returns all active non-loopback IPv4 addresses on the machine. Iterates network interfaces, filters for `*net.IPNet`, excludes loopback, converts to IPv4. Returns empty slice on error or if no suitable addresses found.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **TCP Port 9100:** Super Admin endpoint — sends `AuthChallengePacket`, receives `AuthProofPacket`, returns `ExecutionLease`.
  - **TCP Port 4443:** Broker endpoint — receives `AuthProofPacket` for session authorization.
  - **Protocol:** Ed25519-signed JSON payloads with hex-encoded signatures and nonces.
  - **Challenge-Response Flow:** Super Admin sends `AuthChallengePacket{ChallengeNonceHex, ServerUnixTime, HubInstanceID}` → Broker responds with `AuthProofPacket{Certificate, ChallengeNonceHex, HWIDHex, ExeSHA256Hex, GuardDLLSHA256Hex, DevicePubKeyHex, DPAPISealStatus, ProofSigHex, Telemetry}`.
  - **Challenge Digest:** SHA-256 over pipe-delimited concatenation: `ProtocolMagic + "RTX5-CHALLENGE-PROOF-V2|" + transcript + "|" + challengeNonceHex + "|" + brokerID + "|" + licenseKey + "|" + hwidHex + "|" + exeSHA256Hex + "|" + dllSHA256Hex + "|" + brokerUnix`.
  - **Execution Lease TTL:** 60 seconds (`ExpiresAtUnix - IssuedAtUnix` expected to be ~60).
  - **Error Codes:** `ERR_INVALID_LICENSE_SIG`, `ERR_UNKNOWN_LICENSE`, `ERR_LICENSE_REVOKED`, `ERR_LICENSE_EXPIRED`, `ERR_IP_MISMATCH`, `ERR_HWID_MISMATCH`, `ERR_DEVICE_KEY_MISMATCH`, `ERR_NONCE_PROOF_FAILED`, `ERR_DUPLICATE_ACTIVE_SESSION`, `ERR_BINARY_HASH_TAMPERED`, `ERR_DPAPI_MACHINE_SEAL_FAILED`.
  - **DPAPI Entropy Formula:** `"RTX5-DPAPI-ENTROPY-V2|" + brokerID + "|" + lowercased(hwidHex)`.
  - **Timeouts/Retries:** 30-second heartbeat challenge cycle (mentioned in L106 comment).

- **Strengths:**
  1. **Anti-MITM Design (L171–L204):** Binding the X25519 transcript hash into the challenge digest prevents cross-connection replay attacks — an attacker cannot reuse a proof from one tunnel in another.
  2. **Anti-Clone via DPAPI (L330–L382):** The entropy formula combining `brokerID` and `hwidHex` ensures DPAPI-sealed keys are machine-specific and broker-specific, making folder-copy attacks mathematically infeasible.
  3. **Memory Hygiene (L351–L353, L364–L366):** Plaintext seed bytes are zeroed in-place after use, reducing exposure window for memory scrapers.
  4. **Canonical Payload Pattern (L56–L60, L276–L280):** Zeroing the signature field before marshaling ensures deterministic signature verification regardless of field presence.
  5. **Comprehensive IP Policy (L403–L449):** Supports exact IPs, CIDR ranges, wildcard, and localhost special-casing for development/testing flexibility.
  6. **Descriptive Error Codes (L18–L31):** Machine-readable error codes enable automated alerting and dashboard display in Super Admin's Security Center.
  7. **Exponential Backoff via Nonce (L113–L123):** Each heartbeat generates a fresh 32-byte CSPRNG nonce, preventing replay of previous challenge-response pairs.

- **Issues, Bugs & Risks:**
  1. **L99:** `ExpiresAtUnix > 0` guard means a license with `ExpiresAtUnix == 0` never expires. If this is unintended (e.g., a missing field defaults to 0), it creates a perpetual-license bypass. The Super Admin should enforce `ExpiresAtUnix > 0` at issuance time.
  2. **L304:** Execution lease expiration uses `time.Now().Unix()` which relies on the local system clock. An attacker who controls the clock on the Broker machine could extend lease validity. Consider adding server-time synchronization tolerance or NTP enforcement.
  3. **L346–L348:** If `guard.UnsealMachineSecret` fails due to a transient I/O error (not a clone), the function returns `SecErrDPAPIUnsealFailed`, which is indistinguishable from a genuine clone detection. This could cause false-positive lockouts on legitimate machines with corrupted state.
  4. **L377:** `json.MarshalIndent` error is silently ignored (`outBytes, _ := json.MarshalIndent(...)`). While unlikely for this struct, if marshaling fails, `outBytes` would be nil, and `os.WriteFile` would write an empty file, potentially corrupting the seal state.
  5. **L437–L445:** The loopback fallback matching against `localHostIPs` creates a potential bypass where an attacker on the same machine who knows the Super Admin's NIC IP could spoof the allowed IP. This is documented as intentional for single-box tests but should be gated behind a build tag or configuration flag in production.
  6. **L195, L197, L199:** `strings.ToLower()` on hex values is defensive but redundant if all producers already emit lowercase hex. However, this is a valid normalization for robustness against case-mismatch attacks.
  7. **No nonce expiry/tracking within this file:** The file defines nonce-based challenge-response but does not implement nonce store/TTL management. If the caller does not track consumed nonces, replay within the same 30-second window is possible.
  8. **L334:** `LoadOrCreateDPAPIDeviceKey` takes `*NativeGuard` as a parameter but this type is not defined in this file — it must be defined elsewhere in the package. If `NativeGuard` is not properly initialized or its DPAPI backend fails silently, the entire key loading chain breaks.

- **Recommended Changes & Improvements:**
  1. **L99:** Add a comment or assertion that `ExpiresAtUnix == 0` is never valid for production licenses. Consider adding a minimum expiry enforcement in `SignBrokerLicenseCertificate`.
  2. **L346–L348:** Distinguish between "DPAPI unseal failed due to clone" vs "DPAPI transient error" by adding error sub-classification (e.g., check if the error indicates the blob was encrypted on a different machine vs. a general DPAPI failure).
  3. **L377:** Check the `json.MarshalIndent` error: `if _, err := json.MarshalIndent(...); err != nil { return nil, "ERR_SEAL_MARSHAL", err }`.
  4. **L437–L445:** Gate the loopback-to-local-NIC matching behind a configurable flag (e.g., `allowLoopbackFallback bool` parameter) so production deployments can disable this development convenience.
  5. **Add nonce store interface:** Define a `NonceStore` interface with `Add(nonce string, ttl time.Duration)` and `Exists(nonce string) bool` methods, to be implemented by callers for proper replay prevention within the heartbeat window.
  6. **Consider adding `ProtocolVersion` field** to `BrokerLicenseCertificate` and `AuthProofPacket` to enable future protocol evolution without backward-compatible parsing ambiguity.


---
<!-- chunk:m04-c019 in=9184 out=6544 verified=true -->

## `native/rtx5-mobile-bridge/pkg/rtx5-tcp-protocol/mux_session.go` (Lines 1–650 of 1088)

- **Purpose:** This file implements `MuxSession`, a symmetrical, full-duplex multiplexed stream engine that operates over an encrypted Binary TCP tunnel (`TunnelConn`). It is the core protocol multiplexer for the RTX5 mobile bridge, enabling concurrent RPC calls, WebSocket tunneling, binary order streaming, and ping/RTT measurement over a single TCP connection. It supports both client-initiated (odd stream IDs) and server-initiated (even stream IDs) frame dispatch, which is essential for the reverse-provisioning pattern used in the SuperAdmin ↔ Broker communication topology.

- **Why We Use It:** In the RTX5 architecture, mobile clients and broker services communicate over a single persistent TCP connection to minimize connection overhead, especially on mobile networks. Instead of opening separate TCP connections for each RPC, WebSocket, or streaming SSE connection, `MuxSession` multiplexes all of these logical streams over one encrypted channel. This is critical for: (1) reducing TCP handshake overhead on mobile networks, (2) enabling bidirectional communication where both sides can initiate requests, and (3) providing a unified framing protocol that carries HTTP REST, SSE streaming, WebSocket frames, and binary order data.

- **Line-by-Line & Comment Walkthrough:**

  - **L1:** Package declaration `package rtx5tcp` — part of the `rtx5tcp` package, the protocol layer for the binary TCP tunnel communication.

  - **L3–20:** Import block. Standard library imports (`bytes`, `context`, `encoding/json`, `errors`, `fmt`, `io`, `net`, `net/http`, `net/url`, `runtime`, `strings`, `sync`, `sync/atomic`, `time`) plus the external dependency `github.com/gorilla/websocket` (L19). Notable: `runtime` is imported for GOOS detection (L24), and `sync/atomic` is used extensively for lock-free counters and booleans. The `gorilla/websocket` import is needed for WebSocket upgrade detection at L446. Note: `net/url` (L12) and `fmt` (L8) appear unused in the visible slice (L1–650) — these may be used in the remaining 438 lines (L651–1088).

  - **L22:** `const rpcChunkSize = 64 * 1024` — defines a 64KB chunk size constant for streaming chunks inside the AES-256-GCM tunnel. This controls the maximum payload per chunked RPC response frame.

  - **L24:** `var isMobileMuxRuntime = runtime.GOOS == "ios" || runtime.GOOS == "android"` — a package-level variable that detects whether the code is running on iOS or Android. This is used later (L487–489) to reduce buffer/channel capacity on mobile devices to conserve memory.

  - **L26–33:** `RPCRequestMeta` struct — the metadata envelope for an RPC request. Contains `TargetService` (`json:"svc"`), `Method` (`json:"method"`), `PathWithQuery` (`json:"path"`), `Headers` (`json:"headers,omitempty"`), and `Body` (`json:"body,omitempty"`). This is serialized inside `FrameRPCReq` frames. The `omitempty` tags reduce wire size when fields are empty.

  - **L35–39:** `RPCResponseMeta` struct — serialized inside `FrameRPCRespHeader`. Contains `StatusCode` (`json:"status"`) and `Headers` (`json:"headers,omitempty"`). This is the HTTP response header metadata returned from the target service.

  - **L41–47:** `WSOpenMeta` struct — serialized inside `FrameWSOpen`. Contains `TargetService` (`json:"svc"`), `PathWithQuery` (`json:"path"`), `Headers` (`json:"headers,omitempty"`), and `Subprotocols` (`json:"subprotocols,omitempty"`). This is the metadata for initiating a WebSocket tunnel through the multiplexed session.

  - **L49–55:** `WSOpenAckMeta` struct — serialized inside `FrameWSOpenAck`. Contains `Accepted` (`json:"accepted"`), `StatusCode` (`json:"status_code,omitempty"`), `Subprotocol` (`json:"subprotocol,omitempty"`), and `Error` (`json:"error,omitempty"`). This is the acknowledgment response for a WebSocket open request.

  - **L57–59:** `TargetResolver` function type — maps `(targetService, pathWithQuery)` to a `(localBaseURL, trustedOrigin, err)`. The comment explains it resolves to a local loopback base URL like `"http://127.0.0.1:8090"` and a trusted loopback Origin header. This abstraction enables flexible routing of multiplexed requests to different backend services.

  - **L61–62:** `ControlFrameHandler` function type — handles non-stream control frames such as LP ticks, Heartbeat Nonces, Kill commands, and Discovery. Takes the session, frame type, stream ID, flags, and payload.

  - **L64–67:** `rpcWaiter` struct — internal bookkeeping for an in-flight RPC. Contains `hdrCh` (buffered channel of `RPCResponseMeta` for the response header) and `chunkCh` (buffered channel of `rpcChunk` for response body chunks). This is the synchronization primitive between the inbound frame demultiplexer and the goroutine waiting for an RPC response.

  - **L69–73:** `rpcChunk` struct — represents a single chunk of RPC response body data. Contains `data []byte`, `fin bool` (final chunk marker), and `err error`. This allows streaming of large responses without loading everything into memory at once.

  - **L75–82:** `wsTunnelStream` struct — represents a tunneled WebSocket stream. Contains `id uint32`, `ackCh` (channel for `WSOpenAckMeta`), `msgCh` (channel for `wsFrameMsg`), `closed atomic.Bool` (thread-safe close flag), `closeOnce sync.Once` (ensures single close), and `doneCh` (signal channel for cancellation). This struct bridges the binary TCP frame world with WebSocket semantics.

  - **L84–87:** `wsFrameMsg` struct — represents a single WebSocket frame message. Contains `frameType uint8` (text/binary/ping/pong) and `data []byte`. Used to pass individual WebSocket messages through the multiplexed channel.

  - **L89–115:** `MuxSession` struct — the main multiplexed session engine. Fields: `tunnel *TunnelConn` (the underlying encrypted TCP tunnel), `isServer bool` (determines stream ID parity), `nextStreamID atomic.Uint32` (atomic counter for allocating stream IDs), `resolver TargetResolver`, `onControl ControlFrameHandler`, `httpClient *http.Client` (for server-side outbound requests). Mutex-protected maps: `rpcMu`/`rpcWaiters`, `wsMu`/`wsStreams`, `pingMu`/`pingWaiters`, `binOrderMu`/`binOrderWaiters`. Also contains `binOrderGate atomic.Value` for an optional gating function, `doneCh chan struct{}` for session termination signaling, and `closeOnce sync.Once` for safe teardown. The comment at L90 explains that both sides can initiate RPCs, SSE streams, WebSockets, and control frames — this is the symmetrical design principle.

  - **L117–173:** `NewMuxSession` constructor. Creates a new `MuxSession` with the given tunnel, role, resolver, and control handler. Key logic:
    - **L118–153:** Conditionally creates an `http.Client` if `isServer` is true or a resolver is provided. The transport is configured with: 5-second dial timeout, 60-second keepalive, `DialContext` that sets `TCP_NODELAY` and 256KB read/write buffers on TCP connections (L130–134), `MaxIdleConns: 1024`, `MaxIdleConnsPerHost: 256`, `IdleConnTimeout: 180s`, `DisableCompression: true`, 64KB read/write buffer sizes, and `ForceAttemptHTTP2: false` (L144). The client has `Timeout: 0` (L147) — no global timeout — so SSE and long reports can stream cleanly. `CheckRedirect` returns `http.ErrUseLastResponse` (L150) to prevent automatic redirect following.
    - **L155–166:** Initializes the `MuxSession` struct with all maps created, `doneCh` created.
    - **L167–171:** Stream ID initialization: server starts at 2 (even IDs: 2, 4, 6…), client starts at 1 (odd IDs: 1, 3, 5…). This parity-based scheme prevents stream ID collisions between client and server.

  - **L175–177:** `allocStreamID()` — atomically allocates the next stream ID by adding 2 and subtracting 2 (returns the value before increment). This is a common atomic pattern for getting the current value before incrementing.

  - **L179:** `Tunnel()` accessor — returns the underlying `TunnelConn`.

  - **L180:** `Done()` accessor — returns the `doneCh` channel for select-based cancellation.

  - **L182–220:** `Close()` method — safely tears down the session using `closeOnce.Do`:
    - **L185:** Closes `doneCh` to signal all waiting goroutines.
    - **L186:** Closes the underlying tunnel.
    - **L188–196:** Iterates all `rpcWaiters`, sends `rpcChunk{err: io.EOF, fin: true}` to each waiter's `chunkCh` (non-blocking with `select/default`), then deletes from map.
    - **L198–203:** Iterates all `wsStreams`, calls `closeLocal()` on each, deletes from map.
    - **L205–210:** Iterates all `pingWaiters`, closes each channel, deletes from map.
    - **L212–217:** Iterates all `binOrderWaiters`, closes each channel, deletes from map.
    - **L219:** Returns `err` from tunnel close.

  - **L222–229:** `LastRTTMs()` — returns the most recently measured wire RTT in milliseconds. Loads `lastRTTMicros` atomically; returns 0 if never measured, otherwise divides microseconds by 1000.0.

  - **L231–272:** `MeasurePingRTT(timeout)` — measures exact AES-256-GCM Binary TCP wire round-trip latency using `FramePing` → `FramePong`:
    - **L233–235:** Defaults timeout to 3 seconds if not positive.
    - **L236–240:** Allocates a stream ID, creates a buffered channel (capacity 1), registers it in `pingWaiters`.
    - **L242–246:** Deferred cleanup removes the ping waiter from the map.
    - **L248–251:** Records start time, writes `FramePing` to tunnel. Returns error if write fails.
    - **L253–254:** Creates timer with the timeout duration, defers stop.
    - **L256–271:** Three-way select: (1) channel receives pong → calculates RTT in microseconds, clamps minimum to 1µs, stores in `lastRTTMicros`, returns milliseconds; (2) `doneCh` fires → returns `io.EOF`; (3) timer fires → returns timeout error.

  - **L274–279:** `wsTunnelStream.closeLocal()` — uses `closeOnce.Do` to set `closed` atomic bool to true and close `doneCh`. This is the WebSocket stream's local termination method.

  - **L281–283:** `SendControl(frameType, flags, payload)` — sends a control frame with stream ID 0 (reserved for control frames). Writes via `tunnel.WriteMuxFrame`.

  - **L285–441:** `ServeLoop()` — the main inbound frame demultiplexer loop:
    - **L287:** Defers `s.Close()` to ensure cleanup on loop exit.
    - **L288–292:** Infinite loop reads frames via `tunnel.ReadMuxFrame()`. Returns error on read failure.
    - **L294–298:** `FramePing` case: spawns a goroutine to write `FramePong` back with the same stream ID and payload. Uses `append([]byte(nil), payload...)` to copy the payload safely for the goroutine.
    - **L300–318:** `FramePong` case: looks up `pingWaiters[sid]`, deletes it, and sends `struct{}{}` to the waiter's channel (non-blocking). If `sid != 0` and no waiter found, falls through to `onControl` handler. If `sid == 0`, goes directly to `onControl`.
    - **L320–322:** `FrameRPCReq` case: copies payload, spawns goroutine to handle inbound RPC via `s.handleInboundRPC(sid, reqCopy)`.
    - **L324–342:** `FrameRPCRespHeader` case: unmarshals `RPCResponseMeta` from payload. Locks `rpcMu`, looks up waiter by `sid`, unlocks. If waiter exists, sends meta to `hdrCh` (non-blocking). If `FlagFIN` is set, also sends final chunk to `chunkCh`.
    - **L344–368:** `FrameRPCRespChunk` case: comment at L345 notes `ReadMuxFrame` already allocates a fresh per-frame buffer, so the cap-reslice at L346 is a zero-copy operation. Extracts `fin` from flags, optionally creates error from payload if `FlagERR` is set. Locks/looks up waiter, sends chunk to `chunkCh` with fallback retry logic (50ms timer) if initial send fails.
    - **L370–371:** `FrameWSOpen` case: spawns goroutine to handle inbound WebSocket open via `s.handleInboundWSOpen(sid, ...)` with cap-resliced payload.
    - **L373–385:** `FrameWSOpenAck` case: unmarshals `WSOpenAckMeta`, looks up ws stream by `sid`, sends ack to `ackCh` (non-blocking).
    - **L387–406:** `FrameWSMsgText`, `FrameWSMsgBinary`, `FrameWSPing`, `FrameWSPong` cases: cap-reslices payload, looks up ws stream, checks not closed, sends `wsFrameMsg` to `msgCh` with fallback retry logic (50ms timer, checks `ws.doneCh` and `s.doneCh`).
    - **L408–415:** `FrameWSClose` case: looks up and deletes ws stream, calls `closeLocal()`.
    - **L417–419:** `FrameBinaryOrderReq` case: comment notes fresh per-frame buffer allocation by `ReadMuxFrame`. Spawns goroutine to handle inbound binary order via `s.handleInboundBinaryOrder(sid, ...)`.
    - **L421–433:** `FrameBinaryOrderResp` case: looks up `binOrderWaiters[sid]`, deletes, sends payload (cap-resliced) to channel (non-blocking).
    - **L435–438:** `default` case: delegates to `onControl` handler with cap-resliced payload for unknown/control frame types.
    - **L440:** Loop continues until `ReadMuxFrame` returns error.

  - **L443–583:** `ProxyHTTP` — transparently tunnels any local HTTP REST, SSE, or WebSocket request through the encrypted binary TCP session:
    - **L446–449:** Checks for WebSocket upgrade; delegates to `proxyWebSocketClient` if detected.
    - **L451–459:** Reads request body with a 24MB limit (`io.LimitReader`). Returns 400 on read failure.
    - **L461–469:** Builds headers map, filtering out hop-by-hop headers via `isHopByHopHeader()`. Copies each header value slice to avoid aliasing.
    - **L471–483:** Constructs `RPCRequestMeta` with target service, method, path+query, headers, and body. Marshals to JSON. Returns 500 on marshal failure.
    - **L485–496:** Allocates stream ID, creates `rpcWaiter` with header channel (cap 1) and chunk channel (cap 128 normally, 16 on mobile). Registers waiter in `rpcWaiters` map.
    - **L498–502:** Deferred cleanup of waiter from map.
    - **L504–507:** Writes `FrameRPCReq` with `FlagFIN` to tunnel. Returns 502 on write failure.
    - **L509–524:** Waits for response header with 90-second timer. Three-way select: header received, request context cancelled (sends `FrameRPCAbort`), session done (502), or timeout (504). Comment at L509 notes explicit timer stop prevents leaked 90s timers.
    - **L526–550:** Copies response headers to the `http.ResponseWriter`:
      - **L527:** Skips hop-by-hop headers and `Content-Length`.
      - **L530–536:** Special handling for `Access-Control-Allow-Origin`: uses caller's `Origin` header if available, otherwise uses response value.
      - **L539–545:** Rewrites `Set-Cookie` headers: strips `; Secure` attribute and replaces `; SameSite=None` with `; SameSite=Lax` for local 127.0.0.1 loopback UI bridge.
      - **L547–549:** Copies all other headers normally.
    - **L551–554:** Defaults status code to 200 if not set, writes status to response.
    - **L556–560:** Checks for SSE content type and flushes if possible.
    - **L562–582:** Streams response body chunks in a loop: reads from `chunkCh`, writes to `ResponseWriter`, flushes if available. Handles `fin` flag, errors, context cancellation (sends `FrameRPCAbort`), and session done.

  - **L585–650:** `RoundTripRPC` — performs a direct programmatic RPC call (used for Super Admin Reverse Provisioning):
    - **L587–589:** Defaults timeout to 30 seconds.
    - **L590–599:** Marshals `RPCRequestMeta` to JSON.
    - **L601–608:** Allocates stream ID, creates waiter with 64-cap chunk channel, registers in map.
    - **L609–613:** Deferred cleanup of waiter.
    - **L615–617:** Writes `FrameRPCReq` with `FlagFIN`.
    - **L619–620:** Timer for overall timeout.
    - **L622–629:** Waits for response header: selects on header channel, `doneCh` (returns `io.EOF`), or timer (returns timeout error).
    - **L631–649:** Accumulates response body chunks into a `bytes.Buffer`. Selects on chunk channel (handles errors, accumulates data, checks `fin`), `doneCh`, and timer. Returns `(statusCode, headers, body, error)`.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **Protocol:** Encrypted Binary TCP (AES-256-GCM) multiplexed session protocol.
  - **Frame Types:** `FramePing`, `FramePong`, `FrameRPCReq`, `FrameRPCRespHeader`, `FrameRPCRespChunk`, `FrameWSOpen`, `FrameWSOpenAck`, `FrameWSMsgText`, `FrameWSMsgBinary`, `FrameWSPing`, `FrameWSPong`, `FrameWSClose`, `FrameBinaryOrderReq`, `FrameBinaryOrderResp`, `FrameRPCAbort`.
  - **Flags:** `FlagFIN`, `FlagERR`, `FlagNone`.
  - **RPC Request Contract:** JSON-serialized `RPCRequestMeta` with fields: `svc` (string), `method` (string), `path` (string), `headers` (map[string][]string, optional), `body` ([]byte, optional).
  - **RPC Response Contract:** JSON-serialized `RPCResponseMeta` with fields: `status` (int), `headers` (map[string][]string, optional). Followed by chunked body frames.
  - **WebSocket Open Contract:** JSON-serialized `WSOpenMeta` with fields: `svc`, `path`, `headers`, `subprotocols`.
  - **WebSocket Ack Contract:** JSON-serialized `WSOpenAckMeta` with fields: `accepted`, `status_code`, `subprotocol`, `error`.
  - **Timeouts:** Ping default 3s, RPC header default 90s (ProxyHTTP), RPC header default 30s (RoundTripRPC), dial timeout 5s, keepalive 60s, idle conn 180s.
  - **Chunk Size:** 64KB (`rpcChunkSize` constant).
  - **Body Size Limit:** 24MB (`io.LimitReader` at L454).
  - **No external HTTP/REST URLs** are directly specified in this slice; the `TargetResolver` function abstracts backend URL resolution.

- **Strengths:**
  - **L94, L167–171:** Even/odd stream ID parity (server=even, client=odd) is a clean, collision-free design that eliminates the need for coordination between both sides.
  - **L125–134:** Custom `DialContext` with `TCP_NODELAY` and 256KB buffer tuning is well-suited for real-time trading data over potentially high-latency mobile networks.
  - **L147:** `Timeout: 0` on the HTTP client is intentional and well-commented — it allows SSE and long-running reports to stream without timeout interference.
  - **L182–220:** Comprehensive `Close()` cleanup using `closeOnce.Do` ensures idempotent teardown of all waiter maps, preventing goroutine leaks.
  - **L232–272:** `MeasurePingRTT` uses a clean three-way select pattern with proper timer management.
  - **L345–346:** Comment explains the zero-copy cap-reslice pattern, demonstrating awareness of memory allocation implications.
  - **L360–366:** Fallback retry with 50ms timer and `doneCh` check prevents silent data loss when chunk channels are full, while still respecting session termination.
  - **L486–489:** Mobile-specific channel capacity reduction (16 vs 128) is a thoughtful memory optimization for resource-constrained devices.
  - **L509, L512:** Explicit timer stop (`defer hdrTimer.Stop()`) prevents goroutine leaks from abandoned 90-second timers.
  - **L530–535:** CORS handling prioritizes the caller's `Origin` header, which is a reasonable security posture for a proxy.
  - **L539–545:** `Set-Cookie` rewriting (stripping `Secure`, replacing `SameSite=None` with `Lax`) is necessary for local loopback proxying where HTTPS may not be available.

- **Issues, Bugs & Risks:**
  - **L12, L8:** Potentially unused imports `net/url` and `fmt` in the visible slice (L1–650). If not used in the remaining 438 lines (L651–1088), these will cause compilation errors. If they are used later, this is fine.
  - **L296–298:** The ping response goroutine `go func(id uint32, p []byte)` copies the payload with `append([]byte(nil), payload...)`, but there is no synchronization to ensure the goroutine completes before the session is closed. If `s.tunnel.WriteMuxFrame` is called after tunnel close, it will silently fail (error is discarded with `_`), which is acceptable but could mask issues.
  - **L300–315:** When `FramePong` is received with `sid == 0`, the code falls through to `onControl` at L316–318. This means `FramePong` with `sid == 0` is treated as a control frame, which may be intentional but is not documented.
  - **L335–339:** When `FlagFIN` is set on `FrameRPCRespHeader`, both the header AND a final chunk are sent. If the header and FIN arrive in the same frame, the consumer receives the header first, then the FIN chunk. This is correct but the ordering dependency is implicit.
  - **L454:** The 24MB body limit (`24*1024*1024`) is hardcoded. This could be a DoS vector if an attacker sends large request bodies. The limit is generous but should be documented and potentially configurable.
  - **L541:** `strings.ReplaceAll(v, "; Secure", "")` for cookie rewriting is fragile — it depends on the exact string format with a leading space. If the cookie uses `;secure` (lowercase) or `;Secure` (no space), the replacement won't match. This could leave `Secure` attributes on cookies being proxied to loopback, which may cause issues in non-HTTPS local environments.
  - **L586:** `RoundTripRPC` signature has 6 parameters, which is on the high side. Consider using an options struct for extensibility.
  - **L604:** `RoundTripRPC` uses a fixed chunk channel capacity of 64 regardless of whether it's running on mobile. Unlike `ProxyHTTP` (L486–489) which reduces to 16 on mobile, `RoundTripRPC` doesn't adapt. This inconsistency could cause higher memory usage on mobile for programmatic RPC calls.
  - **L619–620, L646–647:** In `RoundTripRPC`, the same timer is used for both the header wait and the body accumulation loop. The timer is started before the header select and continues ticking during body accumulation. This means the total time for header + body is bounded by `timeout`, not just the body phase. This could cause premature timeouts for large responses.
  - **L111:** `binOrderGate` is declared as `atomic.Value` with comment "optional func() (bool, string)" but is never used in the visible slice (L1–650). It's presumably used in the remaining code, but if unused, it adds unnecessary memory overhead.

- **Recommended Changes & Improvements:**
  - **L24:** Consider making `isMobileMuxRuntime` configurable via a build tag or environment variable rather than relying solely on `runtime.GOOS`, as some desktop testing environments may want to simulate mobile constraints.
  - **L454:** Make the 24MB body limit configurable via a constant or option parameter, and document the security rationale.
  - **L541:** Use a more robust cookie attribute parsing approach (e.g., splitting on `;` and checking each attribute case-insensitively) rather than `strings.ReplaceAll` which is fragile against format variations.
  - **L604:** Apply mobile-specific channel capacity reduction to `RoundTripRPC` as well, consistent with `ProxyHTTP` at L487–489.
  - **L619–648:** Consider using separate timers for the header phase and body phase in `RoundTripRPC`, or document that the timeout applies to the entire operation (header + body). The current implementation may cause surprising timeouts for large binary order responses.
  - **L586:** Consider refactoring `RoundTripRPC` to use a request struct parameter instead of 6 positional arguments, improving readability and future extensibility.
  - **L296–298:** Consider using a bounded goroutine pool for ping responses instead of unbounded goroutine spawning, to prevent goroutine explosion under high ping load.
  - **General:** Add package-level documentation (`package rtx5tcp` doc comment) explaining the protocol design, frame type catalog, and the symmetrical multiplexing model for future maintainers.


---
<!-- chunk:m04-c020 in=6987 out=5350 verified=true -->

## `native/rtx5-mobile-bridge/pkg/rtx5-tcp-protocol/mux_session.go` (Lines 651–1088 of 1088)

---

- **Purpose:** This file segment completes the `MuxSession` type by implementing the inbound RPC proxy mechanism (HTTP request forwarding over the binary TCP mux protocol), WebSocket client proxying (both outbound-from-tunnel and inbound-to-backend directions), WebSocket bridging pump logic, and hop-by-hop header filtering. It is the final segment (lines 651–1088) of the mux session protocol implementation for RTX5's embedded Go binary TCP bridge.

- **Why We Use It:** This segment provides the critical "bridge" pattern: the mobile app's embedded Go binary receives multiplexed frames over a single TCP connection, and this code translates those frames into either HTTP RPC calls (for REST-style requests) or WebSocket proxied connections (for real-time data). This abstraction allows the mobile client to access backend microservices transparently through the binary TCP tunnel, avoiding multiple TCP connections per service. The WebSocket bridging is essential for real-time market data streaming and other live features.

---

- **Line-by-Line & Comment Walkthrough:**

  - **L652–657:** A `sync.Pool` named `rpcChunkBufPool` is declared. Its `New` function allocates a byte slice of `rpcChunkSize` length and returns a pointer to it (`*[]byte`). This pool is used later to avoid repeated allocations of large response body buffers in the RPC handler, improving memory efficiency under high concurrency.

  - **L659:** Method `handleInboundRPC` is defined on `*MuxSession`, taking a `sid uint32` (stream ID) and `payload []byte` (the serialized RPC request metadata). This handles incoming RPC requests from the tunnel and proxies them to local microservices.

  - **L660–663:** Guard clause: if `s.resolver` is `nil`, it sends an RPC error with HTTP 502 (Bad Gateway) status and message "RPC target resolver not configured", then returns. This protects against misconfigured sessions.

  - **L664–668:** A local variable `reqMeta` of type `RPCRequestMeta` is declared. The `payload` bytes are deserialized via `json.Unmarshal`. If unmarshaling fails, an RPC error (400 Bad Gateway, "malformed RPC metadata") is sent and the function returns.

  - **L669:** The resolver function `s.resolver` is called with `reqMeta.TargetService` and `reqMeta.PathWithQuery`. It returns `baseURL`, `trustedOrigin`, and `err`. This resolves which local microservice should handle the RPC based on the target service name and request path.

  - **L670–673:** If the resolver returns an error, an RPC error (502 Bad Gateway) is sent with the resolver's error message. This handles cases where the target service cannot be resolved.

  - **L675:** The full URL is constructed by trimming trailing slashes from `baseURL` and appending `reqMeta.PathWithQuery`. This creates the complete URL for the outgoing HTTP request.

  - **L676:** An HTTP request is constructed via `http.NewRequest` using the method from `reqMeta.Method`, the constructed full URL, and a body reader over `reqMeta.Body`. If construction fails, a 400 Bad request error is sent.

  - **L677–680:** Error handling for `http.NewRequest` failure: sends RPC error with 400 Bad Request status and the error message.

  - **L682–689:** Headers from `reqMeta.Headers` are iterated. For each header key/value pair, hop-by-hop headers (checked via `isHopByHopHeader`), "Host", and "Origin" headers are skipped. All other headers are added to the outgoing request using `outReq.Header.Add`.

  - **L690–692:** If `trustedOrigin` is non-empty, it is set on the outgoing request's `Origin` header, overriding any client-supplied Origin. This provides server-side origin validation.

  - **L693–696:** The remote IP is extracted from the tunnel's `RemoteAddr()` via `ExtractRemoteIP`. If a peer IP is available and the outgoing request doesn't already have an `X-Real-IP` header, one is set. This forwards client IP information to backend services.

  - **L698–702:** The outgoing HTTP request is executed via `s.httpClient.Do(outReq)`. If execution fails, a 502 Bad Gateway error is sent with message "local microservice unreachable: <error>".

  - **L703:** The response body is deferred for closing to prevent resource leaks.

  - **L705–713:** Response headers are copied into a new map `respHdrs`. Hop-by-hop headers are filtered out. Each header value slice is copied to avoid aliasing issues.

  - **L714–717:** The response metadata (`RPCResponseMeta`) is marshaled to JSON, containing the status code and filtered headers. The marshaled bytes are stored in `hdrBytes`. The error is silently ignored (the marshal should always succeed for this simple struct).

  - **L719–721:** A buffer is retrieved from the pool via `rpcChunkBufPool.Get()`. The buffer pointer is stored and will be returned to the pool via `defer rpcChunkBufPool.Put(bufPtr)`.

  - **L723:** A boolean `isSSE` is determined by checking if the response's `Content-Type` header contains "text/event-stream" (case-insensitive). This detects Server-Sent Events streams.

  - **L724–756:** Branching logic for non-SSE responses:
    - **L725–730:** `io.ReadFull` is called to read the response body into the buffer. If `rerr == io.EOF`, the response body is empty. A single frame is written with `FrameRPCRespHeader` type, `FlagFIN` flag, and the header bytes. The function returns.
    - **L731–737:** If `rerr == io.ErrUnexpectedEOF`, the entire HTTP response fits in one chunk (comment notes this covers 99%+ of JSON/order RPCs). Two frames are batched: `FrameRPCRespHeader` (no flag) and `FrameRPCRespChunk` (with `FlagFIN`), coalescing the header and final chunk into one TCP packet for efficiency.
    - **L738–745:** If `rerr == nil`, the body was fully read into the buffer. A batch of `FrameRPCRespHeader` and `FrameRPCRespChunk` (no `FlagFIN`) is written. If the write fails, the function returns.
    - **L746–755:** Default case (other error): if `n > 0`, a batch with header and chunk (with `FlagFIN`) is sent. Otherwise, only the header with `FlagFIN` is sent. The function returns.

  - **L757–761:** For SSE responses (`isSSE == true`): only the header frame is written without `FlagFIN`, allowing subsequent chunk streaming. If write fails, return.

  - **L763–781:** Streaming loop for response body (applies to both SSE and multi-chunk non-SSE responses). Reads from `resp.Body` into the buffer. For each successful read with data: sets `FlagFIN` if `rerr == io.EOF`, writes the chunk frame, and returns if EOF. If an error occurs (including EOF with no data), a final `FrameRPCRespChunk` with `FlagFIN` and nil payload is sent.

  - **L784–794:** Helper method `sendRPCError` constructs and sends an error response. It marshals an `RPCResponseMeta` with the error code and a `Content-Type: application/json` header, plus a JSON body with `error: true` and the message. Two frames are batched: header frame and chunk frame with `FlagFIN`.

  - **L796:** Method `proxyWebSocketClient` is defined on `*MuxSession`, taking an `http.ResponseWriter`, `*http.Request`, and `targetService string`. This handles WebSocket proxying for a client request.

  - **L797–805:** WebSocket subprotocols are extracted from the request. A header map `hdrs` is built by forwarding specific keys: "Authorization", "Cookie", "User-Agent", "X-Broker-ID", "X-Account-Login". Each header's values are copied to avoid aliasing.

  - **L807–820:** A stream ID is allocated via `s.allocStreamID()`. The message channel capacity `wsMsgCap` is set to 2048 normally or 128 if running on mobile (`isMobileMuxRuntime`). A `wsTunnelStream` is created with the stream ID, an ack channel (buffered size 1), a message channel (buffered size `wsMsgCap`), and a done channel. The stream is registered in `s.wsStreams` under a mutex lock.

  - **L822–831:** A `cleanup` function is defined to handle stream teardown: locks the mutex, checks if the stream exists, deletes it from the map, calls `wsStream.closeLocal()`, and sends a `FrameWSClose` frame if the stream existed.

  - **L832:** The cleanup function is deferred, ensuring it runs when the function exits.

  - **L834–843:** A `WSOpenMeta` is marshaled to JSON containing the target service, request URI, headers, and subprotocols. This is sent as a `FrameWSOpen` frame to the tunnel. If the write fails, an HTTP 502 error is returned to the client.

  - **L845–856:** The function waits for an acknowledgment (`WSOpenAckMeta`) via a select statement on four channels: the stream's `ackCh`, the request context's `Done` channel, the session's `doneCh`, and a 15-second timeout. Appropriate HTTP errors are returned for each failure case (context done returns silently, session closed returns 502, timeout returns 504 Gateway Timeout).

  - **L858–865:** If the acknowledgment is not accepted, the status code is extracted from the ack (defaulting to 502 if less than 400), and an HTTP error is returned to the client.

  - **L867–870:** WebSocket buffer size is set to 64KB normally or 8KB for mobile runtime. This conserves memory on mobile devices.

  - **L871–878:** A `websocket.Upgrader` is configured with the buffer sizes, a permissive `CheckOrigin` function (always returns true), and the subprotocol from the acknowledgment if non-empty.

  - **L879–886:** The HTTP connection is upgraded to a WebSocket via `upgrader.Upgrade`. If upgrade fails, the function returns (error already handled by the upgrader). The local connection is deferred for closing. Finally, `bridgeWebSocketPump` is called to pump messages between the WebSocket and the tunnel stream.

  - **L888:** Method `handleInboundWSOpen` is defined on `*MuxSession`, taking a `sid uint32` and `payload []byte`. This handles incoming WebSocket open requests from the tunnel, proxying them to backend WebSocket servers.

  - **L889–892:** A helper `sendReject` closure is defined. It marshals a `WSOpenAckMeta` with `Accepted: false`, the given status code, and error message, then sends it as a `FrameWSOpenAck` frame with `FlagFIN`.

  - **L893–896:** Guard clause: if `s.resolver` is nil, a rejection with 502 status is sent.

  - **L897–901:** The payload is unmarshaled into a `WSOpenMeta`. If unmarshaling fails, a 400 rejection is sent.

  - **L903–907:** The resolver is called with the target service and path. If resolution fails, a 502 rejection is sent.

  - **L909–918:** The full URL is constructed by parsing the trimmed base URL plus the path. The scheme is changed to `wss` if HTTPS, or `ws` otherwise. This converts the HTTP URL to a WebSocket URL.

  - **L920–928:** Headers from the metadata are copied into a `dialHdr` for the WebSocket dial. If a trusted origin is provided, it overrides the Origin header.

  - **L930–938:** A `wsTunnelStream` is created with fixed message channel capacity of 2048, and registered in `s.wsStreams` under a mutex lock.

  - **L940–958:** A WebSocket dialer is configured with a 10-second handshake timeout and 64KB read/write buffers. The WebSocket connection is dialed to the backend URL with the constructed headers. If dialing fails, the stream is removed from the map, `closeLocal()` is called, the status code is extracted from the response (or defaults to 502), and a rejection is sent.

  - **L959–969:** A deferred function handles cleanup: closes the backend connection, removes the stream from the map, calls `closeLocal()`, and sends a `FrameWSClose` frame if the stream existed.

  - **L971–978:** An acknowledgment is marshaled with `Accepted: true`, status 101 (Switching Protocols), and the negotiated subprotocol. This is sent as a `FrameWSOpenAck` frame.

  - **L980:** Finally, `bridgeWebSocketPump` is called with the backend connection and the tunnel stream.

  - **L983:** Method `bridgeWebSocketPump` is defined on `*MuxSession`, taking a `*websocket.Conn` and `*wsTunnelStream`. This is the core bidirectional message pump between WebSocket connections and the binary tunnel.

  - **L984–992:** TCP optimizations are applied if the underlying connection is a TCP connection: `SetNoDelay(true)` disables Nagle's algorithm for lower latency, and buffer sizes are set to 256KB normally or 32KB for mobile runtime.

  - **L994:** A `wsWriteMu` mutex is declared to serialize WebSocket writes from different goroutines.

  - **L996–999:** A ping handler is set on the WebSocket connection. When a ping is received, it's forwarded to the tunnel as a `FrameWSPing` frame with the app data.

  - **L1000–1003:** A pong handler is set similarly, forwarding pongs as `FrameWSPong` frames to the tunnel.

  - **L1005–1006:** A `sync.WaitGroup` is declared and incremented by 1 for the writer goroutine.

  - **L1009–1042:** A goroutine is started as the "Tunnel -> Local/Backend WebSocket Writer". It runs an infinite loop with a select statement:
    - **L1013–1033:** When a message is received from `stream.msgCh`, a switch on `msg.frameType` determines the WebSocket message type. Text messages use `WriteMessage(websocket.TextMessage)`, binary messages use `WriteMessage(websocket.BinaryMessage)`, pings use `WriteControl(websocket.PingMessage)`, and pongs use `WriteControl(websocket.PongMessage)`. Write deadlines are set (15 seconds for data messages, 5 seconds for control messages). If a write error occurs, `closeLocal()` is called, the WebSocket is closed, and the goroutine returns.
    - **L1034–1036:** If `stream.doneCh` is closed, the WebSocket is closed and the goroutine returns.
    - **L1037–1039:** If `s.doneCh` is closed (session termination), the WebSocket is closed and the goroutine returns.

  - **L1044–1074:** The main loop reads messages from the WebSocket connection ("Local/Backend WebSocket Reader -> Tunnel"). If a read error occurs, `closeLocal()` is called and the loop breaks. The message type is mapped to a frame type (`FrameWSMsgText`, `FrameWSMsgBinary`, `FrameWSPing`, `FrameWSPong`, or `FrameWSClose`). If the frame type is 0 (unmapped, default case), the loop continues. The frame is written to the tunnel via `WriteMuxFrame`. If the write fails, `closeLocal()` is called and the loop breaks.

  - **L1076:** The function waits for the writer goroutine to finish via `wg.Wait()`, ensuring clean shutdown.

  - **L1079–1088:** Helper function `isHopByHopHeader` checks if a header key is a hop-by-hop header by converting to lowercase and checking against a list: "connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "te", "trailers", "transfer-encoding", "upgrade", "sec-websocket-key", "sec-websocket-version", "sec-websocket-extensions", "sec-websocket-accept". Returns true if it's a hop-by-hop header, false otherwise.

---

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **RPC Flow:** Constructs HTTP requests dynamically via `http.NewRequest` with method, URL, headers, and body from `RPCRequestMeta`. No hardcoded backend URLs—URLs are resolved dynamically via `s.resolver()`.
  - **WebSocket Flow:** WebSocket URLs are constructed by converting HTTP/HTTPS base URLs to WS/WSS schemes. Backend WebSocket connections use standard WebSocket protocol.
  - **Mux Frame Types Used:** `FrameRPCRespHeader`, `FrameRPCRespChunk`, `FrameWSOpen`, `FrameWSOpenAck`, `FrameWSClose`, `FrameWSPing`, `FrameWSPong`, `FrameWSMsgText`, `FrameWSMsgBinary`.
  - **Flags Used:** `FlagFIN`, `FlagNone`.
  - **Timeouts:** 
    - WS Open Ack: 15 seconds (L853)
    - WS Dial Handshake: 10 seconds (L941)
    - WS Write Data: 15 seconds deadline (L1018, L1021)
    - WS Write Control (Ping/Pong): 5 seconds deadline (L1024, L1026)
  - **Buffer Sizes:**
    - Mobile RPC chunk buffer: `rpcChunkSize` (defined elsewhere)
    - Mobile WS message channel capacity: 128 (L810)
    - Mobile WS buffer: 8KB (L869)
    - Mobile TCP buffer: 32KB (L988)
    - Normal WS buffer: 64KB (L867)
    - Normal TCP buffer: 256KB (L986)
  - **Response Contracts:** `RPCResponseMeta` contains `StatusCode` and `Headers` map. `WSOpenMeta` contains `TargetService`, `PathWithQuery`, `Headers`, `Subprotocols`. `WSOpenAckMeta` contains `Accepted`, `StatusCode`, `Error`, `Subprotocol`.

---

- **Strengths:**
  - **L652–657:** `sync.Pool` for buffer reuse reduces GC pressure under high concurrency.
  - **L675:** Proper URL construction with trailing slash trimming prevents double-slash issues.
  - **L683:** Filtering of hop-by-hop headers and Host/Origin prevents header injection and protocol confusion.
  - **L733–736:** Frame batching for single-chunk responses coalesces Header+FIN into one TCP packet, reducing network round-trips for the common case.
  - **L799–804:** Explicit whitelist of forwarded headers ("Authorization", "Cookie", etc.) prevents sensitive header leakage.
  - **L809–811:** Mobile-aware message channel sizing (128 vs 2048) conserves memory on resource-constrained devices.
  - **L846–856:** Multi-channel select for WS ack with timeout prevents indefinite blocking.
  - **L984–992:** TCP NoDelay and buffer size tuning optimizes latency for real-time trading data.
  - **L996–1003:** Ping/Pong handlers ensure WebSocket keepalive works correctly through the tunnel.
  - **L1005–1077:** Proper WaitGroup usage ensures the writer goroutine completes before the pump exits.

---

- **Issues, Bugs & Risks:**
  - **L725:** `io.ReadFull(resp.Body, buf)` will fail if the response body is larger than `rpcChunkSize`. The comment at L732 says "99%+ of JSON/order RPCs" fit in one chunk, but there's no handling for responses larger than the buffer size—`io.ReadFull` returns `ErrUnexpectedEOF` only if the data is less than the buffer, not more. Large responses will silently truncate.
  - **L789:** Error response body uses `json.Marshal(map[string]any{"error": true, "message": msg})` but the error from marshal is silently ignored. While unlikely to fail, this could mask serialization bugs.
  - **L874:** `CheckOrigin: func(req *http.Request) bool { return true }` unconditionally allows all origins. While this may be intentional for the bridge architecture, it bypasses WebSocket CSRF protection and should be documented or restricted.
  - **L1061–1063:** The `CloseMessage` case calls `stream.closeLocal()` then `break`, but `break` inside a `switch` only exits the switch, not the outer `for` loop. The loop will continue iterating after a close message, potentially reading from a closed connection. The `if ft == 0 { break }` at L1067–1069 is intended to exit the for loop, but the CloseMessage case sets `ft` via the zero value, so this works—but the control flow is fragile and non-obvious.
  - **L719–721:** The buffer is obtained from the pool but `buf` is used after `*bufPtr` dereference. If the pool returns a nil pointer (shouldn't happen with the New function, but defensively), this would panic.
  - **L959–969:** The deferred cleanup function references `s.wsMu` which could deadlock if the session is being torn down concurrently. The mutex is locked inside a defer which runs during cleanup—this needs careful ordering with other session teardown code.

---

- **Recommended Changes & Improvements:**
  - **L725:** Add explicit handling for responses larger than `rpcChunkSize`—either increase the buffer dynamically or use `io.CopyN` with a larger limit. Consider using `bufio.Reader` for streaming large responses.
  - **L874:** Document the security implications of `CheckOrigin: true` and consider adding configurable origin validation, especially if the bridge is exposed to untrusted networks.
  - **L1061–1063:** Restructure the CloseMessage handling to use a labeled break or explicit boolean flag for clearer control flow, reducing the fragility of the current implementation.
  - **L719:** Add a nil check after `rpcChunkBufPool.Get()` with a fallback allocation, though this is defensive against pool misuse.
  - **General:** Add metrics/instrumentation for RPC and WebSocket proxy operations (request counts, latency histograms, error rates) to aid production monitoring and debugging.


---
<!-- chunk:m04-c021 in=10224 out=4635 verified=true -->

## `native/rtx5-mobile-bridge/pkg/rtx5-tcp-protocol/ota.go` (Lines 1–647 of 647)

- **Purpose:** This file implements the complete Over-The-Air (OTA) update system for the RTX5 ecosystem. It defines the manifest data structures, channel normalization, Ed25519-based signing and verification for UI bundles, Windows executables, and Linux binaries, SHA-256 file integrity checks, deterministic tree hashing for `fs.FS` directories, atomic file writing, channel promotion logic, and an HTTP handler that serves OTA manifests and artifact files with upstream pull-and-cache capability from a Super Admin VPS via Binary TCP.

- **Why We Use It:** The OTA system is the foundational mechanism for delivering signed application updates to RTX5 desktop clients and Linux broker deployments. It ensures cryptographic provenance of every update through Ed25519 signatures, prevents tampering via SHA-256 digest verification, supports multiple release channels (alpha, beta, production), and provides a local-cache-first architecture with upstream fallback for offline-resilient delivery. This is consumed by the Binary TCP bridge layer which proxies OTA requests between mobile clients and the Super Admin (:9100) hub.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–L19:** Package declaration `package rtx5tcp` and import block. Imports `crypto/ed25519` for asymmetric signing, `crypto/sha256` for integrity digests, `encoding/hex` and `encoding/json` for serialization, `errors` and `fmt` for error construction, `io` and `io/fs` for streaming and filesystem abstraction, `net/http` for the HTTP handler, `os` and `path/filepath` for file I/O, `sort` for deterministic ordering, `strings` for text manipulation, `sync` for mutex-protected caching, and `time` for cache TTL enforcement.

  - **L21:** `OTASchemaV1 = "RTX5-TCP-OTA-V1"` — The canonical schema identifier for version 1 OTA manifests. This constant is used in `VerifyOTAManifest` to reject manifests with unknown schemas, ensuring forward/backward compatibility guards.

  - **L23–L27:** OTA channel constants `OTAChannelAlpha`, `OTAChannelBeta`, `OTAChannelProduction`. These define the three supported release channels used throughout the manifest system for organizing and routing updates.

  - **L29–L39:** `NormalizeOTAChannel` function normalizes channel strings. It lowercases and trims the input, maps "alpha" to itself, maps "beta", "prerelease", "pre-release" to `OTAChannelBeta`, and defaults everything else to `OTAChannelProduction`. This handles alias resolution for human-entered channel identifiers.

  - **L41–L51:** `ManifestFilenameForChannel` maps a normalized channel to the corresponding JSON filename on disk: `"manifest-alpha.json"`, `"manifest-beta.json"`, or `"manifest.json"` (for production). This is used by both promotion logic and the HTTP handler to locate manifests.

  - **L53–L70:** `OTAAppArtifact` struct defines a single application's OTA artifact metadata. Fields include `AppKey`, `AppName`, `Version`, `UITreeSHA256` (deterministic tree hash of UI bundle directory), `UIZipFile` (the zip filename), `UISHA256` (the zip's SHA-256), `UISize`, `UISigHex` (Ed25519 signature of the UI bundle as hex), `ExeFile`, `ExeSHA256`, `ExeSize`, `ExeSigHex`, and `GuardDLLSHA256` (for Windows DLL integrity). All fields have JSON tags for serialization.

  - **L72–L80:** `OTAManifest` struct is the top-level signed manifest. Contains `Schema`, optional `Channel`, `ReleaseID`, `PublishedAt` (Unix timestamp), `Apps` map keyed by app key to `*OTAAppArtifact`, and `Signature` (the Ed25519 signature of the canonical manifest message as hex).

  - **L82–L91:** `canonicalUIMessage()` method constructs the canonical byte message for UI bundle signing. Format: `"RTX5-OTA-UI-V1|<lowercase appKey>|<version>|<lowercase uiSha256>|<lowercase uiTreeSHA256>|<uiSize>"`. The lowercase normalization ensures signing is case-insensitive on hashes while remaining deterministic.

  - **L93–L102:** `canonicalExeMessage()` method constructs the canonical byte message for Windows executable signing. Format: `"RTX5-OTA-EXE-V1|<lowercase appKey>|<version>|<lowercase exeSha256>|<exeSize>|<lowercase guardDLLSHA256>"`. Includes the Guard DLL hash as an additional integrity anchor.

  - **L104–L140:** `canonicalManifestMessage()` method builds the full manifest canonical message. Returns error on nil manifest. Collects all app keys, sorts them alphabetically for deterministic ordering, then builds a string with format: `"RTX5-OTA-MANIFEST-V1|<schema>|<releaseID>|<publishedAt>|app=<key>:<version>:<uiTreeSHA>:<uiSHA>:<uiZipFile>:<uiSize>:<exeSHA>:<exeSize>:<guardDLLSHA>..."`. Each app contributes one pipe-delimited segment. Nil app entries are skipped (L123–L125).

  - **L142–L159:** `SignOTAAppArtifact` signs an artifact's UI and EXE digests using a hex-encoded Ed25519 private key. Validates key length equals `ed25519.PrivateKeySize` (64 bytes). Only signs UI if `UISha256` is non-empty, only signs EXE if `ExeSHA256` is non-empty. Sets `UISigHex` and `ExeSigHex` on the artifact struct.

  - **L161–L190:** `SignOTAManifest` signs all artifacts within the manifest and then signs the manifest itself. Defaults schema to `OTASchemaV1` if empty (L166–L168). Sets `AppKey` from the map key if not already set (L173–L175). Delegates per-artifact signing to `SignOTAAppArtifact`. Then signs the top-level canonical manifest message and stores the result in `m.Signature`. Note: the private key is decoded twice (L147 and L180) — once for per-artifact signing and once for the manifest-level signature.

  - **L192–L236:** `VerifyOTAManifest` cryptographically verifies the entire manifest chain. Checks schema is `OTASchemaV1` (L197), decodes the public key with length validation (L200–L203), decodes the manifest signature with `ed25519.SignatureSize` length check (L206–L209), builds the canonical message, and calls `ed25519.Verify` (L214). Then iterates all apps verifying individual UI signatures (L222–L226) and EXE signatures (L228–L233). Returns descriptive errors for each failure case.

  - **L238–L249:** `VerifyOTAFileBytes` verifies downloaded file bytes against expected SHA-256 and size. Checks size first if `expectedSize > 0` (L240), then computes SHA-256 and compares case-insensitively using `strings.EqualFold` (L245). This provides defense-in-depth against both truncation and corruption.

  - **L251–L264:** `ComputeFileSHA256` streams a file from disk and returns `(sha256Hex, sizeBytes, error)`. Opens file, copies content into `sha256.New()` hasher using `io.Copy` for efficient streaming, returns hex-encoded digest and byte count.

  - **L266–L318:** `ComputeFSTreeSHA256` computes a deterministic cryptographic tree digest across all regular files in an `fs.FS`. Walks the filesystem with `fs.WalkDir`, skips directories (L282–L284), normalizes paths by trimming `./` prefix (L285), filters out files starting with `.ota-` (L286–L288), opens each file, computes SHA-256, and stores `(relPath, hash, size)` tuples. Sorts entries alphabetically by relative path (L309–L311), then hashes a deterministic concatenation of `"RTX5-UI-TREE-V1\n"` followed by each entry formatted as `"<relPath>\x00<filesize>\x00<hash>\n"` (L313–L316). Returns the final tree root hash.

  - **L320–L336:** `IsSafeOTAFilename` validates filenames for path traversal attacks. Rejects empty names, names containing `/` or `\`, names containing `..`, and only allows specific whitelisted names (`manifest.json`, `manifest-alpha.json`, `manifest-beta.json`, `manifest-production.json`, `alpha.yml`, `beta.yml`, `latest.yml`) or specific extensions (`.zip`, `.exe`, `.deb`, `.tar.gz`, `.sql`).

  - **L338–L348:** `writeFileAtomic` performs atomic file writes by creating parent directories (`os.MkdirAll`), writing to a `.tmp` suffix path, then renaming to the final destination. Removes stale `.tmp` file first (L343) to handle leftover state from prior failed writes.

  - **L350–L425:** `PromoteOTAChannel` promotes a manifest from one channel to another (e.g., beta→production). Normalizes both channels, builds candidate source paths with fallback (L357–L362), reads and parses JSON (L364–L379), optionally verifies the source manifest's Ed25519 signature (L380–L384), sets the new channel, conditionally inherits missing backend artifacts from production manifest when promoting to production (L389–L400 — specifically `superadmin-linux`, `broker-linux`, `web-terminal-linux`), updates `PublishedAt` to current time, re-signs with the private key, optionally re-verifies with the public key, marshals to indented JSON, and writes atomically to both the primary channel filename and `manifest-production.json` when promoting to production.

  - **L427–L429:** `OTAUpstreamPuller` type alias defines a function signature `func(otaPath string) ([]byte, int, error)` for pulling OTA content from a remote Super Admin over Binary TCP. Used as the upstream fallback mechanism.

  - **L431–L644:** `NewOTAHTTPHandler` creates an HTTP handler serving OTA endpoints. This is the largest and most complex function:
    - **L435–L436:** Creates a `sync.Mutex` for cache protection and a `map[string]time.Time` for upstream rate limiting.
    - **L438–L474:** `loadVerifiedLocalManifestForChannel` closure loads a manifest from disk for a given channel, with fallback to `manifest.json` and `manifest-production.json`. Optionally verifies Ed25519 signature if `masterPubHex` is provided.
    - **L476–L502:** `refreshManifestIfNeeded` closure implements a cache-with-TTL pattern. Uses 8-second cooldown per channel (L481). If upstream pull is configured and cooldown expired, pulls `/ota/manifest?channel=<ch>`, validates response, and compares `ReleaseID`/`PublishedAt`/`Channel` against local cache to determine if the local file needs updating. Writes atomically if changed.
    - **L504–L522:** `findArtifactInManifests` closure searches multiple manifests for a filename matching either `UIZipFile` or `ExeFile`, returning the expected SHA-256 and size.
    - **L524–L644:** The `http.HandlerFunc` closure:
      - **L525–L528:** Only allows GET and HEAD methods, returns 405 otherwise.
      - **L529–L551:** Handles `/ota/manifest*` paths. Extracts channel from query parameter or path suffix. Calls `refreshManifestIfNeeded`, returns JSON with `no-store` cache header.
      - **L554–L641:** Handles `/ota/files/<filename>` paths. Validates filename with `IsSafeOTAFilename`. If the filename is a manifest file, delegates to `refreshManifestIfNeeded`. Otherwise, loads production/alpha/beta manifests, searches for the artifact, falls back to upstream pull if not found locally, verifies SHA-256 and size, writes to local cache if pulled from upstream, and serves the file. Sets `X-RTX5-OTA-SHA256` response header (L638).
      - **L643:** Returns 404 for unmatched paths.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **HTTP GET/HEAD `/ota/manifest`** — OTA manifest retrieval. Query param `?channel=<alpha|beta|production>`. Returns `Content-Type: application/json`, `Cache-Control: no-store`. Response body is the JSON-serialized `OTAManifest`. Status 200 on success, 404 if unavailable.
  - **HTTP GET/HEAD `/ota/manifest.json`** — Same as above, defaulting to production channel.
  - **HTTP GET/HEAD `/ota/manifest-alpha.json`** — Alpha channel manifest.
  - **HTTP GET/HEAD `/ota/manifest-beta.json`** — Beta channel manifest.
  - **HTTP GET/HEAD `/ota/manifest-production.json`** — Production channel manifest.
  - **HTTP GET/HEAD `/ota/files/<filename>`** — Artifact file download. Returns `Cache-Control: no-store`, `X-RTX5-OTA-SHA256` header. Status 400 for invalid filenames, 404 for missing artifacts.
  - **Upstream pull path:** `/ota/manifest?channel=<ch>` — Used by `OTAUpstreamPuller` to fetch from Super Admin.
  - **Upstream file pull path:** `/ota/files/<name>` — Used by `OTAUpstreamPuller` to fetch artifact files from Super Admin.
  - **Ed25519 signature formats:** All signatures are hex-encoded strings. Canonical message formats: `"RTX5-OTA-UI-V1|..."`, `"RTX5-OTA-EXE-V1|..."`, `"RTX5-OTA-MANIFEST-V1|..."`.
  - **Tree hash format:** `"RTX5-UI-TREE-V1\n"` prefix followed by `"<relPath>\x00<filesize>\x00<hash>\n"` entries.
  - **Timeout/retry:** 8-second upstream pull cooldown per channel (L481). No explicit retry logic on pull failure.

- **Strengths:**
  - **L82–L140:** Deterministic canonical message construction with sorted keys and lowercase normalization ensures reproducible signatures regardless of JSON field ordering.
  - **L192–L236:** Layered verification: schema check → manifest-level signature → per-artifact signatures. This defense-in-depth approach catches tampering at multiple levels.
  - **L238–L249:** Dual verification of both size and SHA-256 provides resilience against truncation attacks.
  - **L266–L318:** Tree hashing with `fs.FS` abstraction works identically across `embed.FS`, `os.DirFS`, and real filesystems, enabling portable deployment.
  - **L320–L336:** `IsSafeOTAFilename` prevents path traversal attacks with both allowlist and suffix checks.
  - **L338–L348:** Atomic write pattern with `.tmp` removal handles crash recovery gracefully.
  - **L476–L502:** TTL-based upstream refresh with per-channel caching reduces redundant network calls while keeping manifests reasonably fresh.
  - **L389–L400:** Backend artifact inheritance during production promotion prevents accidental deletion of critical Linux binaries.

- **Issues, Bugs & Risks:**
  - **L169–L178:** Map iteration order is non-deterministic in Go. While the canonical message sorts keys at L112, the `SignOTAManifest` function at L169 iterates `m.Apps` without sorting, meaning the order of `SignOTAAppArtifact` calls is non-deterministic. This is not a bug for signing correctness (each artifact is signed independently), but the side effect of mutating the manifest map during iteration could be confusing.
  - **L180–L183:** The master private key is decoded again after `SignOTAAppArtifact` already decoded it at L147. This is redundant work — the same key bytes are decoded twice. A minor inefficiency but not a bug.
  - **L390–L399:** When promoting to production, the code reads `manifest.json` from `otaDir` to inherit backend artifacts, but this file may not exist if the production manifest was never previously written. The `err == nil` check on L390 handles this, but the logic is subtle — it silently inherits from a potentially stale `manifest.json` that might not reflect the current state.
  - **L481:** The 8-second cooldown is hardcoded. This could be problematic under high-frequency polling scenarios or if different deployments need different cache TTLs. Consider making this configurable.
  - **L486:** If `masterPubHex` is empty string, signature verification is skipped entirely (`masterPubHex == ""` short-circuits). This means an attacker could serve an unsigned manifest if the operator forgot to configure `masterPubHex`.
  - **L580–L593:** When an artifact is not found in any local manifest and `upstreamPull` is available, the code refreshes alpha and beta manifests again (L590–L591), potentially doubling upstream calls in a single request. The initial `refreshManifestIfNeeded` at L580 already refreshed production; refreshing alpha and beta unconditionally could be expensive.
  - **L615–L631:** There is a redundant SHA-256 computation at L617: `ComputeFileSHA256(localPath)` is called inside the `cacheMu.Lock()` block even though `localValid` was already checked as `false` at L613 after computing the same hash at L609. This is a double computation of the same file hash within microseconds, which is wasteful for large files.
  - **L624:** `writeFileAtomic` return value is checked, but if it fails, the error is silently discarded. The `localValid` remains `false` and a 404 is returned, but the root cause (disk full, permissions) is lost.
  - **L544:** Error messages are exposed directly to HTTP response bodies (`err.Error()`), which could leak filesystem paths or internal state to potential attackers.

- **Recommended Changes & Improvements:**
  - **L481:** Make the upstream refresh cooldown configurable via a parameter or option struct rather than hardcoding 8 seconds.
  - **L486:** Consider requiring `masterPubHex` to be non-empty for production deployments, or at minimum log a warning when verification is skipped.
  - **L544:** Sanitize error messages in HTTP responses to avoid information disclosure. Use a generic message like "OTA manifest unavailable" without including the internal error string.
  - **L609–L631:** Eliminate the redundant `ComputeFileSHA256` call. Store the result from the first computation at L609 and reuse it inside the lock block rather than recomputing.
  - **L390–L399:** Add a comment or logging when inheriting backend artifacts from `manifest.json` to make the behavior more visible in production diagnostics.
  - **General:** Add unit tests covering edge cases: empty manifests, manifests with nil app entries, channel normalization with mixed-case inputs, and path traversal attempts with Unicode characters.
  - **L322:** The `strings.ContainsAny(trimmed, "/\\")` check is good, but consider also checking for null bytes and other control characters that could cause issues on certain filesystems.
