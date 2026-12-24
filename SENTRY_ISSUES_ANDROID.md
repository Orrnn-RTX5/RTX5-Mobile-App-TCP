# RTX5 Mobile App — Android Sentry Issues Ledger & Complete Diagnostics

> **Purpose of this file:** Single source of truth for ALL **Android** Sentry issues in `yoforex / rtx5-mobile` (see [SENTRY_ISSUES_IOS.md](./SENTRY_ISSUES_IOS.md) for iOS issues).
> **Device-First Structure:** Every affected device name is listed **first above** before its issue sections and headings so both developers and AI models immediately see **which device has which issue**, inspect the **100% untruncated Sentry crash details** in **Section 4**, compare directly against the codebase, fix every open/regressed bug, and update **Section 3**.
> **Completeness Guarantee:** NOTHING from Sentry is cut down, hidden, or removed — every issue includes full metadata, all tag/device/OS/OTA distributions, all stack frames, all threads, registers, missing symbol diagnostics, all tags, all contexts, all breadcrumbs, and all captured historical events.

---

## 1. Affected Android Devices & Status Overview (Device-First Map)

### 1.1 Issues By Device Name (Device First -> Issue Headings)

#### Device 1: Motorola Edge 30 (motorola edge 30) — Android 14 (1 Issue, 1 Event)
- [`RTX5-MOBILE-5`](#issue-rtx5-mobile-5) — `error` — ReferenceError: Property 'draftSummary' doesn't exist (1 event · OTA `1.5.23` · Last Seen `2026-12-05T07:23:17Z`) — **Fixed in Code & Live OTA**

### 1.2 Quick Reference (AI & Automated Sync Metadata)

```yaml
PLATFORM: "Android"
FILE_NAME: "SENTRY_ISSUES_ANDROID.md"
SIBLING_PLATFORM_FILE: "SENTRY_ISSUES_IOS.md"
AFFECTED_DEVICES: ["Motorola Edge 30 (motorola edge 30)"]
SENTRY_ORG: "yoforex"
SENTRY_PROJECT: "rtx5-mobile"
SENTRY_ISSUES_URL: "https://yoforex.sentry.io/issues/?project=4511568777052160&statsPeriod=90d"
LAST_SYNCED_UTC: "2026-12-09T11:51:14.628Z"
SYNC_SOURCE: "Sentry Live Capture Snapshot (100% Untruncated API Payloads)"
REPO_VERSION: "1.7.74"
LIVE_ANDROID_OTA_VERSION: "1.7.74"
LIVE_ANDROID_STORE_BUILD: "v1.1.64 (Build #102, EAS 61dfa349-e98d-42cb-829b-55dd4d1e73d3)"
TOTAL_ANDROID_ISSUES: 1
UNRESOLVED_IN_SENTRY_COUNT: 1
TOTAL_EVENTS_COUNT: 1
OPEN_NEEDS_FIX_COUNT: 0
OPEN_NEEDS_FIX_IDS: []
REGRESSED_COUNT: 0
REGRESSED_IDS: []
FIXED_IN_CODE_COUNT: 1
FIXED_IN_CODE_IDS: ["RTX5-MOBILE-5"]
SYNC_COMMAND_ALL: "npm run sentry:sync"
SYNC_COMMAND_ANDROID: "npm run sentry:sync:android"
```

| Rank | Device Name (Model & OS) | Issue ID | Level / Status | Events / Users | Last Seen (UTC) | OTA / Native Build | Error Summary | AI Fix Status |
| :---: | :--- | :--- | :--- | :---: | :--- | :--- | :--- | :--- |
| #1 | **Motorola Edge 30 (motorola edge 30) · Android 14** | [`RTX5-MOBILE-5`](#issue-rtx5-mobile-5) | `error` / `unresolved` | 1 / 0 | `2026-12-05T07:23:17Z` | OTA: 1.5.23 (1) · Build: Unknown | ReferenceError: Property 'draftSummary' doesn't exist | **Fixed in Code & Live OTA** |

---

## 2. Exact Step-by-Step Procedure for AI Models Fixing Android Sentry Issues

When the user hands you `SENTRY_ISSUES_ANDROID.md` (or asks to *"fix the Android Sentry issues"*):

### Step 1 — Refresh Latest Issues (If `SENTRY_ISSUES_TOKEN` Is Configured)
```powershell
npm run sentry:sync:android
```
> **Token Note:** `.env`'s default `SENTRY_AUTH_TOKEN` has `org:ci` scope (sourcemap uploads only -> HTTP 403 on `/issues/`). Set a read-only Sentry token (`org:read`, `project:read`, `event:read`) as `SENTRY_ISSUES_TOKEN` in gitignored `.env` so `npm run sentry:sync` pulls live issues automatically. **Never print or commit tokens.**

### Step 2 — Triage Priority From Section 1 & Section 3
1. Fix every issue listed in `REGRESSED_IDS` FIRST (a previously fixed bug reappeared on a newer `ota_version`).
2. Fix every issue listed in `OPEN_NEEDS_FIX_IDS` NEXT, prioritized by `Events / Users` and `fatal` > `error`.
3. For issues in `FIXED_IN_CODE_IDS`, check whether the Sentry event occurred on an **older native binary** (e.g., `com.rtx5.trading@1.1.70+43`) or an **older OTA version** than the recorded fix; verify no new gap exists in current code before marking it verified.

### Step 3 — Diagnose Directly From Section 4 Against Codebase
1. Read the full **Exceptions & Stack Traces**, **Threads**, **Contexts** (`ota_updates`, `device`, `os`, `app`, `rtx5_device`), and **Complete Breadcrumbs Timeline** in Section 4 — pay close attention to exact app lifecycle transitions (`inactive` -> `background` -> `foreground`), in-flight HTTP/WS URLs, and `ota_version`.
2. Trace the exact call path in the repository (`app/`, `src/`, `withRtx5BinaryTcpBridge.js`, `native/rtx5-mobile-bridge/`).
3. Keep every JS fix **100% OTA-compatible** (do NOT add new native dependencies to `package.json` or `app.json` unless the user explicitly asks for a new EAS native store build — see `OTA_UPDATES.md` Section 2).

### Step 4 — Write Regression Tests & Verify
```powershell
npx tsc --noEmit
node ./scripts/run-tsx-cli.js --test src/utils/sentryIssueFixes.test.ts src/utils/apiLatency.test.ts src/utils/otaSessionPersistence.test.ts tests/chart-webview/ios-freeze-and-background-recovery.test.ts
```

### Step 5 — Record Every Fix Back Into Section 3 (`SENTRY_FIX_LEDGER`)
1. Update the issue row inside the `SENTRY_FIX_LEDGER` table in **Section 3** with its new `Fix Status`, `Fixed In OTA / Build`, `Files Modified`, and `Root Cause & Verification Summary`.
2. Future runs of `npm run sentry:sync` **automatically preserve** Section 3 and **automatically flag a REGRESSION** if a newer `ota_version` ever triggers the same issue again.

---

## 3. Fix & Resolution Ledger (Auto-Preserved Across Syncs)

> Do not remove the HTML comment markers below — `scripts/sync-sentry-issues.js` preserves every row inside this block across future syncs and uses the `Fixed In OTA / Build` column to automatically detect regressions.

<!-- SENTRY_FIX_LEDGER_START -->
| Short ID | Fix Status | Fixed In OTA / Build | Files Modified | Root Cause & Verification Summary |
| :--- | :--- | :--- | :--- | :--- |
| `RTX5-MOBILE-5` | Fixed in Code & Live OTA | OTA v1.6.21+ (Live v1.7.73) | src/features/auth/LoginAccountScreen.tsx, src/services/sentry.ts, src/utils/sentryIssueFixes.test.ts | Dev-only Metro Fast Refresh ReferenceError (draftSummary in TradeAccountChoiceSheet on motorola edge 30, Android 14, OTA v1.5.23). Removed all draftSummary references from LoginAccountScreen.tsx, forced resolveSentryEnvironment()="development" in __DEV__, and disabled Sentry reporting in __DEV__ by default. Zero recurrences since v1.5.23. |
| `7905666263` | Fixed in Live OTA v1.11.16 (+ Native Build #103, + OTA v1.11.17+ HWUI Hardening); Recurred on OTA v1.20.0 / Build #102, Fixed in Code (Next OTA Carried-Forward + Native Build #103+ V3 Deferred Destroy) | OTA v1.11.16 (Live) + Native Android Build #103 + OTA v1.11.17+; Next OTA + Native Android Build #103+ (regression fix) | src/features/chart/ChartScreen.native.tsx, src/features/chart/preview/LiveChartPreview.native.tsx, src/features/company/CompanyScreen.tsx, src/ui/components/TradeSoundHost.tsx, src/features/chart/rendering/ChartWebViewHtml.ts, src/features/chart/components/AuxiliaryChartPane.tsx, src/features/settings/ChartPropertiesScreen.tsx, withRtx5BinaryTcpBridge.js, scripts/patch-webview-android-stability.js, src/utils/sentryIssueFixes.test.ts | Fatal RenderThread SIGSEGV in `libGLESv2_mtk` `glDeleteTextures` (`libwebviewchromium_plat_support` / `libhwui`) on Android 15 (OTA v1.11.15, Build #102). Root cause: forcing and toggling `androidLayerType={foreground ? 'hardware' : 'none'}` allocated an extra offscreen GPU FBO texture on Android WebViews and raced HWUI RenderThread / Chromium DrawGL functor teardown. Universal fix: set `androidLayerType="none"` unconditionally on all Android WebViews (direct HWUI DrawGL GPU acceleration with zero extra FBO churn and lower GPU RAM) and guard `MainActivity.setWebViewsPaused` with `if (!root.isAttachedToWindow) return`. Additionally hardened in OTA v1.11.17+ and Native Android Build #103+ with native `RNCWebView` deferred destroy + `setAndroidLayerType` dedup (`scripts/patch-webview-android-stability.js`), the `MainActivity` v2 marker-upgrade fix ensuring the `isAttachedToWindow` guard actually ships, and the local sync fix. Recurred on OTA `v1.20.0` running on Play Store Build `#102` (which predates Build `#103`'s native WebView patches). Complete regression fix — OTA (Next OTA, reaches Build `#102`): `TradeSoundHost.tsx` retains mounted Android WebView (no 60s/5s idle/`memoryWarning`/background/mute unmount, same-instance `reload()`, 120ms 2-phase stagger on `onRenderProcessGone`); `ChartScreen.native.tsx` renders Android WebView at unconditional `opacity: 1`, removes foreground 1x1 collapse on `memoryWarning` and Android `clearCache(true)`, and staggers Android `chartWebViewGeneration` remounts by 120ms; `ChartWebViewHtml.ts` & `LiveChartPreview.native.tsx` dedupe `chart.resize(w, h)` by `(w, h, dpr)`; `AuxiliaryChartPane.tsx` & `ChartPropertiesScreen.tsx` keep Android preview WebViews mounted across blur/overlay flips paused via `runtimeActive`. Native Build `#103+`: upgraded `scripts/patch-webview-android-stability.js` to `RTX5-WEBVIEW-ANDROID-STABILITY-V3` (`Choreographer` 2-frame + 64ms main-looper deferred `super.destroy()`, `onDetachedFromWindow`/`onAttachedToWindow` pause/resume, `destroy()` deferral routing, and `LAYER_TYPE_NONE` clamp in `RNCWebViewManagerImpl.kt`). |
| `7905800245` | Hardened in Live OTA v1.11.16 | OTA v1.11.16 (Live) | src/services/sentry.ts, src/ui/components/AndroidKeyboardInsetHost.tsx, src/utils/sentryIssueFixes.test.ts | Unhandled Android Fabric/JNI `UnexpectedNativeTypeException: TypeError: expected dynamic type 'string', but had type 'null'` in `ReadableNativeMap.importKeys` (Android 15, OTA v1.11.15, Build #102). Universal hardening: (1) added `sanitizeSentryContext()` in `src/services/sentry.ts` to strip all `null`/`undefined`/`NaN` entries before `Sentry.setContext` crosses Android `ReadableNativeMap` JNI; (2) short-circuited `AndroidKeyboardInsetHost` `lift` worklet when keyboard height <= 0 and deduplicated finite `bottomInsetShared` writes so Android 15 edge-to-edge startup inset updates do not trigger concurrent Reanimated root `ShadowNode` commits (`ReanimatedCommitHook` / `ShadowTreeCloner`) against React Fabric mounts. |
| `7905924084` | Fixed in Native Android Build #103+ (+ OTA TradeSoundHost Fix) | Native Android Build #103+ + OTA (TradeSoundHost) | MainActivity (v2), MainApplication (v6), ExtraWindowEventListener, RNCWebView, RNCWebViewWrapper, src/ui/components/TradeSoundHost.tsx | Fatal `NullPointerException` in `android.view.ScrollCaptureSearchResults.getTopResult` (`Rect.height()` on null) on Android 12 (`API 31`/`32`). Fixed in Native Android Build #103+ (`MainActivity` v2 + `MainApplication` v6 `ActivityLifecycleCallbacks` + `ExtraWindowEventListener` for Modal dialogs + `RNCWebView`/`RNCWebViewWrapper` `SCROLL_CAPTURE_HINT_EXCLUDE \| SCROLL_CAPTURE_HINT_EXCLUDE_DESCENDANTS`) plus OTA (`TradeSoundHost` non-negative `top: 0, left: 0`). |
| `7906011804` | Hardened in OTA v1.11.17+ (+ Native Build #103+) | OTA v1.11.17+ + Native Android Build #103+ | src/features/chart/components/ChartTapRadialMenu.tsx, src/features/chart/rendering/ChartWebViewHtml.ts, src/features/chart/preview/LiveChartPreview.native.tsx, src/ui/components/TradeSoundHost.tsx, scripts/patch-webview-android-stability.js, MainActivity (v2) | Fatal Android 15 `SIGABRT` (`__android_log_assert` -> `art::Runtime::Abort`) in `libhwui` RenderThread on OTA v1.11.16 / Build #102. Hardened in OTA v1.11.17+ (`ChartTapRadialMenu` removed `renderToHardwareTextureAndroid={visible}` FBO toggle & hidden elevation, `ChartWebViewHtml` gated hidden-tab rAF loops on `!chartRuntimeActive`, `LiveChartPreview` collapses hidden Android canvas to 1x1 on background, `TradeSoundHost` pre-unmount `stopLoading`) plus Native Build #103+ (`scripts/patch-webview-android-stability.js` deferred WebView destroy & `setAndroidLayerType` dedup, `MainActivity` v2 marker-upgrade fix ensuring `isAttachedToWindow` guard ships). |
| `7906493559` | Fixed in Code (OTA Saved-Accounts Structural No-Op & Environment Merge Guard) | Next OTA | src/state/savedAccounts.ts, src/features/settings/AccountsScreen.tsx, tests/crash-guards/sentryFatalCrashGuards.test.ts | React `Maximum update depth exceeded` infinite update loop in `AccountsScreen`. Root cause: `AccountsScreen` compared `(existing.rawGroup ?? '') === undefined` and weaker session environment provenance against higher-authority saved metadata, repeatedly calling `useSavedAccounts.getState().upsertAccount()` which allocated a new `accounts` array reference on every call and re-triggered the effect. Fixes: (1) added a structural no-op guard in `useSavedAccounts.upsertAccount` returning the exact existing `state` reference (zero Zustand listener notifications) when all merged fields match and no newer `lastUsedAt` LRU promotion is requested; (2) normalized `nextRawGroup` to a non-undefined string and computed `effectiveEnvironment` via `mergeAccountEnvironment(previousSavedEnvironment, ...)` in `AccountsScreen.tsx` before the equality check. |
| `7907569039` | Fixed in Code (OTA Android Background ANR Deferral + Native Build #103+ Sync RAM Capability) | Next OTA + Native Android Build #103+ | app/_layout.tsx, src/state/providers/AppProviders.tsx, src/utils/otaCrashRecovery.ts, src/features/chart/ChartScreen.native.tsx, withRtx5BinaryTcpBridge.js, src/utils/devicePerformanceTier.ts, tests/crash-guards/sentryFatalCrashGuards.test.ts | Android 14 Go `Background ANR` caused by synchronous pause/background bursts (AsyncStorage writes, query cache trims, WebView `injectJavaScript`/`clearCache`) contending with `MainActivity.onPause`/`onStop` on low-RAM Android Go hardware that previously lacked Frame-0 sync RAM classification. Fixes: (1) deferred Android `'background'` `flushTerminalJournalStorage()` (`300ms` in `app/_layout.tsx`), `trimInactiveQueryCaches('background')` (`350ms` in `AppProviders.tsx`, cancelled on `'active'`/`'memoryWarning'`), and `clearBootRecord()` (`250ms` in `otaCrashRecovery.ts`); (2) skipped WebView `injectJavaScript` and synchronous `clearCache` on Android `'background'` in `ChartScreen.native.tsx`; (3) enabled post-Sentry RAM probe follow-up for both `'ios'` and `'android'` in `app/_layout.tsx`; (4) added Android `Rtx5BridgeCapabilitiesModule` (`physicalMemoryBytes` + `isLowRamDevice`) in `withRtx5BinaryTcpBridge.js` and unified Frame-0 synchronous `NativeModules.Rtx5BridgeCapabilities` reading in `devicePerformanceTier.ts` for both iOS and Android. |
| `7909361566` | Fixed in Code (OTA Fabric removeClippedSubviews={false} Across All Android Lists) | Next OTA | src/features/quotes/QuotesScreen.tsx, src/features/trade/TradeScreen/TradeScreen.tsx, src/features/history/HistoryScreen.tsx, src/features/mail/MailboxScreen.tsx, src/features/news/NewsScreen.tsx, src/features/chart/ObjectsScreen/ObjectsHomeView.tsx, src/ui/components/ActionSheet/ActionSheet.tsx, src/features/settings/BrokersScreen/BrokersScreen.tsx, src/features/settings/SettingsScreen/SettingsScreen.tsx, src/features/chart/components/ChartTradeFeature.tsx, tests/crash-guards/sentryFatalCrashGuards.test.ts | `IllegalStateException: addViewAt: failed to insert view [950] into parent [952] at index 0` / `ReactViewGroup.updateClippingToRect: Invalid clipping state` on Android 15, Build `#102`, OTA `v1.20.0`. Upstream RN 0.88.1 Fabric `ReactViewGroup.updateClippingToRect` clipping state desync when `removeClippedSubviews` is active on Android (8 explicit FlatLists, 2 explicit ScrollViews, plus `BrokersScreen.tsx` which omitted the prop and inherited RN `FlatList.js`'s `Platform.OS === 'android'` default). Set `removeClippedSubviews={false}` explicitly across all 11 Android sites (`windowSize` already bounds virtualization). Note: `com.facebook.react:react-android` is consumed as a prebuilt Maven AAR, so the JS prop fix is the universal fix for `#102` and `#103+`. |
| `7909489898` | Fixed in Code (OTA Low-Tier GC/Polling & memoryWarning Coalescing + Native Build #103+ Trim Throttle & Go GC) | Next OTA + Native Android Build #103+ | src/utils/memoryPressure.ts, src/state/providers/AppProviders.tsx, src/features/chart/ChartScreen.native.tsx, src/api/ws/quotesSocket/flushPipeline.ts, src/query/positions.ts, src/query/account.ts, src/features/trade/TradeScreen/TradeScreen.tsx, src/features/quotes/QuotesScreen.tsx, src/state/priceAlertMetadataStore.ts, withRtx5BinaryTcpBridge.js, native/rtx5-mobile-bridge/desktop-clients/cmd/rtx5-mobile-bridge/main.go, tests/crash-guards/sentryFatalCrashGuards.test.ts | `ApplicationNotResponding: ANR for at least 5000 ms.` in `MessageQueue.nativePollOnce` after `LOW_MEMORY level 80` on Android 10 low-tier device, Build `#102`, OTA `v1.20.0`. On Build `#102`, `TRIM_MEMORY_COMPLETE` (level 80) triggered stock RN Hermes full GC while low-tier foreground GC/polling churn (50ms quote flush, unthrottled fallback polls, duplicate Chart trim / `clearCache`, sync `JSON.stringify` in trim listener) starved the main thread past 5s; on Build `#103+`, unthrottled `onTrimMemory` JS `memoryWarning` fan-out also posed a regression vector. Fixed in OTA (4s `'memoryWarning'` cooldown in `memoryPressure.ts`, staggered bus dispatch in `AppProviders.tsx`, single coalesced Chart trim without Android foreground `clearCache`/1x1 collapse, 120ms low-memory quote flush cadence, 2x conserving fallback polling backoff in positions/account/Trade/Quotes, async deferred trim persistence in `priceAlertMetadataStore.ts`) + Native Build `#103+` (`emitJsMemoryWarning()` rate-limited >=15s for levels 15/80 only in `withRtx5BinaryTcpBridge.js` v8, Go `SetGCPercent(50)` with `SetMemoryLimit(24 MiB)` kept). |
| `7907627414` | Hardened in Code (OTA Reanimated Teardown Cleanup + Fabric Clipping Fix + Native Build #103+ ViewStylesRepository Root Clear) | Next OTA + Native Android Build #103+ | src/ui/components/AndroidKeyboardInsetHost.tsx, src/features/chart/ChartScreen.native.tsx, src/ui/components/TradePositionRow/TradePositionRow.tsx, src/ui/components/ActionSheet/ActionSheet.tsx, scripts/patch-reanimated-android-teardown.js, src/utils/workletsAndroidCrashFix.test.ts, tests/crash-guards/sentryFatalCrashGuards.test.ts | `facebook::react::ShadowNode::~ShadowNode` / `ShadowNodeWrapper::~ShadowNodeWrapper` `SIGSEGV` during `MainActivity` destroy + `LOW_MEMORY level 40` on Android 15, Build `#102`, OTA `v1.20.0`. Last-reference recursive `ShadowNodeWrapper::~ShadowNodeWrapper` -> `ShadowNode::~ShadowNode` cascade firing on a GC/teardown thread during `MainActivity` destruction under `LOW_MEMORY` (also cascaded 1s after `#7909361566`'s aborted Fabric mount batch on the same device), amplified by active Reanimated shared values and Reanimated's `ViewStylesRepository::lastMountedRootBySurface_` pinning the entire last-mounted root tree. Fixed in OTA by cancelling Reanimated shared values on unmount and `AppState === 'background'` across `AndroidKeyboardInsetHost` (Android branch), `ChartScreen.native.tsx`, `TradePositionRow`, and `ActionSheet` (plus eliminating the `#7909361566` Fabric mount abort); hardened in Native Build `#103+` by extending `scripts/patch-reanimated-android-teardown.js` to clear `ViewStylesRepository::lastMountedRootBySurface_` via `clearAllLastMountedRoots()` under `updatesRegistryManager_->lock()` inside `ReanimatedModuleProxy::cleanupSensors()` before proxy and `uiRuntime_` teardown. |
| `7901227642` | Fixed in Code + OTA v1.40.4 Render-Side Gate (Defense-in-Depth) + Native Build #103+ worklets@0.13.3 & Teardown Patch | OTA v1.40.4 + Native Android Build #103+ | src/utils/workletsTeardownSafety.ts, src/ui/components/AndroidKeyboardInsetHost.tsx, src/features/settings/shakeToReport/ShakeToReportBugHost.tsx, withRtx5BinaryTcpBridge.js, scripts/patch-reanimated-android-teardown.js, tests/crash-guards/sentryFatalCrashGuards.test.ts | Fatal Android SIGSEGV in `facebook::jsi::Value::~Value` <- `worklets::RetainingSerializableStore::~RetainingSerializableStore` <- `libfbjni.so` `+0x01fc20` (15 events / 15 users on Build `#102` + OTA `1.20.0`, 347ms after `LOW_MEMORY level 60`). Build `#102` bundles `worklets@0.13.0` without `RTX5-MOBILE-B`, leaving `KeyboardWorkletWrapper` (root `useAnimatedKeyboard`) and `SensorSetter` (`useAnimatedSensor` fallback) finalizer-only on ART GC. OTA fix adds `isAndroidWorkletsTeardownSafe()` (checking `Rtx5BridgeCapabilities.workletsTeardownSafe` / build `>= 103`), routing legacy Android builds to zero-Reanimated `AndroidKeyboardInsetHostLegacyAndroid` (`Keyboard.addListener`) and blocking the `ReanimatedShakeMotionSensor` fallback. Native Build `#103+` exports `workletsTeardownSafe`, ships `worklets@0.13.3` + `RTX5-MOBILE-B`, and closes `ReanimatedSensorContainer` init-failure `setter.resetNative()`. Exact ELF/sym binary proof: `reanimated::SensorSetter::~SensorSetter` +0x1847ec -> `AnimatedSensorModule::registerSensor::$_0` +0x081d6c -> `RetainingSerializableStore` -> `jsi::Value::~Value`. Build #102 + OTA v1.40.3 still crashed because zombie `SensorSetter` finalizations minted by the embedded #102 bundle survived in-process `reloadAsync()`. OTA v1.40.4 adds the defense-in-depth render-side gate `(Platform.OS !== 'android' or isAndroidWorkletsTeardownSafe())` before `<ReanimatedShakeMotionSensor />` in `ShakeToReportBugHost.tsx`. Native Build #103+ (worklets@0.13.3 + RTX5-MOBILE-B teardown patch + `.sym` upload) eliminates the root cause. |
| `7903028523` | Fixed in Code (OTA v1.40.4 Render-Side Sensor Gate + Native Build #103+ worklets@0.13.3 & Teardown Patch) | OTA v1.40.4 + Native Android Build #103+ (.sym upload) | src/features/settings/shakeToReport/ShakeToReportBugHost.tsx, scripts/patch-reanimated-android-teardown.js, src/utils/workletsTeardownSafety.ts, withRtx5BinaryTcpBridge.js, tests/crash-guards/sentryFatalCrashGuards.test.ts | Same ELF/sym-proven root cause as `7901227642`: `reanimated::SensorSetter::~SensorSetter` +0x1847ec -> `AnimatedSensorModule::registerSensor::$_0` +0x081d6c -> `RetainingSerializableStore` -> `jsi::Value::~Value` — zombie `SensorSetter` finalizations minted by the embedded Build #102 bundle survived in-process `reloadAsync()` into OTA v1.40.3 on Build #102. OTA v1.40.4 adds the defense-in-depth render-side gate `(Platform.OS !== 'android' or isAndroidWorkletsTeardownSafe())` before `<ReanimatedShakeMotionSensor />` in `ShakeToReportBugHost.tsx`, and `scripts/patch-reanimated-android-teardown.js` covers `SensorSetter.resetNative`/`safeSensorSetter`. Native Build #103+ (worklets@0.13.3 + RTX5-MOBILE-B teardown patch + `.sym` upload) eliminates the root cause. |
| `7902292591` | Fixed in Code + OTA v1.40.4 Hardening (15s Watchdog, Android Retries 3->1, Launch-Check Stamp, Re-Gated Prefetch, Foreground De-Bursting) + Native Build #103+ | OTA v1.40.4 + Native Android Build #103+ | src/utils/workletsTeardownSafety.ts, src/ui/components/AndroidKeyboardInsetHost.tsx, src/features/settings/shakeToReport/ShakeToReportBugHost.tsx, src/features/trade/OrderTickExecutionGraph/OrderTickExecutionGraph.tsx, src/features/modify-position/MiniTickChart.tsx, src/features/trade/OrderTypePreviewCard.tsx, src/features/news/components/NewsEditorialArtwork.tsx, withRtx5BinaryTcpBridge.js, scripts/patch-reanimated-android-teardown.js, tests/crash-guards/sentryFatalCrashGuards.test.ts | Fatal Android 15 SIGSEGV titled `GLSLCompileToUniflex` (41 events / 9 users on Build `#102` + OTA `1.20.0`, grouped by `exception message: Segfault`). ARM64 disassembly of shipped `libfbjni.so` proved event `de903cf1` (`+0x01fc1c` `ldr x8, [x8, #0x8]`) is 4 bytes before `#7901227642` (`+0x01fc20` `blr x8`) inside `HybridDataOnLoad` / `HybridData::Destructor::deleteNative` — the same Build `#102` unpatched Reanimated `HybridData` teardown crash, mis-grouped under an earlier `GLSLCompileToUniflex` title. Fixed via the `#7901227642` OTA legacy bypass + Native `#103+` teardown patch, and universally hardened Android shader churn by replacing per-tick SVG `<LinearGradient>` fills with solid `fill` + `fillOpacity` in `OrderTickExecutionGraph`, `MiniTickChart`, `OrderTypePreviewCard`, and `NewsEditorialArtwork`. Recurred as the Android 15 `libicuuc utext_close_75` / `icu_75::RegexPattern::zap` variant grouped under generic `exception message: Segfault` alongside the prior `GLSLCompileToUniflex` / `libfbjni +0x01fc1c` titles — zero app Java regex; finalizer-thread victim of Build #102 native teardown/corruption plus the 0-12s foreground burst. Hardened in OTA v1.40.4 (`otaUpdates.ts` 15s watchdog, Android automatic retries 3->1, launch-check `lastForegroundCheckAtRef` cooldown stamp, re-gated silent prefetch, Android foreground de-bursting) + Native Build #103+. |
| `7905619392` / `7909669362` | Fixed in Code (OTA Fabric removeClippedSubviews={false} Across All Android Lists + BrokersLaunchShell Composite Keys) | Next OTA | src/features/quotes/QuotesScreen.tsx, src/features/trade/TradeScreen/TradeScreen.tsx, src/features/history/HistoryScreen.tsx, src/features/mail/MailboxScreen.tsx, src/features/news/NewsScreen.tsx, src/features/chart/ObjectsScreen/ObjectsHomeView.tsx, src/ui/components/ActionSheet/ActionSheet.tsx, src/features/settings/BrokersScreen/BrokersScreen.tsx, src/features/settings/SettingsScreen/SettingsScreen.tsx, src/features/chart/components/ChartTradeFeature.tsx, src/features/settings/BrokersLaunchShell.tsx, tests/crash-guards/sentryFatalCrashGuards.test.ts | Unhandled Android Fabric `IllegalStateException: addViewAt` via `ReactClippingViewManager.addView` — `#7905619392` (`IndexOutOfBoundsException: index=31 count=1`, 83 events / 39 users) and `#7909669362` (`The specified child already has a parent`, 1 event) on Build `#102` + OTA `1.20.0`. Same root cause as `#7909361566`: RN 0.88.1 Fabric `ReactClippingViewManager` desync with Android `removeClippedSubviews` enabled across 11 sites (including `BrokersScreen` where omitted prop defaulted to `Platform.OS === 'android'`). Fixed by setting `removeClippedSubviews={false}` across all production lists/ScrollViews, hardening `§17` AST guard across `src/`+`app/` for `FlatList` + `Animated.FlatList`, and switching `BrokersLaunchShell` preview rows to composite `brokerId\|serverUrl` keys. |
| `7909050879` / `7909087773` / `7909094734` | Fixed in Code (OTA Android Background Render/Trim De-Bursting + Native Build #103+ largeHeap & Cached WebView Pause) | Next OTA + Native Android Build #103+ | src/hooks/useAppForeground.ts, src/state/providers/AppProviders.tsx, src/ui/components/DeferredRouteMount.tsx, src/ui/components/TradePositionRow/TradePositionRow.tsx, src/ui/components/ActionSheet/ActionSheet.tsx, src/ui/components/SidebarDrawer.tsx, src/features/chart/components/ChartTapRadialMenu.tsx, src/utils/otaUpdates.ts, withRtx5BinaryTcpBridge.js, tests/crash-guards/sentryFatalCrashGuards.test.ts | Fatal Android `Background ANR` (`AppExitInfo`) on Build `#102` (`#7909050879` in `ViewRootImpl.performTraversals` / `ReferenceProcessor::GetReferent`, `#7909094734` 2 events in `HardwareRenderer.syncAndDrawFrame` / `ConditionVariable::WaitHoldingLocks` on 2560x1600 tablet under 256 MiB ART cap, and `#7909087773` on older OTA `1.11.16` in OEM `Activity.onPause` Binder IPC). Root cause: 0ms Android `background` broadcast notified 33 `useAppForeground()` React components + closed overlay `setNativeProps` + N-row listeners + +350ms mass `DeferredRouteMount` unmount during `onPause`/`onStop`, colliding with ART stop-the-world GC on Build `#102`'s 256 MiB heap. Fixed in OTA (400ms Android deferral on `useAppForeground()` `true->false` React snapshot while keeping non-React guards at 0ms, `ANDROID_BACKGROUND_TRIM_DEFER_MS = 1200`, staggered `DeferredRouteMount` release, single shared `TradePositionRow` listener, closed-state guards on `ActionSheet`/`SidebarDrawer`/`ChartTapRadialMenu`, active-only `revealAvailableModal`) + Native Build `#103+` (`android:largeHeap="true"`, `WEBVIEW_LIFECYCLE_V3_MARKER` `WeakReference<WebView>` cache eliminating recursive `decorView` traversal in `MainActivity.onPause()`). |
| `7909112570` / `7910038327` | Fixed in Code (OTA FastTabNavigator Committed-Route Guard + ChartScreen isFinite Layout Guard) | Next OTA | src/ui/navigation/FastTabNavigator.tsx, src/features/chart/ChartScreen.native.tsx, tests/crash-guards/sentryFatalCrashGuards.test.ts | Android 15 Fabric ShadowNode/Yoga crashes on Build `#102` + OTA `1.20.0`: `#7910038327` (`Exception in HostFunction: Value state is nullptr, expected a ShadowNode reference` in `appendChild` inside `ChartWindowsLayout`) and `#7909112570` (`YogaLayoutableShadowNode::configureYogaTree` `SIGSEGV` during `ShadowTree::tryCommit`). Root cause: `FastTabNavigator.applyNativeVisualRouteNow` triggered imperative `setNativeProps` reveal on touch-down while an uncommitted lazy destination (`ChartRoute` -> `LazyTabGate` -> `ChartWindowsLayout`) was mid-Fabric-commit, alongside render-phase `loadedRouteKeysRef` mutation and unguarded `fullscreenChartMinHeight`. Fixed in OTA by tracking `committedRouteKeysRef` exclusively in `useLayoutEffect`, gating `applyNativeVisualRouteNow` on committed routes so uncommitted tabs reveal atomically on React commit, and adding `Number.isFinite` guards to `fullscreenChartMinHeight`. |
| `7909888395` | Fixed in Code (Native Build #103+ Rtx5DeviceAudioModule Lifecycle & HandlerThread Isolation + OTA Background De-Bursting) | Next OTA + Native Android Build #103+ | withRtx5BinaryTcpBridge.js, android/app/src/main/java/com/rtx5/app/Rtx5DeviceAudioModule.kt, tests/crash-guards/sentryFatalCrashGuards.test.ts | Fatal Android 13 `RemoteServiceException$CannotDeliverBroadcastException: can't deliver broadcast` at `ActivityThread.throwRemoteServiceException` (`RTX5-MOBILE-1Y`, Build `#102`, OTA `1.20.0`, 4h in background after 4x `LOW_MEMORY level 40`). Combined with the Wave 1–2 OTA background main-looper de-bursting (`useAppForeground` 400ms defer, staggered `DeferredRouteMount`, cached `MainActivity.onPause`), hardened the app's sole dynamic `BroadcastReceiver` (`Rtx5DeviceAudioModule`, shipping in Build `#103+`) to `RTX5-DEVICE-AUDIO-LIFECYCLE-V2`: implements `LifecycleEventListener`, unregisters in `onHostPause()`/`onHostDestroy()`, re-registers and refreshes cached audio state in `onHostResume()`, delivers broadcasts on a dedicated background `HandlerThread("Rtx5DeviceAudioReceiver")` `Handler` instead of the Main Looper, and calls `quitSafely()` in `invalidate()`. |
| `7910219835` | Fixed in Code (OTA Safe Imperative Router Wrappers, Single-Latest Queue & Mount Flush) | Next OTA | src/utils/navigation.ts, app/_layout.tsx, src/features/chart/components/ChartTradeButtonsFeature/useTradeHandler.ts, src/features/chart/ChartScreen.web.tsx, src/features/trade/TradeScreen/TradeIosLayout.tsx, src/features/trade/TradeScreen/TradeScreen.tsx, src/ui/components/TradePositionRow/TradePositionRow.tsx, src/features/quotes/QuotesScreen.tsx, src/features/trade/PendingOrdersSection.tsx, src/features/trade/ModifyPositionScreen.tsx, src/ui/components/SidebarDrawer.tsx, src/utils/navigation.test.ts, tests/crash-guards/sentryFatalCrashGuards.test.ts | Fatal Android 16 JS error `The imperative router is unavailable before the first render has finished.` (`RTX5-MOBILE-23`, 3 events / 1 user on Build `#102`, OTA `1.20.0`) inside `useTradeHandler.ts:640` `executeTrade` (`router.navigate('/trade/order-ticket')`) 5s after `MainActivity` destroy/recreate. Root cause: `expo-router@58`'s `ImperativeRoutingQueueBridge` unbinds the singleton `router` (`Object.assign(router, unboundRouter)`) during root unmount/recreate so every method (including `canGoBack`) throws `throwBeforeFirstRender`; unguarded `FastPressable` press-in taps hit the unbound singleton. Fixed in OTA by adding `isExpoRouterNotReadyError`, `safeRouterNavigate`/`Push`/`Replace`/`Dismiss`/`DismissTo`/`SetParams`, single-latest bounded TTL queue (`3000ms`, cancelled on `'suspend'`) + `flushPendingNavigation()` wired in `app/_layout.tsx`, fixing `safeRouterBack`'s unguarded fallback `router.replace`, and migrating all critical forward-nav press sites to the safe wrappers. |
| `7910243580` | Fixed in Code (OTA Confirmed-High-RAM Stage-1 Transform Burst Gating + Native Build #103+ largeHeap) | Next OTA + Native Android Build #103+ | src/ui/components/SidebarDrawer.tsx, src/ui/components/ActionSheet/ActionSheet.tsx, app/(tabs)/_layout.tsx, src/features/chart/components/ChartTapRadialMenu.tsx, tests/crash-guards/sentryFatalCrashGuards.test.ts | Fatal Android 14 Foreground ANR (`RTX5-MOBILE-24`, low-tier 3.5 GiB device, `8 MiB` free under Build `#102`'s `256 MiB` ART cap, OTA `1.20.0`) blocked in `art::ConditionVariable::WaitHoldingLocks` <- `TransformHelper.nativeProcessTransform` <- `PreAllocateViewMountItem.execute` <- `FabricUIManager.doFrameGuarded`. Root cause: before Frame-0 RAM probing finishes on Build `#102` (which lacked native `Rtx5BridgeCapabilities` and `android:largeHeap`), `!shouldConserveDeviceMemory()` evaluated `true`, mounting `SidebarDrawer`'s ~100-view `translateX` body and keep-mounted `ActionSheet`/`QuotesSymbolActionSheetHost` transformed trees synchronously in Stage 1. Fixed in OTA by gating `SidebarDrawer` `renderDrawerBody`, `ActionSheet` `keepHostMounted`, and `DeferredTabRetainedHosts` Stage-1 `QuotesSymbolActionSheetHost` on `hasConfirmedHighRamDevice()`, and deferring per-item `rotate` transforms in `ChartTapRadialMenu` until first open (`visible || hasOpenedOnce`), plus `android:largeHeap="true"` and sync native RAM detection in Build `#103+`. |
| `7910038515` | Fixed in Code (OTA Cross-Subsystem Single-Flight OTA Lock, Android Post-Catch Settle & Quiesce Hardening + Native Build #103+ ViewStylesRepository Clear) | Next OTA + Native Android Build #103+ | src/utils/otaReload.ts, src/utils/otaSessionQuiesce.ts, src/utils/otaUpdates.ts, src/utils/otaCrashRecovery.ts, src/ui/components/ErrorBoundary.tsx, src/api/ws/publicMarketSocketCore.ts, src/api/depth.ts, src/api/binaryTcpOrderClient.ts, src/utils/otaReload.test.ts, src/utils/otaCrashRecovery.test.ts, tests/crash-guards/sentryFatalCrashGuards.test.ts | Fatal Android 15 `SIGSEGV` in `pthread_mutex_lock` <- `std::__ndk1::mutex::lock` <- `facebook::react::ReactInstance::~ReactInstance` <- `libfbjni` `+0x01fc20` (`RTX5-MOBILE-21`, Build `#102`, OTA `1.20.0`), 512ms after `Updates.reloadAsync()` following `#7910038327` (`Value state is nullptr`). Root cause: `ErrorBoundary.componentDidCatch` triggered an immediate uncoordinated `checkForUpdateAsync` + `reloadAsync` with no cross-subsystem OTA lock, no foreground check, an iOS-only `140ms` settle on Android, unstopped public-market & depth sockets, un-nulled binary socket handlers, and a bare `Promise.race` timeout that let orphaned quiesce steps run during native Hermes teardown. Fixed in OTA via module-global `runSharedOtaCheck`/`runSharedOtaReload`/`waitForForegroundBeforeOtaReload` shared by `ErrorBoundary`, `otaUpdates`, and `otaCrashRecovery`, Android `1200ms` post-catch settle + `2400ms` quiesce (`650ms` + 2-rAF drain), non-orphaning timeout guards, full public/depth/binary socket teardown, and manual-tap `autoCheckInFlight` guard, paired with Build `#103+` `ViewStylesRepository::clearAllLastMountedRoots()`. |
| `7910029768` | Hardened in Code (OTA Quotes Tree Flattening, FastTab Precursor Fix & Legacy Reanimated Bypass + Native Build #103+ ViewStylesRepository Root Clear) | Next OTA + Native Android Build #103+ | src/features/quotes/QuotesScreen.tsx, src/ui/navigation/FastTabNavigator.tsx, src/ui/components/AndroidKeyboardInsetHost.tsx, scripts/patch-reanimated-android-teardown.js, tests/crash-guards/sentryFatalCrashGuards.test.ts | Fatal Android 15 foreground `SIGSEGV` (`RTX5-MOBILE-1Z`, Build `#102`, OTA `1.20.0`, 32s after foreground on the same device as `#7910038327`/`#7910038515`) in recursive `ShadowNode::~ShadowNode` <- `ShadowNodeListWrapper::~ShadowNodeListWrapper` on Hermes GC finalizer thread (`libc`). Root cause: last-reference recursive teardown of a Fabric shadow tree (~22 levels) on the GC finalizer thread following aborted/corrupted mid-commit Fabric state and Reanimated-pinned roots (`ViewStylesRepository::lastMountedRootBySurface_`, absent from Build `#102`). Hardened in OTA by folding the redundant inner `View` wrapper in `QuotesScreen.tsx` directly into `<Screen>` (reducing host tree depth on the deepest first-mounted tab), eliminating the `#7910038327` uncommitted `FastTabNavigator` `setNativeProps` precursor, and bypassing legacy Android Reanimated worklets (`AndroidKeyboardInsetHostLegacyAndroid` + `cancelAnimation` cleanups); hardened natively in Build `#103+` via `ViewStylesRepository::clearAllLastMountedRoots()` (RN Android itself ships as a prebuilt AAR). |
| `7913799244` | Fixed in Code (OTA v1.40.4 Re-Gated Silent Prefetch + Candle-Cache Disk/Memory Cooldown + Android Foreground De-Bursting & Chart Resume Coalescing) + Native Build #103+ | OTA v1.40.4 + Native Android Build #103+ (`largeHeap`, `Rtx5BridgeCapabilities`, WebView V3, `worklets@0.13.3`) | src/utils/otaUpdates.ts, src/domain/candles/state/persistedCandleCache.ts, src/state/providers/AppProviders.tsx, app/_layout.tsx, src/api/ws/quotesSocket/QuotesWebSocketService.ts, src/ui/components/TradeSoundHost.tsx, src/features/modify-position/ModifyPositionModal.tsx, src/features/chart/ChartScreen.native.tsx, src/state/tradingState.ts, tests/crash-guards/sentryFatalCrashGuards.test.ts | Fatal Android 14 Foreground ANR (`RTX5-MOBILE-2C`, Build `#102`, OTA `1.40.3`, `DEVICE_STORAGE_LOW` -> `SCREEN_ON` -> `Network Event`, `GC Total Time: 7.11s` / 28 GCs, `9.4 MiB` free) blocked in `libc::syscall` <- `art::ConditionVariable::WaitHoldingLocks` <- `art::JNI::CallStaticObjectMethodV` <- 15 Trichrome/SystemWebView `base.apk` frames (`Looper::pollInner`). Root cause: un-staggered T+0 `SCREEN_ON` cascade (5 sockets, synchronous Android query recovery, chart `evaluateJavaScript` triple-fire + full-candle `JSON.stringify`, TradeSoundHost resume reload, unthrottled candle-cache AsyncStorage writes under `DEVICE_STORAGE_LOW`, and bypassed silent OTA prefetch) colliding with a thawing Chromium renderer on a full disk / 30 Hz GC churn. OTA v1.40.4 re-gates silent prefetch in `otaUpdates.ts` (`evaluateSilentOtaPrefetchGate` checks conserving/low-RAM, low-bandwidth, session `memoryWarning`, and `< 150 MiB` free disk + `ota.prefetch_decision` breadcrumb), skips `persistedCandleCache` writes under `hasRecentMemoryPressure()` and cools down 5 min on `isStorageFullError`, defers Android query recovery 350ms (`scheduleIosResumeRecovery`), staggers secondary socket resumes 120/240ms (`app/_layout.tsx`), Quotes WS self-reconnect 250ms, TradeSoundHost resume reload 1500ms (never-unmount preserved), ModifyPositionModal resume refresh 350ms, adds O(N) `isChartCandleSeriesSanitized()` fast-path + unchanged-resume `lastInjectedFullReloadSignatureRef` skip + conserving/memoryWarning Android resume-inject coalescing in `ChartScreen.native.tsx`, and enables 50ms conserving notify coalescing in `tradingState.ts`. Native Build `#103+` adds `largeHeap`, `Rtx5BridgeCapabilities`, WebView V3, and `worklets@0.13.3`. |
| `7913388802` | Fixed in Code (OTA v1.40.4 Android Foreground-Resume De-Bursting & GC Reduction) + Native Build #103+ | OTA v1.40.4 + Native Android Build #103+ (`largeHeap`, `Rtx5BridgeCapabilities`, WebView V3, `worklets@0.13.3`) | src/state/providers/AppProviders.tsx, app/_layout.tsx, src/api/ws/quotesSocket/QuotesWebSocketService.ts, src/ui/components/TradeSoundHost.tsx, src/features/modify-position/ModifyPositionModal.tsx, src/features/chart/ChartScreen.native.tsx, src/state/tradingState.ts, src/utils/otaUpdates.ts, tests/crash-guards/sentryFatalCrashGuards.test.ts | Fatal Android 13 Foreground ANR (`RTX5-MOBILE-2B`, Build `#102`, `256 MiB` heap / `6.1 MiB` free, `2.03s` GC / 7 GCs) in `FabricUIManager$MountItemDispatchListener:1546 didDispatchMountItems` <- `MountItemDispatcher:103 tryDispatchMountItems` <- `FabricUIManager$DispatchUIFrameCallback:1660 doFrameGuarded`. Root cause: RN 0.88.1 `MountItemDispatcher` executes regular mount batches inline without frame-budget slicing, and `NativeAnimatedModule.didDispatchMountItems` drains its op queue per batch; T+0 foreground-resume bursts (synchronous query refetches, 5 socket dials, Audio WebView reload, chart resume injects, and 30 Hz quote-notify churn) saturated the UI thread on a 256 MiB heap. OTA v1.40.4 staggers Android query recovery 350ms, secondary sockets 120/240ms, Quotes WS reconnect 250ms, TradeSoundHost reload 1500ms, ModifyPositionModal refresh 350ms, coalesces conserving chart resume injects & skips unchanged full-reloads/per-tick re-sanitizes, and engages 50ms conserving notify coalescing in `tradingState.ts`. Native Build `#103+` adds `largeHeap`, sync `Rtx5BridgeCapabilities`, WebView V3, and `worklets@0.13.3`. |
| `7910319395` | Fixed in Code (OTA v1.40.4 Re-Gated Silent Prefetch + Watchdog/Retry Cap + Android Foreground De-Bursting) + Native Build #103+ | OTA v1.40.4 + Native Android Build #103+ (`largeHeap`, `Rtx5BridgeCapabilities`, `worklets@0.13.3`) | src/utils/otaUpdates.ts, src/state/providers/AppProviders.tsx, app/_layout.tsx, src/api/ws/quotesSocket/QuotesWebSocketService.ts, src/features/chart/ChartScreen.native.tsx, src/state/tradingState.ts, tests/crash-guards/sentryFatalCrashGuards.test.ts | Fatal Android 14 Foreground ANR (`RTX5-MOBILE-25`, 2 events / 2 users on Build `#102`, OTA `1.20.0`, 1.8 GiB RAM / `128 MiB` heap cap, 22s after `expo.updates: Update available`) in `libc::syscall` <- `art::ConditionVariable::WaitHoldingLocks` <- `art::JNI::CallObjectMethodV` <- `NativeDisplayEventReceiver::dispatchVsync`. Root cause: foreground OTA check/modal + un-staggered T+0 resume/GC pressure starved the main thread on a 128 MiB heap, and silent auto-apply mode in current tree had bypassed `shouldDeferSilentOtaPrefetch()` / low-bandwidth checks before `fetchUpdateAsync()`. OTA v1.40.4 re-gates silent prefetch (`evaluateSilentOtaPrefetchGate`: conserving/low-RAM, low-bandwidth, session `memoryWarning`, `< 150 MiB` free disk), bounds `checkForUpdateAsync()` with a 15s watchdog, caps Android automatic check retries `3->1`, stamps `lastForegroundCheckAtRef` on launch checks, and de-bursts Android foreground resume/GC churn. Native Build `#103+` adds `largeHeap` and sync `Rtx5BridgeCapabilities`. |
| `7912661424` | Fixed in Code (OTA v1.40.4 Low-RAM Resume De-Bursting, Chart/Audio WebView Deferral & Silent Prefetch Gating) + Native Build #103+ | OTA v1.40.4 + Native Android Build #103+ (`largeHeap`, `Rtx5BridgeCapabilities`, WebView V3, `worklets@0.13.3`) | src/utils/otaUpdates.ts, src/ui/components/TradeSoundHost.tsx, src/features/chart/ChartScreen.native.tsx, src/domain/candles/state/persistedCandleCache.ts, src/state/providers/AppProviders.tsx, app/_layout.tsx, src/state/tradingState.ts, tests/crash-guards/sentryFatalCrashGuards.test.ts | Android 10 Watchdog ANR (`RTX5-MOBILE-2A`, `ANR for at least 5000 ms.` in `chromium-SystemWebViewGoogle` `WV.h3.b` / `WV.p11.a`, linked in same trace with `RTX5-MOBILE-1W` / `#7909489898` `MessageQueue.nativePollOnce`, Build `#102`, OTA `1.20.0`, 35s after `Update available` + `Network Event`). Root cause: foreground OTA check/prefetch + NetInfo reconnect + WebView/chart resume injects contending on a low-tier Chromium main looper. OTA v1.40.4 pairs the `#7909489898` memory-pressure cooldown/throttling with re-gated silent OTA prefetch (conserving/low-bandwidth/memoryWarning/150 MiB disk), 15s OTA check watchdog + Android retry cap `3->1`, 1500ms deferred TradeSoundHost Android resume reload (never-unmount preserved), O(N) chart sanitize + unchanged full-reload skip + conserving resume-inject coalescing, 350ms Android query recovery defer, 120/240ms socket stagger, 250ms Quotes WS stagger, and 50ms conserving `tradingState` coalescing. Native Build `#103+` adds `largeHeap`, sync `Rtx5BridgeCapabilities`, WebView V3, and `worklets@0.13.3`. |
| `7914731782` | Fixed in Code (Next OTA Android ReactEditText Offscreen Layer & Hidden-Host Fix) + Native Build #103+ | Next OTA + Native Android Build #103+ | src/features/quotes/QuotesHeaderSearch.tsx, src/ui/components/ActionSheet/ActionSheet.tsx, src/features/quotes/QuotesScreen.tsx, tests/crash-guards/sentryFatalCrashGuards.test.ts | Fatal Android 16 `JniAndroid$UncaughtExceptionException` (`RTX5-MOBILE-2M`, Build `#102`, OTA `1.55.5`) chained with `IllegalStateException: Unable to create layer for ReactEditText, size 448x128 max size 16384 color type 4 has context 0` in `libwebviewchromium_plat_support.so` -> `libhwui.so`. Root cause: `ReactEditText` inherits `TextView.hasOverlappingRendering() == true`, so animating `opacity` 0..1 around `<TextInput>` (`QuotesHeaderSearch`) or keeping dormant `<TextInput>`s mounted inside hidden `opacity: 0` retained hosts (`ActionSheet` searchable hosts like `ChartSymbolPickerSheetHost`, `QuotesAddSymbolModal`) alongside Chromium WebView forced HWUI to allocate a hardware layer for `ReactEditText` when GPU/EGL context was `0`. Fixed in OTA by setting `needsOffscreenAlphaCompositing={false}` on overlay/animated containers, keeping Android `QuotesHeaderSearch` field opacity at 1 + unmounting `<TextInput>` during close shrink, and rendering lightweight `<Text>` placeholders instead of dormant `<TextInput>`s while Android retained hosts (`ActionSheet`, `QuotesAddSymbolModal`) are hidden (`!visible`). |
| `7914322197` | Fixed in Code (Next OTA Chart WebView Background Trim/rAF Silence & ViewGroup Flattening) + Native Build #103+ | Next OTA + Native Android Build #103+ | src/features/chart/rendering/ChartWebViewHtml.ts, src/ui/navigation/FastTabNavigator.tsx, src/features/chart/components/ChartWindowsLayout.tsx, tests/crash-guards/sentryFatalCrashGuards.test.ts | Fatal Android 12 `Background ANR` (`RTX5-MOBILE-2G`, Build `#102`, OTA `1.50.1`, 7.5s after `MainActivity.stopped`, `GC blocking_time: 2.2s`) blocked in `art_jni_method_end` <- `WebView.onDraw` <- 23 nested `ViewGroup.recreateChildDisplayList` frames. Root cause: `visibilitychange` + `pagehide` both invoked `trimChartMemoryForBackground(true)`, which ran `series.setData(...)` on a full-size canvas BEFORE collapsing to `1x1` and left queued `requestAnimationFrame` handles able to invalidate `WebView.onDraw` after `onStop`, amplified by 25 nested `ViewGroup` layers. Fixed in OTA by collapsing hidden canvases to `1x1` BEFORE `series.setData`, cancelling all 16 pending chart rAF handles in `syncChartRuntimeTimers()` when hidden/inactive, deduplicating `visibilitychange`/`pagehide` trims via `_backgroundHiddenTrimDone`, and flattening redundant `ViewGroup` wrappers in `FastTabNavigator` (`SceneContent`) and single-pane `ChartWindowsLayout` (also drops `overflow: 'hidden'` on single-pane wrapper). Also hardens Android 15 `libhwui` 27-frame recursive SIGSEGV (`RTX5-MOBILE-E` / `#7902292591`), `SIGBUS` (`RTX5-MOBILE-2H` / `#7914408120`), and `HardwareRenderer.syncAndDrawFrame` ANR (`RTX5-MOBILE-29` / `#7911576105`). |
| `7915816247` | Fixed in Code (Next OTA Chart WebView Touch/Geometry JNI Deduplication) + Native Build #103+ (`largeHeap`) | Next OTA + Native Android Build #103+ | src/features/chart/rendering/ChartWebViewHtml.ts, tests/crash-guards/sentryFatalCrashGuards.test.ts | Fatal Android 14 Foreground ANR (`RTX5-MOBILE-2S`, Build `#102`, OTA `1.50.1`, 1.9 GiB RAM / 128 MiB ART heap, `GC Total Time: 5.24s`) blocked in `art::JNI::NewStringUTF` <- `EventForwarder` <- `RNCWebView.onTouchEvent`. Root cause: repeated `postChartTouchState` / `postChartGeometry` `window.ReactNativeWebView.postMessage(JSON.stringify(...))` calls during active gestures allocated JNI strings on the Android main thread under tight 128 MiB heap GC pressure. Fixed in OTA by pre-allocating static `CHART_TOUCH_STATE_ACTIVE_JSON` / `CHART_TOUCH_STATE_IDLE_JSON` strings (zero object/`JSON.stringify` churn on touch) and deduplicating `postChartGeometry()` with `lastPostedChartGeometrySig` (reset on chart init and canvas restore). Native Build `#103+` adds `android:largeHeap="true"`. |
| `7914914831` | Hardened in Code (Next OTA Android Fabric AccessibilityProps & LayoutAnimation Guards) + Native Build #103+ | Next OTA + Native Android Build #103+ | src/ui/navigation/FastTabNavigator.tsx, src/features/settings/BrokersLaunchHost.tsx, src/ui/components/SidebarDestinationHost.tsx, src/features/quotes/QuotesScreen.tsx, src/features/chart/ChartActionLaunchHost.tsx, tests/crash-guards/sentryFatalCrashGuards.test.ts | Fatal Android 15 `SIGSEGV` (`RTX5-MOBILE-2P`, Build `#102`, OTA `1.55.5`) in `facebook::react::AccessibilityProps::AccessibilityProps` <- `BaseViewProps` <- `ShadowNode::clone` <- `YogaLayoutableShadowNode::appendChild` <- `RuntimeScheduler_Modern::executeTask`. Hardened in OTA by omitting iOS-only `accessibilityElementsHidden` from Android imperative `setNativeProps` writes and JSX props across `FastTabNavigator`, `BrokersLaunchHost`, `SidebarDestinationHost`, `QuotesAddSymbolHost`, and `ChartActionLaunchHost` (retaining `importantForAccessibility` on Android and `accessibilityElementsHidden` on iOS). |
| `7915379320` | Hardened in Code (Next OTA Fabric Freeze/LayoutAnimation/Key-Dedup Guards) + Native Build #103+ | Next OTA + Native Android Build #103+ | app/_layout.tsx, src/features/chart/ChartAnalyticsScreen.tsx, src/features/auth/LoginAccountScreen.tsx, src/features/settings/BrokersScreen/BrokersScreen.tsx, src/features/quotes/QuotesScreen.tsx, src/features/settings/HelpScreen.tsx, src/features/settings/InterfaceScreen.tsx, tests/crash-guards/sentryFatalCrashGuards.test.ts | Unhandled Android 12 `IllegalStateException: Unable to find ViewManager for tag: 1480` (`RTX5-MOBILE-2R`, Build `#102`, OTA `1.55.5`) in `SurfaceMountingManager.updateState`, plus ongoing `RTX5-MOBILE-Y` (`#7905619392`, `addViewAt: index=27 count=26` on OTA `1.50.1`). Hardened in OTA by gating `LayoutAnimation.configureNext` to iOS-only in `ChartAnalyticsScreen` and `LoginAccountScreen` (eliminating Android Fabric `SurfaceMountingManager` child-index desync), deduplicating `BrokersScreen` `visibleBrokers` and `QuotesAddSymbolModal` `currentScopeSymbols` keys, disabling subview clipping on dynamic `<ScrollView>`s (`HelpScreen`, `InterfaceScreen`), and explicitly setting `freezeOnBlur: false` on Android `NO_HEADER_NONE_ANIM_SCREEN_OPTIONS` and `historyFilterScreenOptions` in `app/_layout.tsx`. |
| `7914743178` / `7914720386` | Fixed in Native Build #103+ (`worklets@0.13.3` + `RTX5-MOBILE-B` Teardown Patch) + Hardened in OTA | Next OTA + Native Android Build #103+ | src/features/quotes/QuotesHeaderSearch.tsx, scripts/patch-reanimated-android-teardown.js, package.json, tests/crash-guards/sentryFatalCrashGuards.test.ts | Fatal Android `SIGSEGV` in `worklets@0.13.0` baked into Play Store Build `#102`: `RTX5-MOBILE-2N` (`#7914743178`, `ota_version: 1.55.5`, `facebook::jsi::Value::~Value` <- `RetainingSerializableStore::~RetainingSerializableStore`) and `RTX5-MOBILE-2K` (`#7914720386`, `ota_version: 1.40.3`, `WithRuntimeDecorator::call` <- `WorkletRuntime::invoke` <- `runSyncOnRuntime`). In Build `#102` (`worklets@0.13.0`), `~RetainingSerializableStore()` lacks `worklets@0.13.3`'s `cleanupRuntimeAware(slot.owner, slot.value)` guard, so ANY finalized worklet/serializable after runtime teardown crashes in C++. Hardened in OTA by adding `cancelAnimation` cleanup on unmount/background in `QuotesHeaderSearch.tsx`; permanently fixed by shipping Native Android Build `#103+` (`worklets@0.13.3` + `patch-reanimated-android-teardown.js`). |
| `7914408120` / `7911576105` | Hardened in Next OTA (ViewGroup Flattening & WebView/Resume De-Bursting) + Fixed in Native Build #103+ | Next OTA + Native Android Build #103+ | src/ui/navigation/FastTabNavigator.tsx, src/features/chart/components/ChartWindowsLayout.tsx, src/features/chart/rendering/ChartWebViewHtml.ts, scripts/patch-webview-android-stability.js, withRtx5BinaryTcpBridge.js | Android 15 `SIGBUS` in `libhwui` (`RTX5-MOBILE-2H` / `#7914408120`, 3 events on OTA `1.40.3`, 2s after `MainActivity.resumed`) and Android 14 Foreground ANR in `HardwareRenderer.syncAndDrawFrame` (`RTX5-MOBILE-29` / `#7911576105`, 4 events on OTA `1.31.1`). Hardened via OTA `1.40.4+` foreground de-bursting + Next OTA `ViewGroup` depth flattening and background WebView rAF/canvas-trim silence, plus Native Build `#103+` WebView V3 Choreographer-deferred destroy + `android:largeHeap="true"`. |
| `7915827099` / `7914424003` | Mitigated in OTA v1.40.4+ + Fixed in Native Build #103+ (`largeHeap` & Sync RAM Capability) | OTA v1.40.4+ + Native Android Build #103+ | app/_layout.tsx, src/utils/otaUpdates.ts, src/state/providers/AppProviders.tsx, withRtx5BinaryTcpBridge.js | Low-tier Android 14 Foreground ANRs on legacy OTA `1.20.0` / Build `#102` (`#7915827099` in `ReactTextView.onMeasure` / `StaticLayout.getBaseHyphenationFrequency` on 3.5 GiB OPPO after `Update available`; `RTX5-MOBILE-2J` / `#7914424003` cold-start ANR in `SplashScreenManager.registerOnActivity` on 1.8 GiB Go device, `launch_duration: 7465ms`). Mitigated in OTA `1.40.4+` (deferred root hosts, low-RAM list throttling, re-gated silent OTA prefetch) and Native Build `#103+` (`android:largeHeap="true"`, Frame-0 sync `Rtx5BridgeCapabilities`). |
| `7914946855` / `7914239356` | Triaged (External Custom ROM WebView Packaging / Truncated ANR) | Monitor / Native Build #103+ | — | `RTX5-MOBILE-2Q` (`#7914946855`, 1 event on OTA `1.50.2`, Android 11 `test-keys` custom ROM): `RuntimeException: Illegal meta data value: the child service doesn't exist` inside Chromium `ChildProcessLauncherHelperImpl` (OS/SystemWebView custom-ROM packaging mismatch; secondary WebViews already stay lazy/unmounted when unused). `RTX5-MOBILE-2F` (`#7914239356`, 1 event, ANR in `__ioctl`): pasted report truncated before stack/OTA metadata. |
<!-- SENTRY_FIX_LEDGER_END -->

---

## 4. Complete Untruncated Android Issue Details — By Device (1 Issue)

### 4.1 Device: Motorola Edge 30 (motorola edge 30) · Android 14

> **Device:** Motorola Edge 30 (motorola edge 30) · Android 14  
> **Issues in this section (1):** `RTX5-MOBILE-5`

<a id="issue-rtx5-mobile-5"></a>
#### 4.1.1 Issue `RTX5-MOBILE-5` — ReferenceError: Property 'draftSummary' doesn't exist

##### Issue Metadata
| Field | Value |
| :--- | :--- |
| **Device Name(s)** | **Motorola Edge 30 (motorola edge 30) (1)** |
| **Affected OS Versions** | Android 14 |
| **Short ID** | `RTX5-MOBILE-5` |
| **Numeric Issue ID** | `7883793891` |
| **Sentry Permalink** | https://yoforex.sentry.io/issues/7883793891/ |
| **Detected Platform(s)** | `android` (Sentry platform: `javascript`) |
| **AI Ledger Status** | **Fixed in Code & Live OTA** |
| **Sentry Status / Substatus** | `unresolved` / `new` |
| **Level / Priority** | `error` / `high` |
| **Unhandled** | `false` |
| **Total Events / Affected Users** | `1` events / `0` users |
| **First Seen (UTC)** | `2026-12-05T07:23:17.828000Z` |
| **Last Seen (UTC)** | `2026-12-05T07:23:17Z` |
| **Culprit** | `TradeAccountChoiceSheet(index.android)` |
| **Affected OTA Versions** | 1.5.23 (1) |
| **Affected Native Releases** | Unknown |
| **Session Replays** | `0` |

##### Issue Metadata Object (Raw Sentry `issue.metadata`)
```json
{
  "value": "Property 'draftSummary' doesn't exist",
  "type": "ReferenceError",
  "synthetic": false,
  "filename": "app:///index.android.bundle",
  "function": "TradeAccountChoiceSheet",
  "in_app_frame_mix": "in-app-only",
  "sdk": {
    "name": "sentry.javascript.react-native",
    "name_normalized": "sentry.javascript.react.native"
  },
  "initial_priority": 75
}
```

##### Grouping Info / Hash
```json
[
  "grouping_config",
  "variants"
]
```

##### Complete Tag & Device Distributions (16 tag facets — ALL values included)
| Tag Key | Values (Count) |
| :--- | :--- |
| `interface_type` | `exception` (1) |
| `os` | `motorola/dubai_g/dubai:14/U1RD34.80-40-5/45fb2b-961d2:user/release-keys 14` (1) |
| `level` | `error` (1) |
| `mechanism` | `generic` (1) |
| `handled` | `yes` (1) |
| `event.environment` | `javascript` (1) |
| `hermes` | `True` (1) |
| `device_tier` | `standard` (1) |
| `expo.updates.update_id` | `ebc0d541-497c-45ab-b8e7-8891bdefb8d0` (1) |
| `os.build` | `U1RDS34.80-40-5-6` (1) |
| `environment` | `production` (1) |
| `event.origin` | `javascript` (1) |
| `ota_version` | `1.5.23` (1) |
| `device` | `motorola edge 30` (1) |
| `os.name` | `motorola/dubai_g/dubai:14/U1RD34.80-40-5/45fb2b-961d2:user/release-keys` (1) |
| `expo.updates.runtime_version` | `exposdk:58.0.0` (1) |

##### Latest Event (Full Details) — Motorola Edge 30 (motorola edge 30) · Android 14 (`713c35c3732f470dafb38b82805eb824`)

| Field | Value |
| :--- | :--- |
| **Device & OS** | **Motorola Edge 30 (motorola edge 30) · Android 14** |
| **Event ID** | `713c35c3732f470dafb38b82805eb824` |
| **Date Created (UTC)** | `2026-12-05T07:23:17.828000Z` |
| **Date Received (UTC)** | `2026-12-05T07:23:18.496789Z` |
| **Release** | `—` |
| **Dist (Build)** | `—` |
| **Platform** | `javascript` |
| **Fingerprints** | `["14eebec70b416f74ff0e365a234b6689"]` |
| **User / Geo** | `{"id":null,"email":null,"username":null,"ip_address":null,"name":null,"geo":{"country_code":"IN","city":"Kolkata","region":"India"},"data":null}` |
| **SDK** | `{"name":"sentry.javascript.react-native","version":"8.28.1"}` |
| **Attachments** | `[]` |

##### Exceptions & Complete Stack Traces (1)
**Exception #1: `ReferenceError`**
- **Value:** Property 'draftSummary' doesn't exist
- **Module:** `—`
- **Thread ID:** `—`
- **Mechanism:**
```json
{
  "type": "generic",
  "handled": true
}
```
- **Stack Frames (22 total — ZERO frames omitted):**

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | **YES** | `—` | `anonymous` | `app:///index.android.bundle` | `—` | `—` | — |
| 1 | **YES** | `—` | `performReactRefresh` | `app:///index.android.bundle` | `—` | `—` | — |
| 2 | **YES** | `—` | `performReactRefresh` | `app:///index.android.bundle` | `—` | `—` | — |
| 3 | **YES** | `—` | `forEach` | `native` | `—` | `—` | — |
| 4 | **YES** | `—` | `anonymous` | `app:///index.android.bundle` | `—` | `—` | — |
| 5 | **YES** | `—` | `anonymous` | `app:///index.android.bundle` | `—` | `—` | — |
| 6 | **YES** | `—` | `apply` | `native` | `—` | `—` | — |
| 7 | **YES** | `—` | `scheduleRefresh` | `app:///index.android.bundle` | `—` | `—` | — |
| 8 | **YES** | `—` | `flushSyncWork` | `app:///index.android.bundle` | `—` | `—` | — |
| 9 | **YES** | `—` | `flushSyncWorkAcrossRoots_impl` | `app:///index.android.bundle` | `—` | `—` | — |
| 10 | **YES** | `—` | `performSyncWorkOnRoot` | `app:///index.android.bundle` | `—` | `—` | — |
| 11 | **YES** | `—` | `performWorkOnRoot` | `app:///index.android.bundle` | `—` | `—` | — |
| 12 | **YES** | `—` | `renderRootSync` | `app:///index.android.bundle` | `—` | `—` | — |
| 13 | **YES** | `—` | `workLoopSync` | `app:///index.android.bundle` | `—` | `—` | — |
| 14 | **YES** | `—` | `performUnitOfWork` | `app:///index.android.bundle` | `—` | `—` | — |
| 15 | **YES** | `—` | `runWithFiberInDEV` | `app:///index.android.bundle` | `—` | `—` | — |
| 16 | **YES** | `—` | `run` | `native` | `—` | `—` | — |
| 17 | **YES** | `—` | `beginWork` | `app:///index.android.bundle` | `—` | `—` | — |
| 18 | **YES** | `—` | `updateFunctionComponent` | `app:///index.android.bundle` | `—` | `—` | — |
| 19 | **YES** | `—` | `renderWithHooks` | `app:///index.android.bundle` | `—` | `—` | — |
| 20 | **YES** | `—` | `react_stack_bottom_frame` | `app:///index.android.bundle` | `—` | `—` | — |
| 21 | **YES** | `—` | `TradeAccountChoiceSheet` | `app:///index.android.bundle` | `—` | `—` | — |

##### All Event Tags (16)
| Tag Key | Value |
| :--- | :--- |
| `device` | `motorola edge 30` |
| `device_tier` | `standard` |
| `environment` | `production` |
| `event.environment` | `javascript` |
| `event.origin` | `javascript` |
| `expo.updates.runtime_version` | `exposdk:58.0.0` |
| `expo.updates.update_id` | `ebc0d541-497c-45ab-b8e7-8891bdefb8d0` |
| `handled` | `yes` |
| `hermes` | `True` |
| `interface_type` | `exception` |
| `level` | `error` |
| `mechanism` | `generic` |
| `os` | `motorola/dubai_g/dubai:14/U1RD34.80-40-5/45fb2b-961d2:user/release-keys 14` |
| `os.build` | `U1RDS34.80-40-5-6` |
| `os.name` | `motorola/dubai_g/dubai:14/U1RD34.80-40-5/45fb2b-961d2:user/release-keys` |
| `ota_version` | `1.5.23` |

##### All Event Contexts (8 context objects — complete JSON)
```json
{
  "device": {
    "name": "motorola edge 30",
    "model": "motorola edge 30",
    "manufacturer": "motorola",
    "simulator": false,
    "memory_size": 7740989440,
    "type": "device"
  },
  "expo_constants": {
    "execution_environment": "bare",
    "session_id": "4ee91770-1801-490c-8b2b-35a4f8127cf1",
    "status_bar_height": 42,
    "type": "default"
  },
  "os": {
    "os": "motorola/dubai_g/dubai:14/U1RD34.80-40-5/45fb2b-961d2:user/release-keys 14",
    "name": "motorola/dubai_g/dubai:14/U1RD34.80-40-5/45fb2b-961d2:user/release-keys",
    "version": "14",
    "build": "U1RDS34.80-40-5-6",
    "type": "os"
  },
  "ota_updates": {
    "check_automatically": "always",
    "is_embedded_launch": false,
    "is_emergency_launch": false,
    "is_enabled": true,
    "is_using_embedded_assets": false,
    "launch_duration": 7476,
    "runtime_version": "exposdk:58.0.0",
    "type": "default",
    "update_id": "ebc0d541-497c-45ab-b8e7-8891bdefb8d0"
  },
  "react": {
    "componentStack": "[Filtered]",
    "type": "default"
  },
  "react_native_context": {
    "expo": true,
    "fabric": true,
    "hermes_debug_info": true,
    "hermes_version": "for RN 0.88.0",
    "js_engine": "hermes",
    "react_native_version": "0.88.0",
    "turbo_module": true,
    "type": "default"
  },
  "rtx5_device": {
    "apiLevel": 34,
    "brand": "motorola",
    "deviceTier": "standard",
    "fontScale": 1,
    "manufacturer": "motorola",
    "model": "motorola edge 30",
    "osVersion": "14",
    "otaVersion": "1.5.23",
    "platform": "android",
    "screenScale": 2.5,
    "type": "default",
    "windowHeight": 894,
    "windowWidth": 432
  },
  "trace": {
    "trace_id": "e29b9a254a9c402d9f25db983a4c4db8",
    "span_id": "b57ffa9b07051f11",
    "status": "unknown",
    "type": "trace"
  }
}
```

##### Sentry Event `_meta` Diagnostics
```json
{
  "entries": {
    "1": {
      "data": {
        "values": {
          "23": {
            "data": {
              "": {
                "len": 2
              },
              "arguments": {
                "0": {
                  "stack": {
                    "": {
                      "rem": [
                        [
                          "@password:filter",
                          "s",
                          0,
                          10
                        ]
                      ],
                      "len": 7824,
                      "chunks": [
                        {
                          "type": "redaction",
                          "text": "[Filtered]",
                          "rule_id": "@password:filter",
                          "remark": "s"
                        }
                      ]
                    }
                  }
                }
              }
            }
          },
          "24": {
            "data": {
              "": {
                "len": 2
              },
              "arguments": {
                "1": {
                  "": {
                    "len": 22
                  },
                  "componentStack": {
                    "": {
                      "rem": [
                        [
                          "@password:filter",
                          "s",
                          0,
                          10
                        ]
                      ],
                      "len": 26552,
                      "chunks": [
                        {
                          "type": "redaction",
                          "text": "[Filtered]",
                          "rule_id": "@password:filter",
                          "remark": "s"
                        }
                      ]
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  },
  "message": null,
  "user": null,
  "contexts": {
    "react": {
      "componentStack": {
        "": {
          "rem": [
            [
              "@password:filter",
              "s",
              0,
              10
            ]
          ],
          "len": 26552,
          "chunks": [
            {
              "type": "redaction",
              "text": "[Filtered]",
              "rule_id": "@password:filter",
              "remark": "s"
            }
          ]
        }
      }
    }
  },
  "sdk": null,
  "context": null,
  "packages": null,
  "tags": {}
}
```

##### Complete Breadcrumbs Timeline (25 breadcrumbs — ZERO omitted)
| # | Timestamp (UTC) | Category | Type | Level | Message | Data (Full JSON) |
| :---: | :--- | :--- | :--- | :---: | :--- | :--- |
| 0 | `2026-12-05T07:19:30.184000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/tcp-client/status"}` |
| 1 | `2026-12-05T07:19:40.188000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/tcp-client/status"}` |
| 2 | `2026-12-05T07:19:50.224000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/tcp-client/status"}` |
| 3 | `2026-12-05T07:20:00.191000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/tcp-client/status"}` |
| 4 | `2026-12-05T07:20:10.196000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/tcp-client/status"}` |
| 5 | `2026-12-05T07:20:20.219000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/tcp-client/status"}` |
| 6 | `2026-12-05T07:20:30.228000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/tcp-client/status"}` |
| 7 | `2026-12-05T07:20:40.208000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/tcp-client/status"}` |
| 8 | `2026-12-05T07:20:50.268000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/tcp-client/status"}` |
| 9 | `2026-12-05T07:21:00.247000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/tcp-client/status"}` |
| 10 | `2026-12-05T07:21:10.279000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/tcp-client/status"}` |
| 11 | `2026-12-05T07:21:11.571000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/tcp-client/status"}` |
| 12 | `2026-12-05T07:21:11.861000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/candles/BTCUSD?timeframe=[redacted]&limit=[redacted]"}` |
| 13 | `2026-12-05T07:21:12.118000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/candles/BTCUSD?timeframe=[redacted]&limit=[redacted]"}` |
| 14 | `2026-12-05T07:21:12.885000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/candles/BTCUSD?timeframe=[redacted]&limit=[redacted]"}` |
| 15 | `2026-12-05T07:21:13.925000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/candles/BTCUSD?timeframe=[redacted]&limit=[redacted]"}` |
| 16 | `2026-12-05T07:21:15.518000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/tcp-client/status"}` |
| 17 | `2026-12-05T07:21:16.375000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/candles/BTCUSD?timeframe=[redacted]&limit=[redacted]"}` |
| 18 | `2026-12-05T07:21:18.522000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/tcp-client/status"}` |
| 19 | `2026-12-05T07:21:19.470000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/candles/BTCUSD?timeframe=[redacted]&limit=[redacted]"}` |
| 20 | `2026-12-05T07:21:21.382000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/candles/BTCUSD?timeframe=[redacted]&limit=[redacted]"}` |
| 21 | `2026-12-05T07:21:22.500000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/tcp-client/status"}` |
| 22 | `2026-12-05T07:21:23.374000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/candles/BTCUSD?timeframe=[redacted]&limit=[redacted]"}` |
| 23 | `2026-12-05T07:23:17.716000Z` | `console` | `default` | error | ReferenceError: Property 'draftSummary' doesn't exist | `{"arguments":[{"message":"Property 'draftSummary' doesn't exist","name":"ReferenceError","stack":"[Filtered]"}]}` |
| 24 | `2026-12-05T07:23:17.750000Z` | `console` | `default` | error | [Startup] error-boundary.caught [object Object] | `{"arguments":["[Startup] error-boundary.caught",{"apiBaseUrl":"http://127.0.0.1:18404/api/v2","appDisplayVersion":"1.5.23","appVersion":"58.0.5","brokerDirectoryBaseUrl":"http://127.0.0.1:18404/api/v2","channel":"","componentStack":"[Filtered]"}]}` |

---
