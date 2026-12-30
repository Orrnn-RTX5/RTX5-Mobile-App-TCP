---
description: Permanent RTX5 Mobile App engineering, model, multi-device Android/iOS, trading/chart, UI/UX, and silent OTA rules loaded automatically for every task in this workspace.
---

# RTX5 Mobile App — Permanent Workspace Instructions (`GEMINI.md`)

> **Scope:** Always active for every task, bug fix, UI update, performance audit, test, or OTA release requested in `RTX5-Mobile-App-TCP` (now and in all future conversations).

---

## 1. Model & Execution Rule (Strict Workspace Override)

- **Always work directly using Antigravity Gemini Neon (Extra High) (`Gemini Neon (XHigh)` / active Antigravity model).**
- **Do NOT invoke or delegate to `claude` CLI (`Qwen4`) or any external CLI coding agent** unless the user explicitly asks to use it in that turn.
- Perform all codebase exploration, root-cause diagnosis, file edits, test authoring, device checks, and verification directly within Antigravity.

---

## 2. Universal Android & iOS Multi-Device Quality Standard

Every fix must work reliably across **all production devices** — not just a single test phone:

- **Android (1,000+ devices):** Low-RAM 2–4 GB / Android Go devices, mid-range phones, flagship 120Hz/144Hz phones, foldables, and tablets (Android 11–16, Play Store Build `#102` & newer).
- **iOS (50+ devices):** iPhone SE, mini, standard, Plus, Pro, Pro Max (60Hz & 120Hz ProMotion), Display Zoom, landscape orientation, and iPad (`supportsTablet: true`, iOS 16.4–26, App Store Build `#43` & newer).
- **Zero device/OEM/chipset hardcoding:** Never branch on specific phone models, manufacturers, SoC names, or OS build IDs (`sentryFatalCrashGuards.test.ts` enforces this). Always use capability/tier/runtime checks.
- **Big-tech performance bar:** Keep RAM, CPU, and JS-thread overhead low; target smooth 60/120fps animations with zero hanging, zero lagging, zero ANRs (`ApplicationNotResponding`), zero iOS AppHangs, and zero native crashes (`SIGSEGV` / `SIGPIPE` / Fabric teardown races).
- **Always audit iOS even when only an Android USB device is connected:** Run all iOS contract/behavior test suites (`tests/ios/*`, `tests/chart-webview/ios-*`, `src/utils/ios*`, `tests/crash-guards/sentryFatalCrashGuards.test.ts`) and inspect iOS-specific code paths (`Platform.OS === 'ios'`, `WKWebView`, UIKit `<Modal>` stacking, safe areas, keyboard avoidance).

---

## 3. Trading, Symbols, All 9 Timeframes & Chart WebView Invariants

- **All Superadmin-Allowed Symbols:** Never assume a hardcoded short list of symbols. Support any broker/superadmin-configured symbol across Forex (5-dec & 3-dec JPY), Metals (`XAUUSD`, `XAGUSD`), Crypto (`BTCUSD`, `BTCUSDT`, `BTCUSDC`, `DOGEUSDT`, sub-dollar tokens), Indices (`US30`, `US30Cash`, `NAS100`, `SPX500`, `GER40Cash`, `UK100`), Energies (`USOIL`, `USOILCash`), Equities, and broker-suffixed variants (`.pro`, `m`, `_m`, `Cash`, `raw`, `std`, etc.) without colliding distinct contracts.
- **All 9 Standard Timeframes (`M1, M5, M15, M30, H1, H4, D1, W1, MN`):** Live candle projection, live Bid/Ask lines, SL/TP hit/close/vanish, and Bar Replay must work consistently across all 9 timeframes — including broker UTC+2/UTC+3 server offsets and Sunday-open `W1` bars.
- **Pinpoint SL/TP Execution & 0ms Vanish:** BUY closes at Bid (`bid <= sl` / `bid >= tp`), SELL closes at Ask (`ask >= sl` / `ask <= tp`). Closed positions and their SL/TP lines must vanish immediately on Chart (even mid-timeframe-switch, during active drag/hold, or when the last trade closes) and never resurrect for 60 seconds.
- **Chart WebView Pure ASCII & Valid JS:** `src/features/chart/rendering/ChartWebViewHtml.ts`, `src/features/chart/preview/LiveChartPreview.native.tsx`, and `src/features/chart/preview/liveChartPreviewCountdownScript.ts` MUST stay **100% pure ASCII (`charCode < 128`)** with zero unescaped backticks in template comments. After any edit, verify pure ASCII and parse every generated `<script>` block with `new Function(...)`.

---

