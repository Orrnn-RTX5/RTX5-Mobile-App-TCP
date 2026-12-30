# RTX5 Mobile App — iOS Sentry Issues Ledger & Complete Diagnostics

> **Purpose of this file:** Single source of truth for ALL **iOS** Sentry issues in `yoforex / rtx5-mobile` (see [SENTRY_ISSUES_ANDROID.md](./SENTRY_ISSUES_ANDROID.md) for Android issues).
> **Device-First Structure:** Every affected device name is listed **first above** before its issue sections and headings so both developers and AI models immediately see **which device has which issue**, inspect the **100% untruncated Sentry crash details** in **Section 4**, compare directly against the codebase, fix every open/regressed bug, and update **Section 3**.
> **Completeness Guarantee:** NOTHING from Sentry is cut down, hidden, or removed — every issue includes full metadata, all tag/device/OS/OTA distributions, all stack frames, all threads, registers, missing symbol diagnostics, all tags, all contexts, all breadcrumbs, and all captured historical events.

---

## 1. Affected iOS Devices & Status Overview (Device-First Map)

### 1.1 Issues By Device Name (Device First -> Issue Headings)

#### Device 1: iPhone 17 (iPhone18,3) — iOS 27.0 (1 Issue, 1 Event)
- [`RTX5-MOBILE-7`](#issue-rtx5-mobile-7) — `fatal` — SIGPIPE: Signal 13, Code 0 (1 event · OTA `1.7.42` · Last Seen `2026-12-08T12:39:17Z`) — **Fixed in Live OTA v1.7.73 (+ Native Build #44)**

#### Device 2: iPhone 11 (iPhone12,1) — iOS 27.2.1 (2 Issues, 5 Events)
- [`RTX5-MOBILE-3`](#issue-rtx5-mobile-3) — `fatal` — SIGPIPE: Signal 13, Code 0 (3 of 4 events on this device · OTA `1.7.1`, `1.6.52`, `1.6.22` · Last Seen `2026-12-08T10:51:37Z`) — **Fixed in Live OTA v1.7.73 (+ Native Build #44)**
- [`RTX5-MOBILE-6`](#issue-rtx5-mobile-6) — `fatal` — SIGPIPE: Signal 13, Code 0 (2 of 3 events on this device · OTA `1.6.51`, `1.6.50` · Last Seen `2026-12-07T11:32:32Z`) — **Fixed in Live OTA v1.7.73 (+ Native Build #44)**

#### Device 3: iPhone 17 Pro Max (iPhone18,2) — iOS 27.2.1 (2 Issues, 2 Events)
- [`RTX5-MOBILE-3`](#issue-rtx5-mobile-3) — `fatal` — SIGPIPE: Signal 13, Code 0 (1 of 4 events on this device · OTA `1.4.46` · Last Seen `2026-12-08T10:51:37Z`) — **Fixed in Live OTA v1.7.73 (+ Native Build #44)**
- [`RTX5-MOBILE-4`](#issue-rtx5-mobile-4) — `fatal` — EXC_BAD_ACCESS: Exception 1, Code 1, Subcode 0 > Attempted to dereference null pointer. (1 event · OTA `1.4.47` · Last Seen `2026-12-04T14:15:39Z`) — **Fixed in Live OTA v1.7.73**

#### Device 4: iPhone 15 (iPhone15,4) — iOS 27.2.1 (3 Issues, 10 Events)
- [`RTX5-MOBILE-6`](#issue-rtx5-mobile-6) — `fatal` — SIGPIPE: Signal 13, Code 0 (1 of 3 events on this device · OTA `1.5.51` · Last Seen `2026-12-07T11:32:32Z`) — **Fixed in Live OTA v1.7.73 (+ Native Build #44)**
- [`RTX5-MOBILE-2`](#issue-rtx5-mobile-2) — `error` — Error: Maximum update depth exceeded. This can happen when a component repeatedly calls setState inside componentWillUpdate or componentDidUpdate. React limits the number of nested updates to prevent infinite loops. (1 event · OTA `1.4.43` · Last Seen `2026-12-03T09:59:16Z`) — **Fixed in Code & Live OTA**
- [`RTX5-MOBILE-1`](#issue-rtx5-mobile-1) — `fatal` — Invariant Violation: `new NativeEventEmitter()` requires a non-null argument. (8 events · OTA None tagged · Last Seen `2026-12-03T09:54:42Z`) — **Fixed in Code & Live OTA**

### 1.2 Quick Reference (AI & Automated Sync Metadata)

```yaml
PLATFORM: "iOS"
FILE_NAME: "SENTRY_ISSUES_IOS.md"
SIBLING_PLATFORM_FILE: "SENTRY_ISSUES_ANDROID.md"
AFFECTED_DEVICES: ["iPhone 17 (iPhone18,3)","iPhone 11 (iPhone12,1)","iPhone 17 Pro Max (iPhone18,2)","iPhone 15 (iPhone15,4)"]
SENTRY_ORG: "yoforex"
SENTRY_PROJECT: "rtx5-mobile"
SENTRY_ISSUES_URL: "https://yoforex.sentry.io/issues/?project=4511568777052160&statsPeriod=90d"
LAST_SYNCED_UTC: "2026-12-09T11:51:14.628Z"
SYNC_SOURCE: "Sentry Live Capture Snapshot (100% Untruncated API Payloads)"
REPO_VERSION: "1.7.74"
LIVE_IOS_OTA_VERSION: "1.7.74"
LIVE_IOS_STORE_BUILD: "v1.1.70 (Build #43, EAS 752f6519-f824-4134-8b61-423aad273c7d)"
TOTAL_IOS_ISSUES: 6
UNRESOLVED_IN_SENTRY_COUNT: 6
TOTAL_EVENTS_COUNT: 18
OPEN_NEEDS_FIX_COUNT: 0
OPEN_NEEDS_FIX_IDS: []
REGRESSED_COUNT: 0
REGRESSED_IDS: []
FIXED_IN_CODE_COUNT: 6
FIXED_IN_CODE_IDS: ["RTX5-MOBILE-7","RTX5-MOBILE-3","RTX5-MOBILE-6","RTX5-MOBILE-4","RTX5-MOBILE-2","RTX5-MOBILE-1"]
SYNC_COMMAND_ALL: "npm run sentry:sync"
SYNC_COMMAND_IOS: "npm run sentry:sync:ios"
```

| Rank | Device Name (Model & OS) | Issue ID | Level / Status | Events / Users | Last Seen (UTC) | OTA / Native Build | Error Summary | AI Fix Status |
| :---: | :--- | :--- | :--- | :---: | :--- | :--- | :--- | :--- |
| #1 | **iPhone 17 (iPhone18,3) · iOS 27.0** | [`RTX5-MOBILE-7`](#issue-rtx5-mobile-7) | `fatal` / `unresolved` | 1 / 1 | `2026-12-08T12:39:17Z` | OTA: 1.7.42 (1) · Build: com.rtx5.trading@1.1.70+43 (1) | SIGPIPE: Signal 13, Code 0 | **Fixed in Live OTA v1.7.73 (+ Native Build #44)** |
| #2 | **iPhone 11 (iPhone12,1) · iOS 27.2.1 & iPhone 17 Pro Max (iPhone18,2) · iOS 27.2.1** | [`RTX5-MOBILE-3`](#issue-rtx5-mobile-3) | `fatal` / `unresolved` | 4 / 2 | `2026-12-08T10:51:37Z` | OTA: 1.7.1 (1), 1.6.52 (1), 1.4.46 (1), 1.6.22 (1) · Build: com.rtx5.trading@1.1.70+43 (4) | SIGPIPE: Signal 13, Code 0 | **Fixed in Live OTA v1.7.73 (+ Native Build #44)** |
| #3 | **iPhone 11 (iPhone12,1) · iOS 27.2.1 & iPhone 15 (iPhone15,4) · iOS 27.2.1** | [`RTX5-MOBILE-6`](#issue-rtx5-mobile-6) | `fatal` / `unresolved` | 3 / 2 | `2026-12-07T11:32:32Z` | OTA: 1.5.51 (1), 1.6.51 (1), 1.6.50 (1) · Build: com.rtx5.trading@1.1.70+43 (3) | SIGPIPE: Signal 13, Code 0 | **Fixed in Live OTA v1.7.73 (+ Native Build #44)** |
| #4 | **iPhone 17 Pro Max (iPhone18,2) · iOS 27.2.1** | [`RTX5-MOBILE-4`](#issue-rtx5-mobile-4) | `fatal` / `unresolved` | 1 / 1 | `2026-12-04T14:15:39Z` | OTA: 1.4.47 (1) · Build: com.rtx5.trading@1.1.70+43 (1) | EXC_BAD_ACCESS: Exception 1, Code 1, Subcode 0 > Attempted to dereference null pointer. | **Fixed in Live OTA v1.7.73** |
| #5 | **iPhone 15 (iPhone15,4) · iOS 27.2.1** | [`RTX5-MOBILE-2`](#issue-rtx5-mobile-2) | `error` / `unresolved` | 1 / 1 | `2026-12-03T09:59:16Z` | OTA: 1.4.43 (1) · Build: com.rtx5.trading@1.1.70+43 (1) | Error: Maximum update depth exceeded. This can happen when a component repeatedly calls setState inside componentWillUpdate or componentDidUpdate. React limits the number of nested updates to prevent infinite loops. | **Fixed in Code & Live OTA** |
| #6 | **iPhone 15 (iPhone15,4) · iOS 27.2.1** | [`RTX5-MOBILE-1`](#issue-rtx5-mobile-1) | `fatal` / `unresolved` | 8 / 1 | `2026-12-03T09:54:42Z` | OTA: None tagged · Build: com.rtx5.trading@1.1.70+43 (8) | Invariant Violation: `new NativeEventEmitter()` requires a non-null argument. | **Fixed in Code & Live OTA** |

---

## 2. Exact Step-by-Step Procedure for AI Models Fixing iOS Sentry Issues

When the user hands you `SENTRY_ISSUES_IOS.md` (or asks to *"fix the iOS Sentry issues"*):

### Step 1 — Refresh Latest Issues (If `SENTRY_ISSUES_TOKEN` Is Configured)
```powershell
npm run sentry:sync:ios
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
| `RTX5-MOBILE-7` | Fixed in Live OTA v1.7.73 (+ Native Build #44) | OTA v1.7.73 (Live) + Native iOS Build #44 | src/utils/apiLatency.ts, src/utils/loopbackBridgeReady.ts, src/state/connectionLatency.ts, src/api/ws/binaryTradeEvents.ts, withRtx5BinaryTcpBridge.js, native/rtx5-mobile-bridge/desktop-clients/clientcore/client.go, src/utils/sentryIssueFixes.test.ts | Fatal SIGPIPE (Signal 13) on iPhone18,3 (iOS 27.0, OTA v1.7.42, App Store binary 1.1.70+43) at the exact millisecond of foreground resume after 10 min sleep with 0 in-flight requests. Root cause: Build #43 predates native signal(SIGPIPE, SIG_IGN) + closeAllLoopbackConns(), AND iOS NSURLSession pooled idle HTTP/1.1 keep-alive loopback (127.0.0.1:18404) sockets across background sleep. OTA fix: applyIosLoopbackConnectionCloseHeader() now sends Connection: close on every iOS loopback HTTP request in timedFetch, waitForLoopbackBridgeReady, connectionLatency, and postAccountSub so Go net/http.Server even on Build #43 closes sockets after each response (~0.08ms loopback connect). Native Build #44 also ignores SIGPIPE across 5 lifecycle hooks, drains all loopback conns on DidEnterBackground, and should upload dSYM (Build #43 missing RTX5 UUID 60b4f2d8-ff11-37c0-bbc9-148a64691503). |
| `RTX5-MOBILE-3` | Fixed in Live OTA v1.7.73 (+ Native Build #44) | OTA v1.7.73 (Live) + Native iOS Build #44 | app/_layout.tsx, src/state/providers/AppProviders.tsx, src/api/orders/orderHistory.ts, src/api/deals.ts, src/utils/apiLatency.ts, src/utils/loopbackBridgeReady.ts, withRtx5BinaryTcpBridge.js, native/rtx5-mobile-bridge/desktop-clients/clientcore/client.go, src/utils/sentryIssueFixes.test.ts | Fatal SIGPIPE (Signal 13, 4 events across iPhone12,1 & iPhone18,2, iOS 27.2.1, OTA v1.4.46-v1.7.1, binary 1.1.70+43; Thread 6 in kernel write, Thread 9 in _sigtramp). Breadcrumbs proved 4 fresh 127.0.0.1:18404 reads (/account, /positions, /account/deals?offset=13000, /account/orders?offset=22000) launched AFTER AppState inactive and were aborted mid-write 10ms later on background. OTA fix: (1) gate setTimedFetchBackgroundSuspended(true) immediately on iOS AppState inactive in app/_layout.tsx and AppProviders.tsx without disconnecting WebSockets; (2) halt multi-page loops in fetchAllAccountOrders() & fetchAccountDealHistory() before launching next 1000-row page when suspended/quiesced; (3) force Connection: close on iOS loopback fetches. Native Build #44 adds process-wide SIGPIPE=SIG_IGN + SuspendMobileBridge closeAllLoopbackConns(). |
| `RTX5-MOBILE-6` | Fixed in Live OTA v1.7.73 (+ Native Build #44) | OTA v1.7.73 (Live) + Native iOS Build #44 | app/_layout.tsx, src/state/providers/AppProviders.tsx, src/utils/apiLatency.ts, src/utils/loopbackBridgeReady.ts, withRtx5BinaryTcpBridge.js, native/rtx5-mobile-bridge/desktop-clients/clientcore/client.go, src/utils/sentryIssueFixes.test.ts | Fatal SIGPIPE (Signal 13, 3 events across iPhone12,1 & iPhone15,4, iOS 27.2.1, OTA v1.5.51-v1.6.51, binary 1.1.70+43; Thread 0 willEnterForeground -> WebKit::ApplicationStateTracker::setIsInBackground, Thread 12 in write). Same root cause as RTX5-MOBILE-7 & RTX5-MOBILE-3: reclaimed loopback 127.0.0.1:18404 socket written during background/foreground transition on Build #43. Fixed by iOS Connection: close loopback header + iOS inactive read gating + waitForLoopbackBridgeReady suspend/quiesce guards (OTA v1.7.73) and native SIGPIPE=SIG_IGN + closeAllLoopbackConns() (Build #44). |
| `RTX5-MOBILE-4` | Fixed in Live OTA v1.7.73 | OTA v1.6.21+ (Hardened Live in OTA v1.7.73) | src/utils/otaSessionQuiesce.ts, src/utils/otaUpdates.ts, src/utils/apiLatency.ts, src/utils/loopbackBridgeReady.ts, src/ui/components/ErrorBoundary.tsx, src/utils/otaCrashRecovery.ts | Fatal EXC_BAD_ACCESS null pointer deref in hermesvm Thread 17 during Updates.reloadAsync() (1 event on iPhone18,2, iOS 27.2.1, OTA v1.4.47 -> v1.5.21) when old reload quiesce took only 1ms leaving active ExpoFetchModule/WebSocket JSI HostObjects finalizing across Hermes teardown. Fixed in v1.6.21+ with setTimedFetchOtaReloadQuiesced(true), bulk abort, and 140ms native teardown settle window; zero recurrences since 2026-12-04. Additionally closed remaining raw-fetch gap in waitForLoopbackBridgeReady() in v1.7.73. |
| `RTX5-MOBILE-2` | Fixed in Code & Live OTA | OTA v1.6.21+ (Live v1.7.73) | src/query/orders.ts, src/query/positions.ts, src/query/deals.ts, src/query/instruments.ts, src/query/account.ts, src/features/history/HistoryScreen.tsx | Maximum update depth exceeded in HistoryScreenInner -> updateStoreInstance (1 event on iPhone15,4, iOS 27.2.1, OTA v1.4.43). Root cause: inline placeholderData callbacks on TanStack Query hooks caused unstable observer subscriptions in React 19 useSyncExternalStore. Fixed by stabilizing placeholderData via useCallback, setting refetchIntervalInBackground: false, and using useShallow on HistoryScreen Zustand selectors; zero recurrences since 2026-12-03. |
| `RTX5-MOBILE-1` | Fixed in Code & Live OTA | OTA v1.4.43+ (Live v1.7.73) | src/state/activeBrokerSession.ts, src/utils/otaSessionPersistence.test.ts | Invariant Violation: new NativeEventEmitter() requires a non-null argument (8 events on iPhone15,4, iOS 27.2.1, OTA v1.4.42). Triggered by readActiveBrokerSessionManifest() importing PushNotificationIOS eagerly when RNCPushNotificationIOS native module was absent. Fixed in v1.4.43+ by lazy/optional native checks and guarded imports; zero recurrences since 2026-12-03. |
| `7903040211` / `7903032228` / `7902117937` / `7883933837` | Fixed in Live OTA v1.11.16 (+ OTA v1.11.17+ Binary Fast-Lane Hardening, Native Build #44 Required) | OTA v1.11.16 (Live) + OTA v1.11.17+ + Native iOS Build #44 | src/api/ws/publicMarketSocketCore.ts, src/api/depth.ts, src/api/ws/quotesSocket/QuotesWebSocketService.ts, src/api/ws/socket.ts, src/api/ws/BrokerRealtimeService.ts, src/api/binaryTcpOrderClient.ts, app/_layout.tsx, src/features/news/NewsScreen.tsx, src/features/news/components/NewsToolbar.tsx, src/features/company/CompanyScreen.tsx, src/features/quotes/QuotesScreen.tsx, withRtx5BinaryTcpBridge.js, src/utils/sentryIssueFixes.test.ts | Fatal background iOS SIGPIPE (Signal 13, Code 0; 29 events / 17 users across shipped App Store binary `com.rtx5.trading@1.1.70+43` on OTA v1.11.15, capturing unrelated Thread #0 frames `__psynch_cvwait`, `mach_msg2_trap`/`_EXExtensionProcessHandle`, and `CA::Display::DisplayLinkItem::dispatch_`). Root cause: (1) shipped native binary Build #43 predates native `signal(SIGPIPE, SIG_IGN)`, `SO_NOSIGPIPE`, `Rtx5SuspendMobileBridge()`, and `closeAllLoopbackConns()` (already built into repo for Native Build #44); (2) remaining JS OTA gaps allowed `publicMarketSocketCore` (`watch()`/pings/subscribes/polls), `depth.ts` unmount `unsubscribe`, `NetInfo` background reconnect callbacks, and native-driver `Animated.loop` (`CADisplayLink`) animations to run across iOS `inactive`/`background` transitions. Closed all remaining JS/OTA gaps + added `UISceneDidActivateNotification` `SIG_IGN` re-assert for Native Build #44. OTA v1.11.17+ additionally added a lifecycle suspension gate + auto-reset to `src/api/binaryTcpOrderClient.ts` persistent fast-lane WebSocket (`ws://127.0.0.1:18404/__rtx5_binary_order_ws`): `isBinaryOrderLifecycleSuspended()` (timed-fetch background/OTA-quiesce gates plus safe RN `AppState?.currentState === 'background'` check) blocks new dials/prewarm, and a lazy `subscribeTimedFetchLifecycle` subscription runs `resetBinaryOrderFastLaneSocket()` the instant suspension engages so no frame is written into a reclaimed iOS socket. Native iOS Build #44+ (REQUIRED for shipped Build #43 fleet — Build #43 lacks native `SIG_IGN`/Go `SO_NOSIGPIPE`/`closeAllLoopbackConns` and cannot be fully fixed by JS OTA alone): fixed the dead `RNSentry` selector wrap (`initNativeSdk:resolve:rejecter:` alongside `reject:`), added `RNSentryStart`/`RNSentrySDK`/`SentrySDK.startWithOptionsObject:` wraps, and expanded `scheduleDeferredSigpipeReassert` to 250ms/1000ms/2500ms. |
| `7907380361` | Fixed in Code (OTA Build #43 Shield + Native Build #44 + iOS 4 GB RAM Optimization) | Next OTA (Build #43 Shield) + Native iOS Build #44 | src/services/sentry.ts, withRtx5BinaryTcpBridge.js, native/rtx5-mobile-bridge/pkg/rtx5-tcp-protocol/crypto_tunnel.go, native/rtx5-mobile-bridge/desktop-clients/vendor/rtx5-tcp-protocol/crypto_tunnel.go, src/utils/devicePerformanceTier.ts, app/(tabs)/{chart,trade,history,settings}.tsx, src/state/providers/AppProviders.tsx, src/features/chart/rendering/ChartWebViewHtml.ts, src/features/quotes/QuotesScreen.tsx, src/features/trade/TradeScreen/TradeScreen.tsx, src/features/history/HistoryScreen.tsx, src/api/ws/quotesSocket/flushPipeline.ts, src/state/tradingState.ts, src/features/trade/PendingOrderScreen.tsx, src/features/auth/DemoAccountScreen.tsx, tests/crash-guards/sentryFatalCrashGuards.test.ts | Fatal iOS `SIGPIPE` (`Signal 13, Code 0`) in `draw_glyphs` on `iPhone 11` (`iOS 26.6.2`, shipped App Store binary `1.1.70 (43)`, `ota_version: 1.11.17`, `Free Memory: 128.8 MiB`). Verified 3-link root cause: (1) shipped Build #43 binary lacks native `signal(SIGPIPE, SIG_IGN)`, Go `SO_NOSIGPIPE`, and `Rtx5SuspendMobileBridge()`; (2) `SentryCrashMonitor_Signal` (armed by `enableNativeCrashHandling: true` on Build #43) overwrote the Go runtime's safe `SIGPIPE` disposition so a closed-socket write terminated the app with Signal 13 while Thread #0 was rendering `draw_glyphs`; (3) severe 4 GB iOS RAM pressure (`128.8 MiB` free) amplified by eager iOS 26 `NativeTabs` mounting and unthrottled iOS caches/lists/canvases increased socket teardown & Jetsam churn. Fixes: (a) **OTA Build #43 Shield:** `resolveEnableNativeCrashHandling()` keeps `enableNative: true` (preserving JS exceptions, breadcrumbs, tags, and native device contexts) while setting `enableNativeCrashHandling: false` (`native_crash_handler=off_legacy_ios_sigpipe`) on legacy iOS binaries `< 44` without `Rtx5BridgeCapabilities.sigpipeGuard`, plus dynamic `maxBreadcrumbs` via `getMemoryBudgetScale()` and reactive `subscribeDeviceMemoryConservation` tagging; (b) **Build #44 Native Hardening:** `withRtx5BinaryTcpBridge.js` swizzles Swift `_TtC6Sentry9SentrySDK` and pure-ObjC `SentrySDKInternal` (`+startWithOptions:`, `+installIntegrations`) re-asserting `rtx5IgnoreSigpipe()` before & after `gOrig*`, exports & force-links `Rtx5BridgeCapabilities` (`sigpipeGuard`, `backgroundSuspend`, `physicalMemoryBytes`) and iOS `Rtx5DeviceAudio` (`playTradeSound:`), and both byte-identical Go `crypto_tunnel.go` files call `setConnNoSigPipe(c)` in `configureTCPSocket`; (c) **iOS 4 GB RAM Optimizations:** Frame-0 sync iOS RAM detection (`hasConfirmedHighRamDevice()`), `LazyTabGate` across all secondary tabs, cross-platform `lowMemoryListThrottling`, dynamic `gcTime` + expanded `isHeavyMemoryQueryHead` + `dataUpdatedAt <= 0` sweeping, iOS hidden Chart canvas collapse, monomorphic hot quote objects (zero `delete`), and `useAppForeground()` interval guards. |
| `7903032228` | Fixed in Code (OTA Foreground-Resume De-Bursting + Native Build #44 Off-Main Audio Session) | Next OTA + Native iOS Build #44 | app/_layout.tsx, src/state/providers/AppProviders.tsx, src/utils/otaUpdates.ts, src/utils/startupWorkGate.ts, src/ui/components/TradeSoundHost.tsx, src/features/chart/ChartScreen.native.tsx, src/services/sentry.ts, withRtx5BinaryTcpBridge.js, tests/crash-guards/sentryFatalCrashGuards.test.ts | iOS `mach_msg2_trap` `App Hang Non Fully Blocked` (event `00d62679`, OTA `1.11.17`, 4.1–4.9s on `background -> active` resume) AND the `981.6–983.6s App Hang Fully Blocked` class (35 events / 11 users on Build `#43`), grouped alongside Build #43 `SIGPIPE` events. Root cause: bursty 0ms foreground-resume work (immediate pending OTA launch check, uncooled speculative startup prewarms, early hidden `WKWebView` audio prewarm, and synchronous `AVAudioSession` CoreAudio Mach IPC on Thread #0 inside `handleForegroundResume`) stacked against UIKit wake layout under Sentry's default 2s AppHang threshold. Fixes: (1) stagger pending launch OTA checks on foreground resume via `foregroundCheckTimer` (`Math.max(OTA_CHECK_DELAY_MS, 2500)`); (2) enforce a `900ms` `FOREGROUND_RESUME_SETTLE_COOLDOWN_MS` gate in `startupWorkGate.ts` on `background -> active`; (3) raise `TradeSoundHost` `AUDIO_HOST_IDLE_PREWARM_MS` to `6_000ms`; (4) set `appHangTimeoutInterval: 5` in `src/services/sentry.ts` to match Android's 5s ANR threshold; (5) dispatch `AVAudioSession` setup off-main (`configureAmbientAudioSessionAsync` on `audioQueue`/`lifecycleQueue`) in Native Build #44 `withRtx5BinaryTcpBridge.js` (Build #43 `SIGPIPE` grouping remains shielded via `resolveEnableNativeCrashHandling()` + Native Build #44 `SIG_IGN`/swizzles). Additional fixes: (6) wired `pauseSentryAppHangTracking()` on iOS `'background'` and 900ms deferred `resumeSentryAppHangTracking()` on `'active'` (keeping `enableAppHangTracking: true` + `appHangTimeoutInterval: 5` intact while suppressing 981s background-sleep watchdog accounting); (7) closed 4 remaining T+0ms iOS foreground-resume bursts (routed NetInfo `'retry'` OTA check through `foregroundCheckTimer`, deferred `recoverLifecycleAbortedActiveQueries()` by 350ms, deferred iOS `TradeSoundHost` pending WKWebView unmount/recovery by 1000ms, and removed the inverted `<2.5s` bootstrap gate on `ChartScreen`'s 450ms resume deferral); (8) Native Build `#44` (off-main `AVAudioSession` + dSYM upload) still required to clear Build `#43`'s synchronous audio IPC stalls. |
| `7881172415` | Fixed in Code (OTA v1.20.0 SIGPIPE Shield & De-Bursting + Next OTA connectionLatency/Startup Race Fix; OTA v1.40.4 External Status Probe & Depth Wake Hardening; Native Build #44 Required for Full 11s Main-Thread Audio Fix & dSYM Upload) | OTA v1.20.0 + OTA v1.40.4 + Native iOS Build #44+ | src/state/connectionLatency.ts, src/api/depth.ts, src/state/providers/AppProviders.tsx, src/utils/startupIoPrewarm.ts, src/services/sentry.ts, withRtx5BinaryTcpBridge.js, src/utils/sentryIssueFixes.test.ts, src/utils/apiLatencyContract.test.ts, tests/crash-guards/sentryFatalCrashGuards.test.ts | `App Hang Fully Blocked: App hanging between 10.9 and 11.7 seconds.` + `SIGPIPE` Signal 13 on `iOS 27.2.1`, App Store Build `#43`, `ota_version: 1.11.16` event `1e68de7d` with post-background `GET https://webterminal.orrnn.com/api/tcp-client/status` breadcrumb. Sample event `1e68de7d` ran on older OTA `1.11.16` + shipped Build `#43` (predating `1.20.0`'s Build `#43` SIGPIPE shield, `appHangTimeoutInterval: 5`, foreground-resume cooldowns, and Build `#44`'s off-main `AVAudioSession`). Verified two root causes: (1) JS/OTA race where `src/state/connectionLatency.ts` never re-checked lifecycle suspension on its `webterminal.orrnn.com/api/tcp-client/status` fallback leg or inside `tryFetchStatus`, and `AppProviders.tsx` initial startup sync did not treat iOS `'inactive'` as suspended — fixed in Next OTA by adding `isAppStateSuspendedForLatencyProbe()`/`isLatencyProbeLifecycleSuspended()` across `tryFetchStatus`, fallback leg, and `startupIoPrewarm.ts`, aborting in-flight probes on suspension, and syncing initial iOS `'inactive'` state in `AppProviders.tsx`; (2) the 10.9–11.7s Fully Blocked main-thread hang (`mach_msg2_trap`) matches Build `#43`'s synchronous `AVAudioSession setCategory:` Mach IPC on Thread #0 — verified already dispatched off-main (`configureAmbientAudioSessionAsync`) across all call sites in Native Build `#44` (`withRtx5BinaryTcpBridge.js`). Shipping Native Build `#44` (with dSYM upload for symbolication; Build `#43` missing RTX5 UUID `60b4f2d8-ff11-37c0-bbc9-148a64691503`) is required to eliminate the Build `#43` native main-thread audio stall. OTA v1.40.4 external status probe & depth wake hardening: `applyIosStatusProbeConnectionCloseHeader` sends `Connection: close` to `webterminal.orrnn.com/api/tcp-client/status` on iOS (fresh socket per probe, never resurrecting an OS-reclaimed pooled `NSURLSession` connection), 2500ms post-resume external fallback suppression (`EXTERNAL_STATUS_RESUME_SUPPRESS_MS`), shared 60s cooldown on the no-session external primary (`EXTERNAL_STATUS_FALLBACK_COOLDOWN_MS`), 350ms stagger on resume/NetInfo-triggered probes (`scheduleResumeStaggeredProbe`), strict iOS `'active'` lifecycle check before every probe leg, and `depth.ts` now awaits `waitForLoopbackBridgeReady` before dialing `127.0.0.1:18404` on background wake (plus 240ms Android wake stagger). Native Build `#44+`: `installSentrySigpipeGuard` activation retry on `handleForegroundResume`/`UISceneDidActivateNotification` (accurately tracked by `gRtx5SentrySigpipeGuardComplete` allowing `reject:` or `rejecter:`) and the `SENTRY_AUTH_TOKEN` dSYM env warning in `scripts/ota/check-eas-env.js`. |
| `7901561802` | Fixed in Code (OTA v1.40.4 AppHang Pause/Resume + Universal UIScrollView/WKWebView Inset Protection) + Native Build #44+ | OTA v1.40.4 + Native iOS Build #44+ | src/services/sentry.ts, app/_layout.tsx, src/features/chart/ChartScreen.native.tsx, src/features/chart/preview/LiveChartPreview.native.tsx, src/features/quotes/QuotesScreen.tsx, src/features/settings/ChartPropertiesScreen.tsx, src/features/settings/JournalScreen/serverJournal/ServerJournalPanel.tsx, src/features/trade/ModifyPositionIosLayout.tsx, src/features/modify-position/ModifyPositionModal.tsx, withRtx5BinaryTcpBridge.js, scripts/ota/check-eas-env.js, tests/crash-guards/sentryFatalCrashGuards.test.ts | `App Hang Fully Blocked (76.2-78.2s)` (`RTX5-MOBILE-C`, 6 events / 5 users on iOS 26 / iPhone 11 & 13, Build `#43`, OTA `1.31.1`, `native_crash_handler=off_legacy_ios_sigpipe`, `-[UIScrollView contentInset]`, Thread #0 `mach_msg2_trap`, `69.8 MiB` free, Low Power Mode). Root cause: Sentry Cocoa V2 timestamps hang events at detection (~5s into freeze) and rewrites duration on frame resume; Thread #0 parked in a Mach/XPC wait entered from a scroll-view/WKWebView layout pass (unprotected Chart/Preview/Settings `ScrollView` & `WKWebView` + unrounded float `measureInWindow` bounds under jetsam pressure & Low Power Mode), compounded by `app/_layout.tsx` not pausing AppHang tracking on iOS `'inactive'`, deferred `Sentry.init` starting unpaused when non-active, and `resumeSentryAppHangTracking` (900ms) firing before `TradeSoundHost` WKWebView recovery (1000ms). OTA v1.40.4: `sentry.ts` pauses AppHang tracking right after `Sentry.init` when iOS `AppState?.currentState !== 'active'`; `app/_layout.tsx` pauses on BOTH iOS `'inactive'` and `'background'` and resumes after 1500ms total (`900ms + 600ms`, strictly after `TradeSoundHost`'s 1000ms recovery); `ChartScreen.native.tsx` (`IOS_ONLY_CHART_WEBVIEW_PROPS`, outer disabled ScrollView, trade-sheet ScrollViews, rounded layout bounds), `LiveChartPreview.native.tsx` (`IOS_ONLY_PREVIEW_WEBVIEW_PROPS`), `QuotesScreen.tsx` watchlist FlatList, `ChartPropertiesScreen.tsx`, `ServerJournalPanel.tsx`, and `ModifyPositionIosLayout.tsx` all set `contentInsetAdjustmentBehavior="never"` and `automaticallyAdjustContentInsets={false}`; `ModifyPositionModal` resume refresh defers 350ms. Native Build `#44+`: off-main `AVAudioSession`, `installSentrySigpipeGuard` retry on foreground/scene activation, `SENTRY_AUTH_TOKEN` EAS secret for dSYM upload (warned by `scripts/ota/check-eas-env.js`) + retro-upload of Build `#43` dSYMs. |
| `7881172415` / `7903032228` / `7920923364` | Fixed in Live OTA v1.75.6 (iOS Cold-Launch 4000ms AppHang Settle Pause + 3500ms Launch OTA Settle Delay) + Native Build `#44+` | Live OTA v1.75.6 + Native iOS Build `#44+` | app/_layout.tsx, src/utils/otaUpdates.ts, tests/crash-guards/sentryFiveIssuesRegression.test.ts | iOS `App Hang Fully Blocked` follow-up on `ota_version: 1.75.5` (`RTX5-MOBILE-3` `#7881172415` 32–34s in `-[_UIPointerInteractionAssistant init]` on `iPhone 13` `D17AP` iOS 27.3 `Low Power Mode: true`; `RTX5-MOBILE-H` `#7903032228` 9–11s in `-[UIView _setContentHuggingPriorities:]` on `iPhone 15` `D37AP` iOS 26.5 `Low Power Mode: true`; plus `RTX5-MOBILE-3P` `#7920923364` 16–18s rotation hang on old `1.50.1` `iPhone 13` iOS 17.4.1, already covered by `v1.70.1` rotation pause). Root cause on `1.75.5`: `ensureSentryInitialized()` armed iOS `SentryAppHangTracker` immediately on Frame 0 during active cold launch while UIKit Auto Layout, session restore, and `expo.updates` manifest check (`1500ms`) ran under Low Power Mode CPU throttling. Fixed in Next OTA by pausing iOS AppHang once across a `4000ms` cold-launch settle window immediately after `ensureSentryInitialized()` in `app/_layout.tsx` (cancelling cleanly on background/inactive) and deferring initial OTA launch check universally to `3500ms` (`OTA_LAUNCH_CHECK_SETTLE_DELAY_MS`) in `src/utils/otaUpdates.ts`. |
| `7923670166` | Fixed in Live OTA v1.90.1 (iOS WKWebView Keyboard Accessory & Text-Interaction Suppression) + Native Build `#44+` | Live OTA v1.90.1 + Native iOS Build `#44+` | src/features/chart/ChartScreen.native.tsx, src/features/chart/preview/LiveChartPreview.native.tsx, src/ui/components/TradeSoundHost.tsx, src/features/company/CompanyScreen.tsx, src/features/chart/rendering/ChartWebViewHtml.ts, tests/crash-guards/sentryFiveIssuesRegression.test.ts | iOS 18.7.10 `App Hang Non Fully Blocked` (`6.2 to 8.2s`, `RTX5-MOBILE-4F`, Build `#43`, OTA `1.85.0` on `iPhone XR` `N841AP`, 2.8 GiB, Low Power Mode, `98.8 MiB` free) in `WebKit -[WKContentView(WKInteraction) cleanUpInteraction]` immediately following `UIKeyboardDidShowNotification` + `_handleMultiTapGesture:`. Root cause: non-text iOS `WKWebView`s (`ChartScreen`, `LiveChartPreview`, `TradeSoundHost`) omitted `hideKeyboardAccessoryView: true` & `keyboardDisplayRequiresUserAction: true`, `CompanyScreen` omitted `contentInsetAdjustmentBehavior: 'never'` / `allowsLinkPreview: false`, and `ChartWebViewHtml.ts` `html, body` lacked `-webkit-user-select: none; -webkit-touch-callout: none`, allowing keyboard & multi-tap focus transitions to trigger synchronous WebContent `cleanUpInteraction` IPC on Thread #0 under Low Power Mode. Fixed in OTA across all 4 iOS WebViews and `ChartWebViewHtml.ts`. |
| `7917867430` / `7901561802` / `7881172415` / `7903032228` | Fixed in Live OTA v1.90.1 (iOS ChartScreen Hidden-Tab Keyboard Guard, Duplicate Keyboard Height Dedupe, Universal Primary ScrollView/FlatList Inset Protection & Universal 20s Conserving OTA Settle) + Native Build `#44+` | Live OTA v1.90.1 + Native iOS Build `#44+` | src/features/chart/ChartScreen.native.tsx, src/ui/components/ActionSheet/ActionSheet.tsx, src/utils/otaUpdates.ts, src/ui/components/Screen.tsx, src/ui/components/SidebarDrawer.tsx, src/features/trade/OrderTicketIosLayout.tsx, src/features/trade/OrderTicketScreen.tsx, src/features/trade/ModifyPositionScreen.tsx, src/features/modify-position/ModifyPositionModal.tsx, src/features/trade/PendingOrderScreen.tsx, src/features/chart/components/ChartTradeFeature.tsx, src/features/settings/ChartPropertiesScreen.tsx, src/features/settings/SettingsScreen/SettingsScreen.tsx, src/features/quotes/QuotesScreen.tsx, src/features/quotes/QuotesSymbolActionSheet.tsx, src/features/settings/AccountsScreen.tsx, src/features/settings/BrokersScreen/BrokersScreen.tsx, src/features/settings/EconomicCalendarScreen/EconomicCalendarScreen.tsx, src/features/news/NewsScreen.tsx, src/features/mail/MailboxScreen.tsx, src/features/auth/LoginAccountScreen.tsx, src/ui/components/Calendar/Calendar.tsx, tests/crash-guards/sentryFiveIssuesRegression.test.ts | Batch #2 iOS App Hang follow-up (`RTX5-MOBILE-3C` `#7917867430` 26.3-28.3s `madvise` hang after 2x `UIKeyboardDidShowNotification` 33ms apart on `iPhone 11` iOS 27.2.1 OTA `1.87.2` `45.6 MiB` free `Thermal: serious`; `RTX5-MOBILE-C` `#7901561802` 24.1-26.1s `-[UIScrollView contentInset]` hang on `iPhone 14` iOS 26.0.1 OTA `1.87.1`; `RTX5-MOBILE-3` `#7881172415` 38.2-40.2s hang 4s after `ota.prefetch_decision (conserving)` on `iPhone 12` iOS 27.0.1 OTA `1.85.0`; `RTX5-MOBILE-H` `#7903032228` 200.8s hang on `iPhone 14 Plus` iOS 26.6.2 OTA `1.84.0`). Fixed in Next OTA: (1) gated retained `ChartScreen.native.tsx` global `keyboardWillShow`/`keyboardWillHide`/`keyboardWillChangeFrame` listeners on `isScreenFocusedRef.current`, moved `Keyboard.scheduleLayoutAnimation(event)` after focus & action-sheet checks, and deduplicated `< 1px` consecutive height updates in `ChartScreen` & `ActionSheet`; (2) applied `contentInsetAdjustmentBehavior="never"` and `automaticallyAdjustContentInsets={false}` across all 21 primary iOS `ScrollView`/`FlatList` files; (3) extended `OTA_CONSERVED_FOREGROUND_SILENT_STAGE_DELAY_MS = 20_000` universally to both Android and iOS conserving (`<= 4.25 GiB`) devices. Native Build `#44+` adds synchronous ObjC `WillResignActive`/`DidEnterBackground` AppHang pause & off-main `AVAudioSession`. |
<!-- SENTRY_FIX_LEDGER_END -->

---

## 4. Complete Untruncated iOS Issue Details — By Device (6 Issues)

### 4.1 Device: iPhone 17 (iPhone18,3) · iOS 27.0

> **Device:** iPhone 17 (iPhone18,3) · iOS 27.0  
> **Issues in this section (1):** `RTX5-MOBILE-7`

<a id="issue-rtx5-mobile-7"></a>
#### 4.1.1 Issue `RTX5-MOBILE-7` — SIGPIPE — -[NSObject isMemberOfClass:]

##### Issue Metadata
| Field | Value |
| :--- | :--- |
| **Device Name(s)** | **iPhone 17 (iPhone18,3) (1)** |
| **Affected OS Versions** | iOS 27.0 |
| **Short ID** | `RTX5-MOBILE-7` |
| **Numeric Issue ID** | `7890384288` |
| **Sentry Permalink** | https://yoforex.sentry.io/issues/7890384288/ |
| **Detected Platform(s)** | `ios` (Sentry platform: `cocoa`) |
| **AI Ledger Status** | **Fixed in Live OTA v1.7.73 (+ Native Build #44)** |
| **Sentry Status / Substatus** | `unresolved` / `new` |
| **Level / Priority** | `fatal` / `high` |
| **Unhandled** | `true` |
| **Total Events / Affected Users** | `1` events / `1` users |
| **First Seen (UTC)** | `2026-12-08T12:39:17Z` |
| **Last Seen (UTC)** | `2026-12-08T12:39:17Z` |
| **Culprit** | `(empty)` |
| **Affected OTA Versions** | 1.7.42 (1) |
| **Affected Native Releases** | com.rtx5.trading@1.1.70+43 (1) |
| **Session Replays** | `0` |

##### Issue Metadata Object (Raw Sentry `issue.metadata`)
```json
{
  "value": "Signal 13, Code 0",
  "type": "SIGPIPE",
  "synthetic": true,
  "function": "-[NSObject isMemberOfClass:]",
  "in_app_frame_mix": "mixed",
  "sdk": {
    "name": "sentry.cocoa.react-native",
    "name_normalized": "sentry.cocoa"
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

##### Complete Tag & Device Distributions (20 tag facets — ALL values included)
| Tag Key | Values (Count) |
| :--- | :--- |
| `environment` | `production` (1) |
| `os` | `iOS 27.0` (1) |
| `event.origin` | `ios` (1) |
| `interface_type` | `exception` (1) |
| `handled` | `no` (1) |
| `os.name` | `iOS` (1) |
| `device` | `iPhone18,3` (1) |
| `device.family` | `iOS` (1) |
| `ota_version` | `1.7.42` (1) |
| `mechanism` | `signal` (1) |
| `dist` | `43` (1) |
| `os.rooted` | `no` (1) |
| `event.environment` | `native` (1) |
| `level` | `fatal` (1) |
| `user` | `id:0ECF8866-211A-44A4-BC5E-CADFE85E171C` (1) |
| `device.class` | `high` (1) |
| `os.build` | `24A437` (1) |
| `device_tier` | `standard` (1) |
| `release` | `com.rtx5.trading@1.1.70+43` (1) |
| `app.device` | `cae8b07bfce1c0454db9d106c12e21f3fea5814b` (1) |

##### Latest Event (Full Details) — iPhone 17 (iPhone18,3) · iOS 27.0 (`aa3501cb816841c0bf81f174a792e16e`)

| Field | Value |
| :--- | :--- |
| **Device & OS** | **iPhone 17 (iPhone18,3) · iOS 27.0** |
| **Event ID** | `aa3501cb816841c0bf81f174a792e16e` |
| **Date Created (UTC)** | `2026-12-08T12:39:17Z` |
| **Date Received (UTC)** | `2026-12-09T09:16:20.396350Z` |
| **Release** | `com.rtx5.trading@1.1.70+43` |
| **Dist (Build)** | `43` |
| **Platform** | `cocoa` |
| **Fingerprints** | `["a72b1b24fbc2b954448c7c8cc5a81ae7"]` |
| **User / Geo** | `{"id":"0ECF8866-211A-44A4-BC5E-CADFE85E171C","email":null,"username":null,"ip_address":null,"name":null,"geo":{"country_code":"IN","city":"Mumbai","region":"India"},"data":null}` |
| **SDK** | `{"name":"sentry.cocoa.react-native","version":"9.29.0"}` |
| **Debug Images Count** | `25` (App/Hermes images listed below) |
| **Attachments** | `[]` |

##### Event Processing Errors / Missing Symbols (dSYMs / Source Maps)
```json
[
  {
    "type": "native_missing_dsym",
    "message": "A required debug information file was missing.",
    "data": {
      "image_path": "/private/var/containers/Bundle/Application/E88BEA15-8E51-4C58-B028-9761E90FA4A5/RTX5.app/RTX5",
      "image_uuid": "60b4f2d8-ff11-37c0-bbc9-148a64691503",
      "message": "None"
    }
  },
  {
    "type": "native_optionally_bundled_dsym",
    "message": "An optional debug information file was missing.",
    "data": {
      "image_path": "/private/var/containers/Bundle/Application/E88BEA15-8E51-4C58-B028-9761E90FA4A5/RTX5.app/Frameworks/React.framework/React",
      "image_uuid": "afca3b15-76c2-3d0c-b121-5b68a29606d6",
      "message": "None"
    }
  },
  {
    "type": "native_optionally_bundled_dsym",
    "message": "An optional debug information file was missing.",
    "data": {
      "image_path": "/private/var/containers/Bundle/Application/E88BEA15-8E51-4C58-B028-9761E90FA4A5/RTX5.app/Frameworks/ReactNativeDependencies.framework/ReactNativeDependencies",
      "image_uuid": "76ebc8b2-984d-359d-b460-618ac9bc41c0",
      "message": "None"
    }
  },
  {
    "type": "native_optionally_bundled_dsym",
    "message": "An optional debug information file was missing.",
    "data": {
      "image_path": "/private/var/containers/Bundle/Application/E88BEA15-8E51-4C58-B028-9761E90FA4A5/RTX5.app/Frameworks/hermesvm.framework/hermesvm",
      "image_uuid": "4fff22fd-64c1-3133-af6a-fb74c1dfff6f",
      "message": "None"
    }
  }
]
```

##### App / Hermes Binary Debug Images (4 app images out of 25 total loaded)
```json
[
  {
    "code_file": "/private/var/containers/Bundle/Application/E88BEA15-8E51-4C58-B028-9761E90FA4A5/RTX5.app/RTX5",
    "debug_id": "60b4f2d8-ff11-37c0-bbc9-148a64691503",
    "image_addr": "0x102014000",
    "image_size": 24051712,
    "debug_status": "missing"
  },
  {
    "code_file": "/private/var/containers/Bundle/Application/E88BEA15-8E51-4C58-B028-9761E90FA4A5/RTX5.app/Frameworks/React.framework/React",
    "debug_id": "afca3b15-76c2-3d0c-b121-5b68a29606d6",
    "image_addr": "0x1075c4000",
    "image_size": 5160960,
    "debug_status": "missing"
  },
  {
    "code_file": "/private/var/containers/Bundle/Application/E88BEA15-8E51-4C58-B028-9761E90FA4A5/RTX5.app/Frameworks/ReactNativeDependencies.framework/ReactNativeDependencies",
    "debug_id": "76ebc8b2-984d-359d-b460-618ac9bc41c0",
    "image_addr": "0x106a1c000",
    "image_size": 606208,
    "debug_status": "missing"
  },
  {
    "code_file": "/private/var/containers/Bundle/Application/E88BEA15-8E51-4C58-B028-9761E90FA4A5/RTX5.app/Frameworks/hermesvm.framework/hermesvm",
    "debug_id": "4fff22fd-64c1-3133-af6a-fb74c1dfff6f",
    "image_addr": "0x108170000",
    "image_size": 2850816,
    "debug_status": "missing"
  }
]
```

##### Exceptions & Complete Stack Traces (1)
**Exception #1: `SIGPIPE`**
- **Value:** Signal 13, Code 0
- **Module:** `—`
- **Thread ID:** `0`
- **Mechanism:**
```json
{
  "type": "signal",
  "synthetic": true,
  "handled": false,
  "data": {
    "relevant_address": "0x000000018ad75b24"
  },
  "meta": {
    "signal": {
      "number": 13,
      "code": 0,
      "name": "SIGPIPE"
    },
    "mach_exception": {
      "exception": 65537,
      "code": 0,
      "subcode": 0
    }
  }
}
```
- **CPU Registers:**
```json
{
  "cpsr": "0x60000400",
  "fp": "0x16dde6e20",
  "lr": "0x1a4bc4d00",
  "pc": "0x18ad75b24",
  "sp": "0x16dde6e00",
  "x0": "0x1114f9130",
  "x1": "0x1ffdab080",
  "x10": "0x1191a5dd8",
  "x11": "0x3ff",
  "x12": "0x1e1",
  "x13": "0x11742de00",
  "x14": "0x2000001f19e4a19",
  "x15": "0x1f19e4a18",
  "x16": "0x1f1822d58",
  "x17": "0x18ad75b24",
  "x18": "0x0",
  "x19": "0x131dcdb60",
  "x2": "0x1f19e4a18",
  "x20": "0x4",
  "x21": "0x0",
  "x22": "0x1114f9130",
  "x23": "0x1114f9130",
  "x24": "0x131dcda40",
  "x25": "0x19f565a80",
  "x26": "0x4",
  "x27": "0x0",
  "x28": "0x4",
  "x3": "0x4",
  "x4": "0x16dde6ee0",
  "x5": "0x0",
  "x6": "0x1",
  "x7": "0xffffffffb00007ff",
  "x8": "0xe034",
  "x9": "0x1ffdab080"
}
```
- **Stack Frames (40 total — ZERO frames omitted):**

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `dyld` | `start` | `—` | `0x18adeb5b4` | `—` | — |
| 1 | **YES** | `/private/var/containers/Bundle/Application/E88BEA15-8E51-4C58-B028-9761E90FA4A5/RTX5.app/RTX5` | `<unknown>` | `—` | `0x1021b7958` | `—` | — |
| 2 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `-[_UIPointerInteractionAssistant init]` | `—` | `0x18f513640` | `—` | — |
| 3 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `UIApplicationMain` | `—` | `0x18f2781c8` | `—` | — |
| 4 | no | `/System/Library/PrivateFrameworks/GraphicsServices.framework/GraphicsServices` | `GSEventRunModal` | `—` | `0x23565cf20` | `—` | — |
| 5 | no | `/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation` | `_CFRunLoopRunSpecificWithOptions` | `—` | `0x18af9a7f0` | `—` | — |
| 6 | no | `/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation` | `__CFRunLoopRun` | `—` | `0x18af9997c` | `—` | — |
| 7 | no | `/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation` | `__CFRunLoopDoBlocks` | `—` | `0x18af99d3c` | `—` | — |
| 8 | no | `/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation` | `__CFRUNLOOP_IS_CALLING_OUT_TO_A_BLOCK__` | `—` | `0x18afe09f0` | `—` | — |
| 9 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `__34-[UIApplication _firstCommitBlock]_block_invoke_2` | `—` | `0x18f35fc2c` | `—` | — |
| 10 | no | `/System/Library/Frameworks/QuartzCore.framework/QuartzCore` | `CA::Transaction::flush` | `—` | `0x18ed69014` | `—` | — |
| 11 | no | `/System/Library/Frameworks/QuartzCore.framework/QuartzCore` | `CA::Transaction::commit` | `—` | `0x18ed687bc` | `—` | — |
| 12 | no | `/System/Library/Frameworks/QuartzCore.framework/QuartzCore` | `CA::Context::commit_transaction` | `—` | `0x18ed693c4` | `—` | — |
| 13 | no | `/System/Library/Frameworks/QuartzCore.framework/QuartzCore` | `CA::Layer::layout_and_display_if_needed` | `—` | `0x18ed6d0f0` | `—` | — |
| 14 | no | `/System/Library/Frameworks/QuartzCore.framework/QuartzCore` | `-[CALayer _display]` | `—` | `0x18ee357c0` | `—` | — |
| 15 | no | `/System/Library/Frameworks/QuartzCore.framework/QuartzCore` | `CA::Layer::display_` | `—` | `0x18ee32dec` | `—` | — |
| 16 | no | `/System/Library/Frameworks/QuartzCore.framework/QuartzCore` | `CABackingStoreUpdate_` | `—` | `0x18ee33048` | `—` | — |
| 17 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `-[UIView(CALayerDelegate) drawLayer:inContext:]` | `—` | `0x18f27b35c` | `—` | — |
| 18 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `UIGraphicsPushContext` | `—` | `0x18f27b4e8` | `—` | — |
| 19 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `UIGraphicsPushContext` | `—` | `0x18f27b7e4` | `—` | — |
| 20 | **YES** | `/private/var/containers/Bundle/Application/E88BEA15-8E51-4C58-B028-9761E90FA4A5/RTX5.app/Frameworks/React.framework/React` | `<unknown>` | `—` | `0x10782bdb8` | `—` | — |
| 21 | **YES** | `/private/var/containers/Bundle/Application/E88BEA15-8E51-4C58-B028-9761E90FA4A5/RTX5.app/Frameworks/React.framework/React` | `<unknown>` | `—` | `0x107883ea0` | `—` | — |
| 22 | **YES** | `/private/var/containers/Bundle/Application/E88BEA15-8E51-4C58-B028-9761E90FA4A5/RTX5.app/Frameworks/React.framework/React` | `<unknown>` | `—` | `0x1078857a0` | `—` | — |
| 23 | no | `/System/Library/PrivateFrameworks/UIFoundation.framework/UIFoundation` | `-[NSTextStorage addLayoutManager:]` | `—` | `0x19f4e0cc0` | `—` | — |
| 24 | no | `/System/Library/PrivateFrameworks/UIFoundation.framework/UIFoundation` | `-[NSLayoutManager setTextStorage:]` | `—` | `0x19f4d8f4c` | `—` | — |
| 25 | no | `/System/Library/PrivateFrameworks/UIFoundation.framework/UIFoundation` | `-[NSLayoutManager(NSPrivate) _markSelfAsDirtyForBackgroundLayout:]` | `—` | `0x19f4ddff0` | `—` | — |
| 26 | no | `/System/Library/PrivateFrameworks/UIFoundation.framework/UIFoundation` | `-[NSLayoutManager(NSPrivate) _fillLayoutHoleAtIndex:desiredNumberOfLines:]` | `—` | `0x19f4bcae4` | `—` | — |
| 27 | no | `/System/Library/PrivateFrameworks/UIFoundation.framework/UIFoundation` | `-[NSLayoutManager(NSPrivate) _fillLayoutHoleForCharacterRange:desiredNumberOfLines:isSoft:]` | `—` | `0x19f4be258` | `—` | — |
| 28 | no | `/System/Library/PrivateFrameworks/UIFoundation.framework/UIFoundation` | `-[NSATSTypesetter layoutCharactersInRange:forLayoutManager:maximumNumberOfLineFragments:]` | `—` | `0x19f4e4c84` | `—` | — |
| 29 | no | `/System/Library/PrivateFrameworks/UIFoundation.framework/UIFoundation` | `-[NSTypesetter layoutCharactersInRange:forLayoutManager:maximumNumberOfLineFragments:]` | `—` | `0x19f4cce18` | `—` | — |
| 30 | no | `/System/Library/PrivateFrameworks/UIFoundation.framework/UIFoundation` | `-[NSTypesetter _layoutGlyphsInLayoutManager:startingAtGlyphIndex:maxNumberOfLineFragments:maxCharacterIndex:nextGlyphIndex:nextCharacterIndex:]` | `—` | `0x19f4da250` | `—` | — |
| 31 | no | `/System/Library/PrivateFrameworks/UIFoundation.framework/UIFoundation` | `-[NSATSTypesetter layoutParagraphAtPoint:]` | `—` | `0x19f4e54bc` | `—` | — |
| 32 | no | `/System/Library/PrivateFrameworks/UIFoundation.framework/UIFoundation` | `-[NSATSTypesetter _layoutLineFragmentStartingWithGlyphAtIndex:characterIndex:atPoint:renderingContext:]` | `—` | `0x19f4b7620` | `—` | — |
| 33 | no | `/System/Library/PrivateFrameworks/UIFoundation.framework/UIFoundation` | `-[NSATSLineFragment layoutForStartingGlyphAtIndex:characterIndex:minPosition:maxPosition:lineFragmentRect:]` | `—` | `0x19f4b63d0` | `—` | — |
| 34 | no | `/System/Library/PrivateFrameworks/UIFoundation.framework/UIFoundation` | `-[NSATSTypesetter _ctTypesetter]` | `—` | `0x19f4b5670` | `—` | — |
| 35 | no | `/System/Library/PrivateFrameworks/UIFoundation.framework/UIFoundation` | `-[NSATSGlyphStorage createCTTypesetter]` | `—` | `0x19f4b52cc` | `—` | — |
| 36 | no | `/System/Library/Frameworks/CoreText.framework/CoreText` | `CTRunCreateMutableRunsWithStorageAndOptions` | `—` | `0x1a4c12604` | `—` | — |
| 37 | no | `/System/Library/Frameworks/CoreText.framework/CoreText` | `TRunEncoder::Encode` | `—` | `0x1a4c03534` | `—` | — |
| 38 | no | `/System/Library/Frameworks/CoreText.framework/CoreText` | `TRun::TRun` | `—` | `0x1a4c0dda4` | `—` | — |
| 39 | no | `/usr/lib/libobjc.A.dylib` | `-[NSObject isMemberOfClass:]` | `—` | `0x18ad75b24` | `—` | — |

##### Threads Dump (37 threads — ALL frames included)
###### Thread `0` (CRASHED, CURRENT) [40 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 9 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 10 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 11 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 12 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 13 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 14 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 15 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 16 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 17 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 18 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 19 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 20 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 21 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 22 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 23 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 24 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 25 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 26 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 27 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 28 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 29 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 30 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 31 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 32 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 33 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 34 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 35 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 36 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 37 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 38 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 39 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `1` [20 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 9 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 10 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 11 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 12 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 13 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 14 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 15 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 16 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 17 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 18 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 19 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `2` [19 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 9 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 10 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 11 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 12 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 13 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 14 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 15 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 16 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 17 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 18 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `3` [10 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 9 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `4` [1 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `5` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `6` [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `7` [14 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 9 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 10 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 11 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 12 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 13 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `8` [8 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `9` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `10` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `11` [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `12` — com.apple.CoreMotion.MotionThread [9 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `13` — JavaScriptCore libpas scavenger [3 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `14` — Log work queue [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `15` — com.apple.NSURLConnectionLoader [9 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `16` [17 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 9 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 10 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 11 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 12 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 13 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 14 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 15 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 16 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `17` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `18` — com.facebook.react.runtime.JavaScript [9 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `19` — hades [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `20` — hades [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `21` [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `22` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `23` — SentryCrash Exception Handler (Secondary) [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `24` — SentryCrash Exception Handler (Primary) [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `25` — io.sentry.app-hang-tracker [6 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `26` — com.facebook.SocketRocket.NetworkThread [10 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 9 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `27` — com.apple.CFSocket.private [2 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `28` — com.apple.UIKit.inProcessAnimationManager [7 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `29` [9 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `30` [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `31` [1 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `32` [1 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `33` [14 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 9 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 10 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 11 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 12 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 13 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `34` [1 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `35` [1 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `36` [1 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

##### All Event Tags (22)
| Tag Key | Value |
| :--- | :--- |
| `app.device` | `cae8b07bfce1c0454db9d106c12e21f3fea5814b` |
| `device` | `iPhone18,3` |
| `device.class` | `high` |
| `device.family` | `iOS` |
| `device_tier` | `standard` |
| `dist` | `43` |
| `environment` | `production` |
| `event.environment` | `native` |
| `event.origin` | `ios` |
| `handled` | `no` |
| `interface_type` | `exception` |
| `level` | `fatal` |
| `mechanism` | `signal` |
| `os` | `iOS 27.0` |
| `os.build` | `24A437` |
| `os.name` | `iOS` |
| `os.rooted` | `no` |
| `ota_version` | `1.7.42` |
| `release` | `com.rtx5.trading@1.1.70+43` |
| `turbo_module.method` | `null` |
| `turbo_module.name` | `null` |
| `user` | `id:0ECF8866-211A-44A4-BC5E-CADFE85E171C` |

##### All Event Contexts (6 context objects — complete JSON)
```json
{
  "app": {
    "app_start_time": "2026-12-08T12:26:14Z",
    "device_app_hash": "cae8b07bfce1c0454db9d106c12e21f3fea5814b",
    "build_type": "app store",
    "app_identifier": "com.rtx5.trading",
    "app_name": "RTX5",
    "app_version": "1.1.70",
    "app_build": "43",
    "in_foreground": true,
    "app_id": "60B4F2D8-FF11-37C0-BBC9-148A64691503",
    "is_active": false,
    "type": "app"
  },
  "device": {
    "family": "iOS",
    "model": "iPhone18,3",
    "model_id": "V57AP",
    "arch": "arm64",
    "screen_width_pixels": 402,
    "screen_height_pixels": 874,
    "simulator": false,
    "memory_size": 8045641728,
    "free_memory": 357056512,
    "usable_memory": 6751846400,
    "locale": "en_IN",
    "low_power_mode": true,
    "type": "device"
  },
  "os": {
    "os": "iOS 27.0",
    "name": "iOS",
    "version": "27.0",
    "build": "24A437",
    "kernel_version": "Darwin Kernel Version 27.0.0: Thu Aug 13 21:41:35 PDT 2026; root:xnu-13432.2.10~2/RELEASE_ARM64_T8150",
    "rooted": false,
    "type": "os"
  },
  "ota_updates": {
    "channel": "yoforex-rtx5",
    "check_automatically": "never",
    "is_embedded_launch": false,
    "is_emergency_launch": false,
    "is_enabled": true,
    "is_using_embedded_assets": false,
    "launch_duration": 12.28,
    "runtime_version": "d2f49cde3b49221dae8d65aa4c2b29b64e3c336c",
    "type": "default",
    "update_id": "0636ad9a-10b3-b47d-2b1b-476e0b3ccebd"
  },
  "rtx5_device": {
    "deviceTier": "standard",
    "fontScale": 1.118,
    "interfaceIdiom": "phone",
    "osVersion": "27.0",
    "otaVersion": "1.7.42",
    "platform": "ios",
    "screenScale": 3,
    "type": "default",
    "windowHeight": 874,
    "windowWidth": 402
  },
  "trace": {
    "trace_id": "3c8a0fb175aa41c88116438667140722",
    "span_id": "2b9db4182b6f4029",
    "status": "unknown",
    "type": "trace"
  }
}
```

##### Sentry Event `_meta` Diagnostics
```json
{
  "entries": {},
  "message": null,
  "user": null,
  "contexts": null,
  "sdk": null,
  "context": null,
  "packages": null,
  "tags": {
    "19": {
      "value": {
        "": {
          "err": [
            [
              "invalid_data",
              {
                "reason": "expected a non-empty value"
              }
            ]
          ]
        }
      }
    },
    "20": {
      "value": {
        "": {
          "err": [
            [
              "invalid_data",
              {
                "reason": "expected a non-empty value"
              }
            ]
          ]
        }
      }
    }
  }
}
```

##### Complete Breadcrumbs Timeline (25 breadcrumbs — ZERO omitted)
| # | Timestamp (UTC) | Category | Type | Level | Message | Data (Full JSON) |
| :---: | :--- | :--- | :--- | :---: | :--- | :--- |
| 0 | `2026-12-08T12:26:40.981000Z` | `http` | `http` | info | — | `{"http.query":"timeframe=M1&limit=3","method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-08T12:26:40.667Z","response_body_size":528,"status_code":200,"url":"http://127.0.0.1:18404/api/v2/candles/GBPUSD"}` |
| 1 | `2026-12-08T12:26:40.982000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/candles/GBPUSD?timeframe=[redacted]&limit=[redacted]"}` |
| 2 | `2026-12-08T12:26:43.958000Z` | `http` | `http` | info | — | `{"http.query":"timeframe=M1&limit=3","method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-08T12:26:43.667Z","response_body_size":528,"status_code":200,"url":"http://127.0.0.1:18404/api/v2/candles/GBPUSD"}` |
| 3 | `2026-12-08T12:26:43.959000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/candles/GBPUSD?timeframe=[redacted]&limit=[redacted]"}` |
| 4 | `2026-12-08T12:26:46.965000Z` | `http` | `http` | info | — | `{"http.query":"timeframe=M1&limit=3","method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-08T12:26:46.667Z","response_body_size":528,"status_code":200,"url":"http://127.0.0.1:18404/api/v2/candles/GBPUSD"}` |
| 5 | `2026-12-08T12:26:46.966000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/candles/GBPUSD?timeframe=[redacted]&limit=[redacted]"}` |
| 6 | `2026-12-08T12:26:47.965000Z` | `ui.lifecycle` | `navigation` | info | — | `{"beingPresented":"false","is_window_rootViewController":"false","parentViewController":"RNSTabBarController","screen":"RNSTabsScreenViewController","title":"Settings","window":"<UIWindow: 0x0000000106fe1db0; opaque = true>","window_isKeyWindow":"true","window_windowLevel":"0.0"}` |
| 7 | `2026-12-08T12:26:50.609000Z` | `ui.lifecycle` | `navigation` | info | — | `{"beingPresented":"false","is_window_rootViewController":"false","parentViewController":"RNSNavigationController","screen":"RNSScreen","title":"settings/memory-performance","window":"<UIWindow: 0x0000000106fe1db0; opaque = true>","window_isKeyWindow":"true","window_windowLevel":"0.0"}` |
| 8 | `2026-12-08T12:27:14.827000Z` | `http` | `http` | info | — | `{"method":"HEAD","reason":"no content","request_body_size":0,"request_start":"2026-12-08T12:27:14.722Z","response_body_size":0,"status_code":204,"url":"https://clients3.google.com/generate_204"}` |
| 9 | `2026-12-08T12:27:14.828000Z` | `fetch` | `http` | info | — | `{"method":"HEAD","status_code":204,"url":"https://clients3.google.com/generate_204"}` |
| 10 | `2026-12-08T12:27:41.209000Z` | `ui.lifecycle` | `navigation` | info | — | `{"beingPresented":"false","is_window_rootViewController":"false","parentViewController":"RNSNavigationController","screen":"RNSScreen","title":"(tabs)","window":"<UIWindow: 0x0000000106fe1db0; opaque = true>","window_isKeyWindow":"true","window_windowLevel":"0.0"}` |
| 11 | `2026-12-08T12:27:41.210000Z` | `ui.lifecycle` | `navigation` | info | — | `{"beingPresented":"false","is_window_rootViewController":"false","parentViewController":"RNSScreen","screen":"RNSTabBarController","window":"<UIWindow: 0x0000000106fe1db0; opaque = true>","window_isKeyWindow":"true","window_windowLevel":"0.0"}` |
| 12 | `2026-12-08T12:27:41.210000Z` | `ui.lifecycle` | `navigation` | info | — | `{"beingPresented":"false","is_window_rootViewController":"false","parentViewController":"RNSTabBarController","screen":"RNSTabsScreenViewController","title":"Settings","window":"<UIWindow: 0x0000000106fe1db0; opaque = true>","window_isKeyWindow":"true","window_windowLevel":"0.0"}` |
| 13 | `2026-12-08T12:27:44.365000Z` | `ui.lifecycle` | `navigation` | info | — | `{"beingPresented":"false","is_window_rootViewController":"false","parentViewController":"RNSNavigationController","screen":"RNSScreen","title":"settings/memory-performance","window":"<UIWindow: 0x0000000106fe1db0; opaque = true>","window_isKeyWindow":"true","window_windowLevel":"0.0"}` |
| 14 | `2026-12-08T12:28:14.942000Z` | `http` | `http` | info | — | `{"method":"HEAD","reason":"no content","request_body_size":0,"request_start":"2026-12-08T12:28:14.832Z","response_body_size":0,"status_code":204,"url":"https://clients3.google.com/generate_204"}` |
| 15 | `2026-12-08T12:28:14.943000Z` | `fetch` | `http` | info | — | `{"method":"HEAD","status_code":204,"url":"https://clients3.google.com/generate_204"}` |
| 16 | `2026-12-08T12:28:34.535000Z` | `ui.lifecycle` | `navigation` | info | — | `{"beingPresented":"false","is_window_rootViewController":"false","parentViewController":"RNSNavigationController","screen":"RNSScreen","title":"(tabs)","window":"<UIWindow: 0x0000000106fe1db0; opaque = true>","window_isKeyWindow":"true","window_windowLevel":"0.0"}` |
| 17 | `2026-12-08T12:28:34.535000Z` | `ui.lifecycle` | `navigation` | info | — | `{"beingPresented":"false","is_window_rootViewController":"false","parentViewController":"RNSScreen","screen":"RNSTabBarController","window":"<UIWindow: 0x0000000106fe1db0; opaque = true>","window_isKeyWindow":"true","window_windowLevel":"0.0"}` |
| 18 | `2026-12-08T12:28:34.535000Z` | `ui.lifecycle` | `navigation` | info | — | `{"beingPresented":"false","is_window_rootViewController":"false","parentViewController":"RNSTabBarController","screen":"RNSTabsScreenViewController","title":"Settings","window":"<UIWindow: 0x0000000106fe1db0; opaque = true>","window_isKeyWindow":"true","window_windowLevel":"0.0"}` |
| 19 | `2026-12-08T12:28:37.258000Z` | `ui.lifecycle` | `navigation` | info | — | `{"beingPresented":"false","is_window_rootViewController":"false","parentViewController":"RNSNavigationController","screen":"RNSScreen","title":"settings/memory-performance","window":"<UIWindow: 0x0000000106fe1db0; opaque = true>","window_isKeyWindow":"true","window_windowLevel":"0.0"}` |
| 20 | `2026-12-08T12:28:40.353000Z` | `app.lifecycle` | `navigation` | info | — | `{"state":"inactive"}` |
| 21 | `2026-12-08T12:28:40.437000Z` | `app.lifecycle` | `navigation` | info | — | `{"state":"active"}` |
| 22 | `2026-12-08T12:28:40.467000Z` | `app.lifecycle` | `navigation` | info | — | `{"state":"inactive"}` |
| 23 | `2026-12-08T12:28:40.473000Z` | `app.lifecycle` | `navigation` | info | — | `{"state":"background"}` |
| 24 | `2026-12-08T12:39:17.216000Z` | `app.lifecycle` | `navigation` | info | — | `{"state":"foreground"}` |

---

### 4.2 Devices: iPhone 11 (iPhone12,1) · iOS 27.2.1 & iPhone 17 Pro Max (iPhone18,2) · iOS 27.2.1

> **Devices:** iPhone 11 (iPhone12,1) · iOS 27.2.1 & iPhone 17 Pro Max (iPhone18,2) · iOS 27.2.1  
> **Issues in this section (1):** `RTX5-MOBILE-3`

<a id="issue-rtx5-mobile-3"></a>
#### 4.2.1 Issue `RTX5-MOBILE-3` — SIGPIPE — ClosedRange<T>.Index

##### Issue Metadata
| Field | Value |
| :--- | :--- |
| **Device Name(s)** | **iPhone 11 (iPhone12,1) (3), iPhone 17 Pro Max (iPhone18,2) (1)** |
| **Affected OS Versions** | iOS 27.2.1 |
| **Short ID** | `RTX5-MOBILE-3` |
| **Numeric Issue ID** | `7881172415` |
| **Sentry Permalink** | https://yoforex.sentry.io/issues/7881172415/ |
| **Detected Platform(s)** | `ios` (Sentry platform: `cocoa`) |
| **AI Ledger Status** | **Fixed in Live OTA v1.7.73 (+ Native Build #44)** |
| **Sentry Status / Substatus** | `unresolved` / `new` |
| **Level / Priority** | `fatal` / `high` |
| **Unhandled** | `true` |
| **Total Events / Affected Users** | `4` events / `2` users |
| **First Seen (UTC)** | `2026-12-03T11:53:27Z` |
| **Last Seen (UTC)** | `2026-12-08T10:51:37Z` |
| **Culprit** | `(empty)` |
| **Affected OTA Versions** | 1.7.1 (1), 1.6.52 (1), 1.4.46 (1), 1.6.22 (1) |
| **Affected Native Releases** | com.rtx5.trading@1.1.70+43 (4) |
| **Session Replays** | `0` |

##### Issue Metadata Object (Raw Sentry `issue.metadata`)
```json
{
  "value": "Signal 13, Code 0",
  "type": "SIGPIPE",
  "synthetic": true,
  "function": "ClosedRange<T>.Index",
  "in_app_frame_mix": "mixed",
  "sdk": {
    "name": "sentry.cocoa.react-native",
    "name_normalized": "sentry.cocoa"
  },
  "initial_priority": 75,
  "title": null
}
```

##### Grouping Info / Hash
```json
[
  "grouping_config",
  "variants"
]
```

##### Complete Tag & Device Distributions (20 tag facets — ALL values included)
| Tag Key | Values (Count) |
| :--- | :--- |
| `app.device` | `8f26fb0331cfee2a22f0165ba49c541dc2636d96` (3), `7e70b9252706a65695e88686199ce73973ef931f` (1) |
| `mechanism` | `signal` (4) |
| `device.family` | `iOS` (4) |
| `event.environment` | `native` (4) |
| `device.class` | `medium` (3), `high` (1) |
| `user` | `id:691F0B52-5BFD-4F14-95F2-BCD7D7DCB717` (3), `id:22BC4F18-A846-4DCE-881E-0CE627A6EA70` (1) |
| `device` | `iPhone12,1` (3), `iPhone18,2` (1) |
| `ota_version` | `1.7.1` (1), `1.6.52` (1), `1.4.46` (1), `1.6.22` (1) |
| `os.build` | `24B156` (4) |
| `os.rooted` | `no` (4) |
| `dist` | `43` (4) |
| `device_tier` | `standard` (4) |
| `event.origin` | `ios` (4) |
| `level` | `fatal` (4) |
| `os.name` | `iOS` (4) |
| `interface_type` | `exception` (4) |
| `environment` | `production` (4) |
| `handled` | `no` (4) |
| `os` | `iOS 27.2.1` (4) |
| `release` | `com.rtx5.trading@1.1.70+43` (4) |

##### Latest Event (Full Details) — iPhone 11 (iPhone12,1) · iOS 27.2.1 (`a6e2fdf31d06412396b6e7a83a81cb05`)

| Field | Value |
| :--- | :--- |
| **Device & OS** | **iPhone 11 (iPhone12,1) · iOS 27.2.1** |
| **Event ID** | `a6e2fdf31d06412396b6e7a83a81cb05` |
| **Date Created (UTC)** | `2026-12-08T10:51:37Z` |
| **Date Received (UTC)** | `2026-12-08T10:51:43.496604Z` |
| **Release** | `com.rtx5.trading@1.1.70+43` |
| **Dist (Build)** | `43` |
| **Platform** | `cocoa` |
| **Fingerprints** | `["ff9f6204ed4d20dfaa5b0fb3a22fbf65"]` |
| **User / Geo** | `{"id":"691F0B52-5BFD-4F14-95F2-BCD7D7DCB717","email":null,"username":null,"ip_address":null,"name":null,"geo":{"country_code":"IN","city":"Amtala","region":"India"},"data":null}` |
| **SDK** | `{"name":"sentry.cocoa.react-native","version":"9.29.0"}` |
| **Debug Images Count** | `26` (App/Hermes images listed below) |
| **Attachments** | `[]` |

##### Event Processing Errors / Missing Symbols (dSYMs / Source Maps)
```json
[
  {
    "type": "native_missing_dsym",
    "message": "A required debug information file was missing.",
    "data": {
      "image_path": "/private/var/containers/Bundle/Application/BAB05AF0-CD92-403D-889D-4991D793BE38/RTX5.app/RTX5",
      "image_uuid": "60b4f2d8-ff11-37c0-bbc9-148a64691503",
      "message": "None"
    }
  },
  {
    "type": "native_optionally_bundled_dsym",
    "message": "An optional debug information file was missing.",
    "data": {
      "image_path": "/private/var/containers/Bundle/Application/BAB05AF0-CD92-403D-889D-4991D793BE38/RTX5.app/Frameworks/React.framework/React",
      "image_uuid": "afca3b15-76c2-3d0c-b121-5b68a29606d6",
      "message": "None"
    }
  },
  {
    "type": "native_optionally_bundled_dsym",
    "message": "An optional debug information file was missing.",
    "data": {
      "image_path": "/private/var/containers/Bundle/Application/BAB05AF0-CD92-403D-889D-4991D793BE38/RTX5.app/Frameworks/ReactNativeDependencies.framework/ReactNativeDependencies",
      "image_uuid": "76ebc8b2-984d-359d-b460-618ac9bc41c0",
      "message": "None"
    }
  },
  {
    "type": "native_optionally_bundled_dsym",
    "message": "An optional debug information file was missing.",
    "data": {
      "image_path": "/private/var/containers/Bundle/Application/BAB05AF0-CD92-403D-889D-4991D793BE38/RTX5.app/Frameworks/hermesvm.framework/hermesvm",
      "image_uuid": "4fff22fd-64c1-3133-af6a-fb74c1dfff6f",
      "message": "None"
    }
  }
]
```

##### App / Hermes Binary Debug Images (4 app images out of 26 total loaded)
```json
[
  {
    "code_file": "/private/var/containers/Bundle/Application/BAB05AF0-CD92-403D-889D-4991D793BE38/RTX5.app/RTX5",
    "debug_id": "60b4f2d8-ff11-37c0-bbc9-148a64691503",
    "image_addr": "0x100aa8000",
    "image_size": 24051712,
    "debug_status": "missing"
  },
  {
    "code_file": "/private/var/containers/Bundle/Application/BAB05AF0-CD92-403D-889D-4991D793BE38/RTX5.app/Frameworks/React.framework/React",
    "debug_id": "afca3b15-76c2-3d0c-b121-5b68a29606d6",
    "image_addr": "0x10502c000",
    "image_size": 5160960,
    "debug_status": "missing"
  },
  {
    "code_file": "/private/var/containers/Bundle/Application/BAB05AF0-CD92-403D-889D-4991D793BE38/RTX5.app/Frameworks/ReactNativeDependencies.framework/ReactNativeDependencies",
    "debug_id": "76ebc8b2-984d-359d-b460-618ac9bc41c0",
    "image_addr": "0x105bd8000",
    "image_size": 606208,
    "debug_status": "missing"
  },
  {
    "code_file": "/private/var/containers/Bundle/Application/BAB05AF0-CD92-403D-889D-4991D793BE38/RTX5.app/Frameworks/hermesvm.framework/hermesvm",
    "debug_id": "4fff22fd-64c1-3133-af6a-fb74c1dfff6f",
    "image_addr": "0x105e94000",
    "image_size": 2850816,
    "debug_status": "missing"
  }
]
```

##### Exceptions & Complete Stack Traces (1)
**Exception #1: `SIGPIPE`**
- **Value:** Signal 13, Code 0
- **Module:** `—`
- **Thread ID:** `0`
- **Mechanism:**
```json
{
  "type": "signal",
  "synthetic": true,
  "handled": false,
  "data": {
    "relevant_address": "0x000000018ea73330"
  },
  "meta": {
    "signal": {
      "number": 13,
      "code": 0,
      "name": "SIGPIPE"
    },
    "mach_exception": {
      "exception": 65537,
      "code": 0,
      "subcode": 0
    }
  }
}
```
- **CPU Registers:**
```json
{
  "cpsr": "0x60000000",
  "fp": "0x16f351f40",
  "lr": "0x19520a2a8",
  "pc": "0x18ea73330",
  "sp": "0x16f351f20",
  "x0": "0x16f351f50",
  "x1": "0x16f352428",
  "x10": "0x11",
  "x11": "0x13c1f5f70",
  "x12": "0x47",
  "x13": "0x0",
  "x14": "0x11",
  "x15": "0x218000111063c10",
  "x16": "0x111063c10",
  "x17": "0xe3ba000111063da8",
  "x18": "0x0",
  "x19": "0x16f351f50",
  "x2": "0x111063d78",
  "x20": "0x1ef0b4f90",
  "x21": "0x16f352428",
  "x22": "0x16f352428",
  "x23": "0x111063d78",
  "x24": "0x111063da8",
  "x25": "0x16f351f50",
  "x26": "0x111063d10",
  "x27": "0x10edc35c0",
  "x28": "0x1ef678fd0",
  "x3": "0x12",
  "x4": "0x7",
  "x5": "0x250",
  "x6": "0x238",
  "x7": "0x0",
  "x8": "0x18ea73414",
  "x9": "0x1ef0b4f90"
}
```
- **Stack Frames (37 total — ZERO frames omitted):**

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `dyld` | `start` | `—` | `0x18d280520` | `—` | — |
| 1 | **YES** | `/private/var/containers/Bundle/Application/BAB05AF0-CD92-403D-889D-4991D793BE38/RTX5.app/RTX5` | `<unknown>` | `—` | `0x100c4b958` | `—` | — |
| 2 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `-[_UIPointerInteractionAssistant init]` | `—` | `0x19189ba2c` | `—` | — |
| 3 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `UIApplicationMain` | `—` | `0x191604aa0` | `—` | — |
| 4 | no | `/System/Library/PrivateFrameworks/GraphicsServices.framework/GraphicsServices` | `GSEventRunModal` | `—` | `0x23a33ef20` | `—` | — |
| 5 | no | `/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation` | `_CFRunLoopRunSpecificWithOptions` | `—` | `0x18d42f7e0` | `—` | — |
| 6 | no | `/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation` | `__CFRunLoopRun` | `—` | `0x18d42e96c` | `—` | — |
| 7 | no | `/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation` | `__CFRunLoopDoBlocks` | `—` | `0x18d42ed2c` | `—` | — |
| 8 | no | `/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation` | `__CFRUNLOOP_IS_CALLING_OUT_TO_A_BLOCK__` | `—` | `0x18d4758a8` | `—` | — |
| 9 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `__34-[UIApplication _firstCommitBlock]_block_invoke_2` | `—` | `0x1916ebab0` | `—` | — |
| 10 | no | `/System/Library/Frameworks/QuartzCore.framework/QuartzCore` | `CA::Transaction::flush` | `—` | `0x1910e8aa4` | `—` | — |
| 11 | no | `/System/Library/Frameworks/QuartzCore.framework/QuartzCore` | `CA::Transaction::commit` | `—` | `0x1910e83a8` | `—` | — |
| 12 | no | `/System/Library/Frameworks/QuartzCore.framework/QuartzCore` | `CA::Context::commit_transaction` | `—` | `0x1910e8e88` | `—` | — |
| 13 | no | `/System/Library/Frameworks/QuartzCore.framework/QuartzCore` | `CA::Layer::layout_and_display_if_needed` | `—` | `0x1910ed1f0` | `—` | — |
| 14 | no | `/System/Library/Frameworks/QuartzCore.framework/QuartzCore` | `CA::Layer::update_if_needed_` | `—` | `0x1910da840` | `—` | — |
| 15 | no | `/System/Library/Frameworks/QuartzCore.framework/QuartzCore` | `CA::Layer::perform_update_` | `—` | `0x1910dac88` | `—` | — |
| 16 | no | `/System/Library/Frameworks/QuartzCore.framework/QuartzCore` | `-[CALayer layoutSublayers]` | `—` | `0x1910db66c` | `—` | — |
| 17 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `-[UIView(CALayerDelegate) layoutSublayersOfLayer:]` | `—` | `0x191553734` | `—` | — |
| 18 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `_UIShouldLogTrackedState` | `—` | `0x191554e24` | `—` | — |
| 19 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `-[UIView _backing_transform3D]` | `—` | `0x1915555f0` | `—` | — |
| 20 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `__swift_closure_destructor.194` | `—` | `0x19170e83c` | `—` | — |
| 21 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `__swift_closure_destructor.194` | `—` | `0x19170e804` | `—` | — |
| 22 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `5UIKit6_GlassV01_B7VariantV17BackgroundContentO` | `—` | `0x19165ce84` | `—` | — |
| 23 | no | `/System/Library/Frameworks/SwiftUICore.framework/SwiftUICore` | `ViewGraphRootValueUpdater.render` | `—` | `0x19522294c` | `—` | — |
| 24 | no | `/System/Library/Frameworks/SwiftUICore.framework/SwiftUICore` | `closure in ViewGraphRootValueUpdater.render` | `—` | `0x19520f080` | `—` | — |
| 25 | no | `/System/Library/Frameworks/SwiftUICore.framework/SwiftUICore` | `ViewGraphRootValueUpdater.updateGraph` | `—` | `0x19522345c` | `—` | — |
| 26 | no | `/System/Library/Frameworks/SwiftUICore.framework/SwiftUICore` | `closure in ViewGraphRootValueUpdater.updateGraph` | `—` | `0x195222cfc` | `—` | — |
| 27 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `_UIUpdateAdaptiveRateNeeded` | `—` | `0x19170cf70` | `—` | — |
| 28 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `_UIObservationTrackingLoggingEnabled` | `—` | `0x191659128` | `—` | — |
| 29 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `_UIUpdateAdaptiveRateNeeded` | `—` | `0x19170d084` | `—` | — |
| 30 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `_UIObservationTrackingLoggingEnabled` | `—` | `0x191658d04` | `—` | — |
| 31 | no | `/System/Library/Frameworks/SwiftUICore.framework/SwiftUICore` | `EnvironmentValues.subscript.setter` | `—` | `0x195209d58` | `—` | — |
| 32 | no | `/System/Library/Frameworks/SwiftUICore.framework/SwiftUICore` | `EnvironmentValues._set<T>` | `—` | `0x195209e38` | `—` | — |
| 33 | no | `/System/Library/Frameworks/SwiftUICore.framework/SwiftUICore` | `PropertyList.subscript.setter` | `—` | `0x19520a190` | `—` | — |
| 34 | no | `/System/Library/Frameworks/SwiftUICore.framework/SwiftUICore` | `PropertyList.prependValue<T>` | `—` | `0x195209f78` | `—` | — |
| 35 | no | `/System/Library/Frameworks/SwiftUICore.framework/SwiftUICore` | `PropertyList.Element.set<T>` | `—` | `0x19520a2a4` | `—` | — |
| 36 | no | `/usr/lib/swift/libswiftCore.dylib` | `ClosedRange<T>.Index` | `—` | `0x18ea73330` | `—` | — |

##### Threads Dump (39 threads — ALL frames included)
###### Thread `0` (CRASHED, CURRENT) [37 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 9 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 10 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 11 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 12 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 13 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 14 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 15 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 16 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 17 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 18 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 19 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 20 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 21 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 22 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 23 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 24 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 25 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 26 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 27 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 28 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 29 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 30 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 31 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 32 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 33 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 34 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 35 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 36 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `1` [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `2` [9 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `3` [1 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `4` [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `5` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `6` [1 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `7` [12 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 9 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 10 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 11 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `8` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `9` [6 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `10` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `11` — com.facebook.SocketRocket.NetworkThread [10 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 9 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `12` — com.apple.NSURLConnectionLoader [9 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `13` — com.apple.CFSocket.private [2 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `14` — com.apple.CoreMotion.MotionThread [9 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `15` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `16` — SentryCrash Exception Handler (Secondary) [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `17` — SentryCrash Exception Handler (Primary) [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `18` — io.sentry.app-hang-tracker [6 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `19` [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `20` — com.facebook.react.runtime.JavaScript [20 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 9 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 10 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 11 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 12 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 13 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 14 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 15 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 16 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 17 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 18 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 19 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `21` — hades [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `22` — hades [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `23` [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `24` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `25` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `26` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `27` [1 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `28` — com.apple.UIKit.inProcessAnimationManager [7 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `29` — Log work queue [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `30` [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `31` [6 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `32` [39 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 9 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 10 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 11 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 12 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 13 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 14 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 15 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 16 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 17 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 18 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 19 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 20 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 21 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 22 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 23 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 24 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 25 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 26 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 27 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 28 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 29 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 30 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 31 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 32 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 33 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 34 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 35 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 36 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 37 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 38 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `33` [7 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `34` [1 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `35` [18 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 9 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 10 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 11 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 12 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 13 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 14 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 15 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 16 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 17 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `36` [1 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `37` [1 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `38` [3 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

##### All Event Tags (22)
| Tag Key | Value |
| :--- | :--- |
| `app.device` | `8f26fb0331cfee2a22f0165ba49c541dc2636d96` |
| `device` | `iPhone12,1` |
| `device.class` | `medium` |
| `device.family` | `iOS` |
| `device_tier` | `standard` |
| `dist` | `43` |
| `environment` | `production` |
| `event.environment` | `native` |
| `event.origin` | `ios` |
| `handled` | `no` |
| `interface_type` | `exception` |
| `level` | `fatal` |
| `mechanism` | `signal` |
| `os` | `iOS 27.2.1` |
| `os.build` | `24B156` |
| `os.name` | `iOS` |
| `os.rooted` | `no` |
| `ota_version` | `1.7.1` |
| `release` | `com.rtx5.trading@1.1.70+43` |
| `turbo_module.method` | `null` |
| `turbo_module.name` | `null` |
| `user` | `id:691F0B52-5BFD-4F14-95F2-BCD7D7DCB717` |

##### All Event Contexts (6 context objects — complete JSON)
```json
{
  "app": {
    "app_start_time": "2026-12-08T10:12:38Z",
    "device_app_hash": "8f26fb0331cfee2a22f0165ba49c541dc2636d96",
    "build_type": "app store",
    "app_identifier": "com.rtx5.trading",
    "app_name": "RTX5",
    "app_version": "1.1.70",
    "app_build": "43",
    "in_foreground": true,
    "app_id": "60B4F2D8-FF11-37C0-BBC9-148A64691503",
    "is_active": false,
    "type": "app"
  },
  "device": {
    "family": "iOS",
    "model": "iPhone12,1",
    "model_id": "N104AP",
    "arch": "arm64",
    "screen_width_pixels": 414,
    "screen_height_pixels": 896,
    "simulator": false,
    "memory_size": 4038508544,
    "free_memory": 85573632,
    "usable_memory": 3259219968,
    "locale": "en_IN",
    "low_power_mode": true,
    "type": "device"
  },
  "os": {
    "os": "iOS 27.2.1",
    "name": "iOS",
    "version": "27.2.1",
    "build": "24B156",
    "kernel_version": "Darwin Kernel Version 27.2.0: Tue Oct 13 21:42:30 PDT 2026; root:xnu-13432.42.3~28/RELEASE_ARM64_T8030",
    "rooted": false,
    "type": "os"
  },
  "ota_updates": {
    "channel": "yoforex-rtx5",
    "check_automatically": "never",
    "is_embedded_launch": false,
    "is_emergency_launch": false,
    "is_enabled": true,
    "is_using_embedded_assets": false,
    "launch_duration": 56.0731,
    "runtime_version": "d2f49cde3b49221dae8d65aa4c2b29b64e3c336c",
    "type": "default",
    "update_id": "3887173e-c236-c4a1-d24a-755088811dc4"
  },
  "rtx5_device": {
    "deviceTier": "standard",
    "fontScale": 1,
    "interfaceIdiom": "phone",
    "osVersion": "27.2.1",
    "otaVersion": "1.7.1",
    "platform": "ios",
    "screenScale": 2,
    "type": "default",
    "windowHeight": 896,
    "windowWidth": 414
  },
  "trace": {
    "trace_id": "384738774659427a80922bc4c569daaa",
    "span_id": "a5bd7c4e3a174f06",
    "status": "unknown",
    "type": "trace"
  }
}
```

##### Sentry Event `_meta` Diagnostics
```json
{
  "entries": {},
  "message": null,
  "user": null,
  "contexts": null,
  "sdk": null,
  "context": null,
  "packages": null,
  "tags": {
    "19": {
      "value": {
        "": {
          "err": [
            [
              "invalid_data",
              {
                "reason": "expected a non-empty value"
              }
            ]
          ]
        }
      }
    },
    "20": {
      "value": {
        "": {
          "err": [
            [
              "invalid_data",
              {
                "reason": "expected a non-empty value"
              }
            ]
          ]
        }
      }
    }
  }
}
```

##### Complete Breadcrumbs Timeline (25 breadcrumbs — ZERO omitted)
| # | Timestamp (UTC) | Category | Type | Level | Message | Data (Full JSON) |
| :---: | :--- | :--- | :--- | :---: | :--- | :--- |
| 0 | `2026-12-08T10:14:45.600000Z` | `http` | `http` | info | — | `{"method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-08T10:14:43.685Z","response_body_size":314,"status_code":200,"url":"http://127.0.0.1:18404/api/v2/account/200034"}` |
| 1 | `2026-12-08T10:14:45.604000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/account/200034"}` |
| 2 | `2026-12-08T10:14:48.686000Z` | `http` | `http` | info | — | `{"http.query":"limit=1000&offset=11000","method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-08T10:14:41.980Z","response_body_size":375720,"status_code":200,"url":"http://127.0.0.1:18404/api/v2/account/deals"}` |
| 3 | `2026-12-08T10:14:49.288000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/account/deals?limit=[redacted]&offset=[redacted]"}` |
| 4 | `2026-12-08T10:14:49.920000Z` | `app.lifecycle` | `navigation` | info | — | `{"state":"inactive"}` |
| 5 | `2026-12-08T10:14:49.943000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/account/orders?limit=[redacted]&offset=[redacted]"}` |
| 6 | `2026-12-08T10:14:50.090000Z` | `http` | `http` | info | — | `{"http.query":"limit=1000&offset=12000","method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-08T10:14:43.398Z","response_body_size":375725,"status_code":200,"url":"http://127.0.0.1:18404/api/v2/account/deals"}` |
| 7 | `2026-12-08T10:14:50.159000Z` | `app.lifecycle` | `navigation` | info | — | `{"state":"active"}` |
| 8 | `2026-12-08T10:14:50.205000Z` | `http` | `http` | info | — | `{"http.query":"limit=1000&offset=21000","method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-08T10:14:45.620Z","response_body_size":262876,"status_code":200,"url":"http://127.0.0.1:18404/api/v2/account/orders"}` |
| 9 | `2026-12-08T10:14:50.224000Z` | `app.lifecycle` | `navigation` | info | — | `{"state":"inactive"}` |
| 10 | `2026-12-08T10:14:50.234000Z` | `app.lifecycle` | `navigation` | info | — | `{"state":"background"}` |
| 11 | `2026-12-08T10:14:50.243000Z` | `http` | `http` | info | — | `{"http.query":"limit=1000&offset=12000","method":"GET","request_body_size":0,"request_start":"2026-12-08T10:14:48.711Z","response_body_size":0,"url":"http://127.0.0.1:18404/api/v2/account/deals"}` |
| 12 | `2026-12-08T10:14:50.244000Z` | `http` | `http` | info | — | `{"method":"GET","request_body_size":0,"request_start":"2026-12-08T10:14:49.923Z","response_body_size":0,"url":"http://127.0.0.1:18404/api/v2/account/200034"}` |
| 13 | `2026-12-08T10:14:50.244000Z` | `http` | `http` | info | — | `{"method":"GET","request_body_size":0,"request_start":"2026-12-08T10:14:49.923Z","response_body_size":0,"url":"http://127.0.0.1:18404/api/v2/positions/200034"}` |
| 14 | `2026-12-08T10:14:50.245000Z` | `http` | `http` | info | — | `{"http.query":"limit=1000&offset=13000","method":"GET","request_body_size":0,"request_start":"2026-12-08T10:14:50.111Z","response_body_size":0,"url":"http://127.0.0.1:18404/api/v2/account/deals"}` |
| 15 | `2026-12-08T10:14:50.245000Z` | `http` | `http` | info | — | `{"http.query":"limit=1000&offset=22000","method":"GET","request_body_size":0,"request_start":"2026-12-08T10:14:50.229Z","response_body_size":0,"url":"http://127.0.0.1:18404/api/v2/account/orders"}` |
| 16 | `2026-12-08T10:14:50.633000Z` | `fetch` | `http` | error | — | `{"method":"GET","url":"http://127.0.0.1:18404/api/v2/account/deals?limit=[redacted]&offset=[redacted]"}` |
| 17 | `2026-12-08T10:14:50.634000Z` | `fetch` | `http` | error | — | `{"method":"GET","url":"http://127.0.0.1:18404/api/v2/account/200034"}` |
| 18 | `2026-12-08T10:14:50.634000Z` | `fetch` | `http` | error | — | `{"method":"GET","url":"http://127.0.0.1:18404/api/v2/positions/200034"}` |
| 19 | `2026-12-08T10:14:50.721000Z` | `fetch` | `http` | error | — | `{"method":"GET","url":"http://127.0.0.1:18404/api/v2/account/deals?limit=[redacted]&offset=[redacted]"}` |
| 20 | `2026-12-08T10:14:50.721000Z` | `fetch` | `http` | error | — | `{"method":"GET","url":"http://127.0.0.1:18404/api/v2/account/orders?limit=[redacted]&offset=[redacted]"}` |
| 21 | `2026-12-08T10:14:51.365000Z` | `device.connectivity` | `connectivity` | info | — | `{"connectivity":"wifi"}` |
| 22 | `2026-12-08T10:14:51.456000Z` | `http` | `http` | info | — | `{"method":"HEAD","reason":"no content","request_body_size":0,"request_start":"2026-12-08T10:14:51.367Z","response_body_size":0,"status_code":204,"url":"https://clients3.google.com/generate_204"}` |
| 23 | `2026-12-08T10:14:51.458000Z` | `fetch` | `http` | info | — | `{"method":"HEAD","status_code":204,"url":"https://clients3.google.com/generate_204"}` |
| 24 | `2026-12-08T10:51:37.781000Z` | `app.lifecycle` | `navigation` | info | — | `{"state":"foreground"}` |

##### Older / Historical Events (3 additional full event payloads)

###### Historical Event #2 of 4 — iPhone 11 (iPhone12,1) · iOS 27.2.1 (`efa61bf796a348798a678e14339ecd52`)

| Field | Value |
| :--- | :--- |
| **Device & OS** | **iPhone 11 (iPhone12,1) · iOS 27.2.1** |
| **Event ID** | `efa61bf796a348798a678e14339ecd52` |
| **Date Created (UTC)** | `2026-12-07T12:03:56Z` |
| **Date Received (UTC)** | `2026-12-08T06:52:23.146954Z` |
| **Release** | `com.rtx5.trading@1.1.70+43` |
| **Dist (Build)** | `43` |
| **Platform** | `—` |
| **Fingerprints** | `[]` |
| **User / Geo** | `{"id":"691F0B52-5BFD-4F14-95F2-BCD7D7DCB717","email":null,"username":null,"ip_address":null,"name":null,"geo":{"country_code":"IN","city":"Kolkata","region":"India"},"data":null}` |
| **SDK** | `—` |
| **Attachments** | `[]` |

##### Exceptions & Complete Stack Traces (1)
**Exception #1: `SIGPIPE`**
- **Value:** Signal 13, Code 0
- **Module:** `—`
- **Thread ID:** `0`
- **Mechanism:**
```json
{
  "type": "signal",
  "synthetic": true,
  "handled": false,
  "data": {
    "relevant_address": "0x00000002499bccd4"
  },
  "meta": {
    "signal": {
      "number": 13,
      "code": 0,
      "name": "SIGPIPE"
    },
    "mach_exception": {
      "exception": 65537,
      "code": 0,
      "subcode": 0
    }
  }
}
```
- **Stack Frames (11 total — ZERO frames omitted):**

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 9 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 10 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

##### Threads Dump (28 threads — ALL frames included)
###### Thread `0` (CRASHED) [11 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 9 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 10 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `1` [17 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 9 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 10 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 11 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 12 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 13 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 14 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 15 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 16 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `2` [6 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `4` [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `5` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `6` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `7` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `8` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `9` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `10` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `11` — com.facebook.SocketRocket.NetworkThread [10 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 9 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `12` — com.apple.NSURLConnectionLoader [9 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `13` — com.apple.CoreMotion.MotionThread [9 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `15` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `16` — SentryCrash Exception Handler (Secondary) [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `17` — SentryCrash Exception Handler (Primary) [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `18` — io.sentry.app-hang-tracker [6 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `19` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `21` — com.facebook.react.runtime.JavaScript [9 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `22` — hades [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `23` — hades [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `24` [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `27` [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `28` [14 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 9 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 10 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 11 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 12 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 13 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `32` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `33` [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `35` [19 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 9 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 10 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 11 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 12 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 13 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 14 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 15 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 16 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 17 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 18 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `39` — AudioSession - RootQueue [19 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 9 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 10 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 11 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 12 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 13 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 14 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 15 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 16 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 17 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 18 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

##### All Event Tags (22)
| Tag Key | Value |
| :--- | :--- |
| `app.device` | `8f26fb0331cfee2a22f0165ba49c541dc2636d96` |
| `device` | `iPhone12,1` |
| `device.class` | `medium` |
| `device.family` | `iOS` |
| `device_tier` | `standard` |
| `dist` | `43` |
| `environment` | `production` |
| `event.environment` | `native` |
| `event.origin` | `ios` |
| `handled` | `no` |
| `interface_type` | `exception` |
| `level` | `fatal` |
| `mechanism` | `signal` |
| `os` | `iOS 27.2.1` |
| `os.build` | `24B156` |
| `os.name` | `iOS` |
| `os.rooted` | `no` |
| `ota_version` | `1.6.52` |
| `release` | `com.rtx5.trading@1.1.70+43` |
| `turbo_module.method` | `null` |
| `turbo_module.name` | `null` |
| `user` | `id:691F0B52-5BFD-4F14-95F2-BCD7D7DCB717` |

##### All Event Contexts (6 context objects — complete JSON)
```json
{
  "app": {
    "app_start_time": "2026-12-07T12:01:48Z",
    "device_app_hash": "8f26fb0331cfee2a22f0165ba49c541dc2636d96",
    "build_type": "app store",
    "app_identifier": "com.rtx5.trading",
    "app_name": "RTX5",
    "app_version": "1.1.70",
    "app_build": "43",
    "in_foreground": false,
    "app_id": "60B4F2D8-FF11-37C0-BBC9-148A64691503",
    "is_active": false,
    "type": "app"
  },
  "device": {
    "family": "iOS",
    "model": "iPhone12,1",
    "model_id": "N104AP",
    "arch": "arm64",
    "screen_width_pixels": 414,
    "screen_height_pixels": 896,
    "simulator": false,
    "memory_size": 4038508544,
    "free_memory": 319438848,
    "usable_memory": 3416096768,
    "locale": "en_IN",
    "low_power_mode": true,
    "type": "device"
  },
  "os": {
    "os": "iOS 27.2.1",
    "name": "iOS",
    "version": "27.2.1",
    "build": "24B156",
    "kernel_version": "Darwin Kernel Version 27.2.0: Tue Oct 13 21:42:30 PDT 2026; root:xnu-13432.42.3~28/RELEASE_ARM64_T8030",
    "rooted": false,
    "type": "os"
  },
  "ota_updates": {
    "channel": "yoforex-rtx5",
    "check_automatically": "never",
    "is_embedded_launch": false,
    "is_emergency_launch": false,
    "is_enabled": true,
    "is_using_embedded_assets": false,
    "launch_duration": 73.2603,
    "runtime_version": "d2f49cde3b49221dae8d65aa4c2b29b64e3c336c",
    "type": "default",
    "update_id": "0249aa2b-083e-14f5-6467-3694ff512be0"
  },
  "rtx5_device": {
    "deviceTier": "standard",
    "fontScale": 1,
    "interfaceIdiom": "phone",
    "osVersion": "27.2.1",
    "otaVersion": "1.6.52",
    "platform": "ios",
    "screenScale": 2,
    "type": "default",
    "windowHeight": 896,
    "windowWidth": 414
  },
  "trace": {
    "trace_id": "b8e802ecf98247ff95c260b15a402f3a",
    "span_id": "47ae7eb9b8ff4285",
    "status": "unknown",
    "type": "trace"
  }
}
```

##### Complete Breadcrumbs Timeline (25 breadcrumbs — ZERO omitted)
| # | Timestamp (UTC) | Category | Type | Level | Message | Data (Full JSON) |
| :---: | :--- | :--- | :--- | :---: | :--- | :--- |
| 0 | `2026-12-07T12:03:52.873000Z` | `http` | `http` | info | — | `{"http.query":"limit=1000&offset=8000","method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-07T12:03:50.339Z","response_body_size":375764,"status_code":200,"url":"http://127.0.0.1:18404/api/v2/account/deals"}` |
| 1 | `2026-12-07T12:03:52.881000Z` | `http` | `http` | info | — | `{"http.query":"limit=1000&offset=24000","method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-07T12:03:50.537Z","response_body_size":360997,"status_code":200,"url":"http://127.0.0.1:18404/api/v2/account/deals"}` |
| 2 | `2026-12-07T12:03:52.941000Z` | `app.lifecycle` | `navigation` | info | — | `{"state":"active"}` |
| 3 | `2026-12-07T12:03:53.092000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/account/deals?limit=[redacted]&offset=[redacted]"}` |
| 4 | `2026-12-07T12:03:53.105000Z` | `app.lifecycle` | `navigation` | info | — | `{"state":"inactive"}` |
| 5 | `2026-12-07T12:03:53.136000Z` | `http` | `http` | info | — | `{"method":"GET","request_body_size":0,"request_start":"2026-12-07T12:03:53.036Z","response_body_size":0,"url":"http://127.0.0.1:18404/api/tcp-client/status"}` |
| 6 | `2026-12-07T12:03:53.137000Z` | `app.lifecycle` | `navigation` | info | — | `{"state":"background"}` |
| 7 | `2026-12-07T12:03:53.144000Z` | `http` | `http` | info | — | `{"http.query":"from=1788869029&to=1796645029&limit=1000","method":"GET","request_body_size":0,"request_start":"2026-12-07T12:03:49.346Z","response_body_size":0,"url":"http://127.0.0.1:18404/api/v2/positions/200034/history"}` |
| 8 | `2026-12-07T12:03:53.159000Z` | `http` | `http` | info | — | `{"http.query":"limit=1000&offset=28000","method":"GET","request_body_size":0,"request_start":"2026-12-07T12:03:51.940Z","response_body_size":0,"url":"http://127.0.0.1:18404/api/v2/account/deals"}` |
| 9 | `2026-12-07T12:03:53.160000Z` | `http` | `http` | info | — | `{"http.query":"limit=1000&offset=33000","method":"GET","request_body_size":0,"request_start":"2026-12-07T12:03:52.620Z","response_body_size":0,"url":"http://127.0.0.1:18404/api/v2/account/deals"}` |
| 10 | `2026-12-07T12:03:53.162000Z` | `http` | `http` | info | — | `{"http.query":"limit=1000&offset=4000","method":"GET","request_body_size":0,"request_start":"2026-12-07T12:03:52.625Z","response_body_size":0,"url":"http://127.0.0.1:18404/api/v2/account/deals"}` |
| 11 | `2026-12-07T12:03:53.162000Z` | `http` | `http` | info | — | `{"http.query":"limit=1000&offset=9000","method":"GET","request_body_size":0,"request_start":"2026-12-07T12:03:52.890Z","response_body_size":0,"url":"http://127.0.0.1:18404/api/v2/account/deals"}` |
| 12 | `2026-12-07T12:03:53.163000Z` | `http` | `http` | info | — | `{"http.query":"limit=1000&offset=25000","method":"GET","request_body_size":0,"request_start":"2026-12-07T12:03:53.038Z","response_body_size":0,"url":"http://127.0.0.1:18404/api/v2/account/deals"}` |
| 13 | `2026-12-07T12:03:53.462000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/account/deals?limit=[redacted]&offset=[redacted]"}` |
| 14 | `2026-12-07T12:03:53.558000Z` | `http` | `http` | info | — | `{"http.query":"limit=1000&offset=14000","method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-07T12:03:51.394Z","response_body_size":360853,"status_code":200,"url":"http://127.0.0.1:18404/api/v2/account/deals"}` |
| 15 | `2026-12-07T12:03:53.573000Z` | `http` | `http` | info | — | `{"http.query":"limit=1000&offset=1000","method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-07T12:03:51.411Z","response_body_size":359699,"status_code":200,"url":"http://127.0.0.1:18404/api/v2/account/deals"}` |
| 16 | `2026-12-07T12:03:53.636000Z` | `fetch` | `http` | error | — | `{"method":"GET","url":"http://127.0.0.1:18404/api/tcp-client/status"}` |
| 17 | `2026-12-07T12:03:53.636000Z` | `fetch` | `http` | error | — | `{"method":"GET","url":"http://127.0.0.1:18404/api/v2/positions/200034/history?from=[redacted]&to=[redacted]&limit=[redacted]"}` |
| 18 | `2026-12-07T12:03:53.636000Z` | `fetch` | `http` | error | — | `{"method":"GET","url":"http://127.0.0.1:18404/api/v2/account/deals?limit=[redacted]&offset=[redacted]"}` |
| 19 | `2026-12-07T12:03:53.636000Z` | `fetch` | `http` | error | — | `{"method":"GET","url":"http://127.0.0.1:18404/api/v2/account/deals?limit=[redacted]&offset=[redacted]"}` |
| 20 | `2026-12-07T12:03:53.636000Z` | `fetch` | `http` | error | — | `{"method":"GET","url":"http://127.0.0.1:18404/api/v2/account/deals?limit=[redacted]&offset=[redacted]"}` |
| 21 | `2026-12-07T12:03:53.637000Z` | `fetch` | `http` | error | — | `{"method":"GET","url":"http://127.0.0.1:18404/api/v2/account/deals?limit=[redacted]&offset=[redacted]"}` |
| 22 | `2026-12-07T12:03:53.653000Z` | `fetch` | `http` | error | — | `{"method":"GET","url":"http://127.0.0.1:18404/api/v2/account/deals?limit=[redacted]&offset=[redacted]"}` |
| 23 | `2026-12-07T12:03:54.716000Z` | `http` | `http` | info | — | `{"method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-07T12:01:54.742Z","response_body_size":28486593,"status_code":200,"url":"http://127.0.0.1:18404/api/v2/positions/200034"}` |
| 24 | `2026-12-07T12:03:56.521000Z` | `http` | `http` | info | — | `{"method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-07T12:01:56.273Z","response_body_size":27000832,"status_code":200,"url":"http://127.0.0.1:18404/api/v2/positions/200034"}` |

###### Historical Event #3 of 4 — iPhone 11 (iPhone12,1) · iOS 27.2.1 (`81e5530cd83846a4a48ababd1e873fa7`)

| Field | Value |
| :--- | :--- |
| **Device & OS** | **iPhone 11 (iPhone12,1) · iOS 27.2.1** |
| **Event ID** | `81e5530cd83846a4a48ababd1e873fa7` |
| **Date Created (UTC)** | `2026-12-07T07:32:59Z` |
| **Date Received (UTC)** | `2026-12-07T07:34:04.145629Z` |
| **Release** | `com.rtx5.trading@1.1.70+43` |
| **Dist (Build)** | `43` |
| **Platform** | `—` |
| **Fingerprints** | `[]` |
| **User / Geo** | `{"id":"691F0B52-5BFD-4F14-95F2-BCD7D7DCB717","email":null,"username":null,"ip_address":null,"name":null,"geo":{"country_code":"IN","city":"Kolkata","region":"India"},"data":null}` |
| **SDK** | `—` |
| **Attachments** | `[]` |

##### Exceptions & Complete Stack Traces (1)
**Exception #1: `SIGPIPE`**
- **Value:** Signal 13, Code 0
- **Module:** `—`
- **Thread ID:** `0`
- **Mechanism:**
```json
{
  "type": "signal",
  "synthetic": true,
  "handled": false,
  "data": {
    "relevant_address": "0x00000002499bcae8"
  },
  "meta": {
    "signal": {
      "number": 13,
      "code": 0,
      "name": "SIGPIPE"
    },
    "mach_exception": {
      "exception": 65537,
      "code": 0,
      "subcode": 0
    }
  }
}
```
- **Stack Frames (24 total — ZERO frames omitted):**

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 9 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 10 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 11 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 12 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 13 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 14 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 15 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 16 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 17 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 18 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 19 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 20 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 21 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 22 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 23 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

##### Threads Dump (24 threads — ALL frames included)
###### Thread `0` (CRASHED) [24 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 9 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 10 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 11 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 12 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 13 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 14 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 15 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 16 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 17 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 18 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 19 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 20 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 21 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 22 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 23 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `1` [10 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 9 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `2` [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `3` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `4` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `5` [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `6` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `7` [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `8` [10 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 9 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `9` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `10` — SentryCrash Exception Handler (Secondary) [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `11` — SentryCrash Exception Handler (Primary) [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `12` — io.sentry.app-hang-tracker [6 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `13` — com.apple.NSURLConnectionLoader [9 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `15` — com.apple.CoreMotion.MotionThread [9 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `16` — com.facebook.SocketRocket.NetworkThread [10 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 9 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `18` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `19` — com.facebook.react.runtime.JavaScript [20 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 9 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 10 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 11 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 12 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 13 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 14 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 15 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 16 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 17 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 18 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 19 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `20` — hades [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `21` — hades [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `22` [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `23` [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `25` [12 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 9 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 10 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 11 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `26` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

##### All Event Tags (22)
| Tag Key | Value |
| :--- | :--- |
| `app.device` | `8f26fb0331cfee2a22f0165ba49c541dc2636d96` |
| `device` | `iPhone12,1` |
| `device.class` | `medium` |
| `device.family` | `iOS` |
| `device_tier` | `standard` |
| `dist` | `43` |
| `environment` | `production` |
| `event.environment` | `native` |
| `event.origin` | `ios` |
| `handled` | `no` |
| `interface_type` | `exception` |
| `level` | `fatal` |
| `mechanism` | `signal` |
| `os` | `iOS 27.2.1` |
| `os.build` | `24B156` |
| `os.name` | `iOS` |
| `os.rooted` | `no` |
| `ota_version` | `1.6.22` |
| `release` | `com.rtx5.trading@1.1.70+43` |
| `turbo_module.method` | `null` |
| `turbo_module.name` | `null` |
| `user` | `id:691F0B52-5BFD-4F14-95F2-BCD7D7DCB717` |

##### All Event Contexts (6 context objects — complete JSON)
```json
{
  "app": {
    "app_start_time": "2026-12-07T06:41:47Z",
    "device_app_hash": "8f26fb0331cfee2a22f0165ba49c541dc2636d96",
    "build_type": "app store",
    "app_identifier": "com.rtx5.trading",
    "app_name": "RTX5",
    "app_version": "1.1.70",
    "app_build": "43",
    "in_foreground": false,
    "app_id": "60B4F2D8-FF11-37C0-BBC9-148A64691503",
    "is_active": false,
    "type": "app"
  },
  "device": {
    "family": "iOS",
    "model": "iPhone12,1",
    "model_id": "N104AP",
    "arch": "arm64",
    "screen_width_pixels": 414,
    "screen_height_pixels": 896,
    "simulator": false,
    "memory_size": 4038508544,
    "free_memory": 120569856,
    "usable_memory": 3579805696,
    "locale": "en_IN",
    "low_power_mode": false,
    "type": "device"
  },
  "os": {
    "os": "iOS 27.2.1",
    "name": "iOS",
    "version": "27.2.1",
    "build": "24B156",
    "kernel_version": "Darwin Kernel Version 27.2.0: Tue Oct 13 21:42:30 PDT 2026; root:xnu-13432.42.3~28/RELEASE_ARM64_T8030",
    "rooted": false,
    "type": "os"
  },
  "ota_updates": {
    "channel": "yoforex-rtx5",
    "check_automatically": "never",
    "is_embedded_launch": false,
    "is_emergency_launch": false,
    "is_enabled": true,
    "is_using_embedded_assets": false,
    "launch_duration": 36.0324,
    "runtime_version": "d2f49cde3b49221dae8d65aa4c2b29b64e3c336c",
    "type": "default",
    "update_id": "dbed6f06-5f68-3194-ae9d-3fe112fdd2dc"
  },
  "rtx5_device": {
    "deviceTier": "standard",
    "fontScale": 1,
    "interfaceIdiom": "phone",
    "osVersion": "27.2.1",
    "otaVersion": "1.6.22",
    "platform": "ios",
    "screenScale": 2,
    "type": "default",
    "windowHeight": 896,
    "windowWidth": 414
  },
  "trace": {
    "trace_id": "888d0f22b59d49248254e7978501d7be",
    "span_id": "cbda6a19225b4c79",
    "status": "unknown",
    "type": "trace"
  }
}
```

##### Complete Breadcrumbs Timeline (25 breadcrumbs — ZERO omitted)
| # | Timestamp (UTC) | Category | Type | Level | Message | Data (Full JSON) |
| :---: | :--- | :--- | :--- | :---: | :--- | :--- |
| 0 | `2026-12-07T07:07:36.692000Z` | `http` | `http` | info | — | `{"method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-07T07:07:36.502Z","response_body_size":319,"status_code":200,"url":"http://127.0.0.1:18404/api/v2/account/200034"}` |
| 1 | `2026-12-07T07:07:36.693000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/account/200034"}` |
| 2 | `2026-12-07T07:08:06.883000Z` | `http` | `http` | info | — | `{"method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-07T07:08:06.700Z","response_body_size":319,"status_code":200,"url":"http://127.0.0.1:18404/api/v2/account/200034"}` |
| 3 | `2026-12-07T07:08:06.885000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/account/200034"}` |
| 4 | `2026-12-07T07:08:12.593000Z` | `device.event` | `system` | info | — | `{"action":"BATTERY_STATE_CHANGE","level":45,"plugged":true}` |
| 5 | `2026-12-07T07:08:33.214000Z` | `http` | `http` | info | — | `{"method":"HEAD","reason":"no content","request_body_size":0,"request_start":"2026-12-07T07:08:33.163Z","response_body_size":0,"status_code":204,"url":"https://clients3.google.com/generate_204"}` |
| 6 | `2026-12-07T07:08:33.215000Z` | `fetch` | `http` | info | — | `{"method":"HEAD","status_code":204,"url":"https://clients3.google.com/generate_204"}` |
| 7 | `2026-12-07T07:08:37.072000Z` | `http` | `http` | info | — | `{"method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-07T07:08:36.895Z","response_body_size":318,"status_code":200,"url":"http://127.0.0.1:18404/api/v2/account/200034"}` |
| 8 | `2026-12-07T07:08:37.074000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/account/200034"}` |
| 9 | `2026-12-07T07:09:07.281000Z` | `http` | `http` | info | — | `{"method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-07T07:09:07.096Z","response_body_size":319,"status_code":200,"url":"http://127.0.0.1:18404/api/v2/account/200034"}` |
| 10 | `2026-12-07T07:09:07.282000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/account/200034"}` |
| 11 | `2026-12-07T07:09:31.870000Z` | `device.event` | `system` | info | — | `{"action":"BATTERY_STATE_CHANGE","level":45,"plugged":false}` |
| 12 | `2026-12-07T07:09:31.947000Z` | `device.event` | `system` | info | — | `{"action":"BATTERY_STATE_CHANGE","level":45,"plugged":true}` |
| 13 | `2026-12-07T07:09:32.601000Z` | `device.event` | `system` | info | — | `{"action":"BATTERY_STATE_CHANGE","level":45,"plugged":false}` |
| 14 | `2026-12-07T07:09:33.272000Z` | `http` | `http` | info | — | `{"method":"HEAD","reason":"no content","request_body_size":0,"request_start":"2026-12-07T07:09:33.225Z","response_body_size":0,"status_code":204,"url":"https://clients3.google.com/generate_204"}` |
| 15 | `2026-12-07T07:09:33.274000Z` | `fetch` | `http` | info | — | `{"method":"HEAD","status_code":204,"url":"https://clients3.google.com/generate_204"}` |
| 16 | `2026-12-07T07:09:34.909000Z` | `device.event` | `system` | info | — | `{"action":"BATTERY_STATE_CHANGE","level":45,"plugged":true}` |
| 17 | `2026-12-07T07:09:37.482000Z` | `http` | `http` | info | — | `{"method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-07T07:09:37.295Z","response_body_size":319,"status_code":200,"url":"http://127.0.0.1:18404/api/v2/account/200034"}` |
| 18 | `2026-12-07T07:09:37.493000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/account/200034"}` |
| 19 | `2026-12-07T07:09:52.835000Z` | `app.lifecycle` | `navigation` | info | — | `{"state":"inactive"}` |
| 20 | `2026-12-07T07:09:52.886000Z` | `device.event` | `system` | info | — | `{"action":"BATTERY_STATE_CHANGE","level":45,"plugged":false}` |
| 21 | `2026-12-07T07:09:53.394000Z` | `device.event` | `system` | info | — | `{"action":"BATTERY_STATE_CHANGE","level":45,"plugged":true}` |
| 22 | `2026-12-07T07:09:53.713000Z` | `app.lifecycle` | `navigation` | info | — | `{"state":"active"}` |
| 23 | `2026-12-07T07:09:56.579000Z` | `app.lifecycle` | `navigation` | info | — | `{"state":"inactive"}` |
| 24 | `2026-12-07T07:09:57.331000Z` | `app.lifecycle` | `navigation` | info | — | `{"state":"background"}` |

###### Historical Event #4 of 4 — iPhone 17 Pro Max (iPhone18,2) · iOS 27.2.1 (`d593f3fa8628416e9151414481e03110`)

| Field | Value |
| :--- | :--- |
| **Device & OS** | **iPhone 17 Pro Max (iPhone18,2) · iOS 27.2.1** |
| **Event ID** | `d593f3fa8628416e9151414481e03110` |
| **Date Created (UTC)** | `2026-12-03T11:53:27Z` |
| **Date Received (UTC)** | `2026-12-03T20:19:26.579459Z` |
| **Release** | `com.rtx5.trading@1.1.70+43` |
| **Dist (Build)** | `43` |
| **Platform** | `—` |
| **Fingerprints** | `[]` |
| **User / Geo** | `{"id":"22BC4F18-A846-4DCE-881E-0CE627A6EA70","email":null,"username":null,"ip_address":null,"name":null,"geo":{"country_code":"IN","city":"Kolkata","region":"India"},"data":null}` |
| **SDK** | `—` |
| **Attachments** | `[]` |

##### Exceptions & Complete Stack Traces (1)
**Exception #1: `SIGPIPE`**
- **Value:** Signal 13, Code 0
- **Module:** `—`
- **Thread ID:** `0`
- **Mechanism:**
```json
{
  "type": "signal",
  "synthetic": true,
  "handled": false,
  "data": {
    "relevant_address": "0x00000001927af920"
  },
  "meta": {
    "signal": {
      "number": 13,
      "code": 0,
      "name": "SIGPIPE"
    },
    "mach_exception": {
      "exception": 65537,
      "code": 0,
      "subcode": 0
    }
  }
}
```
- **Stack Frames (19 total — ZERO frames omitted):**

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 9 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 10 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 11 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 12 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 13 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 14 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 15 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 16 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 17 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 18 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

##### Threads Dump (24 threads — ALL frames included)
###### Thread `0` (CRASHED) [19 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 9 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 10 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 11 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 12 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 13 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 14 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 15 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 16 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 17 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 18 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `1` [10 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 9 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `2` [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `3` [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `4` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `5` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `6` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `7` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `8` — com.apple.NSURLConnectionLoader [9 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `9` — com.facebook.SocketRocket.NetworkThread [10 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 9 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `11` — com.apple.CoreMotion.MotionThread [9 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `12` [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `13` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `16` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `18` [23 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 9 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 10 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 11 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 12 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 13 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 14 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 15 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 16 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 17 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 18 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 19 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 20 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 21 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 22 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `21` — com.facebook.react.runtime.JavaScript [9 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `22` — hades [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `23` — hades [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `24` [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `25` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `26` — SentryCrash Exception Handler (Secondary) [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `27` — SentryCrash Exception Handler (Primary) [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `28` — io.sentry.app-hang-tracker [6 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `30` [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

##### All Event Tags (22)
| Tag Key | Value |
| :--- | :--- |
| `app.device` | `7e70b9252706a65695e88686199ce73973ef931f` |
| `device` | `iPhone18,2` |
| `device.class` | `high` |
| `device.family` | `iOS` |
| `device_tier` | `standard` |
| `dist` | `43` |
| `environment` | `production` |
| `event.environment` | `native` |
| `event.origin` | `ios` |
| `handled` | `no` |
| `interface_type` | `exception` |
| `level` | `fatal` |
| `mechanism` | `signal` |
| `os` | `iOS 27.2.1` |
| `os.build` | `24B156` |
| `os.name` | `iOS` |
| `os.rooted` | `no` |
| `ota_version` | `1.4.46` |
| `release` | `com.rtx5.trading@1.1.70+43` |
| `turbo_module.method` | `null` |
| `turbo_module.name` | `null` |
| `user` | `id:22BC4F18-A846-4DCE-881E-0CE627A6EA70` |

##### All Event Contexts (6 context objects — complete JSON)
```json
{
  "app": {
    "app_start_time": "2026-12-03T11:29:22Z",
    "device_app_hash": "7e70b9252706a65695e88686199ce73973ef931f",
    "build_type": "app store",
    "app_identifier": "com.rtx5.trading",
    "app_name": "RTX5",
    "app_version": "1.1.70",
    "app_build": "43",
    "in_foreground": false,
    "is_active": false,
    "type": "app"
  },
  "device": {
    "family": "iOS",
    "model": "iPhone18,2",
    "model_id": "V54AP",
    "arch": "arm64",
    "screen_width_pixels": 440,
    "screen_height_pixels": 956,
    "simulator": false,
    "memory_size": 12263407616,
    "free_memory": 399671296,
    "usable_memory": 11073667072,
    "locale": "en_IN",
    "low_power_mode": false,
    "type": "device"
  },
  "os": {
    "os": "iOS 27.2.1",
    "name": "iOS",
    "version": "27.2.1",
    "build": "24B156",
    "kernel_version": "Darwin Kernel Version 27.2.0: Tue Oct 13 21:26:58 PDT 2026; root:xnu-13432.42.3~28/RELEASE_ARM64_T8150",
    "rooted": false,
    "type": "os"
  },
  "ota_updates": {
    "channel": "yoforex-rtx5",
    "check_automatically": "never",
    "is_embedded_launch": false,
    "is_emergency_launch": false,
    "is_enabled": true,
    "is_using_embedded_assets": false,
    "launch_duration": 18.9025,
    "runtime_version": "d2f49cde3b49221dae8d65aa4c2b29b64e3c336c",
    "type": "default",
    "update_id": "7532e654-87ca-ddcc-2c77-c2cbb58d6d4a"
  },
  "rtx5_device": {
    "deviceTier": "standard",
    "fontScale": 0.823,
    "interfaceIdiom": "phone",
    "osVersion": "27.2.1",
    "otaVersion": "1.4.46",
    "platform": "ios",
    "screenScale": 3,
    "type": "default",
    "windowHeight": 956,
    "windowWidth": 440
  },
  "trace": {
    "trace_id": "858ca5455dbb42dc919756fa8b16ce83",
    "span_id": "c79ba5b9a8ff4073",
    "status": "unknown",
    "type": "trace"
  }
}
```

##### Complete Breadcrumbs Timeline (25 breadcrumbs — ZERO omitted)
| # | Timestamp (UTC) | Category | Type | Level | Message | Data (Full JSON) |
| :---: | :--- | :--- | :--- | :---: | :--- | :--- |
| 0 | `2026-12-03T11:29:31.277000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/tcp-client/status"}` |
| 1 | `2026-12-03T11:29:31.532000Z` | `device.orientation` | `navigation` | info | — | `{"position":"portrait"}` |
| 2 | `2026-12-03T11:29:32.218000Z` | `http` | `http` | info | — | `{"http.query":"timeframe=M15&limit=500","method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-03T11:29:31.304Z","response_body_size":43147,"status_code":200,"url":"http://127.0.0.1:18404/api/v2/candles/XAUUSD"}` |
| 3 | `2026-12-03T11:29:32.239000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/candles/XAUUSD?timeframe=[redacted]&limit=[redacted]"}` |
| 4 | `2026-12-03T11:29:32.250000Z` | `http` | `http` | info | — | `{"http.query":"timeframe=M15&limit=3","method":"GET","request_body_size":0,"request_start":"2026-12-03T11:29:32.218Z","response_body_size":0,"url":"http://127.0.0.1:18404/api/v2/candles/XAUUSD"}` |
| 5 | `2026-12-03T11:29:32.251000Z` | `fetch` | `http` | error | — | `{"method":"GET","url":"http://127.0.0.1:18404/api/v2/candles/XAUUSD?timeframe=[redacted]&limit=[redacted]"}` |
| 6 | `2026-12-03T11:29:32.812000Z` | `ui.lifecycle` | `navigation` | info | — | `{"beingPresented":"false","is_window_rootViewController":"false","parentViewController":"RNSTabBarController","screen":"RNSTabsScreenViewController","title":"Trade","window":"<UIWindow: 0x000000010a42d860; opaque = true>","window_isKeyWindow":"true","window_windowLevel":"0.0"}` |
| 7 | `2026-12-03T11:29:32.883000Z` | `http` | `http` | info | — | `{"http.query":"timeframe=M15&limit=3","method":"GET","request_body_size":0,"request_start":"2026-12-03T11:29:32.857Z","response_body_size":0,"url":"http://127.0.0.1:18404/api/v2/candles/XAUUSD"}` |
| 8 | `2026-12-03T11:29:32.889000Z` | `fetch` | `http` | error | — | `{"method":"GET","url":"http://127.0.0.1:18404/api/v2/candles/XAUUSD?timeframe=[redacted]&limit=[redacted]"}` |
| 9 | `2026-12-03T11:29:33.574000Z` | `device.orientation` | `navigation` | info | — | `{"position":"portrait"}` |
| 10 | `2026-12-03T11:29:34.124000Z` | `ui.lifecycle` | `navigation` | info | — | `{"beingPresented":"false","is_window_rootViewController":"false","parentViewController":"RNSTabBarController","screen":"RNSTabsScreenViewController","title":"Quotes","window":"<UIWindow: 0x000000010a42d860; opaque = true>","window_isKeyWindow":"true","window_windowLevel":"0.0"}` |
| 11 | `2026-12-03T11:29:34.199000Z` | `http` | `http` | info | — | `{"method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-03T11:29:34.198Z","response_body_size":781,"status_code":200,"url":"http://127.0.0.1:18404/api/tcp-client/status"}` |
| 12 | `2026-12-03T11:29:34.199000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/tcp-client/status"}` |
| 13 | `2026-12-03T11:29:34.775000Z` | `device.orientation` | `navigation` | info | — | `{"position":"portrait"}` |
| 14 | `2026-12-03T11:29:38.417000Z` | `device.orientation` | `navigation` | info | — | `{"position":"portrait"}` |
| 15 | `2026-12-03T11:29:39.338000Z` | `device.orientation` | `navigation` | info | — | `{"position":"portrait"}` |
| 16 | `2026-12-03T11:29:44.208000Z` | `http` | `http` | info | — | `{"method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-03T11:29:44.206Z","response_body_size":781,"status_code":200,"url":"http://127.0.0.1:18404/api/tcp-client/status"}` |
| 17 | `2026-12-03T11:29:44.213000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/tcp-client/status"}` |
| 18 | `2026-12-03T11:29:46.699000Z` | `device.orientation` | `navigation` | info | — | `{"position":"portrait"}` |
| 19 | `2026-12-03T11:29:47.660000Z` | `app.lifecycle` | `navigation` | info | — | `{"state":"inactive"}` |
| 20 | `2026-12-03T11:29:47.713000Z` | `app.lifecycle` | `navigation` | info | — | `{"state":"active"}` |
| 21 | `2026-12-03T11:29:47.730000Z` | `http` | `http` | info | — | `{"method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-03T11:29:47.719Z","response_body_size":782,"status_code":200,"url":"http://127.0.0.1:18404/api/tcp-client/status"}` |
| 22 | `2026-12-03T11:29:47.739000Z` | `app.lifecycle` | `navigation` | info | — | `{"state":"inactive"}` |
| 23 | `2026-12-03T11:29:47.742000Z` | `app.lifecycle` | `navigation` | info | — | `{"state":"background"}` |
| 24 | `2026-12-03T11:29:47.860000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/tcp-client/status"}` |

---

### 4.3 Devices: iPhone 11 (iPhone12,1) · iOS 27.2.1 & iPhone 15 (iPhone15,4) · iOS 27.2.1

> **Devices:** iPhone 11 (iPhone12,1) · iOS 27.2.1 & iPhone 15 (iPhone15,4) · iOS 27.2.1  
> **Issues in this section (1):** `RTX5-MOBILE-6`

<a id="issue-rtx5-mobile-6"></a>
#### 4.3.1 Issue `RTX5-MOBILE-6` — SIGPIPE — WebKit::ApplicationStateTracker::setIsInBackground

##### Issue Metadata
| Field | Value |
| :--- | :--- |
| **Device Name(s)** | **iPhone 11 (iPhone12,1) (2), iPhone 15 (iPhone15,4) (1)** |
| **Affected OS Versions** | iOS 27.2.1 |
| **Short ID** | `RTX5-MOBILE-6` |
| **Numeric Issue ID** | `7883933837` |
| **Sentry Permalink** | https://yoforex.sentry.io/issues/7883933837/ |
| **Detected Platform(s)** | `ios` (Sentry platform: `cocoa`) |
| **AI Ledger Status** | **Fixed in Live OTA v1.7.73 (+ Native Build #44)** |
| **Sentry Status / Substatus** | `unresolved` / `new` |
| **Level / Priority** | `fatal` / `high` |
| **Unhandled** | `true` |
| **Total Events / Affected Users** | `3` events / `2` users |
| **First Seen (UTC)** | `2026-12-05T08:42:41Z` |
| **Last Seen (UTC)** | `2026-12-07T11:32:32Z` |
| **Culprit** | `(empty)` |
| **Affected OTA Versions** | 1.5.51 (1), 1.6.51 (1), 1.6.50 (1) |
| **Affected Native Releases** | com.rtx5.trading@1.1.70+43 (3) |
| **Session Replays** | `0` |

##### Issue Metadata Object (Raw Sentry `issue.metadata`)
```json
{
  "value": "Signal 13, Code 0",
  "type": "SIGPIPE",
  "synthetic": true,
  "function": "WebKit::ApplicationStateTracker::setIsInBackground",
  "in_app_frame_mix": "mixed",
  "sdk": {
    "name": "sentry.cocoa.react-native",
    "name_normalized": "sentry.cocoa"
  },
  "initial_priority": 75,
  "title": null
}
```

##### Grouping Info / Hash
```json
[
  "grouping_config",
  "variants"
]
```

##### Complete Tag & Device Distributions (20 tag facets — ALL values included)
| Tag Key | Values (Count) |
| :--- | :--- |
| `event.origin` | `ios` (3) |
| `user` | `id:691F0B52-5BFD-4F14-95F2-BCD7D7DCB717` (2), `id:BB2D3525-C264-4B20-BE1E-A5769CEE7F16` (1) |
| `device.family` | `iOS` (3) |
| `os.name` | `iOS` (3) |
| `os.build` | `24B156` (3) |
| `os.rooted` | `no` (3) |
| `handled` | `no` (3) |
| `release` | `com.rtx5.trading@1.1.70+43` (3) |
| `os` | `iOS 27.2.1` (3) |
| `environment` | `production` (3) |
| `device` | `iPhone12,1` (2), `iPhone15,4` (1) |
| `ota_version` | `1.5.51` (1), `1.6.51` (1), `1.6.50` (1) |
| `interface_type` | `exception` (3) |
| `device.class` | `medium` (2), `high` (1) |
| `mechanism` | `signal` (3) |
| `level` | `fatal` (3) |
| `event.environment` | `native` (3) |
| `dist` | `43` (3) |
| `app.device` | `8f26fb0331cfee2a22f0165ba49c541dc2636d96` (2), `ebfe0ab54cfcfbec5a36057e6e928cc3070cc5ce` (1) |
| `device_tier` | `standard` (3) |

##### Latest Event (Full Details) — iPhone 11 (iPhone12,1) · iOS 27.2.1 (`d4253292aaa24d508afe732794b2f925`)

| Field | Value |
| :--- | :--- |
| **Device & OS** | **iPhone 11 (iPhone12,1) · iOS 27.2.1** |
| **Event ID** | `d4253292aaa24d508afe732794b2f925` |
| **Date Created (UTC)** | `2026-12-07T11:32:32Z` |
| **Date Received (UTC)** | `2026-12-07T12:01:49.398334Z` |
| **Release** | `com.rtx5.trading@1.1.70+43` |
| **Dist (Build)** | `43` |
| **Platform** | `cocoa` |
| **Fingerprints** | `["97dbc2ed321a4546676f5873a909a1ca"]` |
| **User / Geo** | `{"id":"691F0B52-5BFD-4F14-95F2-BCD7D7DCB717","email":null,"username":null,"ip_address":null,"name":null,"geo":{"country_code":"IN","city":"Kolkata","region":"India"},"data":null}` |
| **SDK** | `{"name":"sentry.cocoa.react-native","version":"9.29.0"}` |
| **Debug Images Count** | `27` (App/Hermes images listed below) |
| **Attachments** | `[]` |

##### Event Processing Errors / Missing Symbols (dSYMs / Source Maps)
```json
[
  {
    "type": "native_missing_dsym",
    "message": "A required debug information file was missing.",
    "data": {
      "image_path": "/private/var/containers/Bundle/Application/BAB05AF0-CD92-403D-889D-4991D793BE38/RTX5.app/RTX5",
      "image_uuid": "60b4f2d8-ff11-37c0-bbc9-148a64691503",
      "message": "None"
    }
  },
  {
    "type": "native_optionally_bundled_dsym",
    "message": "An optional debug information file was missing.",
    "data": {
      "image_path": "/private/var/containers/Bundle/Application/BAB05AF0-CD92-403D-889D-4991D793BE38/RTX5.app/Frameworks/React.framework/React",
      "image_uuid": "afca3b15-76c2-3d0c-b121-5b68a29606d6",
      "message": "None"
    }
  },
  {
    "type": "native_optionally_bundled_dsym",
    "message": "An optional debug information file was missing.",
    "data": {
      "image_path": "/private/var/containers/Bundle/Application/BAB05AF0-CD92-403D-889D-4991D793BE38/RTX5.app/Frameworks/ReactNativeDependencies.framework/ReactNativeDependencies",
      "image_uuid": "76ebc8b2-984d-359d-b460-618ac9bc41c0",
      "message": "None"
    }
  },
  {
    "type": "native_optionally_bundled_dsym",
    "message": "An optional debug information file was missing.",
    "data": {
      "image_path": "/private/var/containers/Bundle/Application/BAB05AF0-CD92-403D-889D-4991D793BE38/RTX5.app/Frameworks/hermesvm.framework/hermesvm",
      "image_uuid": "4fff22fd-64c1-3133-af6a-fb74c1dfff6f",
      "message": "None"
    }
  }
]
```

##### App / Hermes Binary Debug Images (4 app images out of 27 total loaded)
```json
[
  {
    "code_file": "/private/var/containers/Bundle/Application/BAB05AF0-CD92-403D-889D-4991D793BE38/RTX5.app/RTX5",
    "debug_id": "60b4f2d8-ff11-37c0-bbc9-148a64691503",
    "image_addr": "0x1002d8000",
    "image_size": 24051712,
    "debug_status": "missing"
  },
  {
    "code_file": "/private/var/containers/Bundle/Application/BAB05AF0-CD92-403D-889D-4991D793BE38/RTX5.app/Frameworks/React.framework/React",
    "debug_id": "afca3b15-76c2-3d0c-b121-5b68a29606d6",
    "image_addr": "0x104854000",
    "image_size": 5160960,
    "debug_status": "missing"
  },
  {
    "code_file": "/private/var/containers/Bundle/Application/BAB05AF0-CD92-403D-889D-4991D793BE38/RTX5.app/Frameworks/ReactNativeDependencies.framework/ReactNativeDependencies",
    "debug_id": "76ebc8b2-984d-359d-b460-618ac9bc41c0",
    "image_addr": "0x105400000",
    "image_size": 606208,
    "debug_status": "missing"
  },
  {
    "code_file": "/private/var/containers/Bundle/Application/BAB05AF0-CD92-403D-889D-4991D793BE38/RTX5.app/Frameworks/hermesvm.framework/hermesvm",
    "debug_id": "4fff22fd-64c1-3133-af6a-fb74c1dfff6f",
    "image_addr": "0x1056bc000",
    "image_size": 2850816,
    "debug_status": "missing"
  }
]
```

##### Exceptions & Complete Stack Traces (1)
**Exception #1: `SIGPIPE`**
- **Value:** Signal 13, Code 0
- **Module:** `—`
- **Thread ID:** `0`
- **Mechanism:**
```json
{
  "type": "signal",
  "synthetic": true,
  "handled": false,
  "data": {
    "relevant_address": "0x00000001a9e930ec"
  },
  "meta": {
    "signal": {
      "number": 13,
      "code": 0,
      "name": "SIGPIPE"
    },
    "mach_exception": {
      "exception": 65537,
      "code": 0,
      "subcode": 0
    }
  }
}
```
- **CPU Registers:**
```json
{
  "cpsr": "0x60000000",
  "fp": "0x16fb24620",
  "lr": "0x1aa598e80",
  "pc": "0x1a9e930ec",
  "sp": "0x16fb24600",
  "x0": "0x12a068100",
  "x1": "0x0",
  "x10": "0x0",
  "x11": "0x1bccc",
  "x12": "0x105fbc000",
  "x13": "0x38",
  "x14": "0x0",
  "x15": "0x200000110000ee0",
  "x16": "0x199614fa0",
  "x17": "0x1eed52d48",
  "x18": "0x0",
  "x19": "0x12a068100",
  "x2": "0x0",
  "x20": "0x161411680",
  "x21": "0x10aaf3da0",
  "x22": "0x115a48560",
  "x23": "0x1061205d0",
  "x24": "0x0",
  "x25": "0x21400",
  "x26": "0x16fb24708",
  "x27": "0x40d000002f9",
  "x28": "0x0",
  "x3": "0x16fb23280",
  "x4": "0x1f8390198",
  "x5": "0x1e772a7b02050004",
  "x6": "0x0",
  "x7": "0x1fab66960",
  "x8": "0xaf7ddd2b1f1a00d7",
  "x9": "0xaf7ddd2b1f1a00d7"
}
```
- **Stack Frames (43 total — ZERO frames omitted):**

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `dyld` | `start` | `—` | `0x18d280520` | `—` | — |
| 1 | **YES** | `/private/var/containers/Bundle/Application/BAB05AF0-CD92-403D-889D-4991D793BE38/RTX5.app/RTX5` | `<unknown>` | `—` | `0x10047b958` | `—` | — |
| 2 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `-[_UIPointerInteractionAssistant init]` | `—` | `0x19189ba2c` | `—` | — |
| 3 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `UIApplicationMain` | `—` | `0x191604aa0` | `—` | — |
| 4 | no | `/System/Library/PrivateFrameworks/GraphicsServices.framework/GraphicsServices` | `GSEventRunModal` | `—` | `0x23a33ef20` | `—` | — |
| 5 | no | `/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation` | `_CFRunLoopRunSpecificWithOptions` | `—` | `0x18d42f7e0` | `—` | — |
| 6 | no | `/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation` | `__CFRunLoopRun` | `—` | `0x18d42e370` | `—` | — |
| 7 | no | `/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation` | `__CFRunLoopDoSources0` | `—` | `0x18d42f254` | `—` | — |
| 8 | no | `/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation` | `__CFRunLoopDoSource0` | `—` | `0x18d44dd24` | `—` | — |
| 9 | no | `/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation` | `__CFRUNLOOP_IS_CALLING_OUT_TO_A_SOURCE0_PERFORM_FUNCTION__` | `—` | `0x18d44ddb0` | `—` | — |
| 10 | no | `/System/Library/PrivateFrameworks/BoardServices.framework/BoardServices` | `BSServiceMainRunLoopSourceHandler` | `—` | `0x19cc59720` | `—` | — |
| 11 | no | `/System/Library/PrivateFrameworks/BoardServices.framework/BoardServices` | `__BSSERVICEMAINRUNLOOPQUEUE_IS_CALLING_OUT_TO_A_BLOCK__` | `—` | `0x19cc598c0` | `—` | — |
| 12 | no | `/usr/lib/system/libdispatch.dylib` | `_dispatch_block_invoke_direct` | `—` | `0x1bc1c8d30` | `—` | — |
| 13 | no | `/usr/lib/system/libdispatch.dylib` | `_dispatch_client_callout` | `—` | `0x1bc1ddfb0` | `—` | — |
| 14 | no | `/System/Library/PrivateFrameworks/FrontBoardServices.framework/FrontBoardServices` | `-[FBSWorkspace _calloutQueue_executeCalloutFromSource:withBlock:]` | `—` | `0x1b5b21454` | `—` | — |
| 15 | no | `/System/Library/PrivateFrameworks/FrontBoardServices.framework/FrontBoardServices` | `__94-[FBSWorkspaceScenesClient _queue_updateScene:withSettings:diff:transitionContext:completion:]_block_invoke_2` | `—` | `0x1b5b21368` | `—` | — |
| 16 | no | `/System/Library/PrivateFrameworks/FrontBoardServices.framework/FrontBoardServices` | `__94-[FBSWorkspaceScenesClient _queue_updateScene:withSettings:diff:transitionContext:completion:]_block_invoke_2.cold.1` | `—` | `0x1b5b20ad8` | `—` | — |
| 17 | no | `/System/Library/PrivateFrameworks/FrontBoardServices.framework/FrontBoardServices` | `-[FBSScene updater:didUpdateSettings:withDiff:transitionContext:completion:]` | `—` | `0x1b5b30aa4` | `—` | — |
| 18 | no | `/System/Library/PrivateFrameworks/FrontBoardServices.framework/FrontBoardServices` | `-[FBSScene _callOutQueue_maybeCoalesceClientSettingsUpdates:]` | `—` | `0x1b5b20d50` | `—` | — |
| 19 | no | `/System/Library/PrivateFrameworks/FrontBoardServices.framework/FrontBoardServices` | `__76-[FBSScene updater:didUpdateSettings:withDiff:transitionContext:completion:]_block_invoke.144` | `—` | `0x1b5b46180` | `—` | — |
| 20 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `-[UIApplicationSceneClientAgent scene:handleEvent:withCompletion:]` | `—` | `0x19188a5c8` | `—` | — |
| 21 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `-[UIScene scene:didUpdateWithDiff:transitionContext:completion:]` | `—` | `0x19163d9bc` | `—` | — |
| 22 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `-[UIScene _emitSceneSettingsUpdateResponseForCompletion:afterSceneUpdateWork:]` | `—` | `0x1915973a8` | `—` | — |
| 23 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `__64-[UIScene scene:didUpdateWithDiff:transitionContext:completion:]_block_invoke.286` | `—` | `0x191e1d664` | `—` | — |
| 24 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `-[_UIWindowSceneFBSSceneTransitionContextDrivenLifecycleSettingsDiffAction _performActionsForUIScene:withUpdatedFBSScene:settingsDiff:fromSettings:transitionContext:lifecycleActionType:]` | `—` | `0x191595d2c` | `—` | — |
| 25 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `_UISceneSettingsDiffActionPerformChangesWithTransitionContextAndCompletion` | `—` | `0x191597a98` | `—` | — |
| 26 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `+[BSAnimationSettings(UIKit) tryAnimatingWithSettings:fromCurrentState:actions:completion:]` | `—` | `0x191597da4` | `—` | — |
| 27 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `__186-[_UIWindowSceneFBSSceneTransitionContextDrivenLifecycleSettingsDiffAction _performActionsForUIScene:withUpdatedFBSScene:settingsDiff:fromSettings:transitionContext:lifecycleActionType:]_block_invoke` | `—` | `0x1915987d4` | `—` | — |
| 28 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `___UISceneLifecycleSettingsUpdateBlockWithSceneAndTransitionContext_block_invoke` | `—` | `0x191598a94` | `—` | — |
| 29 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `-[_UIWindowSceneFBSSceneLifecycleMonitor transitionToTargetState:fromState:withTransitionContext:preparations:]` | `—` | `0x1915980c8` | `—` | — |
| 30 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `___UISceneLifecycleSettingsUpdateBlockWithSceneAndTransitionContext_block_invoke_2` | `—` | `0x191598314` | `—` | — |
| 31 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `__111-[_UIWindowSceneFBSSceneLifecycleMonitor transitionToTargetState:fromState:withTransitionContext:preparations:]_block_invoke_4` | `—` | `0x1915a46a8` | `—` | — |
| 32 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `_UIScenePerformActionsWithLifecycleActionMask` | `—` | `0x19159796c` | `—` | — |
| 33 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `__111-[_UIWindowSceneFBSSceneLifecycleMonitor transitionToTargetState:fromState:withTransitionContext:preparations:]_block_invoke_5` | `—` | `0x1915a4930` | `—` | — |
| 34 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `-[_UISceneLifecycleMonitor willEnterForeground]` | `—` | `0x191c89a80` | `—` | — |
| 35 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `-[UIScene _postLifecycleNotification:]` | `—` | `0x1915abacc` | `—` | — |
| 36 | no | `/System/Library/Frameworks/Foundation.framework/Foundation` | `-[NSNotificationCenter postNotificationName:object:userInfo:]` | `—` | `0x18d91efd8` | `—` | — |
| 37 | no | `/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation` | `_CFXNotificationPost` | `—` | `0x18d448f68` | `—` | — |
| 38 | no | `/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation` | `_CFXRegistrationPost` | `—` | `0x18d48fc80` | `—` | — |
| 39 | no | `/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation` | `___CFXRegistrationPost_block_invoke` | `—` | `0x18d48fae8` | `—` | — |
| 40 | no | `/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation` | `__CFNOTIFICATIONCENTER_IS_CALLING_OUT_TO_AN_OBSERVER__` | `—` | `0x18d48fe38` | `—` | — |
| 41 | no | `/System/Library/Frameworks/WebKit.framework/WebKit` | `WebKit::ApplicationStateTracker::setScene` | `—` | `0x1aa5986a4` | `—` | — |
| 42 | no | `/System/Library/Frameworks/WebKit.framework/WebKit` | `WebKit::ApplicationStateTracker::setIsInBackground` | `—` | `0x1a9e930ec` | `—` | — |

##### Threads Dump (33 threads — ALL frames included)
###### Thread `0` (CRASHED, CURRENT) [43 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 9 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 10 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 11 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 12 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 13 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 14 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 15 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 16 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 17 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 18 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 19 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 20 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 21 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 22 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 23 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 24 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 25 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 26 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 27 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 28 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 29 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 30 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 31 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 32 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 33 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 34 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 35 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 36 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 37 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 38 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 39 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 40 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 41 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 42 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `1` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `2` [13 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 9 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 10 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 11 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 12 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `3` [1 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `4` [34 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 9 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 10 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 11 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 12 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 13 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 14 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 15 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 16 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 17 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 18 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 19 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 20 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 21 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 22 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 23 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 24 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 25 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 26 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 27 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 28 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 29 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 30 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 31 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 32 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 33 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `5` [6 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `6` [1 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `7` [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `8` [12 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 9 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 10 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 11 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `9` [12 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 9 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 10 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 11 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `10` [7 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `11` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `12` [1 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `13` [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `14` — com.facebook.react.runtime.JavaScript [35 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 9 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 10 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 11 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 12 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 13 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 14 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 15 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 16 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 17 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 18 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 19 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 20 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 21 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 22 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 23 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 24 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 25 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 26 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 27 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 28 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 29 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 30 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 31 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 32 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 33 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 34 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `15` — hades [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `16` — hades [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `17` [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `18` — com.apple.CoreMotion.MotionThread [9 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `19` — com.apple.NSURLConnectionLoader [9 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `20` — com.facebook.SocketRocket.NetworkThread [10 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 9 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `21` — com.apple.CFSocket.private [2 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `22` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `23` — SentryCrash Exception Handler (Secondary) [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `24` — SentryCrash Exception Handler (Primary) [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `25` — io.sentry.app-hang-tracker [6 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `26` [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `27` — com.apple.UIKit.inProcessAnimationManager [7 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `28` [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `29` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `30` [1 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `31` [1 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `32` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

##### All Event Tags (22)
| Tag Key | Value |
| :--- | :--- |
| `app.device` | `8f26fb0331cfee2a22f0165ba49c541dc2636d96` |
| `device` | `iPhone12,1` |
| `device.class` | `medium` |
| `device.family` | `iOS` |
| `device_tier` | `standard` |
| `dist` | `43` |
| `environment` | `production` |
| `event.environment` | `native` |
| `event.origin` | `ios` |
| `handled` | `no` |
| `interface_type` | `exception` |
| `level` | `fatal` |
| `mechanism` | `signal` |
| `os` | `iOS 27.2.1` |
| `os.build` | `24B156` |
| `os.name` | `iOS` |
| `os.rooted` | `no` |
| `ota_version` | `1.6.51` |
| `release` | `com.rtx5.trading@1.1.70+43` |
| `turbo_module.method` | `null` |
| `turbo_module.name` | `null` |
| `user` | `id:691F0B52-5BFD-4F14-95F2-BCD7D7DCB717` |

##### All Event Contexts (6 context objects — complete JSON)
```json
{
  "app": {
    "app_start_time": "2026-12-07T11:26:58Z",
    "device_app_hash": "8f26fb0331cfee2a22f0165ba49c541dc2636d96",
    "build_type": "app store",
    "app_identifier": "com.rtx5.trading",
    "app_name": "RTX5",
    "app_version": "1.1.70",
    "app_build": "43",
    "in_foreground": false,
    "app_id": "60B4F2D8-FF11-37C0-BBC9-148A64691503",
    "is_active": false,
    "type": "app"
  },
  "device": {
    "family": "iOS",
    "model": "iPhone12,1",
    "model_id": "N104AP",
    "arch": "arm64",
    "screen_width_pixels": 414,
    "screen_height_pixels": 896,
    "simulator": false,
    "memory_size": 4038508544,
    "free_memory": 351109120,
    "usable_memory": 3704291328,
    "locale": "en_IN",
    "low_power_mode": true,
    "type": "device"
  },
  "os": {
    "os": "iOS 27.2.1",
    "name": "iOS",
    "version": "27.2.1",
    "build": "24B156",
    "kernel_version": "Darwin Kernel Version 27.2.0: Tue Oct 13 21:42:30 PDT 2026; root:xnu-13432.42.3~28/RELEASE_ARM64_T8030",
    "rooted": false,
    "type": "os"
  },
  "ota_updates": {
    "channel": "yoforex-rtx5",
    "check_automatically": "never",
    "is_embedded_launch": false,
    "is_emergency_launch": false,
    "is_enabled": true,
    "is_using_embedded_assets": false,
    "launch_duration": 45.4617,
    "runtime_version": "d2f49cde3b49221dae8d65aa4c2b29b64e3c336c",
    "type": "default",
    "update_id": "742f87d1-1192-6596-e63b-f48c408e2307"
  },
  "rtx5_device": {
    "deviceTier": "standard",
    "fontScale": 1,
    "interfaceIdiom": "phone",
    "osVersion": "27.2.1",
    "otaVersion": "1.6.51",
    "platform": "ios",
    "screenScale": 2,
    "type": "default",
    "windowHeight": 896,
    "windowWidth": 414
  },
  "trace": {
    "trace_id": "f41c957dd1264f139b549ef2e6c0c8e9",
    "span_id": "76654a7b577c42ac",
    "status": "unknown",
    "type": "trace"
  }
}
```

##### Sentry Event `_meta` Diagnostics
```json
{
  "entries": {},
  "message": null,
  "user": null,
  "contexts": null,
  "sdk": null,
  "context": null,
  "packages": null,
  "tags": {
    "19": {
      "value": {
        "": {
          "err": [
            [
              "invalid_data",
              {
                "reason": "expected a non-empty value"
              }
            ]
          ]
        }
      }
    },
    "20": {
      "value": {
        "": {
          "err": [
            [
              "invalid_data",
              {
                "reason": "expected a non-empty value"
              }
            ]
          ]
        }
      }
    }
  }
}
```

##### Complete Breadcrumbs Timeline (25 breadcrumbs — ZERO omitted)
| # | Timestamp (UTC) | Category | Type | Level | Message | Data (Full JSON) |
| :---: | :--- | :--- | :--- | :---: | :--- | :--- |
| 0 | `2026-12-07T11:27:34.013000Z` | `http` | `http` | info | — | `{"http.query":"limit=1000&offset=3000","method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-07T11:27:32.450Z","response_body_size":366646,"status_code":200,"url":"http://127.0.0.1:18404/api/v2/account/deals"}` |
| 1 | `2026-12-07T11:27:34.185000Z` | `http` | `http` | info | — | `{"http.query":"limit=1000&offset=3000","method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-07T11:27:32.445Z","response_body_size":366646,"status_code":200,"url":"http://127.0.0.1:18404/api/v2/account/deals"}` |
| 2 | `2026-12-07T11:27:34.199000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/account/orders?limit=[redacted]&offset=[redacted]"}` |
| 3 | `2026-12-07T11:27:34.381000Z` | `http` | `http` | info | — | `{"http.query":"limit=1000&offset=18000","method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-07T11:27:33.861Z","response_body_size":255002,"status_code":200,"url":"http://127.0.0.1:18404/api/v2/account/orders"}` |
| 4 | `2026-12-07T11:27:34.759000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/account/orders?limit=[redacted]&offset=[redacted]"}` |
| 5 | `2026-12-07T11:27:34.760000Z` | `http` | `http` | info | — | `{"http.query":"from=1788866847&to=1796642847&limit=1000","method":"GET","request_body_size":0,"request_start":"2026-12-07T11:27:27.815Z","response_body_size":0,"url":"http://127.0.0.1:18404/api/v2/positions/200034/history"}` |
| 6 | `2026-12-07T11:27:34.761000Z` | `fetch` | `http` | error | — | `{"method":"GET","url":"http://127.0.0.1:18404/api/v2/positions/200034/history?from=[redacted]&to=[redacted]&limit=[redacted]"}` |
| 7 | `2026-12-07T11:27:34.962000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/account/deals?limit=[redacted]&offset=[redacted]"}` |
| 8 | `2026-12-07T11:27:34.963000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/account/deals?limit=[redacted]&offset=[redacted]"}` |
| 9 | `2026-12-07T11:27:35.296000Z` | `http` | `http` | info | — | `{"http.query":"limit=1000&offset=19000","method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-07T11:27:34.389Z","response_body_size":251592,"status_code":200,"url":"http://127.0.0.1:18404/api/v2/account/orders"}` |
| 10 | `2026-12-07T11:27:35.663000Z` | `http` | `http` | info | — | `{"http.query":"limit=1000&offset=4000","method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-07T11:27:34.021Z","response_body_size":374211,"status_code":200,"url":"http://127.0.0.1:18404/api/v2/account/deals"}` |
| 11 | `2026-12-07T11:27:35.667000Z` | `http` | `http` | info | — | `{"http.query":"limit=1000&offset=4000","method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-07T11:27:34.198Z","response_body_size":374211,"status_code":200,"url":"http://127.0.0.1:18404/api/v2/account/deals"}` |
| 12 | `2026-12-07T11:27:35.684000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/account/orders?limit=[redacted]&offset=[redacted]"}` |
| 13 | `2026-12-07T11:27:35.853000Z` | `http` | `http` | info | — | `{"http.query":"limit=1000&offset=20000","method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-07T11:27:35.305Z","response_body_size":243934,"status_code":200,"url":"http://127.0.0.1:18404/api/v2/account/orders"}` |
| 14 | `2026-12-07T11:27:36.065000Z` | `app.lifecycle` | `navigation` | info | — | `{"state":"inactive"}` |
| 15 | `2026-12-07T11:27:36.219000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/account/orders?limit=[redacted]&offset=[redacted]"}` |
| 16 | `2026-12-07T11:27:36.411000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/account/deals?limit=[redacted]&offset=[redacted]"}` |
| 17 | `2026-12-07T11:27:36.574000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/account/deals?limit=[redacted]&offset=[redacted]"}` |
| 18 | `2026-12-07T11:27:36.576000Z` | `http` | `http` | info | — | `{"http.query":"limit=1000&offset=21000","method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-07T11:27:35.859Z","response_body_size":243928,"status_code":200,"url":"http://127.0.0.1:18404/api/v2/account/orders"}` |
| 19 | `2026-12-07T11:27:36.871000Z` | `app.lifecycle` | `navigation` | info | — | `{"state":"background"}` |
| 20 | `2026-12-07T11:27:36.874000Z` | `http` | `http` | info | — | `{"http.query":"limit=1000&offset=22000","method":"GET","request_body_size":0,"request_start":"2026-12-07T11:27:36.588Z","response_body_size":0,"url":"http://127.0.0.1:18404/api/v2/account/orders"}` |
| 21 | `2026-12-07T11:27:37.012000Z` | `http` | `http` | info | — | `{"http.query":"limit=1000&offset=5000","method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-07T11:27:35.684Z","response_body_size":376175,"status_code":200,"url":"http://127.0.0.1:18404/api/v2/account/deals"}` |
| 22 | `2026-12-07T11:27:37.158000Z` | `http` | `http` | info | — | `{"http.query":"limit=1000&offset=5000","method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-07T11:27:35.672Z","response_body_size":376175,"status_code":200,"url":"http://127.0.0.1:18404/api/v2/account/deals"}` |
| 23 | `2026-12-07T11:27:37.357000Z` | `fetch` | `http` | error | — | `{"method":"GET","url":"http://127.0.0.1:18404/api/v2/account/orders?limit=[redacted]&offset=[redacted]"}` |
| 24 | `2026-12-07T11:27:37.766000Z` | `http` | `http` | info | — | `{"method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-07T11:27:32.424Z","response_body_size":3151394,"status_code":200,"url":"http://127.0.0.1:18404/api/v2/positions/200034"}` |

##### Older / Historical Events (2 additional full event payloads)

###### Historical Event #2 of 3 — iPhone 11 (iPhone12,1) · iOS 27.2.1 (`de88b7ce80124942aa448b8058bc6e24`)

| Field | Value |
| :--- | :--- |
| **Device & OS** | **iPhone 11 (iPhone12,1) · iOS 27.2.1** |
| **Event ID** | `de88b7ce80124942aa448b8058bc6e24` |
| **Date Created (UTC)** | `2026-12-07T10:40:08Z` |
| **Date Received (UTC)** | `2026-12-07T10:40:16.342142Z` |
| **Release** | `com.rtx5.trading@1.1.70+43` |
| **Dist (Build)** | `43` |
| **Platform** | `cocoa` |
| **Fingerprints** | `["97dbc2ed321a4546676f5873a909a1ca"]` |
| **User / Geo** | `{"id":"691F0B52-5BFD-4F14-95F2-BCD7D7DCB717","email":null,"username":null,"ip_address":null,"name":null,"geo":{"country_code":"IN","city":"Kolkata","region":"India"},"data":null}` |
| **SDK** | `{"name":"sentry.cocoa.react-native","version":"9.29.0"}` |
| **Attachments** | `[]` |

##### Event Processing Errors / Missing Symbols (dSYMs / Source Maps)
```json
[
  {
    "type": "native_missing_dsym",
    "message": "A required debug information file was missing.",
    "data": {
      "image_path": "/private/var/containers/Bundle/Application/BAB05AF0-CD92-403D-889D-4991D793BE38/RTX5.app/RTX5",
      "image_uuid": "60b4f2d8-ff11-37c0-bbc9-148a64691503",
      "message": "None"
    }
  },
  {
    "type": "native_optionally_bundled_dsym",
    "message": "An optional debug information file was missing.",
    "data": {
      "image_path": "/private/var/containers/Bundle/Application/BAB05AF0-CD92-403D-889D-4991D793BE38/RTX5.app/Frameworks/React.framework/React",
      "image_uuid": "afca3b15-76c2-3d0c-b121-5b68a29606d6",
      "message": "None"
    }
  },
  {
    "type": "native_optionally_bundled_dsym",
    "message": "An optional debug information file was missing.",
    "data": {
      "image_path": "/private/var/containers/Bundle/Application/BAB05AF0-CD92-403D-889D-4991D793BE38/RTX5.app/Frameworks/ReactNativeDependencies.framework/ReactNativeDependencies",
      "image_uuid": "76ebc8b2-984d-359d-b460-618ac9bc41c0",
      "message": "None"
    }
  },
  {
    "type": "native_optionally_bundled_dsym",
    "message": "An optional debug information file was missing.",
    "data": {
      "image_path": "/private/var/containers/Bundle/Application/BAB05AF0-CD92-403D-889D-4991D793BE38/RTX5.app/Frameworks/hermesvm.framework/hermesvm",
      "image_uuid": "4fff22fd-64c1-3133-af6a-fb74c1dfff6f",
      "message": "None"
    }
  }
]
```

##### Exceptions & Complete Stack Traces (1)
**Exception #1: `SIGPIPE`**
- **Value:** Signal 13, Code 0
- **Module:** `—`
- **Thread ID:** `0`
- **Mechanism:**
```json
{
  "type": "signal",
  "synthetic": true,
  "handled": false,
  "data": {
    "relevant_address": "0x00000001aab170f8"
  },
  "meta": {
    "signal": {
      "number": 13,
      "code": 0,
      "name": "SIGPIPE"
    },
    "mach_exception": {
      "exception": 65537,
      "code": 0,
      "subcode": 0
    }
  }
}
```
- **CPU Registers:**
```json
{
  "cpsr": "0x80000000",
  "fp": "0x16b7c0540",
  "lr": "0x1a9e40be8",
  "pc": "0x1aab170f8",
  "sp": "0x16b7c0510",
  "x0": "0x12d06c0c0",
  "x1": "0x16b7c0580",
  "x10": "0x0",
  "x11": "0x12d08c000",
  "x12": "0x10a30d000",
  "x13": "0x58",
  "x14": "0x0",
  "x15": "0x200000110000670",
  "x16": "0x1996148e0",
  "x17": "0x1eed52d48",
  "x18": "0x0",
  "x19": "0x11836e018",
  "x2": "0x0",
  "x20": "0x0",
  "x21": "0x12d06c0d0",
  "x22": "0x12d06c0c0",
  "x23": "0x10a4d45d0",
  "x24": "0x0",
  "x25": "0x21400",
  "x26": "0x16b7c0708",
  "x27": "0x3ab00000307",
  "x28": "0x0",
  "x3": "0x16b7c0510",
  "x4": "0x1",
  "x5": "0x1e7a2fdd02050004",
  "x6": "0x0",
  "x7": "0x1fab66960",
  "x8": "0x0",
  "x9": "0x1f0"
}
```
- **Stack Frames (46 total — ZERO frames omitted):**

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `dyld` | `start` | `—` | `0x18d280520` | `—` | — |
| 1 | **YES** | `/private/var/containers/Bundle/Application/BAB05AF0-CD92-403D-889D-4991D793BE38/RTX5.app/RTX5` | `<unknown>` | `—` | `0x1047df958` | `—` | — |
| 2 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `-[_UIPointerInteractionAssistant init]` | `—` | `0x19189ba2c` | `—` | — |
| 3 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `UIApplicationMain` | `—` | `0x191604aa0` | `—` | — |
| 4 | no | `/System/Library/PrivateFrameworks/GraphicsServices.framework/GraphicsServices` | `GSEventRunModal` | `—` | `0x23a33ef20` | `—` | — |
| 5 | no | `/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation` | `_CFRunLoopRunSpecificWithOptions` | `—` | `0x18d42f7e0` | `—` | — |
| 6 | no | `/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation` | `__CFRunLoopRun` | `—` | `0x18d42e370` | `—` | — |
| 7 | no | `/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation` | `__CFRunLoopDoSources0` | `—` | `0x18d42f2c8` | `—` | — |
| 8 | no | `/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation` | `__CFRunLoopDoSource0` | `—` | `0x18d44dd24` | `—` | — |
| 9 | no | `/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation` | `__CFRUNLOOP_IS_CALLING_OUT_TO_A_SOURCE0_PERFORM_FUNCTION__` | `—` | `0x18d44ddb0` | `—` | — |
| 10 | no | `/System/Library/PrivateFrameworks/BoardServices.framework/BoardServices` | `BSServiceMainRunLoopSourceHandler` | `—` | `0x19cc59720` | `—` | — |
| 11 | no | `/System/Library/PrivateFrameworks/BoardServices.framework/BoardServices` | `__BSSERVICEMAINRUNLOOPQUEUE_IS_CALLING_OUT_TO_A_BLOCK__` | `—` | `0x19cc598c0` | `—` | — |
| 12 | no | `/usr/lib/system/libdispatch.dylib` | `_dispatch_block_invoke_direct` | `—` | `0x1bc1c8d30` | `—` | — |
| 13 | no | `/usr/lib/system/libdispatch.dylib` | `_dispatch_client_callout` | `—` | `0x1bc1ddfb0` | `—` | — |
| 14 | no | `/System/Library/PrivateFrameworks/FrontBoardServices.framework/FrontBoardServices` | `-[FBSWorkspace _calloutQueue_executeCalloutFromSource:withBlock:]` | `—` | `0x1b5b21454` | `—` | — |
| 15 | no | `/System/Library/PrivateFrameworks/FrontBoardServices.framework/FrontBoardServices` | `__94-[FBSWorkspaceScenesClient _queue_updateScene:withSettings:diff:transitionContext:completion:]_block_invoke_2` | `—` | `0x1b5b21368` | `—` | — |
| 16 | no | `/System/Library/PrivateFrameworks/FrontBoardServices.framework/FrontBoardServices` | `__94-[FBSWorkspaceScenesClient _queue_updateScene:withSettings:diff:transitionContext:completion:]_block_invoke_2.cold.1` | `—` | `0x1b5b20ad8` | `—` | — |
| 17 | no | `/System/Library/PrivateFrameworks/FrontBoardServices.framework/FrontBoardServices` | `-[FBSScene updater:didUpdateSettings:withDiff:transitionContext:completion:]` | `—` | `0x1b5b30aa4` | `—` | — |
| 18 | no | `/System/Library/PrivateFrameworks/FrontBoardServices.framework/FrontBoardServices` | `-[FBSScene _callOutQueue_maybeCoalesceClientSettingsUpdates:]` | `—` | `0x1b5b20d50` | `—` | — |
| 19 | no | `/System/Library/PrivateFrameworks/FrontBoardServices.framework/FrontBoardServices` | `__76-[FBSScene updater:didUpdateSettings:withDiff:transitionContext:completion:]_block_invoke.144` | `—` | `0x1b5b46180` | `—` | — |
| 20 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `-[UIApplicationSceneClientAgent scene:handleEvent:withCompletion:]` | `—` | `0x19188a5c8` | `—` | — |
| 21 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `-[UIScene scene:didUpdateWithDiff:transitionContext:completion:]` | `—` | `0x19163d9bc` | `—` | — |
| 22 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `-[UIScene _emitSceneSettingsUpdateResponseForCompletion:afterSceneUpdateWork:]` | `—` | `0x1915973a8` | `—` | — |
| 23 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `__64-[UIScene scene:didUpdateWithDiff:transitionContext:completion:]_block_invoke.286` | `—` | `0x191e1d664` | `—` | — |
| 24 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `-[_UIWindowSceneFBSSceneTransitionContextDrivenLifecycleSettingsDiffAction _performActionsForUIScene:withUpdatedFBSScene:settingsDiff:fromSettings:transitionContext:lifecycleActionType:]` | `—` | `0x191595d2c` | `—` | — |
| 25 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `_UISceneSettingsDiffActionPerformChangesWithTransitionContextAndCompletion` | `—` | `0x191597a98` | `—` | — |
| 26 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `+[BSAnimationSettings(UIKit) tryAnimatingWithSettings:fromCurrentState:actions:completion:]` | `—` | `0x191597da4` | `—` | — |
| 27 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `__186-[_UIWindowSceneFBSSceneTransitionContextDrivenLifecycleSettingsDiffAction _performActionsForUIScene:withUpdatedFBSScene:settingsDiff:fromSettings:transitionContext:lifecycleActionType:]_block_invoke` | `—` | `0x1915987d4` | `—` | — |
| 28 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `___UISceneLifecycleSettingsUpdateBlockWithSceneAndTransitionContext_block_invoke` | `—` | `0x191598a94` | `—` | — |
| 29 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `-[_UIWindowSceneFBSSceneLifecycleMonitor transitionToTargetState:fromState:withTransitionContext:preparations:]` | `—` | `0x1915980c8` | `—` | — |
| 30 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `___UISceneLifecycleSettingsUpdateBlockWithSceneAndTransitionContext_block_invoke_2` | `—` | `0x191598314` | `—` | — |
| 31 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `__111-[_UIWindowSceneFBSSceneLifecycleMonitor transitionToTargetState:fromState:withTransitionContext:preparations:]_block_invoke_4` | `—` | `0x1915a46a8` | `—` | — |
| 32 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `_UIScenePerformActionsWithLifecycleActionMask` | `—` | `0x19159796c` | `—` | — |
| 33 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `__111-[_UIWindowSceneFBSSceneLifecycleMonitor transitionToTargetState:fromState:withTransitionContext:preparations:]_block_invoke_5` | `—` | `0x1915a4930` | `—` | — |
| 34 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `-[_UISceneLifecycleMonitor willEnterForeground]` | `—` | `0x191c89a80` | `—` | — |
| 35 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `-[UIScene _postLifecycleNotification:]` | `—` | `0x1915abacc` | `—` | — |
| 36 | no | `/System/Library/Frameworks/Foundation.framework/Foundation` | `-[NSNotificationCenter postNotificationName:object:userInfo:]` | `—` | `0x18d91efd8` | `—` | — |
| 37 | no | `/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation` | `_CFXNotificationPost` | `—` | `0x18d448f68` | `—` | — |
| 38 | no | `/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation` | `_CFXRegistrationPost` | `—` | `0x18d48fc80` | `—` | — |
| 39 | no | `/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation` | `___CFXRegistrationPost_block_invoke` | `—` | `0x18d48fae8` | `—` | — |
| 40 | no | `/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation` | `__CFNOTIFICATIONCENTER_IS_CALLING_OUT_TO_AN_OBSERVER__` | `—` | `0x18d48fe38` | `—` | — |
| 41 | no | `/System/Library/Frameworks/WebKit.framework/WebKit` | `WebKit::ApplicationStateTracker::setScene` | `—` | `0x1aa5986a4` | `—` | — |
| 42 | no | `/System/Library/Frameworks/WebKit.framework/WebKit` | `WebKit::ApplicationStateTracker::applicationWillEnterForeground` | `—` | `0x1aa598e98` | `—` | — |
| 43 | no | `/System/Library/Frameworks/WebKit.framework/WebKit` | `-[WKApplicationStateTrackingView _applicationWillEnterForeground]` | `—` | `0x1aa9bf400` | `—` | — |
| 44 | no | `/System/Library/Frameworks/WebKit.framework/WebKit` | `WebKit::WebPageProxy::applicationWillEnterForeground` | `—` | `0x1aa9f1fe4` | `—` | — |
| 45 | no | `/System/Library/Frameworks/WebKit.framework/WebKit` | `WebKit::AuxiliaryProcessProxy::sendMessageImpl` | `—` | `0x1aab170f8` | `—` | — |

##### Threads Dump (24 threads — ALL frames included)
###### Thread `0` (CRASHED, CURRENT) [46 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 9 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 10 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 11 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 12 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 13 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 14 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 15 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 16 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 17 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 18 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 19 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 20 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 21 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 22 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 23 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 24 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 25 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 26 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 27 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 28 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 29 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 30 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 31 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 32 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 33 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 34 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 35 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 36 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 37 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 38 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 39 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 40 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 41 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 42 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 43 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 44 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 45 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `1` [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `2` [20 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 9 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 10 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 11 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 12 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 13 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 14 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 15 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 16 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 17 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 18 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 19 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `6` [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `7` [3 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `8` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `9` [3 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `10` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `11` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `12` — com.facebook.react.runtime.JavaScript [22 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 9 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 10 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 11 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 12 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 13 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 14 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 15 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 16 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 17 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 18 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 19 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 20 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 21 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `13` — hades [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `14` — hades [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `15` [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `16` — com.facebook.SocketRocket.NetworkThread [10 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 9 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `17` — com.apple.NSURLConnectionLoader [9 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `19` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `20` — com.apple.CoreMotion.MotionThread [9 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `21` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `22` — SentryCrash Exception Handler (Secondary) [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `23` — SentryCrash Exception Handler (Primary) [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `24` — io.sentry.app-hang-tracker [6 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `25` [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `28` [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `31` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

##### All Event Tags (22)
| Tag Key | Value |
| :--- | :--- |
| `app.device` | `8f26fb0331cfee2a22f0165ba49c541dc2636d96` |
| `device` | `iPhone12,1` |
| `device.class` | `medium` |
| `device.family` | `iOS` |
| `device_tier` | `standard` |
| `dist` | `43` |
| `environment` | `production` |
| `event.environment` | `native` |
| `event.origin` | `ios` |
| `handled` | `no` |
| `interface_type` | `exception` |
| `level` | `fatal` |
| `mechanism` | `signal` |
| `os` | `iOS 27.2.1` |
| `os.build` | `24B156` |
| `os.name` | `iOS` |
| `os.rooted` | `no` |
| `ota_version` | `1.6.50` |
| `release` | `com.rtx5.trading@1.1.70+43` |
| `turbo_module.method` | `null` |
| `turbo_module.name` | `null` |
| `user` | `id:691F0B52-5BFD-4F14-95F2-BCD7D7DCB717` |

##### All Event Contexts (6 context objects — complete JSON)
```json
{
  "app": {
    "app_start_time": "2026-12-07T09:36:45Z",
    "device_app_hash": "8f26fb0331cfee2a22f0165ba49c541dc2636d96",
    "build_type": "app store",
    "app_identifier": "com.rtx5.trading",
    "app_name": "RTX5",
    "app_version": "1.1.70",
    "app_build": "43",
    "in_foreground": false,
    "app_id": "60B4F2D8-FF11-37C0-BBC9-148A64691503",
    "is_active": false,
    "type": "app"
  },
  "device": {
    "family": "iOS",
    "model": "iPhone12,1",
    "model_id": "N104AP",
    "arch": "arm64",
    "screen_width_pixels": 414,
    "screen_height_pixels": 896,
    "simulator": false,
    "memory_size": 4038508544,
    "free_memory": 66273280,
    "usable_memory": 3634003968,
    "locale": "en_IN",
    "low_power_mode": true,
    "type": "device"
  },
  "os": {
    "os": "iOS 27.2.1",
    "name": "iOS",
    "version": "27.2.1",
    "build": "24B156",
    "kernel_version": "Darwin Kernel Version 27.2.0: Tue Oct 13 21:42:30 PDT 2026; root:xnu-13432.42.3~28/RELEASE_ARM64_T8030",
    "rooted": false,
    "type": "os"
  },
  "ota_updates": {
    "channel": "yoforex-rtx5",
    "check_automatically": "never",
    "is_embedded_launch": false,
    "is_emergency_launch": false,
    "is_enabled": true,
    "is_using_embedded_assets": false,
    "launch_duration": 62.626,
    "runtime_version": "d2f49cde3b49221dae8d65aa4c2b29b64e3c336c",
    "type": "default",
    "update_id": "79851b86-245d-0bf9-d47c-8c54fbc8ef5b"
  },
  "rtx5_device": {
    "deviceTier": "standard",
    "fontScale": 1,
    "interfaceIdiom": "phone",
    "osVersion": "27.2.1",
    "otaVersion": "1.6.50",
    "platform": "ios",
    "screenScale": 2,
    "type": "default",
    "windowHeight": 896,
    "windowWidth": 414
  },
  "trace": {
    "trace_id": "4baf1990350c4a52b763800e5ae57aa6",
    "span_id": "da2e5e5755474ea2",
    "status": "unknown",
    "type": "trace"
  }
}
```

##### Complete Breadcrumbs Timeline (25 breadcrumbs — ZERO omitted)
| # | Timestamp (UTC) | Category | Type | Level | Message | Data (Full JSON) |
| :---: | :--- | :--- | :--- | :---: | :--- | :--- |
| 0 | `2026-12-07T09:37:35.881000Z` | `http` | `http` | info | — | `{"method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-07T09:37:35.703Z","response_body_size":3,"status_code":200,"url":"http://127.0.0.1:18404/api/v2/orders/pending/200034"}` |
| 1 | `2026-12-07T09:37:35.900000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/orders/pending/200034"}` |
| 2 | `2026-12-07T09:37:36.665000Z` | `http` | `http` | info | — | `{"method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-07T09:37:36.485Z","response_body_size":319,"status_code":200,"url":"http://127.0.0.1:18404/api/v2/account/200034"}` |
| 3 | `2026-12-07T09:37:36.673000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/account/200034"}` |
| 4 | `2026-12-07T09:37:41.867000Z` | `http` | `http` | info | — | `{"method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-07T09:37:41.684Z","response_body_size":318,"status_code":200,"url":"http://127.0.0.1:18404/api/v2/account/200034"}` |
| 5 | `2026-12-07T09:37:41.867000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/account/200034"}` |
| 6 | `2026-12-07T09:37:43.402000Z` | `http` | `http` | info | — | `{"http.query":"timeframe=M1&from=1796636221&to=1796636263&limit=3000","method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-07T09:37:43.091Z","response_body_size":50,"status_code":200,"url":"http://127.0.0.1:18404/api/v2/candles/GBPUSD"}` |
| 7 | `2026-12-07T09:37:44.692000Z` | `http` | `http` | info | — | `{"method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-07T09:37:44.685Z","response_body_size":776,"status_code":200,"url":"http://127.0.0.1:18404/api/tcp-client/status"}` |
| 8 | `2026-12-07T09:37:44.693000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/tcp-client/status"}` |
| 9 | `2026-12-07T09:37:45.873000Z` | `http` | `http` | info | — | `{"method":"HEAD","reason":"no content","request_body_size":0,"request_start":"2026-12-07T09:37:45.820Z","response_body_size":0,"status_code":204,"url":"https://clients3.google.com/generate_204"}` |
| 10 | `2026-12-07T09:37:45.875000Z` | `fetch` | `http` | info | — | `{"method":"HEAD","status_code":204,"url":"https://clients3.google.com/generate_204"}` |
| 11 | `2026-12-07T09:37:46.091000Z` | `http` | `http` | info | — | `{"method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-07T09:37:45.904Z","response_body_size":3,"status_code":200,"url":"http://127.0.0.1:18404/api/v2/orders/pending/200034"}` |
| 12 | `2026-12-07T09:37:46.093000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/orders/pending/200034"}` |
| 13 | `2026-12-07T09:37:47.062000Z` | `http` | `http` | info | — | `{"method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-07T09:37:46.884Z","response_body_size":318,"status_code":200,"url":"http://127.0.0.1:18404/api/v2/account/200034"}` |
| 14 | `2026-12-07T09:37:47.066000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/account/200034"}` |
| 15 | `2026-12-07T09:37:48.645000Z` | `ui.lifecycle` | `navigation` | info | — | `{"beingPresented":"false","is_window_rootViewController":"true","screen":"UITrackingElementWindowController","window":"<UITextEffectsWindow: 0x000000013e1aca00; opaque = false>","window_isKeyWindow":"false","window_windowLevel":"10.0"}` |
| 16 | `2026-12-07T09:37:49.751000Z` | `device.event` | `system` | info | — | `{"action":"UIKeyboardDidHideNotification"}` |
| 17 | `2026-12-07T09:37:50.149000Z` | `app.lifecycle` | `navigation` | info | — | `{"state":"inactive"}` |
| 18 | `2026-12-07T09:37:50.155000Z` | `app.lifecycle` | `navigation` | info | — | `{"state":"active"}` |
| 19 | `2026-12-07T09:37:50.180000Z` | `http` | `http` | info | — | `{"method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-07T09:37:50.178Z","response_body_size":776,"status_code":200,"url":"http://127.0.0.1:18404/api/tcp-client/status"}` |
| 20 | `2026-12-07T09:37:50.223000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/tcp-client/status"}` |
| 21 | `2026-12-07T09:37:51.385000Z` | `app.lifecycle` | `navigation` | info | — | `{"state":"inactive"}` |
| 22 | `2026-12-07T09:37:52.153000Z` | `app.lifecycle` | `navigation` | info | — | `{"state":"background"}` |
| 23 | `2026-12-07T09:37:52.154000Z` | `http` | `http` | info | — | `{"method":"GET","request_body_size":0,"request_start":"2026-12-07T09:37:52.078Z","response_body_size":0,"url":"http://127.0.0.1:18404/api/v2/account/200034"}` |
| 24 | `2026-12-07T09:37:52.453000Z` | `fetch` | `http` | error | — | `{"method":"GET","url":"http://127.0.0.1:18404/api/v2/account/200034"}` |

###### Historical Event #3 of 3 — iPhone 15 (iPhone15,4) · iOS 27.2.1 (`1338bf37b9ba44268bc82a655eec698a`)

| Field | Value |
| :--- | :--- |
| **Device & OS** | **iPhone 15 (iPhone15,4) · iOS 27.2.1** |
| **Event ID** | `1338bf37b9ba44268bc82a655eec698a` |
| **Date Created (UTC)** | `2026-12-05T08:42:41Z` |
| **Date Received (UTC)** | `2026-12-05T10:10:30.368431Z` |
| **Release** | `com.rtx5.trading@1.1.70+43` |
| **Dist (Build)** | `43` |
| **Platform** | `cocoa` |
| **Fingerprints** | `["97dbc2ed321a4546676f5873a909a1ca"]` |
| **User / Geo** | `{"id":"BB2D3525-C264-4B20-BE1E-A5769CEE7F16","email":null,"username":null,"ip_address":null,"name":null,"geo":{"country_code":"IN","city":"Kolkata","region":"India"},"data":null}` |
| **SDK** | `{"name":"sentry.cocoa.react-native","version":"9.29.0"}` |
| **Attachments** | `[]` |

##### Event Processing Errors / Missing Symbols (dSYMs / Source Maps)
```json
[
  {
    "type": "native_missing_dsym",
    "message": "A required debug information file was missing.",
    "data": {
      "image_path": "/private/var/containers/Bundle/Application/713BD78E-EF1D-45C3-BEAD-0965ED1000A2/RTX5.app/RTX5",
      "image_uuid": "60b4f2d8-ff11-37c0-bbc9-148a64691503",
      "message": "None"
    }
  },
  {
    "type": "native_optionally_bundled_dsym",
    "message": "An optional debug information file was missing.",
    "data": {
      "image_path": "/private/var/containers/Bundle/Application/713BD78E-EF1D-45C3-BEAD-0965ED1000A2/RTX5.app/Frameworks/React.framework/React",
      "image_uuid": "afca3b15-76c2-3d0c-b121-5b68a29606d6",
      "message": "None"
    }
  },
  {
    "type": "native_optionally_bundled_dsym",
    "message": "An optional debug information file was missing.",
    "data": {
      "image_path": "/private/var/containers/Bundle/Application/713BD78E-EF1D-45C3-BEAD-0965ED1000A2/RTX5.app/Frameworks/ReactNativeDependencies.framework/ReactNativeDependencies",
      "image_uuid": "76ebc8b2-984d-359d-b460-618ac9bc41c0",
      "message": "None"
    }
  },
  {
    "type": "native_optionally_bundled_dsym",
    "message": "An optional debug information file was missing.",
    "data": {
      "image_path": "/private/var/containers/Bundle/Application/713BD78E-EF1D-45C3-BEAD-0965ED1000A2/RTX5.app/Frameworks/hermesvm.framework/hermesvm",
      "image_uuid": "4fff22fd-64c1-3133-af6a-fb74c1dfff6f",
      "message": "None"
    }
  }
]
```

##### Exceptions & Complete Stack Traces (1)
**Exception #1: `SIGPIPE`**
- **Value:** Signal 13, Code 0
- **Module:** `—`
- **Thread ID:** `0`
- **Mechanism:**
```json
{
  "type": "signal",
  "synthetic": true,
  "handled": false,
  "data": {
    "relevant_address": "0x00000001cf4cc884"
  },
  "meta": {
    "signal": {
      "number": 13,
      "code": 0,
      "name": "SIGPIPE"
    },
    "mach_exception": {
      "exception": 65537,
      "code": 0,
      "subcode": 0
    }
  }
}
```
- **CPU Registers:**
```json
{
  "cpsr": "0x80001000",
  "fp": "0x16d85db30",
  "lr": "0x1c7d5ebcc",
  "pc": "0x1cf4cc884",
  "sp": "0x16d85db20",
  "x0": "0xa8640a34f92b02da",
  "x1": "0x2148e5340",
  "x10": "0x8f9d00020d299ad8",
  "x11": "0x938000021c502a01",
  "x12": "0x2",
  "x13": "0x2",
  "x14": "0x20d2e5d58",
  "x15": "0x20d2e5d58",
  "x16": "0x20d2e5d58",
  "x17": "0x4",
  "x18": "0x0",
  "x19": "0xa8640a34f92b02da",
  "x2": "0x20d40f8d8",
  "x20": "0x1629571b0",
  "x21": "0x1084aa6c0",
  "x22": "0x2159f3706",
  "x23": "0x167d69d00",
  "x24": "0x162954c30",
  "x25": "0x162954c30",
  "x26": "0xe0",
  "x27": "0x162954c30",
  "x28": "0x1609d0240",
  "x3": "0x0",
  "x4": "0x0",
  "x5": "0x16d85ddb8",
  "x6": "0x1",
  "x7": "0x3ff800",
  "x8": "0x20d2ae960",
  "x9": "0x0"
}
```
- **Stack Frames (25 total — ZERO frames omitted):**

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `dyld` | `start` | `—` | `0x19f954520` | `—` | — |
| 1 | **YES** | `/private/var/containers/Bundle/Application/713BD78E-EF1D-45C3-BEAD-0965ED1000A2/RTX5.app/RTX5` | `<unknown>` | `—` | `0x102743958` | `—` | — |
| 2 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `-[_UIPointerInteractionAssistant init]` | `—` | `0x1a3f6fa2c` | `—` | — |
| 3 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `UIApplicationMain` | `—` | `0x1a3cd8aa0` | `—` | — |
| 4 | no | `/System/Library/PrivateFrameworks/GraphicsServices.framework/GraphicsServices` | `GSEventRunModal` | `—` | `0x24c35cf20` | `—` | — |
| 5 | no | `/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation` | `_CFRunLoopRunSpecificWithOptions` | `—` | `0x19fb037e0` | `—` | — |
| 6 | no | `/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation` | `__CFRunLoopRun` | `—` | `0x19fb02370` | `—` | — |
| 7 | no | `/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation` | `__CFRunLoopDoSources0` | `—` | `0x19fb03254` | `—` | — |
| 8 | no | `/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation` | `__CFRunLoopDoSource0` | `—` | `0x19fb21d24` | `—` | — |
| 9 | no | `/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation` | `__CFRUNLOOP_IS_CALLING_OUT_TO_A_SOURCE0_PERFORM_FUNCTION__` | `—` | `0x19fb21db0` | `—` | — |
| 10 | no | `/System/Library/PrivateFrameworks/BoardServices.framework/BoardServices` | `BSServiceMainRunLoopSourceHandler` | `—` | `0x1aeeae720` | `—` | — |
| 11 | no | `/System/Library/PrivateFrameworks/BoardServices.framework/BoardServices` | `__BSSERVICEMAINRUNLOOPQUEUE_IS_CALLING_OUT_TO_A_BLOCK__` | `—` | `0x1aeeae8c0` | `—` | — |
| 12 | no | `/usr/lib/system/libdispatch.dylib` | `_dispatch_block_invoke_direct` | `—` | `0x1ce442d30` | `—` | — |
| 13 | no | `/usr/lib/system/libdispatch.dylib` | `_dispatch_client_callout` | `—` | `0x1ce457fb0` | `—` | — |
| 14 | no | `/System/Library/PrivateFrameworks/FrontBoardServices.framework/FrontBoardServices` | `-[FBSWorkspace _calloutQueue_executeCalloutFromSource:withBlock:]` | `—` | `0x1c7d5c454` | `—` | — |
| 15 | no | `/System/Library/PrivateFrameworks/FrontBoardServices.framework/FrontBoardServices` | `__94-[FBSWorkspaceScenesClient _queue_updateScene:withSettings:diff:transitionContext:completion:]_block_invoke_2` | `—` | `0x1c7d5c368` | `—` | — |
| 16 | no | `/System/Library/PrivateFrameworks/FrontBoardServices.framework/FrontBoardServices` | `__94-[FBSWorkspaceScenesClient _queue_updateScene:withSettings:diff:transitionContext:completion:]_block_invoke_2.cold.1` | `—` | `0x1c7d5bad8` | `—` | — |
| 17 | no | `/System/Library/PrivateFrameworks/FrontBoardServices.framework/FrontBoardServices` | `-[FBSScene updater:didUpdateSettings:withDiff:transitionContext:completion:]` | `—` | `0x1c7d6baa4` | `—` | — |
| 18 | no | `/System/Library/PrivateFrameworks/FrontBoardServices.framework/FrontBoardServices` | `-[FBSScene _callOutQueue_maybeCoalesceClientSettingsUpdates:]` | `—` | `0x1c7d5bd50` | `—` | — |
| 19 | no | `/System/Library/PrivateFrameworks/FrontBoardServices.framework/FrontBoardServices` | `__76-[FBSScene updater:didUpdateSettings:withDiff:transitionContext:completion:]_block_invoke.144` | `—` | `0x1c7d81180` | `—` | — |
| 20 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `-[UIApplicationSceneClientAgent scene:handleEvent:withCompletion:]` | `—` | `0x1a3f5e5c8` | `—` | — |
| 21 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `-[UIScene scene:didUpdateWithDiff:transitionContext:completion:]` | `—` | `0x1a3d119bc` | `—` | — |
| 22 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `-[UIScene _emitSceneSettingsUpdateResponseForCompletion:afterSceneUpdateWork:]` | `—` | `0x1a3c6b32c` | `—` | — |
| 23 | no | `/System/Library/PrivateFrameworks/UIKitCore.framework/UIKitCore` | `-[_UISceneInstrumentationEmitter noteSettingsUpdateBeganWithSettings:]` | `—` | `0x1a5148c40` | `—` | — |
| 24 | no | `/usr/lib/objc/libobjcMsgSend5.dylib` | `objc_msgSend` | `—` | `0x1cf4cc884` | `—` | — |

##### Threads Dump (24 threads — ALL frames included)
###### Thread `0` (CRASHED, CURRENT) [25 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 9 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 10 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 11 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 12 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 13 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 14 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 15 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 16 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 17 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 18 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 19 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 20 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 21 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 22 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 23 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 24 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `2` [11 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 9 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 10 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `5` [32 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 9 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 10 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 11 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 12 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 13 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 14 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 15 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 16 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 17 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 18 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 19 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 20 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 21 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 22 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 23 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 24 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 25 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 26 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 27 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 28 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 29 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 30 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 31 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `6` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `8` [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `9` [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `10` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `11` [7 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `12` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `13` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `14` [1 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `15` — com.facebook.SocketRocket.NetworkThread [10 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 9 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `16` — com.apple.NSURLConnectionLoader [9 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `18` — com.apple.CoreMotion.MotionThread [9 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `19` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `20` — SentryCrash Exception Handler (Secondary) [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `21` — SentryCrash Exception Handler (Primary) [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `22` — io.sentry.app-hang-tracker [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `23` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `24` [9 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `25` [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `26` [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `27` [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `28` [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

##### All Event Tags (22)
| Tag Key | Value |
| :--- | :--- |
| `app.device` | `ebfe0ab54cfcfbec5a36057e6e928cc3070cc5ce` |
| `device` | `iPhone15,4` |
| `device.class` | `high` |
| `device.family` | `iOS` |
| `device_tier` | `standard` |
| `dist` | `43` |
| `environment` | `production` |
| `event.environment` | `native` |
| `event.origin` | `ios` |
| `handled` | `no` |
| `interface_type` | `exception` |
| `level` | `fatal` |
| `mechanism` | `signal` |
| `os` | `iOS 27.2.1` |
| `os.build` | `24B156` |
| `os.name` | `iOS` |
| `os.rooted` | `no` |
| `ota_version` | `1.5.51` |
| `release` | `com.rtx5.trading@1.1.70+43` |
| `turbo_module.method` | `null` |
| `turbo_module.name` | `null` |
| `user` | `id:BB2D3525-C264-4B20-BE1E-A5769CEE7F16` |

##### All Event Contexts (6 context objects — complete JSON)
```json
{
  "app": {
    "app_start_time": "2026-12-05T08:25:27Z",
    "device_app_hash": "ebfe0ab54cfcfbec5a36057e6e928cc3070cc5ce",
    "build_type": "app store",
    "app_identifier": "com.rtx5.trading",
    "app_name": "RTX5",
    "app_version": "1.1.70",
    "app_build": "43",
    "in_foreground": true,
    "app_id": "60B4F2D8-FF11-37C0-BBC9-148A64691503",
    "is_active": false,
    "type": "app"
  },
  "device": {
    "family": "iOS",
    "model": "iPhone15,4",
    "model_id": "D37AP",
    "arch": "arm64",
    "screen_width_pixels": 393,
    "screen_height_pixels": 852,
    "simulator": false,
    "memory_size": 5964300288,
    "free_memory": 137330688,
    "usable_memory": 5205475328,
    "locale": "en_IN",
    "low_power_mode": false,
    "type": "device"
  },
  "os": {
    "os": "iOS 27.2.1",
    "name": "iOS",
    "version": "27.2.1",
    "build": "24B156",
    "kernel_version": "Darwin Kernel Version 27.2.0: Tue Oct 13 21:24:27 PDT 2026; root:xnu-13432.42.3~28/RELEASE_ARM64_T8120",
    "rooted": false,
    "type": "os"
  },
  "ota_updates": {
    "channel": "yoforex-rtx5",
    "check_automatically": "never",
    "is_embedded_launch": false,
    "is_emergency_launch": false,
    "is_enabled": true,
    "is_using_embedded_assets": false,
    "launch_duration": 21.1757,
    "runtime_version": "d2f49cde3b49221dae8d65aa4c2b29b64e3c336c",
    "type": "default",
    "update_id": "f2adeced-41e5-cbc3-4c42-8c424a8bb1b9"
  },
  "rtx5_device": {
    "deviceTier": "standard",
    "fontScale": 0.823,
    "interfaceIdiom": "phone",
    "osVersion": "27.2.1",
    "otaVersion": "1.5.51",
    "platform": "ios",
    "screenScale": 3,
    "type": "default",
    "windowHeight": 852,
    "windowWidth": 393
  },
  "trace": {
    "trace_id": "e3b4d2a208a84528ac62f1bf30a833ae",
    "span_id": "f3b25f95b4cb4d73",
    "status": "unknown",
    "type": "trace"
  }
}
```

##### Complete Breadcrumbs Timeline (25 breadcrumbs — ZERO omitted)
| # | Timestamp (UTC) | Category | Type | Level | Message | Data (Full JSON) |
| :---: | :--- | :--- | :--- | :---: | :--- | :--- |
| 0 | `2026-12-05T08:25:38.754000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/binary-candles/SOLUSD?timeframe=[redacted]&limit=[redacted]"}` |
| 1 | `2026-12-05T08:25:38.754000Z` | `http` | `http` | info | — | `{"method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-05T08:25:38.102Z","response_body_size":3,"status_code":200,"url":"http://127.0.0.1:18404/api/v2/quotes"}` |
| 2 | `2026-12-05T08:25:38.755000Z` | `http` | `http` | info | — | `{"http.query":"timeframe=D1&limit=2","method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-05T08:25:38.402Z","response_body_size":132,"status_code":200,"url":"http://127.0.0.1:18404/api/v2/binary-candles/ETHUSD"}` |
| 3 | `2026-12-05T08:25:38.755000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/binary-candles/LTCUSD?timeframe=[redacted]&limit=[redacted]"}` |
| 4 | `2026-12-05T08:25:38.756000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/quotes"}` |
| 5 | `2026-12-05T08:25:38.758000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/binary-candles/ETHUSD?timeframe=[redacted]&limit=[redacted]"}` |
| 6 | `2026-12-05T08:25:39.435000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/positions/200034/history?from=[redacted]&to=[redacted]&limit=[redacted]"}` |
| 7 | `2026-12-05T08:25:39.651000Z` | `http` | `http` | info | — | `{"http.query":"from=1792571135&to=1796459134&limit=1000","method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-05T08:25:37.329Z","response_body_size":412238,"status_code":200,"url":"http://127.0.0.1:18404/api/v2/positions/200034/history"}` |
| 8 | `2026-12-05T08:25:40.550000Z` | `http` | `http` | info | — | `{"http.query":"symbols=EURUSD,GBPUSD,USDJPY,XAUUSD,BTCUSD,ETHUSD,SOLUSD,XRPUSD,LTCUSD","method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-05T08:25:40.279Z","response_body_size":3,"status_code":200,"url":"http://127.0.0.1:18404/api/v2/quotes"}` |
| 9 | `2026-12-05T08:25:40.550000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/quotes?symbols=[redacted]"}` |
| 10 | `2026-12-05T08:25:40.586000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"https://nfs.faireconomy.media/ff_calendar_thisweek.json"}` |
| 11 | `2026-12-05T08:25:40.587000Z` | `http` | `http` | info | — | `{"method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-05T08:25:40.328Z","response_body_size":14442,"status_code":200,"url":"https://nfs.faireconomy.media/ff_calendar_thisweek.json"}` |
| 12 | `2026-12-05T08:25:41.158000Z` | `http` | `http` | info | — | `{"method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-05T08:25:40.552Z","response_body_size":3,"status_code":200,"url":"http://127.0.0.1:18404/api/v2/quotes"}` |
| 13 | `2026-12-05T08:25:41.159000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/quotes"}` |
| 14 | `2026-12-05T08:25:41.540000Z` | `app.lifecycle` | `navigation` | info | — | `{"state":"inactive"}` |
| 15 | `2026-12-05T08:25:41.795000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/positions/200034/history?from=[redacted]&to=[redacted]&limit=[redacted]"}` |
| 16 | `2026-12-05T08:25:42.265000Z` | `app.lifecycle` | `navigation` | info | — | `{"state":"background"}` |
| 17 | `2026-12-05T08:25:42.271000Z` | `http` | `http` | info | — | `{"http.query":"symbols=BTCUSD","method":"GET","request_body_size":0,"request_start":"2026-12-05T08:25:42.104Z","response_body_size":0,"url":"http://127.0.0.1:18404/api/v2/quotes"}` |
| 18 | `2026-12-05T08:25:42.271000Z` | `http` | `http` | info | — | `{"http.query":"symbols=ETHUSD","method":"GET","request_body_size":0,"request_start":"2026-12-05T08:25:42.105Z","response_body_size":0,"url":"http://127.0.0.1:18404/api/v2/quotes"}` |
| 19 | `2026-12-05T08:25:42.326000Z` | `http` | `http` | info | — | `{"http.query":"from=1794515135&to=1796459134&limit=1000","method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-05T08:25:39.673Z","response_body_size":412238,"status_code":200,"url":"http://127.0.0.1:18404/api/v2/positions/200034/history"}` |
| 20 | `2026-12-05T08:25:42.390000Z` | `fetch` | `http` | error | — | `{"method":"GET","url":"http://127.0.0.1:18404/api/v2/quotes?symbols=[redacted]"}` |
| 21 | `2026-12-05T08:25:42.390000Z` | `fetch` | `http` | error | — | `{"method":"GET","url":"http://127.0.0.1:18404/api/v2/quotes?symbols=[redacted]"}` |
| 22 | `2026-12-05T08:42:41.145000Z` | `http` | `http` | info | — | `{"http.query":"from=1795487135&to=1796459134&limit=1000","method":"GET","request_body_size":0,"request_start":"2026-12-05T08:25:42.372Z","response_body_size":0,"url":"http://127.0.0.1:18404/api/v2/positions/200034/history"}` |
| 23 | `2026-12-05T08:42:41.147000Z` | `app.lifecycle` | `navigation` | info | — | `{"state":"foreground"}` |
| 24 | `2026-12-05T08:42:41.162000Z` | `fetch` | `http` | error | — | `{"method":"GET","url":"http://127.0.0.1:18404/api/v2/positions/200034/history?from=[redacted]&to=[redacted]&limit=[redacted]"}` |

---

### 4.4 Device: iPhone 17 Pro Max (iPhone18,2) · iOS 27.2.1

> **Device:** iPhone 17 Pro Max (iPhone18,2) · iOS 27.2.1  
> **Issues in this section (1):** `RTX5-MOBILE-4`

<a id="issue-rtx5-mobile-4"></a>
#### 4.4.1 Issue `RTX5-MOBILE-4` — EXC_BAD_ACCESS — _pthread_start

##### Issue Metadata
| Field | Value |
| :--- | :--- |
| **Device Name(s)** | **iPhone 17 Pro Max (iPhone18,2) (1)** |
| **Affected OS Versions** | iOS 27.2.1 |
| **Short ID** | `RTX5-MOBILE-4` |
| **Numeric Issue ID** | `7882563467` |
| **Sentry Permalink** | https://yoforex.sentry.io/issues/7882563467/ |
| **Detected Platform(s)** | `ios` (Sentry platform: `cocoa`) |
| **AI Ledger Status** | **Fixed in Live OTA v1.7.73** |
| **Sentry Status / Substatus** | `unresolved` / `new` |
| **Level / Priority** | `fatal` / `high` |
| **Unhandled** | `true` |
| **Total Events / Affected Users** | `1` events / `1` users |
| **First Seen (UTC)** | `2026-12-04T14:15:39Z` |
| **Last Seen (UTC)** | `2026-12-04T14:15:39Z` |
| **Culprit** | `(empty)` |
| **Affected OTA Versions** | 1.4.47 (1) |
| **Affected Native Releases** | com.rtx5.trading@1.1.70+43 (1) |
| **Session Replays** | `0` |

##### Issue Metadata Object (Raw Sentry `issue.metadata`)
```json
{
  "value": "Exception 1, Code 1, Subcode 0 >\nAttempted to dereference null pointer.",
  "type": "EXC_BAD_ACCESS",
  "synthetic": true,
  "function": "_pthread_start",
  "in_app_frame_mix": "mixed",
  "sdk": {
    "name": "sentry.cocoa.react-native",
    "name_normalized": "sentry.cocoa"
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

##### Complete Tag & Device Distributions (20 tag facets — ALL values included)
| Tag Key | Values (Count) |
| :--- | :--- |
| `os.build` | `24B156` (1) |
| `mechanism` | `mach` (1) |
| `level` | `fatal` (1) |
| `os.name` | `iOS` (1) |
| `event.origin` | `ios` (1) |
| `event.environment` | `native` (1) |
| `interface_type` | `exception` (1) |
| `os` | `iOS 27.2.1` (1) |
| `environment` | `production` (1) |
| `release` | `com.rtx5.trading@1.1.70+43` (1) |
| `dist` | `43` (1) |
| `device` | `iPhone18,2` (1) |
| `os.rooted` | `no` (1) |
| `app.device` | `7e70b9252706a65695e88686199ce73973ef931f` (1) |
| `user` | `id:22BC4F18-A846-4DCE-881E-0CE627A6EA70` (1) |
| `device_tier` | `standard` (1) |
| `device.class` | `high` (1) |
| `ota_version` | `1.4.47` (1) |
| `device.family` | `iOS` (1) |
| `handled` | `no` (1) |

##### Latest Event (Full Details) — iPhone 17 Pro Max (iPhone18,2) · iOS 27.2.1 (`f356dac1904d4b55a66b90bdef209cc2`)

| Field | Value |
| :--- | :--- |
| **Device & OS** | **iPhone 17 Pro Max (iPhone18,2) · iOS 27.2.1** |
| **Event ID** | `f356dac1904d4b55a66b90bdef209cc2` |
| **Date Created (UTC)** | `2026-12-04T14:15:39Z` |
| **Date Received (UTC)** | `2026-12-04T14:15:42.374366Z` |
| **Release** | `com.rtx5.trading@1.1.70+43` |
| **Dist (Build)** | `43` |
| **Platform** | `cocoa` |
| **Fingerprints** | `["17be79655070da2662d71b03cafa0438"]` |
| **User / Geo** | `{"id":"22BC4F18-A846-4DCE-881E-0CE627A6EA70","email":null,"username":null,"ip_address":null,"name":null,"geo":{"country_code":"IN","city":"Kolkata","region":"India"},"data":null}` |
| **SDK** | `{"name":"sentry.cocoa.react-native","version":"9.29.0"}` |
| **Debug Images Count** | `18` (App/Hermes images listed below) |
| **Attachments** | `[]` |

##### Event Processing Errors / Missing Symbols (dSYMs / Source Maps)
```json
[
  {
    "type": "native_missing_dsym",
    "message": "A required debug information file was missing.",
    "data": {
      "image_path": "/private/var/containers/Bundle/Application/00D5EF42-033D-4DB3-9E30-724C28472857/RTX5.app/RTX5",
      "image_uuid": "60b4f2d8-ff11-37c0-bbc9-148a64691503",
      "message": "None"
    }
  },
  {
    "type": "native_optionally_bundled_dsym",
    "message": "An optional debug information file was missing.",
    "data": {
      "image_path": "/private/var/containers/Bundle/Application/00D5EF42-033D-4DB3-9E30-724C28472857/RTX5.app/Frameworks/React.framework/React",
      "image_uuid": "afca3b15-76c2-3d0c-b121-5b68a29606d6",
      "message": "None"
    }
  },
  {
    "type": "native_optionally_bundled_dsym",
    "message": "An optional debug information file was missing.",
    "data": {
      "image_path": "/private/var/containers/Bundle/Application/00D5EF42-033D-4DB3-9E30-724C28472857/RTX5.app/Frameworks/ReactNativeDependencies.framework/ReactNativeDependencies",
      "image_uuid": "76ebc8b2-984d-359d-b460-618ac9bc41c0",
      "message": "None"
    }
  },
  {
    "type": "native_optionally_bundled_dsym",
    "message": "An optional debug information file was missing.",
    "data": {
      "image_path": "/private/var/containers/Bundle/Application/00D5EF42-033D-4DB3-9E30-724C28472857/RTX5.app/Frameworks/hermesvm.framework/hermesvm",
      "image_uuid": "4fff22fd-64c1-3133-af6a-fb74c1dfff6f",
      "message": "None"
    }
  }
]
```

##### App / Hermes Binary Debug Images (4 app images out of 18 total loaded)
```json
[
  {
    "code_file": "/private/var/containers/Bundle/Application/00D5EF42-033D-4DB3-9E30-724C28472857/RTX5.app/RTX5",
    "debug_id": "60b4f2d8-ff11-37c0-bbc9-148a64691503",
    "image_addr": "0x102450000",
    "image_size": 24051712,
    "debug_status": "missing"
  },
  {
    "code_file": "/private/var/containers/Bundle/Application/00D5EF42-033D-4DB3-9E30-724C28472857/RTX5.app/Frameworks/React.framework/React",
    "debug_id": "afca3b15-76c2-3d0c-b121-5b68a29606d6",
    "image_addr": "0x106a08000",
    "image_size": 5160960,
    "debug_status": "missing"
  },
  {
    "code_file": "/private/var/containers/Bundle/Application/00D5EF42-033D-4DB3-9E30-724C28472857/RTX5.app/Frameworks/ReactNativeDependencies.framework/ReactNativeDependencies",
    "debug_id": "76ebc8b2-984d-359d-b460-618ac9bc41c0",
    "image_addr": "0x1075b4000",
    "image_size": 606208,
    "debug_status": "missing"
  },
  {
    "code_file": "/private/var/containers/Bundle/Application/00D5EF42-033D-4DB3-9E30-724C28472857/RTX5.app/Frameworks/hermesvm.framework/hermesvm",
    "debug_id": "4fff22fd-64c1-3133-af6a-fb74c1dfff6f",
    "image_addr": "0x107870000",
    "image_size": 2850816,
    "debug_status": "missing"
  }
]
```

##### Exceptions & Complete Stack Traces (1)
**Exception #1: `EXC_BAD_ACCESS`**
- **Value:** Exception 1, Code 1, Subcode 0 >
Attempted to dereference null pointer.
- **Module:** `—`
- **Thread ID:** `17`
- **Mechanism:**
```json
{
  "type": "mach",
  "synthetic": true,
  "handled": false,
  "meta": {
    "signal": {
      "number": 11,
      "code": 0,
      "name": "SIGSEGV",
      "code_name": "SEGV_NOOP"
    },
    "mach_exception": {
      "exception": 1,
      "code": 1,
      "subcode": 0,
      "name": "EXC_BAD_ACCESS"
    }
  }
}
```
- **CPU Registers:**
```json
{
  "cpsr": "0x20000000",
  "fp": "0x16e526dd0",
  "lr": "0x102952514",
  "pc": "0x107a86130",
  "sp": "0x16e526dc0",
  "x0": "0x10d3a01e0",
  "x1": "0x16e526e08",
  "x10": "0x10d00a2a8",
  "x11": "0x2",
  "x12": "0x0",
  "x13": "0x0",
  "x14": "0x1d800",
  "x15": "0x0",
  "x16": "0x107a86108",
  "x17": "0x1f41df758",
  "x18": "0x0",
  "x19": "0x11496fbf8",
  "x2": "0x10c786c40",
  "x20": "0x10d00a2a8",
  "x21": "0x115444c98",
  "x22": "0x3e8",
  "x23": "0xffdf3b645a1cac08",
  "x24": "0x16e526f10",
  "x25": "0x0",
  "x26": "0x0",
  "x27": "0x0",
  "x28": "0x0",
  "x3": "0x10d2c6760",
  "x4": "0x276",
  "x5": "0x200",
  "x6": "0x10295a418",
  "x7": "0x2",
  "x8": "0x0",
  "x9": "0x110faf000"
}
```
- **Stack Frames (12 total — ZERO frames omitted):**

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `/usr/lib/system/libsystem_pthread.dylib` | `_pthread_start` | `—` | `0x1927b3018` | `—` | — |
| 1 | **YES** | `/private/var/containers/Bundle/Application/00D5EF42-033D-4DB3-9E30-724C28472857/RTX5.app/Frameworks/hermesvm.framework/hermesvm` | `<unknown>` | `—` | `0x1079d3db0` | `—` | — |
| 2 | **YES** | `/private/var/containers/Bundle/Application/00D5EF42-033D-4DB3-9E30-724C28472857/RTX5.app/Frameworks/hermesvm.framework/hermesvm` | `<unknown>` | `—` | `0x1079d3f4c` | `—` | — |
| 3 | **YES** | `/private/var/containers/Bundle/Application/00D5EF42-033D-4DB3-9E30-724C28472857/RTX5.app/Frameworks/hermesvm.framework/hermesvm` | `<unknown>` | `—` | `0x1078a9ba8` | `—` | — |
| 4 | **YES** | `/private/var/containers/Bundle/Application/00D5EF42-033D-4DB3-9E30-724C28472857/RTX5.app/Frameworks/hermesvm.framework/hermesvm` | `<unknown>` | `—` | `0x1078a9bf4` | `—` | — |
| 5 | **YES** | `/private/var/containers/Bundle/Application/00D5EF42-033D-4DB3-9E30-724C28472857/RTX5.app/RTX5` | `<unknown>` | `—` | `0x102952084` | `—` | — |
| 6 | **YES** | `/private/var/containers/Bundle/Application/00D5EF42-033D-4DB3-9E30-724C28472857/RTX5.app/RTX5` | `<unknown>` | `—` | `0x1026b5580` | `—` | — |
| 7 | **YES** | `/private/var/containers/Bundle/Application/00D5EF42-033D-4DB3-9E30-724C28472857/RTX5.app/RTX5` | `<unknown>` | `—` | `0x10295b114` | `—` | — |
| 8 | **YES** | `/private/var/containers/Bundle/Application/00D5EF42-033D-4DB3-9E30-724C28472857/RTX5.app/RTX5` | `<unknown>` | `—` | `0x10295b1f8` | `—` | — |
| 9 | **YES** | `/private/var/containers/Bundle/Application/00D5EF42-033D-4DB3-9E30-724C28472857/RTX5.app/RTX5` | `<unknown>` | `—` | `0x10295b240` | `—` | — |
| 10 | **YES** | `/private/var/containers/Bundle/Application/00D5EF42-033D-4DB3-9E30-724C28472857/RTX5.app/RTX5` | `<unknown>` | `—` | `0x102952514` | `—` | — |
| 11 | **YES** | `/private/var/containers/Bundle/Application/00D5EF42-033D-4DB3-9E30-724C28472857/RTX5.app/Frameworks/hermesvm.framework/hermesvm` | `<unknown>` | `—` | `0x107a86130` | `—` | — |

##### Threads Dump (33 threads — ALL frames included)
###### Thread `0` [11 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 9 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 10 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `1` [1 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `2` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `3` [1 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `4` [1 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `5` [1 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `6` [1 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `7` [1 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `8` [1 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `9` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `10` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `11` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `12` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `13` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `14` [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `15` — com.facebook.react.runtime.JavaScript [25 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 9 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 10 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 11 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 12 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 13 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 14 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 15 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 16 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 17 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 18 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 19 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 20 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 21 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 22 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 23 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 24 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `16` — hades [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `17` (CRASHED) [12 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 9 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 10 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 11 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `18` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `19` — SentryCrash Exception Handler (Secondary) [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `20` — SentryCrash Exception Handler (Primary) (CURRENT) [1 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `21` — io.sentry.app-hang-tracker [6 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `22` — com.apple.UIKit.inProcessAnimationManager [7 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `23` — com.apple.CoreMotion.MotionThread [9 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `24` — com.apple.NSURLConnectionLoader [9 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `25` — JavaScriptCore libpas scavenger [3 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `26` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `27` — com.facebook.SocketRocket.NetworkThread [10 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 9 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `28` — com.apple.CFSocket.private [2 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `29` [4 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `30` [23 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 5 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 6 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 7 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 8 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 9 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 10 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 11 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 12 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 13 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 14 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 15 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 16 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 17 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 18 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 19 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 20 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 21 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 22 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `31` [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

###### Thread `32` [5 frames]

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 1 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 2 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 3 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |
| 4 | no | `—` | `<unknown>` | `—` | `—` | `—` | — |

##### All Event Tags (22)
| Tag Key | Value |
| :--- | :--- |
| `app.device` | `7e70b9252706a65695e88686199ce73973ef931f` |
| `device` | `iPhone18,2` |
| `device.class` | `high` |
| `device.family` | `iOS` |
| `device_tier` | `standard` |
| `dist` | `43` |
| `environment` | `production` |
| `event.environment` | `native` |
| `event.origin` | `ios` |
| `handled` | `no` |
| `interface_type` | `exception` |
| `level` | `fatal` |
| `mechanism` | `mach` |
| `os` | `iOS 27.2.1` |
| `os.build` | `24B156` |
| `os.name` | `iOS` |
| `os.rooted` | `no` |
| `ota_version` | `1.4.47` |
| `release` | `com.rtx5.trading@1.1.70+43` |
| `turbo_module.method` | `null` |
| `turbo_module.name` | `null` |
| `user` | `id:22BC4F18-A846-4DCE-881E-0CE627A6EA70` |

##### All Event Contexts (6 context objects — complete JSON)
```json
{
  "app": {
    "app_start_time": "2026-12-04T14:15:33Z",
    "device_app_hash": "7e70b9252706a65695e88686199ce73973ef931f",
    "build_type": "app store",
    "app_identifier": "com.rtx5.trading",
    "app_name": "RTX5",
    "app_version": "1.1.70",
    "app_build": "43",
    "in_foreground": true,
    "app_id": "60B4F2D8-FF11-37C0-BBC9-148A64691503",
    "is_active": true,
    "type": "app"
  },
  "device": {
    "family": "iOS",
    "model": "iPhone18,2",
    "model_id": "V54AP",
    "arch": "arm64",
    "screen_width_pixels": 440,
    "screen_height_pixels": 956,
    "simulator": false,
    "memory_size": 12263407616,
    "free_memory": 290127872,
    "usable_memory": 11347804160,
    "locale": "en_IN",
    "low_power_mode": false,
    "type": "device"
  },
  "os": {
    "os": "iOS 27.2.1",
    "name": "iOS",
    "version": "27.2.1",
    "build": "24B156",
    "kernel_version": "Darwin Kernel Version 27.2.0: Tue Oct 13 21:26:58 PDT 2026; root:xnu-13432.42.3~28/RELEASE_ARM64_T8150",
    "rooted": false,
    "type": "os"
  },
  "ota_updates": {
    "channel": "yoforex-rtx5",
    "check_automatically": "never",
    "is_embedded_launch": false,
    "is_emergency_launch": false,
    "is_enabled": true,
    "is_using_embedded_assets": false,
    "launch_duration": 19.8795,
    "runtime_version": "d2f49cde3b49221dae8d65aa4c2b29b64e3c336c",
    "type": "default",
    "update_id": "3ac201e5-0e20-7979-4e5d-1908c50e8fd3"
  },
  "rtx5_device": {
    "deviceTier": "standard",
    "fontScale": 0.823,
    "interfaceIdiom": "phone",
    "osVersion": "27.2.1",
    "otaVersion": "1.4.47",
    "platform": "ios",
    "screenScale": 3,
    "type": "default",
    "windowHeight": 956,
    "windowWidth": 440
  },
  "trace": {
    "trace_id": "bbae33f8f5da4f3bab49edde01b641de",
    "span_id": "a91c03de62eb443e",
    "status": "unknown",
    "type": "trace"
  }
}
```

##### Sentry Event `_meta` Diagnostics
```json
{
  "entries": {},
  "message": null,
  "user": null,
  "contexts": null,
  "sdk": null,
  "context": null,
  "packages": null,
  "tags": {
    "19": {
      "value": {
        "": {
          "err": [
            [
              "invalid_data",
              {
                "reason": "expected a non-empty value"
              }
            ]
          ]
        }
      }
    },
    "20": {
      "value": {
        "": {
          "err": [
            [
              "invalid_data",
              {
                "reason": "expected a non-empty value"
              }
            ]
          ]
        }
      }
    }
  }
}
```

##### Complete Breadcrumbs Timeline (25 breadcrumbs — ZERO omitted)
| # | Timestamp (UTC) | Category | Type | Level | Message | Data (Full JSON) |
| :---: | :--- | :--- | :--- | :---: | :--- | :--- |
| 0 | `2026-12-04T14:15:36.510000Z` | `expo.updates` | `default` | info | Downloading update | `—` |
| 1 | `2026-12-04T14:15:36.573000Z` | `http` | `http` | info | — | `{"http.query":"timeframe=M15&limit=120","method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-04T14:15:36.258Z","response_body_size":19431,"status_code":200,"url":"http://127.0.0.1:18404/api/v2/candles/XAUUSD"}` |
| 2 | `2026-12-04T14:15:36.574000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/candles/XAUUSD?timeframe=[redacted]&limit=[redacted]"}` |
| 3 | `2026-12-04T14:15:36.640000Z` | `http` | `http` | info | — | `{"method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-04T14:15:35.844Z","response_body_size":30411,"status_code":200,"url":"https://superadmin.orrnn.com/api/v1/brokers/orrnn/logo"}` |
| 4 | `2026-12-04T14:15:36.845000Z` | `http` | `http` | info | — | `{"method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-04T14:15:35.843Z","response_body_size":30411,"status_code":200,"url":"https://superadmin.orrnn.com/api/v1/brokers/orrnn/logo"}` |
| 5 | `2026-12-04T14:15:36.846000Z` | `http` | `http` | info | — | `{"method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-04T14:15:35.843Z","response_body_size":15291,"status_code":200,"url":"https://superadmin.orrnn.com/api/v1/brokers/flexy/logo"}` |
| 6 | `2026-12-04T14:15:37.003000Z` | `http` | `http` | info | — | `{"http.query":"timeframe=D1&limit=2","method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-04T14:15:36.716Z","response_body_size":387,"status_code":200,"url":"http://127.0.0.1:18404/api/v2/candles/EURUSD"}` |
| 7 | `2026-12-04T14:15:37.003000Z` | `http` | `http` | info | — | `{"http.query":"timeframe=D1&limit=2","method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-04T14:15:36.716Z","response_body_size":386,"status_code":200,"url":"http://127.0.0.1:18404/api/v2/candles/USDJPY"}` |
| 8 | `2026-12-04T14:15:37.003000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/candles/EURUSD?timeframe=[redacted]&limit=[redacted]"}` |
| 9 | `2026-12-04T14:15:37.003000Z` | `http` | `http` | info | — | `{"http.query":"timeframe=D1&limit=2","method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-04T14:15:36.716Z","response_body_size":386,"status_code":200,"url":"http://127.0.0.1:18404/api/v2/candles/GBPUSD"}` |
| 10 | `2026-12-04T14:15:37.004000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/candles/USDJPY?timeframe=[redacted]&limit=[redacted]"}` |
| 11 | `2026-12-04T14:15:37.004000Z` | `http` | `http` | info | — | `{"http.query":"timeframe=D1&limit=2","method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-04T14:15:36.717Z","response_body_size":386,"status_code":200,"url":"http://127.0.0.1:18404/api/v2/candles/XAUUSD"}` |
| 12 | `2026-12-04T14:15:37.004000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/candles/GBPUSD?timeframe=[redacted]&limit=[redacted]"}` |
| 13 | `2026-12-04T14:15:37.005000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/candles/XAUUSD?timeframe=[redacted]&limit=[redacted]"}` |
| 14 | `2026-12-04T14:15:37.282000Z` | `http` | `http` | info | — | `{"http.query":"timeframe=D1&limit=2","method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-04T14:15:37.005Z","response_body_size":395,"status_code":200,"url":"http://127.0.0.1:18404/api/v2/candles/BTCUSD"}` |
| 15 | `2026-12-04T14:15:37.283000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/candles/BTCUSD?timeframe=[redacted]&limit=[redacted]"}` |
| 16 | `2026-12-04T14:15:37.287000Z` | `http` | `http` | info | — | `{"http.query":"timeframe=D1&limit=2","method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-04T14:15:37.006Z","response_body_size":387,"status_code":200,"url":"http://127.0.0.1:18404/api/v2/candles/ETHUSD"}` |
| 17 | `2026-12-04T14:15:37.288000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/candles/ETHUSD?timeframe=[redacted]&limit=[redacted]"}` |
| 18 | `2026-12-04T14:15:37.313000Z` | `http` | `http` | info | — | `{"method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-04T14:15:36.506Z","response_body_size":17001,"status_code":200,"url":"https://otadeploy.yopips.com/manifest"}` |
| 19 | `2026-12-04T14:15:39.118000Z` | `http` | `http` | info | — | `{"http.query":"asset=_expo/static/js/ios/entry-e3a9ba33e6e78ccd2e788e33ec741950.hbc&branch=rtx5-production&platform=ios&runtimeVersion=d2f49cde3b49221dae8d65aa4c2b29b64e3c336c&updateId=17963895268131","method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-04T14:15:37.322Z","response_body_size":14872704,"status_code":200,"url":"https://otadeploy.yopips.com/assets"}` |
| 20 | `2026-12-04T14:15:39.160000Z` | `console` | `default` | info | [Startup] updates.fetch.finished [object Object] | `{"arguments":["[Startup] updates.fetch.finished",{"isNew":true,"isRollBackToEmbedded":false,"manifest":"12f2ab05-4f64-15b9-9b06-e9257b02a43f","targetVersion":"1.5.21"}],"logger":"console"}` |
| 21 | `2026-12-04T14:15:39.160000Z` | `console` | `default` | info | [Startup] updates.reload.quiesce.started [object Object] | `{"arguments":["[Startup] updates.reload.quiesce.started",{"timeoutMs":2500}],"logger":"console"}` |
| 22 | `2026-12-04T14:15:39.161000Z` | `console` | `default` | info | [Startup] updates.reload.quiesce.finished [object Object] | `{"arguments":["[Startup] updates.reload.quiesce.finished",{"elapsedMs":1}],"logger":"console"}` |
| 23 | `2026-12-04T14:15:39.165000Z` | `expo.updates` | `default` | info | Update downloaded | `{"updateId":"12f2ab05-4f64-15b9-9b06-e9257b02a43f"}` |
| 24 | `2026-12-04T14:15:39.261000Z` | `expo.updates` | `default` | info | Restarting for update | `—` |

---

### 4.5 Device: iPhone 15 (iPhone15,4) · iOS 27.2.1

> **Device:** iPhone 15 (iPhone15,4) · iOS 27.2.1  
> **Issues in this section (2):** `RTX5-MOBILE-2`, `RTX5-MOBILE-1`

<a id="issue-rtx5-mobile-2"></a>
#### 4.5.1 Issue `RTX5-MOBILE-2` — Error: Maximum update depth exceeded. This can happen when a component repeatedly calls setState inside componentWillUpdate or componentDidUpdate. React limits the number of nested updates to prevent infinite loops.

##### Issue Metadata
| Field | Value |
| :--- | :--- |
| **Device Name(s)** | **iPhone 15 (iPhone15,4) (1)** |
| **Affected OS Versions** | iOS 27.2.1 |
| **Short ID** | `RTX5-MOBILE-2` |
| **Numeric Issue ID** | `7880161915` |
| **Sentry Permalink** | https://yoforex.sentry.io/issues/7880161915/ |
| **Detected Platform(s)** | `ios` (Sentry platform: `javascript`) |
| **AI Ledger Status** | **Fixed in Code & Live OTA** |
| **Sentry Status / Substatus** | `unresolved` / `new` |
| **Level / Priority** | `error` / `high` |
| **Unhandled** | `false` |
| **Total Events / Affected Users** | `1` events / `1` users |
| **First Seen (UTC)** | `2026-12-03T09:59:16.532000Z` |
| **Last Seen (UTC)** | `2026-12-03T09:59:16Z` |
| **Culprit** | `enqueueConcurrentRenderForLane(main)` |
| **Affected OTA Versions** | 1.4.43 (1) |
| **Affected Native Releases** | com.rtx5.trading@1.1.70+43 (1) |
| **Session Replays** | `0` |

##### Issue Metadata Object (Raw Sentry `issue.metadata`)
```json
{
  "value": "Maximum update depth exceeded. This can happen when a component repeatedly calls setState inside componentWillUpdate or componentDidUpdate. React limits the number of nested updates to prevent infinite loops.",
  "type": "Error",
  "synthetic": false,
  "filename": "app:///main.jsbundle",
  "function": "enqueueConcurrentRenderForLane",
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

##### Complete Tag & Device Distributions (23 tag facets — ALL values included)
| Tag Key | Values (Count) |
| :--- | :--- |
| `interface_type` | `exception` (1) |
| `os.name` | `iOS` (1) |
| `os.rooted` | `no` (1) |
| `level` | `error` (1) |
| `ota_version` | `1.4.43` (1) |
| `handled` | `yes` (1) |
| `expo.updates.runtime_version` | `d2f49cde3b49221dae8d65aa4c2b29b64e3c336c` (1) |
| `expo.updates.update_id` | `e1c080c2-f1c1-9438-b20b-c7c0350c6dbc` (1) |
| `device` | `iPhone15,4` (1) |
| `dist` | `43` (1) |
| `app.device` | `9883783d71246b4f87b1e43ada3c70a6fea6e13a` (1) |
| `device.class` | `high` (1) |
| `os` | `iOS 27.2.1` (1) |
| `hermes` | `True` (1) |
| `event.environment` | `javascript` (1) |
| `environment` | `production` (1) |
| `device.family` | `iOS` (1) |
| `user` | `id:81FE38E8-72D3-4A33-8CD9-74217F949854` (1) |
| `mechanism` | `generic` (1) |
| `os.build` | `24B156` (1) |
| `expo.updates.channel` | `yoforex-rtx5` (1) |
| `release` | `com.rtx5.trading@1.1.70+43` (1) |
| `event.origin` | `javascript` (1) |

##### Latest Event (Full Details) — iPhone 15 (iPhone15,4) · iOS 27.2.1 (`b4d617abff7f49e28a1146840f0a01bc`)

| Field | Value |
| :--- | :--- |
| **Device & OS** | **iPhone 15 (iPhone15,4) · iOS 27.2.1** |
| **Event ID** | `b4d617abff7f49e28a1146840f0a01bc` |
| **Date Created (UTC)** | `2026-12-03T09:59:16.532000Z` |
| **Date Received (UTC)** | `2026-12-03T09:59:17.022088Z` |
| **Release** | `com.rtx5.trading@1.1.70+43` |
| **Dist (Build)** | `43` |
| **Platform** | `javascript` |
| **Fingerprints** | `["e5c0feb323b7ee2559ac7308ea2534b0"]` |
| **User / Geo** | `{"id":"81FE38E8-72D3-4A33-8CD9-74217F949854","email":null,"username":null,"ip_address":null,"name":null,"geo":{"country_code":"IN","city":"Kolkata","region":"India"},"data":null}` |
| **SDK** | `{"name":"sentry.javascript.react-native","version":"8.28.1"}` |
| **Debug Images Count** | `1` (App/Hermes images listed below) |
| **Attachments** | `[]` |

##### Event Processing Errors / Missing Symbols (dSYMs / Source Maps)
```json
[
  {
    "type": "js_no_source",
    "message": "Source code was not found",
    "data": {
      "symbolicator_type": "missing_source",
      "url": "app:///main.jsbundle"
    }
  }
]
```

##### Exceptions & Complete Stack Traces (1)
**Exception #1: `Error`**
- **Value:** Maximum update depth exceeded. This can happen when a component repeatedly calls setState inside componentWillUpdate or componentDidUpdate. React limits the number of nested updates to prevent infinite loops.
- **Module:** `—`
- **Thread ID:** `—`
- **Mechanism:**
```json
{
  "type": "generic",
  "handled": true
}
```
- **Stack Frames (50 total — ZERO frames omitted):**

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | **YES** | `—` | `commitPassiveMountOnFiber` | `app:///main.jsbundle:1:1418241` | `—` | `—` | — |
| 1 | **YES** | `—` | `recursivelyTraversePassiveMountEffects` | `app:///main.jsbundle:1:1417226` | `—` | `—` | — |
| 2 | **YES** | `—` | `commitPassiveMountOnFiber` | `app:///main.jsbundle:1:1418293` | `—` | `—` | — |
| 3 | **YES** | `—` | `recursivelyTraversePassiveMountEffects` | `app:///main.jsbundle:1:1417226` | `—` | `—` | — |
| 4 | **YES** | `—` | `commitPassiveMountOnFiber` | `app:///main.jsbundle:1:1418293` | `—` | `—` | — |
| 5 | **YES** | `—` | `recursivelyTraversePassiveMountEffects` | `app:///main.jsbundle:1:1417226` | `—` | `—` | — |
| 6 | **YES** | `—` | `commitPassiveMountOnFiber` | `app:///main.jsbundle:1:1418293` | `—` | `—` | — |
| 7 | **YES** | `—` | `recursivelyTraversePassiveMountEffects` | `app:///main.jsbundle:1:1417226` | `—` | `—` | — |
| 8 | **YES** | `—` | `commitPassiveMountOnFiber` | `app:///main.jsbundle:1:1418241` | `—` | `—` | — |
| 9 | **YES** | `—` | `recursivelyTraversePassiveMountEffects` | `app:///main.jsbundle:1:1417226` | `—` | `—` | — |
| 10 | **YES** | `—` | `commitPassiveMountOnFiber` | `app:///main.jsbundle:1:1418293` | `—` | `—` | — |
| 11 | **YES** | `—` | `recursivelyTraversePassiveMountEffects` | `app:///main.jsbundle:1:1417226` | `—` | `—` | — |
| 12 | **YES** | `—` | `commitPassiveMountOnFiber` | `app:///main.jsbundle:1:1418293` | `—` | `—` | — |
| 13 | **YES** | `—` | `recursivelyTraversePassiveMountEffects` | `app:///main.jsbundle:1:1417226` | `—` | `—` | — |
| 14 | **YES** | `—` | `commitPassiveMountOnFiber` | `app:///main.jsbundle:1:1418241` | `—` | `—` | — |
| 15 | **YES** | `—` | `recursivelyTraversePassiveMountEffects` | `app:///main.jsbundle:1:1417226` | `—` | `—` | — |
| 16 | **YES** | `—` | `commitPassiveMountOnFiber` | `app:///main.jsbundle:1:1418241` | `—` | `—` | — |
| 17 | **YES** | `—` | `recursivelyTraversePassiveMountEffects` | `app:///main.jsbundle:1:1417226` | `—` | `—` | — |
| 18 | **YES** | `—` | `commitPassiveMountOnFiber` | `app:///main.jsbundle:1:1418241` | `—` | `—` | — |
| 19 | **YES** | `—` | `recursivelyTraversePassiveMountEffects` | `app:///main.jsbundle:1:1417226` | `—` | `—` | — |
| 20 | **YES** | `—` | `commitPassiveMountOnFiber` | `app:///main.jsbundle:1:1418293` | `—` | `—` | — |
| 21 | **YES** | `—` | `recursivelyTraversePassiveMountEffects` | `app:///main.jsbundle:1:1417226` | `—` | `—` | — |
| 22 | **YES** | `—` | `commitPassiveMountOnFiber` | `app:///main.jsbundle:1:1418293` | `—` | `—` | — |
| 23 | **YES** | `—` | `recursivelyTraversePassiveMountEffects` | `app:///main.jsbundle:1:1417226` | `—` | `—` | — |
| 24 | **YES** | `—` | `commitPassiveMountOnFiber` | `app:///main.jsbundle:1:1418293` | `—` | `—` | — |
| 25 | **YES** | `—` | `recursivelyTraversePassiveMountEffects` | `app:///main.jsbundle:1:1417226` | `—` | `—` | — |
| 26 | **YES** | `—` | `commitPassiveMountOnFiber` | `app:///main.jsbundle:1:1418241` | `—` | `—` | — |
| 27 | **YES** | `—` | `recursivelyTraversePassiveMountEffects` | `app:///main.jsbundle:1:1417226` | `—` | `—` | — |
| 28 | **YES** | `—` | `commitPassiveMountOnFiber` | `app:///main.jsbundle:1:1417875` | `—` | `—` | — |
| 29 | **YES** | `—` | `recursivelyTraversePassiveMountEffects` | `app:///main.jsbundle:1:1417226` | `—` | `—` | — |
| 30 | **YES** | `—` | `commitPassiveMountOnFiber` | `app:///main.jsbundle:1:1417651` | `—` | `—` | — |
| 31 | **YES** | `—` | `recursivelyTraversePassiveMountEffects` | `app:///main.jsbundle:1:1417226` | `—` | `—` | — |
| 32 | **YES** | `—` | `commitPassiveMountOnFiber` | `app:///main.jsbundle:1:1418241` | `—` | `—` | — |
| 33 | **YES** | `—` | `recursivelyTraversePassiveMountEffects` | `app:///main.jsbundle:1:1417226` | `—` | `—` | — |
| 34 | **YES** | `—` | `commitPassiveMountOnFiber` | `app:///main.jsbundle:1:1418241` | `—` | `—` | — |
| 35 | **YES** | `—` | `recursivelyTraversePassiveMountEffects` | `app:///main.jsbundle:1:1417226` | `—` | `—` | — |
| 36 | **YES** | `—` | `commitPassiveMountOnFiber` | `app:///main.jsbundle:1:1418241` | `—` | `—` | — |
| 37 | **YES** | `—` | `recursivelyTraversePassiveMountEffects` | `app:///main.jsbundle:1:1417226` | `—` | `—` | — |
| 38 | **YES** | `—` | `commitPassiveMountOnFiber` | `app:///main.jsbundle:1:1418241` | `—` | `—` | — |
| 39 | **YES** | `—` | `recursivelyTraversePassiveMountEffects` | `app:///main.jsbundle:1:1417226` | `—` | `—` | — |
| 40 | **YES** | `—` | `commitPassiveMountOnFiber` | `app:///main.jsbundle:1:1418241` | `—` | `—` | — |
| 41 | **YES** | `—` | `recursivelyTraversePassiveMountEffects` | `app:///main.jsbundle:1:1417226` | `—` | `—` | — |
| 42 | **YES** | `—` | `commitPassiveMountOnFiber` | `app:///main.jsbundle:1:1418241` | `—` | `—` | — |
| 43 | **YES** | `—` | `recursivelyTraversePassiveMountEffects` | `app:///main.jsbundle:1:1417226` | `—` | `—` | — |
| 44 | **YES** | `—` | `commitPassiveMountOnFiber` | `app:///main.jsbundle:1:1418293` | `—` | `—` | — |
| 45 | **YES** | `—` | `recursivelyTraversePassiveMountEffects` | `app:///main.jsbundle:1:1417226` | `—` | `—` | — |
| 46 | **YES** | `—` | `commitPassiveMountOnFiber` | `app:///main.jsbundle:1:1418266` | `—` | `—` | — |
| 47 | **YES** | `—` | `commitHookEffectListMount` | `app:///main.jsbundle:1:1404932` | `—` | `—` | — |
| 48 | **YES** | `—` | `updateStoreInstance` | `app:///main.jsbundle:1:1372387` | `—` | `—` | — |
| 49 | **YES** | `—` | `enqueueConcurrentRenderForLane` | `app:///main.jsbundle:1:1366527` | `—` | `—` | — |

##### All Event Tags (23)
| Tag Key | Value |
| :--- | :--- |
| `app.device` | `9883783d71246b4f87b1e43ada3c70a6fea6e13a` |
| `device` | `iPhone15,4` |
| `device.class` | `high` |
| `device.family` | `iOS` |
| `dist` | `43` |
| `environment` | `production` |
| `event.environment` | `javascript` |
| `event.origin` | `javascript` |
| `expo.updates.channel` | `yoforex-rtx5` |
| `expo.updates.runtime_version` | `d2f49cde3b49221dae8d65aa4c2b29b64e3c336c` |
| `expo.updates.update_id` | `e1c080c2-f1c1-9438-b20b-c7c0350c6dbc` |
| `handled` | `yes` |
| `hermes` | `True` |
| `interface_type` | `exception` |
| `level` | `error` |
| `mechanism` | `generic` |
| `os` | `iOS 27.2.1` |
| `os.build` | `24B156` |
| `os.name` | `iOS` |
| `os.rooted` | `no` |
| `ota_version` | `1.4.43` |
| `release` | `com.rtx5.trading@1.1.70+43` |
| `user` | `id:81FE38E8-72D3-4A33-8CD9-74217F949854` |

##### All Event Contexts (9 context objects — complete JSON)
```json
{
  "app": {
    "app_start_time": "2026-12-03T09:55:51Z",
    "device_app_hash": "9883783d71246b4f87b1e43ada3c70a6fea6e13a",
    "build_type": "app store",
    "app_identifier": "com.rtx5.trading",
    "app_name": "RTX5",
    "app_version": "1.1.70",
    "app_build": "43",
    "app_memory": 251543552,
    "in_foreground": false,
    "app_id": "60B4F2D8-FF11-37C0-BBC9-148A64691503",
    "type": "app"
  },
  "device": {
    "family": "iOS",
    "model": "iPhone15,4",
    "model_id": "D37AP",
    "arch": "arm64",
    "battery_level": 50,
    "screen_width_pixels": 393,
    "screen_height_pixels": 852,
    "charging": false,
    "simulator": false,
    "memory_size": 5964300288,
    "free_memory": 57409536,
    "usable_memory": 4579082240,
    "locale": "en_IN",
    "processor_count": 6,
    "low_power_mode": false,
    "thermal_state": "nominal",
    "type": "device"
  },
  "expo_constants": {
    "debug_mode": false,
    "execution_environment": "bare",
    "session_id": "61634980-91AE-4636-9F83-3F7F6D1A5130",
    "status_bar_height": 0,
    "type": "default"
  },
  "os": {
    "os": "iOS 27.2.1",
    "name": "iOS",
    "version": "27.2.1",
    "build": "24B156",
    "kernel_version": "Darwin Kernel Version 27.2.0: Tue Oct 13 21:24:27 PDT 2026; root:xnu-13432.42.3~28/RELEASE_ARM64_T8120",
    "rooted": false,
    "type": "os"
  },
  "ota_updates": {
    "channel": "yoforex-rtx5",
    "check_automatically": "never",
    "is_embedded_launch": false,
    "is_emergency_launch": false,
    "is_enabled": true,
    "is_using_embedded_assets": false,
    "launch_duration": 8.57825,
    "runtime_version": "d2f49cde3b49221dae8d65aa4c2b29b64e3c336c",
    "type": "default",
    "update_id": "e1c080c2-f1c1-9438-b20b-c7c0350c6dbc"
  },
  "react": {
    "componentStack": "\n    at HistoryScreenInner (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:3521493)\n    at AccountPageGate (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:3536947)\n    at HistoryScreen (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:3518134)\n    at LazyHistoryScreen (<anonymous>)\n    at HistoryRoute (<anonymous>)\n    at WrappedScreenComponent (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:5054797)\n    at RouteActivity (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:2543877)\n    at Suspense (<anonymous>)\n    at ZoomTransitionTargetContextProvider (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:2540723)\n    at Route (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:2436536)\n    at BaseRoute (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:5053598)\n    at StaticContainer (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:2460589)\n    at EnsureSingleNavigator (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:2436191)\n    at PreventRemovalProvider (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:2459676)\n    at SceneView (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:2456652)\n    at NavigationProvider (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:2411646)\n    at NavigationActivityProvider (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:2460821)\n    at RCTView (<anonymous>)\n    at View (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:1560390)\n    at ScreenContent (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:3499433)\n    at RNCSafeAreaProvider (<anonymous>)\n    at SafeAreaProvider (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:2220524)\n    at RNSTabsScreenIOS (<anonymous>)\n    at TabsScreen (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:2515926)\n    at Screen (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:3497398)\n    at RNSTabsHostIOS (<anonymous>)\n    at TabsHost (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:2514208)\n    at TabsHostWrapper (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:3498151)\n    at NativeTabsView (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:3496619)\n    at NativeTabsContent (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:3495269)\n    at NavigationContent (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:2461379)\n    at anonymous (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:5032089)\n    at StandardRouterNavigator (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:5049004)\n    at GuardContextProvider (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:2520438)\n    at anonymous (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:5051045)\n    at NativeTabsNavigatorWrapper (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:3495982)\n    at IosNativeLiquidGlassTabs (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:3502029)\n    at ThemedTabsChrome (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:2377701)\n    at ChartTradeSheetPortalProvider (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:3051931)\n    at RCTView (<anonymous>)\n    at View (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:1560390)\n    at TabsLayoutInner (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:2379206)\n    at TabsLayout (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:2374241)\n    at WrappedScreenComponent (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:5054797)\n    at LayoutAncestorHiddenProvider (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:2543626)\n    at RouteActivity (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:2543877)\n    at Suspense (<anonymous>)\n    at ZoomTran...",
    "type": "default"
  },
  "react_native_context": {
    "expo": true,
    "fabric": true,
    "hermes_debug_info": false,
    "hermes_version": "260318099.0.5",
    "js_engine": "hermes",
    "react_native_version": "0.88.1",
    "turbo_module": true,
    "type": "default"
  },
  "trace": {
    "trace_id": "3fb4c648f4ce4a59898610f2242182d0",
    "span_id": "a772a172c454146a",
    "status": "unknown",
    "type": "trace"
  },
  "turbo_module": {
    "call_id": 4,
    "kind": "sync",
    "method": "fetchNativeDeviceContexts",
    "name": "RNSentry",
    "started_at_ms": 1796291956703,
    "type": "default"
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
                          "!limit",
                          "s",
                          1826,
                          1829
                        ]
                      ],
                      "len": 22346,
                      "chunks": [
                        {
                          "type": "text",
                          "text": "Error: Maximum update depth exceeded. This can happen when a component repeatedly calls setState inside componentWillUpdate or componentDidUpdate. React limits the number of nested updates to prevent infinite loops.\n    at enqueueConcurrentRenderForLane (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:1366526)\n    at updateStoreInstance (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:1372386)\n    at commitHookEffectListMount (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:1404931)\n    at commitPassiveMountOnFiber (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:1418265)\n    at recursivelyTraversePassiveMountEffects (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:1417225)\n    at commitPassiveMountOnFiber (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:1418292)\n    at recursivelyTraversePassiveMountEffects (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:1417225)\n    at commitPassiveMountOnFiber (address at /var/mobile/Containers/Data/"
                        },
                        {
                          "type": "redaction",
                          "text": "...",
                          "rule_id": "!limit",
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
                          "!limit",
                          "s",
                          1914,
                          1917
                        ]
                      ],
                      "len": 25827,
                      "chunks": [
                        {
                          "type": "text",
                          "text": "\n    at HistoryScreenInner (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:3521493)\n    at AccountPageGate (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:3536947)\n    at HistoryScreen (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:3518134)\n    at LazyHistoryScreen (<anonymous>)\n    at HistoryRoute (<anonymous>)\n    at WrappedScreenComponent (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:5054797)\n    at RouteActivity (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:2543877)\n    at Suspense (<anonymous>)\n    at ZoomTransitionTargetContextProvider (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:2540723)\n    at Route (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:2436536)\n    at BaseRoute (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:5053598)\n    at StaticContainer (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-intern"
                        },
                        {
                          "type": "redaction",
                          "text": "...",
                          "rule_id": "!limit",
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
              "!limit",
              "s",
              8189,
              8192
            ]
          ],
          "len": 25827,
          "chunks": [
            {
              "type": "text",
              "text": "\n    at HistoryScreenInner (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:3521493)\n    at AccountPageGate (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:3536947)\n    at HistoryScreen (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:3518134)\n    at LazyHistoryScreen (<anonymous>)\n    at HistoryRoute (<anonymous>)\n    at WrappedScreenComponent (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:5054797)\n    at RouteActivity (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:2543877)\n    at Suspense (<anonymous>)\n    at ZoomTransitionTargetContextProvider (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:2540723)\n    at Route (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:2436536)\n    at BaseRoute (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:5053598)\n    at StaticContainer (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:2460589)\n    at EnsureSingleNavigator (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:2436191)\n    at PreventRemovalProvider (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:2459676)\n    at SceneView (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:2456652)\n    at NavigationProvider (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:2411646)\n    at NavigationActivityProvider (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:2460821)\n    at RCTView (<anonymous>)\n    at View (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:1560390)\n    at ScreenContent (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:3499433)\n    at RNCSafeAreaProvider (<anonymous>)\n    at SafeAreaProvider (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:2220524)\n    at RNSTabsScreenIOS (<anonymous>)\n    at TabsScreen (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:2515926)\n    at Screen (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:3497398)\n    at RNSTabsHostIOS (<anonymous>)\n    at TabsHost (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:2514208)\n    at TabsHostWrapper (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:3498151)\n    at NativeTabsView (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:3496619)\n    at NativeTabsContent (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:3495269)\n    at NavigationContent (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:2461379)\n    at anonymous (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:5032089)\n    at StandardRouterNavigator (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:5049004)\n    at GuardContextProvider (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:2520438)\n    at anonymous (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:5051045)\n    at NativeTabsNavigatorWrapper (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:3495982)\n    at IosNativeLiquidGlassTabs (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:3502029)\n    at ThemedTabsChrome (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:2377701)\n    at ChartTradeSheetPortalProvider (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:3051931)\n    at RCTView (<anonymous>)\n    at View (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:1560390)\n    at TabsLayoutInner (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:2379206)\n    at TabsLayout (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:2374241)\n    at WrappedScreenComponent (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:5054797)\n    at LayoutAncestorHiddenProvider (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:2543626)\n    at RouteActivity (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:2543877)\n    at Suspense (<anonymous>)\n    at ZoomTran"
            },
            {
              "type": "redaction",
              "text": "...",
              "rule_id": "!limit",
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
| 0 | `2026-12-03T09:58:53.593000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/account/orders?limit=[redacted]&offset=[redacted]"}` |
| 1 | `2026-12-03T09:58:53.622000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/positions/200034/history?from=[redacted]&to=[redacted]&limit=[redacted]"}` |
| 2 | `2026-12-03T09:58:54.120000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/positions/200034/history?from=[redacted]&to=[redacted]&limit=[redacted]"}` |
| 3 | `2026-12-03T09:58:54.640000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/positions/200034/history?from=[redacted]&to=[redacted]&limit=[redacted]"}` |
| 4 | `2026-12-03T09:58:54.979000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/positions/200034/history?from=[redacted]&to=[redacted]&limit=[redacted]"}` |
| 5 | `2026-12-03T09:58:55.096000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/binary-candles/XAUUSD?timeframe=[redacted]&limit=[redacted]&to=[redacted]"}` |
| 6 | `2026-12-03T09:58:55.415000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/tcp-client/status"}` |
| 7 | `2026-12-03T09:58:56.021000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/orders/pending/200034"}` |
| 8 | `2026-12-03T09:58:56.393000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/account/200034"}` |
| 9 | `2026-12-03T09:59:01.627000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/account/200034"}` |
| 10 | `2026-12-03T09:59:05.417000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/tcp-client/status"}` |
| 11 | `2026-12-03T09:59:05.655000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/positions/200034"}` |
| 12 | `2026-12-03T09:59:05.656000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/account/200034"}` |
| 13 | `2026-12-03T09:59:05.820000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/alerts"}` |
| 14 | `2026-12-03T09:59:06.206000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/orders/pending/200034"}` |
| 15 | `2026-12-03T09:59:06.867000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/account/200034"}` |
| 16 | `2026-12-03T09:59:07.626000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/account/deals?limit=[redacted]&offset=[redacted]&from=[redacted]"}` |
| 17 | `2026-12-03T09:59:07.627000Z` | `http` | `http` | info | — | `{"http.query":"limit=1000&offset=[redacted]&from=[redacted]","method":"GET","reason":"no error","request_body_size":0,"request_start":"2026-12-03T09:59:07.413Z","response_body_size":1148,"status_code":200,"url":"http://127.0.0.1:18404/api/v2/account/deals"}` |
| 18 | `2026-12-03T09:59:12.013000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/market/status/XAUUSD"}` |
| 19 | `2026-12-03T09:59:12.187000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/v2/account/200034"}` |
| 20 | `2026-12-03T09:59:14.763000Z` | `app.lifecycle` | `navigation` | info | — | `{"state":"inactive"}` |
| 21 | `2026-12-03T09:59:15.420000Z` | `fetch` | `http` | info | — | `{"method":"GET","status_code":200,"url":"http://127.0.0.1:18404/api/tcp-client/status"}` |
| 22 | `2026-12-03T09:59:15.851000Z` | `app.lifecycle` | `navigation` | info | — | `{"state":"background"}` |
| 23 | `2026-12-03T09:59:16.367000Z` | `console` | `default` | error | Error: Maximum update depth exceeded. This can happen when a component repeatedly calls setState inside componentWillUpdate or componentDidUpdate. React limits the number of nested updates to prevent infinite loops. | `{"arguments":[{"message":"Maximum update depth exceeded. This can happen when a component repeatedly calls setState inside componentWillUpdate or componentDidUpdate. React limits the number of nested updates to prevent infinite loops.","name":"Error","stack":"Error: Maximum update depth exceeded. This can happen when a component repeatedly calls setState inside componentWillUpdate or componentDidUpdate. React limits the number of nested updates to prevent infinite loops.\n    at enqueueConcurrentRenderForLane (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:1366526)\n    at updateStoreInstance (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:1372386)\n    at commitHookEffectListMount (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:1404931)\n    at commitPassiveMountOnFiber (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:1418265)\n    at recursivelyTraversePassiveMountEffects (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:1417225)\n    at commitPassiveMountOnFiber (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:1418292)\n    at recursivelyTraversePassiveMountEffects (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:1417225)\n    at commitPassiveMountOnFiber (address at /var/mobile/Containers/Data/..."}]}` |
| 24 | `2026-12-03T09:59:16.404000Z` | `console` | `default` | error | [Startup] error-boundary.caught [object Object] | `{"arguments":["[Startup] error-boundary.caught",{"apiBaseUrl":"http://127.0.0.1:18404/api/v2","appDisplayVersion":"1.4.43","appVersion":"1.1.70","brokerDirectoryBaseUrl":"http://127.0.0.1:18404/api/v2","channel":"yoforex-rtx5","componentStack":"\n    at HistoryScreenInner (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:3521493)\n    at AccountPageGate (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:3536947)\n    at HistoryScreen (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:3518134)\n    at LazyHistoryScreen (<anonymous>)\n    at HistoryRoute (<anonymous>)\n    at WrappedScreenComponent (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:5054797)\n    at RouteActivity (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:2543877)\n    at Suspense (<anonymous>)\n    at ZoomTransitionTargetContextProvider (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:2540723)\n    at Route (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:2436536)\n    at BaseRoute (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-internal/e88d46fbf950cda0e94e158f235cc9c9.bundle:1:5053598)\n    at StaticContainer (address at /var/mobile/Containers/Data/Application/1286AE07-CE49-4B11-801D-1583CF910208/Library/Application Support/.expo-intern..."}]}` |

---

<a id="issue-rtx5-mobile-1"></a>
#### 4.5.2 Issue `RTX5-MOBILE-1` — Invariant Violation: `new NativeEventEmitter()` requires a non-null argument.

##### Issue Metadata
| Field | Value |
| :--- | :--- |
| **Device Name(s)** | **iPhone 15 (iPhone15,4) (8)** |
| **Affected OS Versions** | iOS 27.2.1 |
| **Short ID** | `RTX5-MOBILE-1` |
| **Numeric Issue ID** | `7880072985` |
| **Sentry Permalink** | https://yoforex.sentry.io/issues/7880072985/ |
| **Detected Platform(s)** | `ios` (Sentry platform: `javascript`) |
| **AI Ledger Status** | **Fixed in Code & Live OTA** |
| **Sentry Status / Substatus** | `unresolved` / `new` |
| **Level / Priority** | `fatal` / `high` |
| **Unhandled** | `true` |
| **Total Events / Affected Users** | `8` events / `1` users |
| **First Seen (UTC)** | `2026-12-03T08:52:31.080000Z` |
| **Last Seen (UTC)** | `2026-12-03T09:54:42Z` |
| **Culprit** | `NativeEventEmitter(main)` |
| **Affected OTA Versions** | None tagged |
| **Affected Native Releases** | com.rtx5.trading@1.1.70+43 (8) |
| **Session Replays** | `0` |

##### Issue Metadata Object (Raw Sentry `issue.metadata`)
```json
{
  "value": "`new NativeEventEmitter()` requires a non-null argument.",
  "type": "Invariant Violation",
  "synthetic": false,
  "filename": "app:///main.jsbundle",
  "function": "NativeEventEmitter",
  "in_app_frame_mix": "mixed",
  "sdk": {
    "name": "sentry.javascript.react-native",
    "name_normalized": "sentry.javascript.react.native"
  },
  "initial_priority": 75,
  "title": null
}
```

##### Grouping Info / Hash
```json
[
  "grouping_config",
  "variants"
]
```

##### Complete Tag & Device Distributions (24 tag facets — ALL values included)
| Tag Key | Values (Count) |
| :--- | :--- |
| `os` | `iOS 27.2.1` (8) |
| `os.name` | `iOS` (8) |
| `level` | `fatal` (8) |
| `turbo_module.name` | `RNSentry` (8) |
| `release` | `com.rtx5.trading@1.1.70+43` (8) |
| `app.device` | `66cd03c638cc8a7f61c69171411d695bfd65e359` (8) |
| `device` | `iPhone15,4` (8) |
| `turbo_module.method` | `fetchNativeFrames` (8) |
| `expo.updates.update_id` | `6b73e677-5dc3-93bc-dda5-b49a80534a86` (8) |
| `device.class` | `high` (8) |
| `expo.updates.runtime_version` | `d2f49cde3b49221dae8d65aa4c2b29b64e3c336c` (8) |
| `dist` | `43` (8) |
| `event.environment` | `javascript` (8) |
| `handled` | `no` (8) |
| `environment` | `production` (8) |
| `device.family` | `iOS` (8) |
| `os.rooted` | `no` (8) |
| `os.build` | `24B156` (8) |
| `interface_type` | `exception` (8) |
| `expo.updates.channel` | `yoforex-rtx5` (8) |
| `event.origin` | `javascript` (8) |
| `hermes` | `True` (8) |
| `user` | `id:F85A9AF6-16A9-4AAE-942C-B6B9E054A880` (8) |
| `mechanism` | `onerror` (8) |

##### Latest Event (Full Details) — iPhone 15 (iPhone15,4) · iOS 27.2.1 (`ca1ff4fa783f491e9c850bd8313c3502`)

| Field | Value |
| :--- | :--- |
| **Device & OS** | **iPhone 15 (iPhone15,4) · iOS 27.2.1** |
| **Event ID** | `ca1ff4fa783f491e9c850bd8313c3502` |
| **Date Created (UTC)** | `2026-12-03T09:54:42.852000Z` |
| **Date Received (UTC)** | `2026-12-03T09:54:44.083824Z` |
| **Release** | `com.rtx5.trading@1.1.70+43` |
| **Dist (Build)** | `43` |
| **Platform** | `javascript` |
| **Fingerprints** | `["d38f93508850e7cdd8b8d945c8a14149","b9ea28e8c6e4662cb1c825c6ccec7f94"]` |
| **User / Geo** | `{"id":"F85A9AF6-16A9-4AAE-942C-B6B9E054A880","email":null,"username":null,"ip_address":null,"name":null,"geo":{"country_code":"IN","city":"Kolkata","region":"India"},"data":null}` |
| **SDK** | `{"name":"sentry.javascript.react-native","version":"8.28.1"}` |
| **Debug Images Count** | `1` (App/Hermes images listed below) |
| **Attachments** | `[]` |

##### Event Processing Errors / Missing Symbols (dSYMs / Source Maps)
```json
[
  {
    "type": "js_no_source",
    "message": "Source code was not found",
    "data": {
      "symbolicator_type": "missing_source",
      "url": "app:///main.jsbundle"
    }
  }
]
```

##### Exceptions & Complete Stack Traces (1)
**Exception #1: `Invariant Violation`**
- **Value:** `new NativeEventEmitter()` requires a non-null argument.
- **Module:** `—`
- **Thread ID:** `—`
- **Mechanism:**
```json
{
  "type": "onerror",
  "handled": false
}
```
- **Stack Frames (28 total — ZERO frames omitted):**

| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |
| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | **YES** | `—` | `anonymous` | `app:///main.jsbundle:1:37026` | `—` | `—` | — |
| 1 | **YES** | `—` | `tryCallOne` | `app:///main.jsbundle:1:27621` | `—` | `—` | — |
| 2 | **YES** | `—` | `anonymous` | `app:///main.jsbundle:126502:52` | `—` | `—` | — |
| 3 | **YES** | `—` | `spawn` | `app:///main.jsbundle:1:27074` | `—` | `—` | — |
| 4 | **YES** | `—` | `Promise` | `app:///main.jsbundle:1:27765` | `—` | `—` | — |
| 5 | **YES** | `—` | `tryCallTwo` | `app:///main.jsbundle:1:27654` | `—` | `—` | — |
| 6 | **YES** | `—` | `anonymous` | `app:///main.jsbundle:1:35705` | `—` | `—` | — |
| 7 | **YES** | `—` | `step` | `app:///main.jsbundle:1:39930` | `—` | `—` | — |
| 8 | **YES** | `—` | `anonymous` | `app:///main.jsbundle:1:40031` | `—` | `—` | — |
| 9 | no | `—` | `next` | `native` | `—` | `—` | — |
| 10 | **YES** | `—` | `?anon_0_` | `app:///main.jsbundle:126506:87` | `—` | `—` | — |
| 11 | **YES** | `—` | `readActiveBrokerSessionManifest` | `app:///main.jsbundle:147617:41` | `—` | `—` | — |
| 12 | **YES** | `—` | `spawn` | `app:///main.jsbundle:1:27074` | `—` | `—` | — |
| 13 | **YES** | `—` | `Promise` | `app:///main.jsbundle:1:27765` | `—` | `—` | — |
| 14 | **YES** | `—` | `tryCallTwo` | `app:///main.jsbundle:1:27654` | `—` | `—` | — |
| 15 | **YES** | `—` | `anonymous` | `app:///main.jsbundle:1:35705` | `—` | `—` | — |
| 16 | **YES** | `—` | `step` | `app:///main.jsbundle:1:39930` | `—` | `—` | — |
| 17 | **YES** | `—` | `anonymous` | `app:///main.jsbundle:1:40031` | `—` | `—` | — |
| 18 | no | `—` | `next` | `native` | `—` | `—` | — |
| 19 | **YES** | `—` | `?anon_0_readActiveBrokerSessionManifest` | `app:///main.jsbundle:147623:55` | `—` | `—` | — |
| 20 | **YES** | `—` | `asyncRequire` | `app:///main.jsbundle:125874:44` | `—` | `—` | — |
| 21 | **YES** | `—` | `metroImportAll` | `app:///main.jsbundle:98:39` | `—` | `—` | — |
| 22 | **YES** | `—` | `get PushNotificationIOS` | `app:///main.jsbundle:31306:21` | `—` | `—` | — |
| 23 | **YES** | `—` | `metroRequire` | `app:///main.jsbundle:70:92` | `—` | `—` | — |
| 24 | **YES** | `—` | `guardedLoadModule` | `app:///main.jsbundle:130:47` | `—` | `—` | — |
| 25 | **YES** | `—` | `loadModuleImplementation` | `app:///main.jsbundle:209:16` | `—` | `—` | — |
| 26 | **YES** | `—` | `anonymous` | `app:///main.jsbundle:48826:63` | `—` | `—` | — |
| 27 | **YES** | `—` | `NativeEventEmitter` | `app:///main.jsbundle:26286:31` | `—` | `—` | — |

##### All Event Tags (24)
| Tag Key | Value |
| :--- | :--- |
| `app.device` | `66cd03c638cc8a7f61c69171411d695bfd65e359` |
| `device` | `iPhone15,4` |
| `device.class` | `high` |
| `device.family` | `iOS` |
| `dist` | `43` |
| `environment` | `production` |
| `event.environment` | `javascript` |
| `event.origin` | `javascript` |
| `expo.updates.channel` | `yoforex-rtx5` |
| `expo.updates.runtime_version` | `d2f49cde3b49221dae8d65aa4c2b29b64e3c336c` |
| `expo.updates.update_id` | `6b73e677-5dc3-93bc-dda5-b49a80534a86` |
| `handled` | `no` |
| `hermes` | `True` |
| `interface_type` | `exception` |
| `level` | `fatal` |
| `mechanism` | `onerror` |
| `os` | `iOS 27.2.1` |
| `os.build` | `24B156` |
| `os.name` | `iOS` |
| `os.rooted` | `no` |
| `release` | `com.rtx5.trading@1.1.70+43` |
| `turbo_module.method` | `fetchNativeFrames` |
| `turbo_module.name` | `RNSentry` |
| `user` | `id:F85A9AF6-16A9-4AAE-942C-B6B9E054A880` |

##### All Event Contexts (8 context objects — complete JSON)
```json
{
  "app": {
    "app_start_time": "2026-12-03T09:54:42Z",
    "device_app_hash": "66cd03c638cc8a7f61c69171411d695bfd65e359",
    "build_type": "app store",
    "app_identifier": "com.rtx5.trading",
    "app_name": "RTX5",
    "app_version": "1.1.70",
    "app_build": "43",
    "app_memory": 49872896,
    "in_foreground": true,
    "app_id": "60B4F2D8-FF11-37C0-BBC9-148A64691503",
    "type": "app"
  },
  "device": {
    "family": "iOS",
    "model": "iPhone15,4",
    "model_id": "D37AP",
    "arch": "arm64",
    "battery_level": 55,
    "screen_width_pixels": 393,
    "screen_height_pixels": 852,
    "charging": false,
    "simulator": false,
    "memory_size": 5964300288,
    "free_memory": 124485632,
    "usable_memory": 5011439616,
    "locale": "en_IN",
    "processor_count": 6,
    "low_power_mode": false,
    "thermal_state": "nominal",
    "type": "device"
  },
  "expo_constants": {
    "debug_mode": false,
    "execution_environment": "bare",
    "session_id": "87DE8609-A830-4257-BFF1-539A4CCA74D7",
    "status_bar_height": 0,
    "type": "default"
  },
  "os": {
    "os": "iOS 27.2.1",
    "name": "iOS",
    "version": "27.2.1",
    "build": "24B156",
    "kernel_version": "Darwin Kernel Version 27.2.0: Tue Oct 13 21:24:27 PDT 2026; root:xnu-13432.42.3~28/RELEASE_ARM64_T8120",
    "rooted": false,
    "type": "os"
  },
  "ota_updates": {
    "channel": "yoforex-rtx5",
    "check_automatically": "never",
    "is_embedded_launch": false,
    "is_emergency_launch": false,
    "is_enabled": true,
    "is_using_embedded_assets": false,
    "launch_duration": 20.088333,
    "runtime_version": "d2f49cde3b49221dae8d65aa4c2b29b64e3c336c",
    "type": "default",
    "update_id": "6b73e677-5dc3-93bc-dda5-b49a80534a86"
  },
  "react_native_context": {
    "expo": true,
    "fabric": true,
    "hermes_debug_info": false,
    "hermes_version": "260318099.0.5",
    "js_engine": "hermes",
    "react_native_version": "0.88.1",
    "turbo_module": true,
    "type": "default"
  },
  "trace": {
    "trace_id": "964c612e7abb43ae8eed6da5be846f7c",
    "span_id": "be59b7ae2645871f",
    "status": "unknown",
    "type": "trace"
  },
  "turbo_module": {
    "call_id": 1,
    "kind": "async",
    "method": "fetchNativeFrames",
    "name": "RNSentry",
    "started_at_ms": 1796291682840,
    "type": "default"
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
          "5": {
            "data": {
              "arguments": {
                "0": {
                  "": {
                    "rem": [
                      [
                        "@password:filter",
                        "s",
                        0,
                        10
                      ]
                    ],
                    "len": 36,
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
            "message": {
              "": {
                "rem": [
                  [
                    "@password:filter",
                    "s",
                    0,
                    10
                  ]
                ],
                "len": 52,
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
  },
  "message": null,
  "user": null,
  "contexts": null,
  "sdk": null,
  "context": null,
  "packages": null,
  "tags": {}
}
```

##### Complete Breadcrumbs Timeline (19 breadcrumbs — ZERO omitted)
| # | Timestamp (UTC) | Category | Type | Level | Message | Data (Full JSON) |
| :---: | :--- | :--- | :--- | :---: | :--- | :--- |
| 0 | `2026-12-03T09:54:42.804000Z` | `started` | `debug` | info | Breadcrumb Tracking | `—` |
| 1 | `2026-12-03T09:54:42.827000Z` | `app.lifecycle` | `navigation` | info | — | `{"state":"active"}` |
| 2 | `2026-12-03T09:54:42.841000Z` | `console` | `default` | info | [Startup] updates.launch [object Object] | `{"arguments":["[Startup] updates.launch",{"activeChannel":"yoforex-rtx5","apiBaseUrl":"http://127.0.0.1:18404/api/v2","appDisplayVersion":"1.4.42","appVersion":"1.1.70","brokerDirectoryBaseUrl":"http://127.0.0.1:18404/api/v2","canCheckForUpdates":true,"channel":"yoforex-rtx5","createdAt":"2026-12-03T08:23:45.047Z","disabledByEnv":false,"easBuildProfile":"production","easProjectId":"092a58db-dea9-469a-a383-f27300598812","emergencyLaunchReason":null,"environment":"production","gitCommitSha":"1013078ed37a","gitDirty":"true","isEmbeddedLaunch":false,"isEnabled":true,"nativeBuildVersion":"43","otaReleaseChannel":"yoforex-rtx5-1.4.42","platform":"ios","runtimeVersion":"d2f49cde3b49221dae8d65aa4c2b29b64e3c336c","updateId":"6b73e677-5dc3-93bc-dda5-b49a80534a86","updatesUrl":"https://otadeploy.yopips.com/manifest"}],"logger":"console"}` |
| 3 | `2026-12-03T09:54:42.843000Z` | `console` | `default` | info | [Startup] root.mounted [object Object] | `{"arguments":["[Startup] root.mounted",{"fontsReady":true,"hasAccountDetails":false,"hasHydrated":false,"isLoggedIn":false,"route":"RootLayout"}],"logger":"console"}` |
| 4 | `2026-12-03T09:54:42.843000Z` | `console` | `default` | info | [Startup] storage.restore.waiting [object Object] | `{"arguments":["[Startup] storage.restore.waiting",{"store":"userPreferences"}],"logger":"console"}` |
| 5 | `2026-12-03T09:54:42.846000Z` | `console` | `default` | info | [Filtered] | `{"arguments":["[Filtered]",{}],"logger":"console"}` |
| 6 | `2026-12-03T09:54:42.846000Z` | `console` | `default` | info | [Startup] storage.restore.waiting [object Object] | `{"arguments":["[Startup] storage.restore.waiting",{"store":"userPreferences"}],"logger":"console"}` |
| 7 | `2026-12-03T09:54:42.847000Z` | `console` | `default` | warning | DrawerLayoutAndroid is deprecated and will be removed in a future release. Use 'react-native-drawer-layout' instead. See https://reactnavigation.org/docs/drawer-layout/ | `{"arguments":["DrawerLayoutAndroid is deprecated and will be removed in a future release. Use 'react-native-drawer-layout' instead. See https://reactnavigation.org/docs/drawer-layout/"],"logger":"console"}` |
| 8 | `2026-12-03T09:54:42.848000Z` | `console` | `default` | warning | ImageBackground is deprecated and will be removed in a future release. Use a View with an absolutely positioned Image instead. See https://reactnative.dev/docs/imagebackground | `{"arguments":["ImageBackground is deprecated and will be removed in a future release. Use a View with an absolutely positioned Image instead. See https://reactnative.dev/docs/imagebackground"],"logger":"console"}` |
| 9 | `2026-12-03T09:54:42.848000Z` | `console` | `default` | warning | InputAccessoryView is deprecated and will be removed in a future release. | `{"arguments":["InputAccessoryView is deprecated and will be removed in a future release."],"logger":"console"}` |
| 10 | `2026-12-03T09:54:42.849000Z` | `console` | `default` | warning | ProgressBarAndroid has been extracted from react-native core and will be removed in a future release. It can now be installed and imported from '@react-native-community/progress-bar-android' instead of 'react-native'. See https://github.com/react-native-progress-view/progress-bar-android | `{"arguments":["ProgressBarAndroid has been extracted from react-native core and will be removed in a future release. It can now be installed and imported from '@react-native-community/progress-bar-android' instead of 'react-native'. See https://github.com/react-native-progress-view/progress-bar-android"],"logger":"console"}` |
| 11 | `2026-12-03T09:54:42.849000Z` | `console` | `default` | warning | SafeAreaView has been deprecated and will be removed in a future release. Please use 'react-native-safe-area-context' instead. See https://github.com/AppAndFlow/react-native-safe-area-context | `{"arguments":["SafeAreaView has been deprecated and will be removed in a future release. Please use 'react-native-safe-area-context' instead. See https://github.com/AppAndFlow/react-native-safe-area-context"],"logger":"console"}` |
| 12 | `2026-12-03T09:54:42.850000Z` | `console` | `default` | warning | Clipboard has been extracted from react-native core and will be removed in a future release. It can now be installed and imported from '@react-native-clipboard/clipboard' instead of 'react-native'. See https://github.com/react-native-clipboard/clipboard | `{"arguments":["Clipboard has been extracted from react-native core and will be removed in a future release. It can now be installed and imported from '@react-native-clipboard/clipboard' instead of 'react-native'. See https://github.com/react-native-clipboard/clipboard"],"logger":"console"}` |
| 13 | `2026-12-03T09:54:42.851000Z` | `console` | `default` | warning | PushNotificationIOS has been extracted from react-native core and will be removed in a future release. It can now be installed and imported from '@react-native-community/push-notification-ios' instead of 'react-native'. See https://github.com/react-native-push-notification/ios | `{"arguments":["PushNotificationIOS has been extracted from react-native core and will be removed in a future release. It can now be installed and imported from '@react-native-community/push-notification-ios' instead of 'react-native'. See https://github.com/react-native-push-notification/ios"],"logger":"console"}` |
| 14 | `2026-12-03T09:54:42.856000Z` | `http` | `http` | info | — | `{"method":"HEAD","request_body_size":0,"request_start":"2026-12-03T09:54:42.855Z","response_body_size":0,"url":"https://clients3.google.com/generate_204"}` |
| 15 | `2026-12-03T09:54:42.856000Z` | `http` | `http` | info | — | `{"method":"HEAD","request_body_size":0,"request_start":"2026-12-03T09:54:42.855Z","response_body_size":0,"url":"https://clients3.google.com/generate_204"}` |
| 16 | `2026-12-03T09:54:42.857000Z` | `http` | `http` | info | — | `{"method":"HEAD","request_body_size":0,"request_start":"2026-12-03T09:54:42.856Z","response_body_size":0,"url":"https://clients3.google.com/generate_204"}` |
| 17 | `2026-12-03T09:54:42.887000Z` | `ui.lifecycle` | `navigation` | info | — | `{"beingPresented":"false","is_window_rootViewController":"false","parentViewController":"ExpoRootViewController","screen":"RNSNavigationController","window":"<UIWindow: 0x000000010a4fba50; opaque = true>","window_isKeyWindow":"true","window_windowLevel":"0.0"}` |
| 18 | `2026-12-03T09:54:42.887000Z` | `ui.lifecycle` | `navigation` | info | — | `{"beingPresented":"false","is_window_rootViewController":"false","parentViewController":"RNSNavigationController","screen":"RNSScreen","title":"index","window":"<UIWindow: 0x000000010a4fba50; opaque = true>","window_isKeyWindow":"true","window_windowLevel":"0.0"}` |

##### Complete Event Index (8 events recorded in Sentry)
| # | Event ID | Date Created (UTC) | Tags |
| :---: | :--- | :--- | :--- |
| 1 | `ca1ff4fa783f491e9c850bd8313c3502` | `2026-12-03T09:54:42Z` | `device=iPhone15,4, dist=43, environment=production, os=iOS 27.2.1, os.build=24B156, release=com.rtx5.trading@1.1.70+43, user=id:F85A9AF6-16A9-4AAE-942C-B6B9E054A880` |
| 2 | `7025d42901054667a69447f974a5f9c5` | `2026-12-03T09:54:40Z` | `device=iPhone15,4, dist=43, environment=production, os=iOS 27.2.1, os.build=24B156, release=com.rtx5.trading@1.1.70+43, user=id:F85A9AF6-16A9-4AAE-942C-B6B9E054A880` |
| 3 | `1cf8c2dbcf004cb78d5ecd0247d74c2c` | `2026-12-03T08:52:43Z` | `device=iPhone15,4, dist=43, environment=production, os=iOS 27.2.1, os.build=24B156, release=com.rtx5.trading@1.1.70+43, user=id:F85A9AF6-16A9-4AAE-942C-B6B9E054A880` |
| 4 | `6d4eeb21c792476ab7d8ceec8517ac2a` | `2026-12-03T08:52:41Z` | `device=iPhone15,4, dist=43, environment=production, os=iOS 27.2.1, os.build=24B156, release=com.rtx5.trading@1.1.70+43, user=id:F85A9AF6-16A9-4AAE-942C-B6B9E054A880` |
| 5 | `e34e14c3fcff4fdcaebfc6dd1ba0279f` | `2026-12-03T08:52:40Z` | `device=iPhone15,4, dist=43, environment=production, os=iOS 27.2.1, os.build=24B156, release=com.rtx5.trading@1.1.70+43, user=id:F85A9AF6-16A9-4AAE-942C-B6B9E054A880` |
| 6 | `d831118aac7947f7847910cd2a08a9d7` | `2026-12-03T08:52:38Z` | `device=iPhone15,4, dist=43, environment=production, os=iOS 27.2.1, os.build=24B156, release=com.rtx5.trading@1.1.70+43, user=id:F85A9AF6-16A9-4AAE-942C-B6B9E054A880` |
| 7 | `3c2c01844d334cf595a714a99ab5f51b` | `2026-12-03T08:52:32Z` | `device=iPhone15,4, dist=43, environment=production, os=iOS 27.2.1, os.build=24B156, release=com.rtx5.trading@1.1.70+43, user=id:F85A9AF6-16A9-4AAE-942C-B6B9E054A880` |
| 8 | `edaa76e48ef74a2bae924c77f94e2f7c` | `2026-12-03T08:52:31Z` | `device=iPhone15,4, dist=43, environment=production, os=iOS 27.2.1, os.build=24B156, release=com.rtx5.trading@1.1.70+43, user=id:F85A9AF6-16A9-4AAE-942C-B6B9E054A880` |

---
