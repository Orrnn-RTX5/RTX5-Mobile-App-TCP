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
| `7905666263` | Fixed in Live OTA v1.11.16 (+ Native Build #103, + OTA v1.11.17+ HWUI Hardening) | OTA v1.11.16 (Live) + Native Android Build #103 + OTA v1.11.17+ | src/features/chart/ChartScreen.native.tsx, src/features/chart/preview/LiveChartPreview.native.tsx, src/features/company/CompanyScreen.tsx, withRtx5BinaryTcpBridge.js, scripts/patch-webview-android-stability.js, src/utils/sentryIssueFixes.test.ts | Fatal RenderThread SIGSEGV in `libGLESv2_mtk` `glDeleteTextures` (`libwebviewchromium_plat_support` / `libhwui`) on Android 15 (OTA v1.11.15, Build #102). Root cause: forcing and toggling `androidLayerType={foreground ? 'hardware' : 'none'}` allocated an extra offscreen GPU FBO texture on Android WebViews and raced HWUI RenderThread / Chromium DrawGL functor teardown. Universal fix: set `androidLayerType="none"` unconditionally on all Android WebViews (direct HWUI DrawGL GPU acceleration with zero extra FBO churn and lower GPU RAM) and guard `MainActivity.setWebViewsPaused` with `if (!root.isAttachedToWindow) return`. Additionally hardened in OTA v1.11.17+ and Native Android Build #103+ with native `RNCWebView` deferred destroy + `setAndroidLayerType` dedup (`scripts/patch-webview-android-stability.js`), the `MainActivity` v2 marker-upgrade fix ensuring the `isAttachedToWindow` guard actually ships, and the local sync fix. |
| `7905800245` | Hardened in Live OTA v1.11.16 | OTA v1.11.16 (Live) | src/services/sentry.ts, src/ui/components/AndroidKeyboardInsetHost.tsx, src/utils/sentryIssueFixes.test.ts | Unhandled Android Fabric/JNI `UnexpectedNativeTypeException: TypeError: expected dynamic type 'string', but had type 'null'` in `ReadableNativeMap.importKeys` (Android 15, OTA v1.11.15, Build #102). Universal hardening: (1) added `sanitizeSentryContext()` in `src/services/sentry.ts` to strip all `null`/`undefined`/`NaN` entries before `Sentry.setContext` crosses Android `ReadableNativeMap` JNI; (2) short-circuited `AndroidKeyboardInsetHost` `lift` worklet when keyboard height <= 0 and deduplicated finite `bottomInsetShared` writes so Android 15 edge-to-edge startup inset updates do not trigger concurrent Reanimated root `ShadowNode` commits (`ReanimatedCommitHook` / `ShadowTreeCloner`) against React Fabric mounts. |
| `7905924084` | Fixed in Native Android Build #103+ (+ OTA TradeSoundHost Fix) | Native Android Build #103+ + OTA (TradeSoundHost) | MainActivity (v2), MainApplication (v6), ExtraWindowEventListener, RNCWebView, RNCWebViewWrapper, src/ui/components/TradeSoundHost.tsx | Fatal `NullPointerException` in `android.view.ScrollCaptureSearchResults.getTopResult` (`Rect.height()` on null) on Android 12 (`API 31`/`32`). Fixed in Native Android Build #103+ (`MainActivity` v2 + `MainApplication` v6 `ActivityLifecycleCallbacks` + `ExtraWindowEventListener` for Modal dialogs + `RNCWebView`/`RNCWebViewWrapper` `SCROLL_CAPTURE_HINT_EXCLUDE \| SCROLL_CAPTURE_HINT_EXCLUDE_DESCENDANTS`) plus OTA (`TradeSoundHost` non-negative `top: 0, left: 0`). |
| `7906011804` | Hardened in OTA v1.11.17+ (+ Native Build #103+) | OTA v1.11.17+ + Native Android Build #103+ | src/features/chart/components/ChartTapRadialMenu.tsx, src/features/chart/rendering/ChartWebViewHtml.ts, src/features/chart/preview/LiveChartPreview.native.tsx, src/ui/components/TradeSoundHost.tsx, scripts/patch-webview-android-stability.js, MainActivity (v2) | Fatal Android 15 `SIGABRT` (`__android_log_assert` -> `art::Runtime::Abort`) in `libhwui` RenderThread on OTA v1.11.16 / Build #102. Hardened in OTA v1.11.17+ (`ChartTapRadialMenu` removed `renderToHardwareTextureAndroid={visible}` FBO toggle & hidden elevation, `ChartWebViewHtml` gated hidden-tab rAF loops on `!chartRuntimeActive`, `LiveChartPreview` collapses hidden Android canvas to 1x1 on background, `TradeSoundHost` pre-unmount `stopLoading`) plus Native Build #103+ (`scripts/patch-webview-android-stability.js` deferred WebView destroy & `setAndroidLayerType` dedup, `MainActivity` v2 marker-upgrade fix ensuring `isAttachedToWindow` guard ships). |
| `7906493559` | Fixed in Code (OTA Saved-Accounts Structural No-Op & Environment Merge Guard) | Next OTA | src/state/savedAccounts.ts, src/features/settings/AccountsScreen.tsx, tests/crash-guards/sentryFatalCrashGuards.test.ts | React `Maximum update depth exceeded` infinite update loop in `AccountsScreen`. Root cause: `AccountsScreen` compared `(existing.rawGroup ?? '') === undefined` and weaker session environment provenance against higher-authority saved metadata, repeatedly calling `useSavedAccounts.getState().upsertAccount()` which allocated a new `accounts` array reference on every call and re-triggered the effect. Fixes: (1) added a structural no-op guard in `useSavedAccounts.upsertAccount` returning the exact existing `state` reference (zero Zustand listener notifications) when all merged fields match and no newer `lastUsedAt` LRU promotion is requested; (2) normalized `nextRawGroup` to a non-undefined string and computed `effectiveEnvironment` via `mergeAccountEnvironment(previousSavedEnvironment, ...)` in `AccountsScreen.tsx` before the equality check. |
| `7907569039` | Fixed in Code (OTA Android Background ANR Deferral + Native Build #103+ Sync RAM Capability) | Next OTA + Native Android Build #103+ | app/_layout.tsx, src/state/providers/AppProviders.tsx, src/utils/otaCrashRecovery.ts, src/features/chart/ChartScreen.native.tsx, withRtx5BinaryTcpBridge.js, src/utils/devicePerformanceTier.ts, tests/crash-guards/sentryFatalCrashGuards.test.ts | Android 14 Go `Background ANR` caused by synchronous pause/background bursts (AsyncStorage writes, query cache trims, WebView `injectJavaScript`/`clearCache`) contending with `MainActivity.onPause`/`onStop` on low-RAM Android Go hardware that previously lacked Frame-0 sync RAM classification. Fixes: (1) deferred Android `'background'` `flushTerminalJournalStorage()` (`300ms` in `app/_layout.tsx`), `trimInactiveQueryCaches('background')` (`350ms` in `AppProviders.tsx`, cancelled on `'active'`/`'memoryWarning'`), and `clearBootRecord()` (`250ms` in `otaCrashRecovery.ts`); (2) skipped WebView `injectJavaScript` and synchronous `clearCache` on Android `'background'` in `ChartScreen.native.tsx`; (3) enabled post-Sentry RAM probe follow-up for both `'ios'` and `'android'` in `app/_layout.tsx`; (4) added Android `Rtx5BridgeCapabilitiesModule` (`physicalMemoryBytes` + `isLowRamDevice`) in `withRtx5BinaryTcpBridge.js` and unified Frame-0 synchronous `NativeModules.Rtx5BridgeCapabilities` reading in `devicePerformanceTier.ts` for both iOS and Android. |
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