## 4. Senior UI/UX Craft Standard

- Design and refine every screen to a **20+ years senior product designer** bar: clean, intentional hierarchy, restrained typography, subtle native depth (never heavy AI-looking drop shadows or cluttered helper boxes), and full **Light & Dark theme parity**.
- Match MT5 smoothness and clarity on charts, right price scale, Ask/Bid lines, sidebar drawer, lot editor, and bottom tab navigation.
- Ensure keyboard handling (`AndroidKeyboardInsetHost` / iOS `KeyboardAvoidingView`), safe areas, touch targets, and bottom buttons work cleanly on small phones, tall phones, and tablets.
- Keep user-facing help/FAQ/error text simple, clear, and easy for any trader to understand.

---

## 5. Silent Background OTA Policy & XPrem Publish Protocol

- **100% Silent Background OTA Auto-Install (Zero Popup):**
  - Keep `OTA_SILENT_BACKGROUND_AUTO_APPLY = true` in `src/utils/otaUpdates.ts`.
  - **NEVER show an in-session "Install latest version" popup** (not even with a Cancel button) and **NEVER reload the app mid-session** while the user is running/trading.
  - Updates must download and stage quietly in the background (`Updates.fetchUpdateAsync()`, respecting low-RAM settle delay, free disk, low-bandwidth, memory-warning, and active-trade/gesture safety gates) so the latest version installs automatically the next time the user closes and reopens the app on both Android and iOS.
- **OTA-Only Dependency Parity:** Never bump native packages (`expo`, `react-native`, `react-native-reanimated`, `react-native-screens`, `expo-*`, etc.) or alter native binary ABI requirements for an OTA release. Keep 100% compatibility with live Play Store Build `#102` and App Store Build `#43`.
- **Publishing OTA Updates (XPrem — NOT EAS Update):**
  1. Read `OTA_UPDATES.md` Sections 1 & 2 first.
  2. Bump **all 6 synced version files** together to the target version:
     - `VERSION`
     - `app.json` (`expo.version`)
     - `package.json` (`version`)
     - `src/config/appDisplayVersion.ts` (`APP_DISPLAY_VERSION`)
     - `src/config/appDisplayVersion.test.ts`
     - `src/utils/startupDiagnostics.ts` (`otaReleaseChannel`)
  3. Verify version sync (`scripts/xprem-update.js` `verifyReleaseVersionsMatch()`), `npm run typecheck` (0 errors), and pre-OTA / interaction / Sentry / iOS / domain regression tests.
  4. Publish to **both Android and iOS** via `npm run update:xprem -- -m "v<version> Android & iOS OTA: <summary>"` (only when the user asks to publish).
  5. Record the verified publish summary, `publishGroupId`, live Play Store `#102` & App Store `#43` manifest IDs, and release highlights back into `OTA_UPDATES.md`.

---

## 6. Verification, USB Testing & Safety Workflow

- **Read before editing:** Read relevant source files and existing contract tests thoroughly before changing code; never guess line numbers, API fields, or test expectations.
- **Test rigorously after every change:**
  - Run `npm run typecheck` (`tsc --noEmit` — must exit 0).
  - Run targeted unit/contract/regression suites (`npx tsx --test ...`) plus `npm run test:interaction`.
  - Add regression tests for every bug fixed.
  - When debugging live device issues on a USB-connected Android phone, inspect only `com.rtx5.app` (and MT5 only when the user explicitly asks for side-by-side comparison); never open unrelated apps.
- **Sentry Fixed Issues Log Auto-Update Rule:**
  - Whenever the user shares any new Android or iOS Sentry issue and it is fixed in this codebase, **always update `SENTRY_FIXED_ISSUES_LOG.md`** (recording the Sentry Short ID & numeric ID, platform, exact affected device model(s) & OS version, error/crash summary, root cause, fix applied, modified files, and OTA/build status) alongside `SENTRY_ISSUES_ANDROID.md` / `SENTRY_ISSUES_IOS.md` (`SENTRY_FIX_LEDGER`). When an OTA ships, move newly shipped issues from Section 1 into Section 2 (Android) or Section 3 (iOS) with the live OTA version.
- **Environment & Secrets Safety:**
  - Shell is Windows PowerShell 5.1 (use `;` instead of `&&`/`||`, and PowerShell cmdlets instead of POSIX tools).
  - Never print, hardcode, or commit secrets/tokens from `.env` (e.g., `EOO_TOKEN`, `RX5_TOKEN`, Sentry tokens).
  - Confirm with the user before destructive git actions (`git push`, `git reset --hard`) or publishing an OTA unless the user explicitly requested it in their prompt.
