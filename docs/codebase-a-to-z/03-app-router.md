# Expo Router Root Layout & Screen Routes (app/)

- **Module ID:** `m03` (Phase 1)
- **Status:** COMPLETE (100% line-verified)
- **Scope:** `59` files · `11,180` lines · `474.0 KB` · `20` chunks
- **Qwen 4 Tokens Used:** `297,009` (Input: `180,613`, Output: `116,396`)
- **Read-Only Guarantee:** Zero source code files modified; every line `1..N` fed untruncated.

---
<!-- chunk:m03-c001 in=8393 out=4990 verified=true -->

# Audit: `app/_layout.tsx`

## `app/_layout.tsx` (Lines 1–487 of 1527)

- **Purpose:** This is the master root layout file for the entire RTX5 mobile trading terminal built with Expo Router. It defines the top-level application shell including: startup splash management, navigation stack configuration with platform-specific transitions, theme-aware dark/light mode switching, retained host overlays for instant-open sheets/modals, real-time WebSocket lifecycle management, crash protection via Sentry, OTA update handling, and the full Expo Router `<Stack>` route definition tree.

- **Why We Use It:** Expo Router requires a `_layout.tsx` at the app root to serve as the navigation shell. This file establishes the `<Stack>` navigator, pre-mounts retained hosts (modals, sheets, sidebars) so they open instantly without lazy-mount latency, handles native OS integration (splash screen, status bar, biometric lock, push notifications), and orchestrates the app's authentication flow gating. The pattern exists to centralize navigation policy (which screens use native iOS push vs. Android modal presentation, gesture-back behavior, freeze-on-blur) in one place rather than scattering it across individual screen files.

---

### Line-by-Line & Comment Walkthrough

- **L1–2:** `import 'react-native-gesture-handler'` and `import '../src/utils/installRuntimeConsole'`. These are side-effect-only imports placed at the very top (character 0). The gesture handler must initialize before any other module because it patches the native touch responder system. The runtime console utility redacts sensitive tokens (API keys, broker credentials) from all subsequent `console.log` output. The comment on L4–39 explains this ordering constraint and provides a plain-English overview of the file's five main responsibilities.

- **L4–39:** Block comment documenting the file's purpose, line ordering constraints, and a beginner-friendly summary of the five major jobs: startup/splash, navigation/theme, retained hosts, WebSocket lifecycle, and crash protection. References `JUNIOR_DEVELOPER_GUIDE.md` for further reading on retained hosts, hydration, epoch, and OTA concepts.

- **L41–42:** `import 'react-native-reanimated'` — initializes Reanimated's native UI-thread animation worklet runtime at module evaluation time. This is a side-effect import that must execute before any animated component renders.

- **L44–45:** `import { ensureSentryInitialized, wrapWithSentry } from '../src/services/sentry'` — imports the Sentry error reporting wrapper and deferred initialization function. The comment clarifies that native Sentry SDK init is deferred so Frame 0 (first paint) is never blocked.

- **L47–48:** `import { Stack, usePathname, useRouter } from 'expo-router'` — imports Expo Router's `Stack` navigator component, `usePathname` hook (reads current route path), and `useRouter` hook (programmatic navigation). These are used later to define the navigation tree and custom back-button behavior.

- **L50–51:** `import { StatusBar } from 'expo-status-bar'` — imports the status bar component so the app can toggle system status bar icon colors (light/dark) to match the active theme.

- **L53–54:** `import { memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'` — imports core React hooks used extensively throughout the component: memoization, callbacks, effects, refs, state, external store subscription, and the `ReactNode` type for typing children.

- **L56–57:** `import { AppState, Platform, View } from 'react-native'` — imports `AppState` for detecting foreground/background transitions (used for WebSocket pause/resume), `Platform` for OS-specific navigation transitions, and `View` as a basic layout container.

- **L59–60:** `import NetInfo from '@react-native-community/netinfo'` — imports network connectivity monitoring to detect Wi-Fi/mobile data reconnection events and auto-recover the trading session.

- **L62–63:** `import { ThemeProvider, DarkTheme, DefaultTheme } from '@react-navigation/native'` — imports React Navigation's theme system. `ThemeProvider` wraps the navigator to apply theme colors; `DarkTheme` and `DefaultTheme` are the base theme objects that get customized with RTX5's glass-morphism color palettes.

- **L65–66:** `import { enableFreeze } from 'react-native-screens'` — enables the `freezeOnBlur` optimization at the global level so off-screen routes stop re-rendering when blurred, saving CPU.

- **L68–75:** `import { AppProviders, appQueryClient } from '../src/state/providers/AppProviders'` and related imports from `apiLatency` and `connectionLatency`. These provide: the global context wrapper (React Query client, SafeAreaProvider, gesture root), timed-fetch abort capability for OTA reload quiescing, and gateway latency probe abort for connection health monitoring.

- **L77–78:** `import { ErrorBoundary } from '../src/ui/components/ErrorBoundary'` — imports a crash-catching boundary component that prevents any single screen's render error from white-screening the entire app.

- **L80–81:** `import { X5StartupSplash } from '../src/components/X5StartupSplash'` — imports the branded animated X5 logo splash component shown during preference hydration and session restore.

- **L83–84:** `import { FastPressable } from '../src/ui/components/FastPressable'` — imports a low-latency touch-responsive button component that fires `onPress` on touch-down rather than waiting for touch-up.

- **L86–87:** `import { SidebarDrawer } from '../src/ui/components/SidebarDrawer'` — imports the slide-out hamburger menu drawer component for navigation to secondary destinations.

- **L89–90:** `import { useUIState } from '../src/state/uiState'` — imports global UI state hook used to check whether the sidebar drawer is currently open (affects navigation behavior).

- **L92–93:** `import { useUserPreferences } from '../src/state/userPreferences'` — imports persistent user preferences store (login flag, hydrated flag, active account, chart symbol selection).

- **L95–105:** Imports from `../src/state/themeMode`: `ThemeModeRenderPriorityContext` (context telling child components whether to update theme immediately or defer until idle for retained hosts), `useIsDarkTheme` (boolean dark mode check), `useThemeMode` (string 'dark'|'light' mode accessor).

- **L107–109:** `import { GDark, GLight } from '../src/ui/theme/glass'` — the app's dark and light glass-morphism color palettes. `import { TYPE } from '../src/ui/theme/typography'` — typography style constants for header text.

- **L111–112:** `import { useTranslation } from '../src/i18n/useTranslation'` — i18n translation hook `t(...)` for localizing screen header titles into the user's language.

- **L114–115:** `import Ionicons from '@expo/vector-icons/Ionicons'` — vector icon set used specifically for the custom left-arrow back button in stack headers.

- **L117–118:** `import { safeRouterBack } from '../src/utils/navigation'` — safe back navigation that pops history when available or falls back to `"/"` without crashing when history is empty.

- **L120–163:** Imports for all retained hosts (pre-mounted overlay/modal components):
  - L121: `SidebarDestinationHost` — sidebar menu destinations (Accounts, Interface, Journal, About)
  - L124: `RetainedRoutePrewarmProvider` — background pre-warming of retained hosts during CPU idle
  - L127: `BrokersLaunchHost` — broker directory screen
  - L130: `BrokerDetailLaunchHost` — broker detail preview
  - L133: `RegisterLaunchHost` — demo account registration
  - L136: `ChartConfigDestinationHost` — chart configuration sub-screens
  - L139: `ChartSettingsHost` — main chart settings
  - L142: `AboutDetailDestinationHost` — legal/detail screens
  - L145: `ShakeToReportBugHost` — shake-to-report bug sheet
  - L148: `QuoteInfoLaunchHost` — symbol properties & market stats
  - L151: `QuotesAddSymbolHost` — add symbol search
  - L154: `HistoryFilterHost` — history date-range filter
  - L157: `TradePositionActionHost` — close/modify position sheets
  - L160: `GuestFlowHost` — logged-out guest mode, broker selection
  - L163: `InvestorPasswordRequiredHost` — investor read-only password prompt

- **L165–166:** `import { ChartActionLaunchHost } from '../src/features/chart/ChartActionLaunchHost'` — retained host for chart toolbar quick actions (Indicators, Objects, Alerts).

- **L168–172:** Additional feature imports:
  - L169: `BlownAccountJournalNavigator` — routes to Terminal Journal on blown-account alert tap
  - L170: `BiometricLockGate` — biometric authentication lock screen
  - L171: `installExpoBiometricAdapter` — native biometric service adapter installer
  - L172: `installExpoPushTokenAdapter, subscribeExpoNotificationResponses` — push notification token and response handling

- **L174–175:** `import * as SplashScreen from 'expo-splash-screen'` — Expo's native splash screen controller for dismissing the static boot splash cleanly.

- **L177–178:** `import { useFonts } from 'expo-font'` — font loading hook ensuring icon fonts are registered before rendering icon components.

- **L180–182:** `void SplashScreen.hideAsync().catch(() => undefined)` — immediately hides the static OS/Expo Go white splash overlay as soon as the root module evaluates, so the dark animated `X5StartupSplash` takes over immediately. The `void` + `.catch(() => undefined)` pattern suppresses the "already hidden" harmless error.

- **L184–185:** `enableFreeze(true)` — turns on React Native Screens freezing globally so off-screen routes don't waste CPU re-rendering in the background.

- **L187–240:** `function StartupLogoScreen()` — a temporary startup component shown until preferences, session restore, and fonts are ready.
  - **L196:** Reads `useThemeMode()` for current theme ('dark'|'light').
  - **L199–208:** `useEffect` on mount: hides native splash immediately, then schedules one more hide after visual frame paints (via `scheduleAfterVisualFrame`), with proper cleanup function return.
  - **L213–222:** Checks `(globalThis as Record<string, unknown>).__rtx5BootstrapSplashActive === true` — if the entry-classic.js opaque splash overlay is already covering the screen, skips mounting a duplicate hidden SVG tree underneath, so Frame 0 commits immediately with zero wasted work. Returns a minimal `<View>` with theme-appropriate background color and `onLayout` handler.
  - **L225–239:** Fallback branch: renders `<X5StartupSplash>` with theme prop, `singleSplash` flag (steady logo without redundant double intro), and `onLayout` to dismiss remaining native splash overlay.

- **L242–249:** `function AppStatusBar()` — small isolated component that updates the phone's top status bar icons (battery, clock, Wi-Fi) based on dark/light theme. Uses `useIsDarkTheme()` to select `'light'` (white icons on dark bg) or `'dark'` (black icons on light bg).

- **L251–267:** `const DARK_NAVIGATION_THEME` — pre-built React Navigation dark theme object. Spreads `DarkTheme` defaults, then overrides `colors.background` and `colors.card` with `GDark.bg` to prevent screen transitions from flashing a mismatched gray background.

- **L269–285:** `const LIGHT_NAVIGATION_THEME` — pre-built light theme. Same pattern: spreads `DefaultTheme`, overrides background/card with `GLight.bg`.

- **L287–288:** `const NO_HEADER_SCREEN_OPTIONS = { headerShown: false } as const` — simple screen options object to hide the default navigation header.

- **L290–297:** `const TABS_SCREEN_OPTIONS` — screen options for the main bottom tabs route: no stack header, `freezeOnBlur: false` (never freeze tabs when blurred), `gestureEnabled: false` and `fullScreenGestureEnabled: false` (disable iOS swipe-pop on root tabs so they never enter a swipe-pop transition).

- **L299–318:** `const NO_HEADER_NONE_ANIM_SCREEN_OPTIONS` — platform-aware screen options:
  - iOS (L307–313): `animation: 'ios_from_right'`, `presentation: 'card'`, `gestureEnabled: true`, `fullScreenGestureEnabled: false` (avoids react-native-screens cancel leak).
  - Android (L314–318): `animation: 'default'` (Material 3 slide+fade on Android 13+, scale+fade on 7-12), `presentation: 'containedTransparentModal'` (keeps tabs and warm Chart WebView attached underneath with zero remount stall on Back).

- **L320–323:** JSDoc comment for `ThemedNavigatorShell` — explains that retained hosts are siblings of this component so a theme tap does not reconcile every pre-mounted destination. This is a performance optimization: theme changes only re-render the navigator shell, not the entire retained host tree.

- **L325:** `function ThemedNavigatorShell()` — the main component that owns the React Navigation `ThemeProvider` and the Expo Router `<Stack>` definition.

- **L329–332:** Reads `useThemeMode()` for navigation theme sync. Boolean `isDark = navigationThemeMode === 'dark'` determines which theme object to use.

- **L334–335:** `const T = navigationThemeMode === 'light' ? GLight : GDark` — selects the active color token palette for use in contentStyle backgrounds.

- **L337–338:** `const { t } = useTranslation()` — grabs translation helper for dynamic stack header titles.

- **L340–341:** `const router = useRouter()` — grabs Expo Router instance for custom back-button safe pop navigation.

- **L343–344:** `const navigationTheme = isDark ? DARK_NAVIGATION_THEME : LIGHT_NAVIGATION_THEME` — selects the pre-built React Navigation theme object.

- **L346–351:** `const isIosNativeStack = Platform.OS === 'ios'` — boolean flag for platform-specific transition behavior.

- **L353–374:** `chartPageScreenOptions` — memoized screen options for Chart sub-pages: `headerShown: false`, platform-aware animation (`ios_from_right` / `default`), platform-aware presentation (`card` / `containedTransparentModal`), `gestureEnabled: isIosNativeStack`, `fullScreenGestureEnabled: false`, `freezeOnBlur: false`, `contentStyle: { backgroundColor: T.bg }`. Dependencies: `[T.bg, isIosNativeStack]`.

- **L376–392:** `historyFilterScreenOptions` — memoized for History Filter and bulk-trade action routes. Same platform-aware pattern as chart pages. Dependencies: `[T.bg, isIosNativeStack]`.

- **L394–410:** `sidebarDetailScreenOptions` — screen options for sidebar detail routes (render their own full custom headers). Platform-conditional spread for iOS card vs Android containedTransparentModal.

- **L412–426:** `sidebarHeaderScreenOptions` — screen options for sidebar routes that DO use the Stack's built-in header bar. Same platform-conditional pattern.

- **L428–447:** `brokerFlowScreenOptions` — screen options for Login, Brokers list, and Broker Detail routes: `headerShown: false`, `animation: 'none'` (retained launch covers hand off cleanly), `presentation: 'containedTransparentModal'`, `freezeOnBlur: false`, `contentStyle` uses `brokerFlowBackground`.

- **L449–468:** `registerScreenOptions` — screen options for Demo Account registration routes (`/register-entry` and `/register`): `headerShown: false`, `animation: 'none'`, `presentation: 'containedTransparentModal'`, `gestureEnabled: false` (custom Back handler coordinates launch covers cleanly), `freezeOnBlur: false`, `contentStyle` uses `brokerFlowBackground`.

- **L470–480:** Memoized title options:
  - L471: `oneClickTermsScreenOptions` — `{ title: t('One Click Trading') }`, dep: `[t]`
  - L474: `colorsScreenOptions` — `{ title: t('Colors') }`, dep: `[t]`
  - L477: `accountsScreenOptions` — `{ title: t('Accounts'), ...sidebarHeaderScreenOptions }`, dep: `[t]`
  - L480: `chartsScreenOptions` — `{ title: t('Chart Schema & Colors') }`, dep: `[t]`

- **L482–487:** `renderStackHeaderLeft` — memoized `useCallback` renderer for the custom left Back arrow shown on Stack screens that keep their header visible. Defines the tap action as `safeRouterBack(router, '/')`. The file is cut off at L487 (segment boundary).

---

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This file is purely a layout/navigation shell; no REST calls, WebSocket connections, or binary TCP interactions are defined in lines 1–487.

- **Strengths:**
  - L1–2: Critical ordering constraint for gesture-handler and console redaction is explicitly documented and enforced via import order (L4–11 comment).
  - L180–182: Immediate splash hide at module evaluation prevents white flash on device startup.
  - L184–185: Global `enableFreeze(true)` is a well-understood performance optimization for complex navigation trees.
  - L213–222: The `__rtx5BootstrapSplashActive` check avoids redundant SVG mounting when the native bootstrap splash is already covering the screen — a smart optimization for Frame 0 performance.
  - L252–285: Pre-built theme objects at module scope avoid recreating theme objects on every render.
  - L292–297: `TABS_SCREEN_OPTIONS` explicitly disables `freezeOnBlur` and `gestureEnabled` on root tabs, preventing the common Expo Router bug where root tabs enter unwanted swipe-pop transitions.
  - L305–318: Platform-specific transition configuration shows deep understanding of iOS vs. Android navigation patterns and the `containedTransparentModal` trick for keeping warm WebViews mounted.
  - L353–374, L376–392: Heavy use of `useMemo` for screen options prevents unnecessary re-renders of navigation containers on theme changes.
  - L320–323: The architectural decision to make `ThemedNavigatorShell` a sibling of retained hosts (not a parent) prevents theme taps from reconciling the entire pre-mounted destination tree.

- **Issues, Bugs & Risks:**
  - L213: The global mutable `__rtx5BootstrapSplashActive` flag is set outside this file's control. If another module sets it late (after Frame 0), the splash behavior could be inconsistent. This is a fragile cross-module coupling via `globalThis`.
  - L288: `NO_HEADER_SCREEN_OPTIONS` is declared `as const` but is never used in the visible slice (L1–487). If it's used later beyond the segment boundary, that's fine; if not, it's dead code.
  - L394–410 vs. L412–426: `sidebarDetailScreenOptions` and `sidebarHeaderScreenOptions` are identical in structure (both platform-conditional). This duplication suggests they could be DRY-ed into a factory function, reducing maintenance burden.
  - L428–447 and L449–468: `brokerFlowScreenOptions` and `registerScreenOptions` differ only in `gestureEnabled: false` on register. This could be parameterized to reduce duplication.
  - L482–487: The `renderStackHeaderLeft` callback is defined but its full implementation is cut off at the segment boundary. The `useCallback` dependency array is not visible, which could cause a stale closure bug if `router` is not in the dependency list.

- **Recommended Changes & Improvements:**
  1. **DRY screen options:** Extract a factory function like `createNativeModalScreenOptions(isIos: boolean, overrides?: object)` to eliminate the near-identical `sidebarDetailScreenOptions` and `sidebarHeaderScreenOptions` blocks.
  2. **Document the `__rtx5BootstrapSplashActive` lifecycle:** Add a comment or TypeScript declaration at L213 clarifying which module sets this flag and when, to make the coupling auditable.
  3. **Consider `useMemo` for non-memoized options:** `brokerFlowScreenOptions` (L432) and `registerScreenOptions` (L450) are not memoized — if `brokerFlowBackground` changes frequently, these objects will be recreated each render, potentially causing unnecessary re-renders of navigated screens.
  4. **Remove unused `NO_HEADER_SCREEN_OPTIONS`** (L288) if it's truly unused, or add a comment indicating where it's consumed beyond this segment.
  5. **Verify `renderStackHeaderLeft` dependency array** (L483+): Ensure `router` is included in the `useCallback` deps to prevent stale router references after navigation state changes.


---
<!-- chunk:m03-c002 in=7838 out=3762 verified=true -->

## `app/_layout.tsx` (Lines 488–974 of 1527)

- **Purpose:** This slice is the latter half of the root `app/_layout.tsx` for the RTX5 mobile trading terminal built with Expo Router. It covers: (1) a memoized custom back-button renderer for stack headers, (2) the `stackScreenOptions` memo that configures native transition animations, gestures, header styling, and theme colors for every `<Stack.Screen>`, (3) the full enumeration of ~50+ registered screen routes across tabs, quotes, trade, chart, history, settings, mail, news, and legal flows, (4) utility components (`SidebarDrawerThemeScope`, `StartupFirstScreenReveal`, `NotificationResponseBridge`, `DeferredHostsMountGate`, `DeferredRootRetainedHosts`), (5) the `InnerLayout` memo wrapper composing all major layout sections, and (6) a block of imports for WebSocket services, state stores, and utility hooks used in the (not-yet-shown) remainder of the file.

- **Why We Use It:** This is the central navigation topology of the entire app. Every route registration, every transition animation choice, every header customization, and every deferred-mount optimization lives here. The pattern—explicit per-screen option assignment in a root `Stack`—is required by Expo Router's file-based routing and provides the app with native-feeling push/slide transitions on iOS and Android, a custom low-latency back button, theme-aware headers, and a deferred mounting strategy that keeps the initial render frame dedicated exclusively to the Quotes screen for maximum perceived performance.

- **Line-by-Line & Comment Walkthrough:**

  - **L488–503:** The `renderStackHeaderLeft` callback returns a `<View>` container (58×40px, left-aligned with 12px margin) containing a `FastPressable` with `activateOnPressIn` for zero-latency back-button triggering on finger-down rather than finger-up. The comment at L490 explains the rationale: trading apps benefit from immediate tactile response. The `Ionicons` arrow-back icon at L499 is 24px and themed via `T.text`. The entire callback is memoized via `useCallback` with `[T.text, router]` dependencies, ensuring it updates when the theme changes or the router reference changes.

  - **L505–545:** `stackScreenOptions` is a `useMemo`-wrapped object that configures default options for every screen in the stack. Key decisions:
    - L509: Uses `'ios_from_right'` native animation on iOS for native push feel; `'default'` on Android.
    - L512: `presentation: 'containedTransparentModal'` on Android (not native card) to keep underlying screens and warm Chart WebViews alive; native `'card'` on iOS.
    - L516–517: `gestureEnabled` tied to iOS only; `fullScreenGestureEnabled: false` explicitly prevents `RNSPanGestureRecognizer` cancel leaks that can freeze UIKit.
    - L520: Horizontal gesture direction for standard left-to-right swipe-back.
    - L523: `freezeOnBlur: false` keeps background routes unfrozen for instant back transitions.
    - L526–538: Theme-aware header styling (background color, text/icon tint, title typography using `TYPE.screenTitle`), centered title alignment.
    - L544: Custom `renderStackHeaderLeft` as the header left element.
    - L545: Dependencies `[T.bg, T.text, isIosNativeStack, renderStackHeaderLeft]` ensure re-memoization on theme or platform changes.

  - **L547–707:** The render tree wraps everything in a `ThemeProvider` with `navigationTheme`. Inside is a `<Stack>` navigator with `stackScreenOptions` as defaults. The ~50+ `<Stack.Screen>` registrations (L553–704) are the complete route map:
    - L553: `'index'` — root redirect to `/quotes`.
    - L556: `'(tabs)'` — bottom tab group (Quotes, Chart, Trade, History, Settings).
    - L559–565: Quotes sub-routes: `details`, `properties`, `market-statistics`.
    - L568–589: Trade sub-routes: `order-ticket`, `pending-order`, `one-click-terms`, `close-position`, `close-by`, `modify-position`, `bulk`, `pending-bulk`.
    - L592–598: Auth flows: `login`, `register-entry`, `register`.
    - L601–643: Chart sub-routes: `objects`, `settings`, `preferences`, `schema-colors`, `colors`, `price-source`, `open-order-mode`, `calculator`, `analytics`, `dom`, `indicators`, `indicator-config`, `indicator-line-style`, `indicator-level`, `specification`, `alerts`, `menu-order`.
    - L652: `history/filter` — date-range and P/L breakdown.
    - L655–703: Settings sub-routes: `accounts`, `brokers`, `broker-detail`, `charts`, `economic-calendar`, `interface`, `security`, `subscriptions`, `mail`, `news`, `journal`, `user-guide`, `help`, `legal`, `account-deletion`, `contact-developer`, `about`.
    - Each screen uses specific option constants (e.g., `NO_HEADER_SCREEN_OPTIONS`, `NO_HEADER_NONE_ANIM_SCREEN_OPTIONS`, `historyFilterScreenOptions`, `brokerFlowScreenOptions`, etc.) defined earlier in the file for consistency.

  - **L709–720:** `SidebarDrawerThemeScope` is a wrapper component that subscribes to `sidebarOpen` state from `useUIState` and provides a `ThemeModeRenderPriorityContext` with value `'immediate'` when the sidebar is open (so theme toggles inside the drawer update instantly) or `'retained'` when closed (deferred priority to avoid unnecessary re-renders of background hosts).

  - **L722–790:** `StartupFirstScreenReveal` is an invisible component that coordinates lifting the boot logo overlay. It uses `usePathname()` to detect when the route moves past `'/'` (the redirect hop). It employs a `revealedRef` to ensure the reveal fires only once per launch. The `useEffect` at L754 handles two cases: if `firstScreenCommitted` is true, it schedules the reveal after the next visual frame via `scheduleAfterVisualFrame`; otherwise it sets a 1.2s fallback timer (`STARTUP_FIRST_SCREEN_FALLBACK_MS`) so users never get stuck if the route detection fails. The diagnostic log at L771 records whether the reveal was triggered by the real route or the fallback.

  - **L792–829:** `NotificationResponseBridge` installs three native adapters in `try/catch` blocks:
    - L798: `installExpoBiometricAdapter()` — biometric authentication bridge.
    - L803: `installExpoPushTokenAdapter()` — push token management.
    - L809: `subscribeExpoNotificationResponses` — bridges push notification tap deep-links to `router.push()`. Each `try/catch` gracefully handles absent native modules in older store binaries. The cleanup function at L819–825 calls `unsubscribe?.()` and ignores errors during OTA reload.

  - **L831–853:** `InnerLayout` is a `memo`-wrapped component composing the major layout sections:
    - L838: `StartupFirstScreenReveal` — boot logo coordination.
    - L841: `AppStatusBar` — status bar icon sync with theme.
    - L844: `ThemedNavigatorShell` — the main `Stack` navigator (rendered above in the outer component's return).
    - L847: `DeferredRootRetainedHosts` — deferred invisible overlay hosts.
    - L850: `BiometricLockGate` — biometric session protection overlay.
    - The comment at L833–834 explains the design: no theme subscription here, so retained hosts don't re-render on every theme toggle.

  - **L855–870:** `DeferredHostsMountGate` is a tiny gate component that watches `usePathname()` and fires `onReady` after the first real screen paints (via `scheduleAfterVisualFrame`) or after a 1.2s fallback. It renders `null` and exists solely to trigger the `mounted` state in `DeferredRootRetainedHosts`.

  - **L872–943:** `DeferredRootRetainedHosts` is a `memo`-wrapped component that defers mounting 12+ invisible overlay hosts until `mounted` becomes true (set by `DeferredHostsMountGate`). Before mount: renders only the gate. After mount: renders:
    - L887: `BlownAccountJournalNavigator` — blown-account journal triggers.
    - L890: `NotificationResponseBridge` — push notification deep links.
    - L893–935: A `ThemeModeRenderPriorityContext.Provider` with `'retained'` wrapping:
      - `GuestFlowHost` — guest-mode market connection.
      - `InvestorPasswordRequiredHost` — investor trade restriction popup.
      - `RetainedRoutePrewarmProvider` wrapping: `SidebarDestinationHost`, `AboutDetailDestinationHost`, `BrokersLaunchHost`, `QuoteInfoLaunchHost`, `QuotesAddSymbolHost`, `HistoryFilterHost`, `TradePositionActionHost`, `ChartActionLaunchHost`, `ChartSettingsHost`, `ChartConfigDestinationHost`.
      - `ShakeToReportBugHost` — accelerometer-based bug report modal.
    - L938–940: `SidebarDrawerThemeScope` wrapping `SidebarDrawer` — the slide-out navigation drawer with its own open-aware theme priority.

  - **L945–974:** Import block for services and state stores used in the remainder of the file (not shown in this slice):
    - L946: `brokerRealtimeService` — WebSocket coordinator for broker trade/account feeds.
    - L949: `brokerApi` — HTTP API client for token validation/refresh on background resume.
    - L952: `prewarmBinaryOrderFastLane`, `resetBinaryOrderFastLaneSocket` — Binary TCP order fast-lane lifecycle helpers.
    - L955: `accountWsService` — account updates WebSocket service.
    - L958: `wsService` — live market quotes WebSocket.
    - L961: `candlesWsService` — candlestick chart WebSocket.
    - L964: `useLiveAccountState` — balance, equity, margin, MT5 login state.
    - L967: `usePositionsState` — open positions state.
    - L970: `flushTerminalJournalStorage` — journal log flush before sleep.
    - L973: `useOtaUpdateOnLaunch` — OTA update check on launch.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. The imports reference WebSocket services (`brokerRealtimeService`, `accountWsService`, `wsService`, `candlesWsService`) and HTTP API client (`brokerApi`), but the actual endpoint URLs and protocol details are defined in those external modules, not in this slice.

- **Strengths:**
  - **L516–517:** Explicitly disabling `fullScreenGestureEnabled` is a sophisticated fix for a known `react-native-screens` bug where `RNSPanGestureRecognizer` cancel leaks freeze UIKit. This prevents production crashes on iOS.
  - **L523:** `freezeOnBlur: false` is a deliberate performance trade-off that keeps background routes warm for instant back transitions — critical for a trading app where users rapidly switch between Quotes and Chart.
  - **L512:** Using `containedTransparentModal` on Android to keep warm Chart WebViews alive is an important mobile WebView lifecycle optimization.
  - **L709–720:** The `SidebarDrawerThemeScope` pattern with `'immediate'` vs. `'retained'` theme priority is an elegant solution to prevent unnecessary re-renders of 12+ invisible hosts while keeping the sidebar itself responsive.
  - **L724, L754–786:** The `STARTUP_FIRST_SCREEN_FALLBACK_MS = 1200` fallback timer with the `revealedRef` guard is a robust defensive pattern — both the happy path (route change) and the edge case (timeout) are handled, and the diagnostic log at L771 provides observability.
  - **L797–818:** Triple `try/catch` blocks for native module installation ensure the app doesn't crash on older store binaries where biometric/push modules may be absent.
  - **L872–943:** The deferred mounting strategy via `DeferredHostsMountGate` is a well-engineered performance pattern that prevents 12+ host components from evaluating their module trees during the critical first render frame.
  - **L545:** Correct dependency array for `stackScreenOptions` memoization ensures proper re-computation on theme changes.

- **Issues, Bugs & Risks:**
  - **L509:** The ternary `isIosNativeStack ? ('ios_from_right' as const) : ('default' as const)` assumes `isIosNativeStack` is stable across renders. If this value is derived from a runtime check that can change (e.g., Expo Go vs. native build), the stack animation would change mid-session, which could cause visual glitches. This is likely fine in practice but worth documenting the invariant.
  - **L729:** `(globalThis as Record<string, unknown>).__rtx5NotifyAppReady` — using a global mutable variable for cross-component communication is fragile. If the startup entry wrapper fails to set this global (e.g., module load order issue), the boot logo would never lift via this path. The 1.2s fallback timer mitigates this, but the diagnostic value of distinguishing between the two paths depends on `logStartupDiagnostic` being reliable.
  - **L811:** `router.push({ pathname: pathname as never, params })` — the `as never` cast is a type-safety escape hatch that bypasses Expo Router's typed route validation. If a push notification contains an invalid or unexpected pathname, this will silently fail (caught by the `catch` at L812–814), but the error is swallowed without any diagnostic logging.
  - **L856–870:** `DeferredHostsMountGate` has a dependency on `onReady` in the `useEffect` dependency array. If the parent re-creates the `onReady` callback on every render (despite `useCallback`), this could cause repeated mount attempts. In the current code, `handleReady` at L876–878 uses `useCallback` with `[]`, so this is safe — but the pattern is fragile to future refactoring.
  - **L945–973:** All imports are placed at the end of the file after the component definitions. While this is syntactically valid in TypeScript (imports are hoisted), it is unconventional and can confuse developers. The imports should ideally be at the top of the file alongside other imports.

- **Recommended Changes & Improvements:**
  - **L811–814:** Add diagnostic logging inside the `catch` block for notification deep-link routing failures. Currently, errors are silently swallowed. A `logStartupDiagnostic` or `console.warn` call would help debug production issues where push notifications fail to navigate.
  - **L729:** Consider using a more structured mechanism (e.g., a dedicated context or event emitter) instead of `globalThis.__rtx5NotifyAppReady` for boot logo coordination. Global mutable state is harder to test and debug.
  - **L945–973:** Move imports to the top of the file (or at least group them with other imports at the file's beginning) following standard React/TypeScript conventions. If there's a deliberate reason for bottom-of-file imports (e.g., code organization), add a comment explaining the convention.
  - **L553–704:** With 50+ routes registered, consider extracting route-specific options into separate constants files or using a route configuration map/pattern to reduce the verbosity of individual `<Stack.Screen>` declarations. This would improve maintainability as the app grows.
  - **L724:** The `STARTUP_FIRST_SCREEN_FALLBACK_MS = 1200` value should be validated against real device performance. On low-end Android devices, 1.2s might be too short if the Quotes screen takes longer to mount, potentially causing a flash of unstyled content. Consider adding a diagnostic metric to track whether the fallback is being used in production.


---
<!-- chunk:m03-c003 in=9137 out=6406 verified=true -->

## `app/_layout.tsx` (Lines 975–1527 of 1527)

- **Purpose:** This is the Expo Router root layout component (`RootLayout`) for the RTX5 mobile trading terminal. It serves as the top-level orchestration hub that manages the entire application lifecycle: importing all domain modules (candlestick cache, OTA recovery, broker session management, telemetry), coordinating startup sequencing (fonts → preferences → session restore → telemetry → data bootstrap), managing real-time WebSocket lifecycle across foreground/background transitions, and rendering the component tree (ErrorBoundary → AppProviders → InnerLayout/StartupLogoScreen + OtaUpdateModal). It also enforces security boundaries (token redaction, session provenance validation, fail-closed restore).

- **Why We Use It:** This file is the single entry point for the Expo Router component tree, wrapping all child screens in necessary providers (React Query, SafeArea, GestureHandler, global state), crash recovery infrastructure (ErrorBoundary, OtaSafeRecoveryScreen, Sentry), and startup orchestration. The pattern exists because Expo Router requires a root `_layout.tsx` that can gate rendering on async startup conditions (session restore, font loading, preference hydration) before revealing the main app UI, while simultaneously managing OS lifecycle events (foreground/background, network changes, account transitions) that affect trading WebSocket connectivity.

- **Line-by-Line & Comment Walkthrough:**

  - **L975–976:** Imports `hydratePersistedCandleCache` — a helper that loads saved candlestick chart history from disk into memory so the first Chart tab open is fast. This is a performance optimization to avoid idle-wait delays on chart rendering.

  - **L978–979:** Imports `useDataAnalyzer` — a background data-analyzer hook used by Chart analytics features. This hook is called at line 1059 to activate background chart data analysis subscriptions.

  - **L981–982:** Imports `OtaUpdateModal` — the modal popup UI that lets the user download/apply an available OTA (Over-The-Air) update. Rendered at line 1519 outside the ErrorBoundary to ensure OTA recovery UI survives child component crashes.

  - **L984–993:** Imports `OtaSafeRecoveryScreen` and related OTA crash recovery utilities: `getOtaRecoverySnapshot`, `markOtaBootHealthy`, `markOtaInnerLayoutMounted`, `OTA_BOOT_HEALTHY_SETTLE_MS`, `setOtaRecoveryHostMounted`, `subscribeOtaRecovery`. These provide a "bunker" recovery mode that renders an isolated recovery screen when startup detects a crash loop or fatal JS error, preventing users from being stuck on a broken UI.

  - **L995–996:** Imports `scheduleAfterFirstFrame` and `scheduleIdleWork` — startup scheduling helpers that defer non-urgent work until after the first UI frame has painted, preventing layout thrashing during critical startup phases.

  - **L998–999:** Imports `scheduleAfterVisualFrame` — runs a callback strictly after a visual frame has been painted on screen. Used for telemetry initialization and splash screen dismissal timing.

  - **L1001–1002:** Imports `bootstrapApp` — the main authenticated bootstrap routine that fetches initial account details, positions, and orders. Called at lines 1282 and 1416 to seed the trading dashboard after session restore.

  - **L1004–1005:** Imports `prefetchBrokerServers` — starts fetching the public list of broker servers early during app boot. Called at line 1102 in parallel with font loading and SecureStore reads to reduce serial wait times.

  - **L1007–1008:** Imports `STARTUP_ICON_FONTS` — the map of icon fonts (Ionicons, etc.) pre-warmed at app boot. Used with `useFonts` at line 1063 to load fonts before the splash screen is dismissed.

  - **L1010–1011:** Imports `installGlobalStartupErrorHandlers` and `logStartupDiagnostic` — global error handler installer and structured startup timing logger. The error handler installer is called at line 1041 at module load time to register unhandled-exception and unhandled-promise-rejection diagnostic listeners.

  - **L1013–1014:** Imports `prewarmBrokerSessionRestoreReads` and `restoreBrokerSession` — atomic session restore and read-only SecureStore prewarm helpers for cold launch. The prewarm function is called at line 1095 to warm cache in parallel with AsyncStorage hydration, while `restoreBrokerSession` is called at line 1138 to validate and commit stored credentials.

  - **L1016–1017:** Imports `createForegroundSessionRecovery` — a factory that builds a state machine to safely re-validate tokens and reconnect sockets on app resume. Used at line 1253 to create a recovery coordinator that handles foreground/background transitions.

  - **L1019–1035:** Imports active-session helpers for tracking which broker/account session is currently signed in and preventing stale writes:
    - `captureActiveBrokerSession` (L1022): Captures an immutable snapshot of the currently active broker session.
    - `getActiveBrokerSessionIdentity` (L1025): Extracts the unique identity (brokerId + accountLogin + epoch) for a captured session.
    - `getActiveBrokerSessionProvenance` (L1028): Builds a provenance token used by bootstrap requests to ensure responses still belong to the current session.
    - `isActiveBrokerSessionCurrent` (L1031): Checks whether a previously captured session identity is still the active session right now.
    - `subscribeActiveBrokerSession` (L1034): Subscribes to session switches/logouts so sockets can suspend cleanly during account transitions.

  - **L1037–1038:** Imports `redactDiagnosticValue` — a security redaction helper that strips tokens/passwords from error objects before logging them to the console. Used at lines 1151, 1287, and 1424 to prevent credential leakage in logs.

  - **L1040–1041:** Calls `installGlobalStartupErrorHandlers()` at module load time to register global unhandled-exception and unhandled-promise-rejection diagnostic listeners once when the module loads.

  - **L1044:** Declares module-level flag `initialSessionRestoreDone = false` — remembers whether the initial SecureStore session restore already finished in this JS runtime. Initialized to `false` and set to `true` at line 1158 after restore completes.

  - **L1047:** Declares `RootLayout` function — the top-level Expo Router layout component wrapping providers, startup splash gating, lifecycle hooks, and OTA modal.

  - **L1049:** Calls `useSyncExternalStore` with `subscribeOtaRecovery` to subscribe to Safe OTA Recovery state. Also protects direct RootLayout mounts outside entry-classic.js.

  - **L1054:** References `getOtaRecoverySnapshot` — the snapshot getter passed to `useSyncExternalStore`.

  - **L1056:** Calls `useOtaUpdateOnLaunch()` to check for over-the-air updates at launch and get the state/handlers needed by `<OtaUpdateModal>`.

  - **L1058–1059:** Calls `useDataAnalyzer()` to activate background chart data analysis subscriptions.

  - **L1061–1063:** Uses `useFonts(STARTUP_ICON_FONTS)` to load the pre-warmed icon font map. The boot entry already started loading this exact map via `startStartupWarmup`, so a normal launch finds fonts registered on the first render.

  - **L1065–1069:** Computes `fontsReady = fontsLoaded || !!fontError` — treats a font-load failure as "ready" to proceed with system-fallback glyphs instead of hanging on the splash forever. Without this, `useFonts` leaves `fontsLoaded=false` permanently if `loadAsync` rejects, and `SplashScreen.hideAsync` would never hide.

  - **L1071–1072:** Reads `hasHydrated` from `useUserPreferences` — true once saved user preferences (theme, language, login state) have finished loading from storage.

  - **L1074–1075:** Reads `isLoggedIn` from `useUserPreferences` — true when the user currently has an authenticated trading session.

  - **L1077–1078:** Reads `accountLogin` from `useUserPreferences` — the active trading account login ID (e.g. "100234"), or undefined when logged out.

  - **L1080–1081:** Initializes `sessionRestoreComplete` state from the module-level `initialSessionRestoreDone` flag using lazy initializer `useState(() => initialSessionRestoreDone)`.

  - **L1083–1084:** Creates `sessionRestoreStartedRef` initialized to `initialSessionRestoreDone` — a ref guard ensuring we only kick off `restoreBrokerSession()` once per startup.

  - **L1086–1090:** `useEffect` immediately dismisses the static OS/Expo Go launch screen once React Native mounts so the animated X5StartupSplash screen is shown instead of a white screen. Calls `SplashScreen.hideAsync()` with error suppression.

  - **L1092–1096:** `useEffect` pre-warms the two read-only SecureStore reads (session manifest + credential bundle) in parallel with userPreferences AsyncStorage hydration so `restoreBrokerSession` hits warm cache. Calls `prewarmBrokerSessionRestoreReads()` on mount.

  - **L1098–1103:** `useEffect` kicks off prefetching the public broker directory in parallel while fonts and SecureStore finish loading. The anonymous directory is needed by both restore validation and the first broker picker. Calls `prefetchBrokerServers()` with error suppression.

  - **L1105–1116:** `useEffect` saves buffered Terminal Journal logs to storage whenever the app leaves the foreground or unmounts. Listens for OS app-state changes ('active', 'background', 'inactive'). Flushes pending journal logs only on true backgrounding (skips transient iOS 'inactive' banners/Control Center to avoid SQLite WAL lock contention). On unmount, removes the listener and performs one final journal flush.

  - **L1118–1168:** `useEffect` restores the user's encrypted broker session from SecureStore IMMEDIATELY on mount. This runs in parallel with `useUserPreferences` AsyncStorage hydration (`restoreBrokerSession` awaits preference hydration internally right before Step 4 commit), cutting the serial wait between AsyncStorage and SecureStore/bridge verification completely.
    - L1124–1126: Guard clause — never run this startup restore twice if `sessionRestoreStartedRef.current` is already true.
    - L1128–1129: Mark session restore started so re-renders cannot trigger a second concurrent restore.
    - L1131–1132: Local cancellation flag in case RootLayout unmounts while async restore is still running.
    - L1134–1135: Log diagnostic event marking the start of atomic session restore.
    - L1137–1138: Read and validate stored credentials/endpoints from SecureStore and commit them to runtime session state via `restoreBrokerSession()`.
    - L1139–1142: On success, log diagnostic outcome ('restored', 'logged-out', etc.) when restore succeeds cleanly.
    - L1143–1153: On error, the coordinator advances the epoch and clears runtime state before a restore can fail. Keep startup fail-closed and show the login shell by calling `useUserPreferences.getState().logout()`. Log the redacted error safely without leaking tokens or credentials.
    - L1154–1162: Finally block — no minimum logo time. The boot logo is already on screen from the entry overlay, so holding back a finished restore only delays the app; mark restore done and reveal the main app layout if still mounted. Sets `initialSessionRestoreDone = true` and updates state if not cancelled.
    - L1164–1167: Cleanup function marks cancelled if RootLayout unmounts before restore finishes.

  - **L1170–1189:** `useEffect` initializes Sentry native/JS SDK right after the first visual frame paints (with a bounded fallback timer). The `startupReadyForTelemetry` flag is true once `hasHydrated && sessionRestoreComplete && fontsReady`. Uses a 1500ms fallback timer as a safety net, but prefers `scheduleAfterVisualFrame` to ensure `RNSentry.initNativeSdk()` never blocks cold launch while crash telemetry stays active immediately after first paint (and synchronously on any crash).

  - **L1191–1200:** `useEffect` logs a one-time diagnostic snapshot when RootLayout first mounts, including `hasHydrated`, `fontsReady`, `isLoggedIn`, `hasAccountDetails`, and `route: 'RootLayout'`.

  - **L1202–1245:** `useEffect` warms up the saved candlestick cache right after first frame once both preferences and session restore are done.
    - L1205–1208: If either preferences or session restore is still pending, log waiting status and wait.
    - L1210–1211: Read the user's last-viewed chart symbol (e.g. "EURUSD") and timeframe (e.g. "M15") from preferences.
    - L1213–1220: Log that storage restore is complete along with initial chart settings.
    - L1222–1223: Track whether this effect was cleaned up before the scheduled frame callback ran.
    - L1225–1238: Restore cached chart history immediately after session restore so the first Chart visit can paint without waiting for idle (was 1.5s+). Uses `scheduleAfterFirstFrame` to hydrate the candle cache only if the effect has not been cleaned up.
    - L1240–1244: Cancel scheduled cache hydration if dependencies change or component unmounts.

  - **L1247–1364:** `useEffect` manages background socket suspension and foreground/network session recovery while logged in.
    - L1250: Guard clause — only run foreground recovery when startup restore is finished and the user is signed in.
    - L1252–1290: Creates a foreground session recovery coordinator via `createForegroundSessionRecovery` with:
      - L1254–1258: `captureIdentity` — captures the identity of whichever broker account session is currently active.
      - L1260–1261: `isCurrent` — verifies that the session being recovered hasn't been logged out or switched mid-flight.
      - L1263–1264: `isForeground` — checks whether the app is currently visible in the foreground and not tearing down for an OTA reload (`RTX5-MOBILE-4`).
      - L1266–1267: `validate` — ensures we have a valid (non-expired) access token, refreshing it if needed before reconnecting sockets.
      - L1269–1279: `resume` — resumes all real-time WebSocket services and prewarms the binary order fast-lane once the session token is confirmed valid. Checks `isTimedFetchOtaReloadQuiesced()` first to avoid conflicts during OTA reload teardown.
      - L1281–1282: `refresh` — re-fetches fresh account balances, open positions, and orders for the recovered account via `bootstrapApp`.
      - L1284–1289: `onError` — in development builds, logs transient recovery errors (the coordinator retries automatically) with redacted diagnostic values.
    - L1292–1303: Defines `suspendSocketDemand` helper that pauses recovery work, aborts in-flight HTTP calls, and suspends all live WebSockets while backgrounded or switching accounts. Calls `recovery.suspend()`, `abortInFlightGatewayLatencyProbe()`, `brokerApi.abortInFlightRequests()`, `appQueryClient.cancelQueries()`, `resetBinaryOrderFastLaneSocket()`, and suspends all four WebSocket services.
    - L1305–1317: Applies the right initial state immediately based on whether the app is currently backgrounded or active. If not active, suspends sockets and gates timed fetches. If active, requests recovery.
    - L1319–1344: Listens for OS foreground/background transitions to pause or recover live connections automatically. On iOS, brief 'inactive' transitions (alerts, Face ID, notification banners, Control Center) keep the app visible on screen; only suspend sockets on true 'background' so trading feeds and fast-lane order sockets never thrash. On Android, non-active states trigger suspension.
    - L1346–1349: Listens for network connectivity changes so reconnecting to Wi-Fi/cellular triggers session recovery.
    - L1351–1355: Listens for account transitions (switching accounts) so old sockets suspend before the new session recovers.
    - L1357–1363: Clean up timers and event listeners when logging out or unmounting by disposing recovery, removing subscription, unsubscribing network listener, and unsubscribing session listener.

  - **L1366–1450:** `useEffect` connects real-time trading services and bootstrap initial account dashboard data after login/restore.
    - L1369–1371: Guard clause — wait until the initial startup session restore has finished.
    - L1373–1378: When logged in, logs diagnostic and captures active broker session snapshot.
    - L1380–1381: Cancellation flag so stale async work stops if the user logs out or switches accounts quickly.
    - L1383–1387: Captures the active broker session snapshot and bails out if there is no active session snapshot available.
    - L1389–1390: Extracts the session identity so we can verify it is still current when the frame callback runs.
    - L1392–1434: Async helper `bootAccountData` that aborts if accountLogin is missing or stale, otherwise connects sockets and runs bootstrapApp.
      - L1394: Validates accountLogin exists and session is still current.
      - L1396–1398: Reads the string and numeric forms of the trading account login ID.
      - L1400–1401: Stops if this effect was cleaned up before execution reached here.
      - L1403–1407: Verifies that the login ID is a positive finite number before seeding live account metrics.
      - L1409–1410: Seeds the live account store with the numeric login ID right away.
      - L1412–1413: Opens real-time broker WebSocket streams for quotes, positions, and account updates via `brokerRealtimeService.connect()`.
      - L1415–1429: Fetches initial account details, open positions, and orders (deduplicated if login screen already started it) via `bootstrapApp` with provenance validation. Catches errors and logs redacted bootstrap failure if we haven't already unmounted or switched sessions.
      - L1431–1433: Comment notes that bootstrap seeds positions and both account caches, applies profile metadata, and retries transient reads without duplicating startup.
    - L1436–1445: The authenticated dashboard must paint before its optional account reads/socket setup compete with the Login handoff. Uses `scheduleAfterVisualFrame` to defer boot account data until after first frame paint. Cleanup function cancels scheduled bootstrap work if dependencies change or the user logs out.
    - L1446–1449: When logged out, cleanly disconnects authenticated broker real-time WebSockets via `brokerRealtimeService.disconnect()`.

  - **L1452–1463:** `useEffect` hides the native OS splash screen as soon as preferences, session restore, and icon fonts are all ready. Uses `scheduleAfterVisualFrame` to drop the native splash after paint, without an additional fixed 100ms wait. The boot logo overlay is lifted separately by StartupFirstScreenReveal, once the first real screen has painted underneath it.

  - **L1465–1480:** Hard safety net — never let the native splash stay up indefinitely, even if hydration or font loading wedges on some unexpected path. Reveals the branded StartupLogoScreen rather than a frozen splash that looks like a crash. Uses an 8-second fallback timer to force-hide both the native OS splash and the boot logo overlay. Checks for `globalThis.__rtx5NotifyAppReady` function to notify readiness. Cleanup clears the 8-second emergency timer when RootLayout unmounts.

  - **L1482–1485:** `useEffect` registers this layout as capable of displaying `<OtaSafeRecoveryScreen />` if entry-classic.js wasn't used. Calls `setOtaRecoveryHostMounted(true)` on mount.

  - **L1487–1498:** `useEffect` marks this OTA launch healthy so boot crash-loop counters reset to 0 once the real app UI (`InnerLayout`) has rendered and survived cleanly for 6 seconds. Guard clause prevents marking healthy if preferences, session restore, fonts, or OTA recovery are not ready. Uses `OTA_BOOT_HEALTHY_SETTLE_MS` constant for the settle timer.

  - **L1500–1504:** Conditional render — if Safe OTA Recovery Mode is active (startup crash loop or fatal JS error), renders the isolated recovery bunker via `<OtaSafeRecoveryScreen />` so the user receives the fixed OTA without mounting broken UI.

  - **L1506–1521:** Normal render path — returns a fragment with:
    - L1509: Comment notes that OtaUpdateModal MUST sit outside ErrorBoundary. When the trading UI crashes (e.g. 1.1.28 quote-destructure bug), ErrorBoundary replaces its children — which used to unmount the install modal so users could never recover.
    - L1511–1518: Wraps `<AppProviders>` (React Query, SafeArea, GestureHandler, and global state contexts) inside `<ErrorBoundary>` to catch UI crashes while keeping `OtaUpdateModal` mounted right outside it for recovery updates. Conditionally renders `<InnerLayout />` or `<StartupLogoScreen />` based on `hasHydrated && sessionRestoreComplete && fontsReady`.
    - L1519: Renders `<OtaUpdateModal {...otaUpdatePrompt} />` outside the ErrorBoundary.

  - **L1524–1525:** Wraps `RootLayout` with Sentry crash/performance monitoring via `wrapWithSentry(RootLayout)` and exports it as Expo Router's root component.

  - **L1527:** Empty trailing line.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** 
  - **Implicit WebSocket connections:** `brokerRealtimeService`, `accountWsService`, `candlesWsService`, `wsService` — real-time trading data streams (quotes, positions, account updates).
  - **Implicit HTTP endpoints:** `bootstrapApp` fetches account details, positions, and orders (exact endpoint not visible in this slice).
  - **Implicit HTTP endpoints:** `prefetchBrokerServers` fetches the public broker directory list.
  - **Implicit HTTP endpoints:** `brokerApi.getValidAccessToken(false)` retrieves/refreshes access tokens.
  - **Loopback reference (L1329 comment):** `127.0.0.1:18404` — embedded Go binary bridge HTTP endpoint (mentioned in context of iOS suspension).
  - **No explicit URLs, HTTP methods, headers, or response schemas visible in this slice** — all API calls are delegated to imported service modules.

- **Strengths:**
  - **L1041:** Global error handlers installed at module load time ensure crash diagnostics are captured from the earliest possible moment.
  - **L1065–1069:** Font-load failure handling prevents permanent splash screen hangs by treating errors as "ready" and falling back to system glyphs.
  - **L1118–1168:** Atomic session restore with epoch-based provenance validation and fail-closed security (logout on restore failure) prevents credential leakage and stale session writes.
  - **L1222–1244:** Cancellation pattern in candlestick cache hydration prevents memory leaks and race conditions from unmounted components.
  - **L1247–1364:** Comprehensive lifecycle management (foreground/background, network changes, account transitions) with proper cleanup ensures trading feeds never thrash or leave dangling connections.
  - **L1380–1445:** Session identity capture and validation before bootstrap prevents stale data from leaked across account switches.
  - **L1465–1480:** 8-second hard safety net prevents indefinite splash screen hangs on unexpected startup wedges.
  - **L1506–1519:** OtaUpdateModal placement outside ErrorBoundary ensures users can always recover from OTA updates even when child components crash.

- **Issues, Bugs & Risks:**
  - **L1044:** Module-level mutable state `initialSessionRestoreDone` creates a global singleton pattern that could cause issues if the module is re-imported in development hot-reload scenarios (though likely safe in production Expo bundles).
  - **L1154–1162:** The `finally` block sets `initialSessionRestoreDone = true` even on error, but the error handler (L1146) calls `logout()` which may clear state before the finally block runs, creating a potential race condition if other effects depend on this flag.
  - **L1173:** The `startupReadyForTelemetry` computation happens on every render without memoization, which could cause unnecessary re-renders if dependencies change frequently.
  - **L1271–1273:** The `isTimedFetchOtaReloadQuiesced()` check in the resume function could mask race conditions if OTA reload teardown overlaps with foreground recovery requests.
  - **L1324–1326:** iOS 'inactive' state handling assumes all inactive states are transient, but some iOS versions may report 'inactive' for longer periods during system dialogs, potentially causing missed suspension events.
  - **L1472:** The global function check `(globalThis as Record<string, unknown>).__rtx5NotifyAppReady` is fragile and depends on external initialization timing — if this isn't set before the 8-second timeout, the notification is silently dropped.
  - **L1502–1504:** The OTA recovery screen is rendered without any loading state or animation, which could create a jarring user experience if recovery activates mid-interaction.

- **Recommended Changes & Improvements:**
  - **L1044:** Consider using React context or Zustand store instead of module-level mutable state for `initialSessionRestoreDone` to make the state more testable and prevent hot-reload issues.
  - **L1154–1162:** Add explicit sequencing to ensure the finally block runs after logout completes, or document the expected race condition behavior.
  - **L1173:** Memoize `startupReadyForTelemetry` using `useMemo` to prevent unnecessary recomputations.
  - **L1271–1273:** Add logging or telemetry when `isTimedFetchOtaReloadQuiesced()` returns true to help diagnose OTA reload timing issues.
  - **L1324–1326:** Add a timeout mechanism for iOS 'inactive' states to detect when they become prolonged (non-transient) and trigger suspension anyway.
  - **L1472:** Add fallback logic or error logging if `__rtx5NotifyAppReady` is not available, rather than silently dropping the notification.
  - **L1502–1504:** Add a fade-in or slide-in animation to the recovery screen to smooth the transition from normal UI to recovery mode.
  - **General:** Add comprehensive test coverage for the lifecycle effects (foreground/background transitions, network changes, account switches) to catch edge cases in the complex state machine.


---
<!-- chunk:m03-c004 in=10237 out=6354 verified=true -->

## `app/(tabs)/_layout.tsx` (Lines 1–650 of 1582)

- **Purpose:** This is the root layout file for the 5-tab bottom navigation bar in the RTX5 mobile trading application (React Native / Expo). It orchestrates the entire tab bar system: Quotes, Chart, Trade, History, and Settings. The file implements five major responsibilities: (1) instant tab switching via touch-down activation using `setNativeProps` for zero-lag visual feedback, (2) a live floating P/L badge on the Trade tab mimicking MetaTrader 5 behavior, (3) pre-mounted overlay/portal hosts for shared popups and sheets, (4) automatic overlay cleanup on navigation route changes, and (5) anonymous chart history prefetch for logged-out users.

- **Why We Use It:** This pattern exists because standard React Navigation tab switching introduces perceptible latency on tab press — React must process the press event, commit a state update, and re-render before the target screen appears. RTX5 achieves MetaTrader 5-level responsiveness by splitting tab activation into two phases: a native-layer "optimistic" visual switch on `onTouchStart` (finger down), followed by the real React Navigation route commit on the next frame. The dual-layer opacity architecture (inactive/active layers rendered simultaneously, toggled via `setNativeProps`) is the core mechanism that enables sub-frame visual tab transitions. This file is consumed by Expo Router's file-based routing system and by the sidebar drawer controller which can programmatically switch tabs.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–29:** File-level documentation block. Explains the five main jobs: instant tab switching via `FastTabBarButton` & `FastTabVisualItem` (touch-down before finger release, native prop flipping, immediate destination screen reveal, React Navigation commit on next frame), the live Trade tab floating P/L badge (MT5 parity — dynamic green/red P/L instead of static "Trade" text), retained overlay/portal hosts (pre-mounted ActionSheets, symbol pickers, quick-trade sheets, Order Ticket launch host for zero-lag first-open), automatic overlay cleanup on pathname changes, and anonymous chart history prefetch using idle-time scheduling.

  - **L31–33:** Imports `Ionicons` from `@expo/vector-icons/Ionicons` for standard tab icons, and a custom `CandlestickChartIcon` SVG component for the Chart tab. The comment explains that the custom SVG avoids stalling the app while loading MaterialIcons.ttf.

  - **L35–36:** Imports `BottomTabBarButtonProps` TypeScript type from `@react-navigation/bottom-tabs` — used to type the custom tab button component's props.

  - **L38–39:** Imports `NavigationHelpers` and `ParamListBase` types from `@react-navigation/native` — used for typing the sidebar-to-tab bridge navigation.

  - **L41–42:** Imports `PlatformPressable` from `@react-navigation/elements` — the low-level pressable button wrapper used inside tab bar buttons.

  - **L44–45:** Imports `usePathname` from `expo-router` — reads the current active route URL path (e.g., `/quotes`, `/chart`) for detecting route changes and triggering overlay cleanup.

  - **L47–48:** Imports core React hooks: `memo`, `useCallback`, `useContext`, `useEffect`, `useLayoutEffect`, `useMemo`, `useRef`, `useState`, `useSyncExternalStore`, and `ReactNode` type — these power memoization, context reading, effect scheduling, external store subscriptions, and type annotations throughout the file.

  - **L50–52:** Imports React Native primitives: `Platform` for OS detection, `View`/`StyleSheet`/`Text` for layout and text rendering, `useWindowDimensions` for responsive sizing, `GestureResponderEvent` type for touch handling. Also imports `Animated` and `useAnimatedStyle` from `react-native-reanimated` for native-driven opacity animations in the iOS Liquid Glass tab bar.

  - **L54–55:** Imports `useSafeAreaInsets` from `react-native-safe-area-context` — reads device notch/home-indicator insets for proper tab bar positioning.

  - **L56–61:** Imports the iOS Liquid Glass tab highlight context (`IosLiquidGlassTabSlotHighlightContext`), its value type, the `IosNativeLiquidGlassTabs` component, and the `loadIosNativeLiquidGlassTabsRuntime` loader. These enable the 120Hz UI-thread-driven tab highlight on iOS Liquid Glass devices.

  - **L63–64:** Imports `useUIState` from `src/state/uiState` — the global UI state store managing action sheets, fullscreen chart mode, search mode, keyboard lift, and other transient UI states.

  - **L66–67:** Imports the `ActionSheet` component — a reusable bottom action sheet modal used throughout the app.

  - **L69–70:** Imports `ThemeModeRenderPriorityContext` and `useThemeMode` — the theme priority context and current theme mode hook ('dark' | 'light'). Note: the line numbers here reuse "70:" which appears to be a typo in the source (should be L71). This is a standard pattern for theme-aware rendering.

  - **L72–74:** Imports `GDark` and `GLight` design token palettes from `src/ui/theme/glass`. Also imports typography constants (`FONT_SIZE`, `FONT_WEIGHT`, `LETTER_SPACING`, `LINE_HEIGHT`, `TEXT_METRICS`) from the theme module for consistent tab label styling.

  - **L76–77:** Imports `useTranslation` from `src/i18n/useTranslation` — provides the `t(...)` function for localized tab titles (Quotes, Chart, Trade, History, Settings in multiple languages).

  - **L79–80:** Imports `warmActionRoutes` from `src/utils/actionRouteWarmup` — pre-warms frequently opened action routes in the background after mount to reduce first-open latency.

  - **L82–83:** Imports `BOTTOM_TAB_LABEL_MAX_FONT_MULTIPLIER` and `resolveBottomTabBarLayout` from `src/ui/layout/bottomTabBar` — layout constants and responsive height/padding calculators for portrait and landscape orientations.

  - **L85–92:** Imports `registerSidebarTabNavigationHandler` and `SidebarMountedTabPath` type from `src/ui/components/sidebarDrawerController`. The first registers a callback the Sidebar Drawer uses when a user taps a tab item; the second is a TypeScript union of valid sidebar tab paths.

  - **L94–101:** Imports `hideSidebarDestination` function and `sidebarDestinationController` external store from `src/ui/components/sidebarDestinationHostController`. Used to hide currently visible retained sidebar destination overlays (Accounts, Journal, About) when routes change.

  - **L103–104:** Imports `hideChartSettingsHost` from `src/features/chart/chartSettingsHostController` — hides the retained Chart Settings overlay when leaving the Chart tab.

  - **L106–107:** Imports `hideChartConfigDestination` from `src/features/chart/chartConfigDestinationController` — hides nested Chart configuration overlays (Colors, Price Source, Calculator) on navigation.

  - **L109–110:** Imports `hideAboutDetailDestination` from `src/features/settings/aboutDetailDestinationController` — hides retained legal/About detail screens (Privacy Policy, Contact) on navigation.

  - **L112–113:** Imports `hideHistoryFilterHost` from `src/features/history/historyFilterHostController` — hides the retained History date-filter sheet on navigation.

  - **L115–122:** Imports `hideTradePositionActionHost` function and `tradePositionActionHostController` external store from `src/features/trade/tradePositionActionHostController`. Used to close the retained Trade position action sheet (Close/Modify Position) when navigating away, and to check if it's currently visible.

  - **L124–125:** Imports `OrderTicketLaunchHost` from `src/features/trade/OrderTicketLaunchHost` — renders the New Order / Order Ticket screen instantly when launched.

  - **L127–128:** Imports `TradeTabFloatingPnl` component and `TradeTabFloatingPnlProvider` context provider from `src/features/trade/TradeTabFloatingPnl`. Used for the live floating P/L label on the Trade tab button.

  - **L130–137:** Imports `BlurTargetView` from `expo-blur` as an Android blur target, plus `QuotesSymbolActionSheetHost`, `hideQuotesSymbolActionSheet`, and `quotesSymbolActionSheetBlurTargetRef` from the Quotes feature module, and `hideQuotesAddSymbolHost` from the quotes add-symbol controller.

  - **L139–140:** Imports `ChartSymbolPickerSheetHost` from `src/features/chart/components/ChartSymbolPickerSheet` — the retained host for the Chart tab's symbol picker bottom sheet.

  - **L142–143:** Imports `hideChartSymbolPickerSheet` from `src/features/chart/chartSymbolPickerSheetController` — closes the Chart symbol picker sheet when the route changes.

  - **L145–146:** Imports `useUserPreferences` from `src/state/userPreferences` — persisted user preferences store (selected chart symbol, timeframe, login state, hydration flag).

  - **L148–149:** Imports `prefetchChartSelectionHistory` from `src/utils/navigationPrefetch` — prefetches historical candle bars for a given symbol/timeframe into the React Query cache.

  - **L150:** Imports `preloadChartScreenModule` from `src/features/chart/ChartScreen` — preloads the Chart screen module for faster initial rendering.

  - **L151–154:** Imports `captureActiveBrokerSession` and `subscribeActiveBrokerSession` from `src/state/activeBrokerSession` — captures and subscribes to the active broker session state for live P/L calculations.

  - **L156–158:** Imports `scheduleIdleWork` from `src/utils/startupScheduler` — runs non-urgent prefetch tasks after animations and frame paints finish. Also imports `scheduleAfterVisualFrame` from `src/utils/afterVisualFrame` for scheduling work after the next visual frame commit.

  - **L160–161:** Imports `interactionLifecycle` from `src/utils/interactionLifecycle` — tracks foreground state and gesture epochs for preventing stale interactions.

  - **L163–164:** Imports `isStartupBackgroundWorkAllowed` and `subscribeStartupBackgroundWork` from `src/utils/startupWorkGate` — gates background network prefetching until initial startup rendering is complete.

  - **L166–179:** Imports the Chart trade sheet portal system: `ChartTradeFeedbackPortalHost` (renders execution receipts), `ChartTradeSheetPortalHost` (renders interactive trade bottom sheet), `ChartTradeSheetPortalProvider` (context provider connecting ChartScreen trade controls to root portal hosts), and `useIsChartTradeSheetPortalVisible` (boolean visibility selector for iOS Liquid Glass menubar concealment).

  - **L181–182:** Imports `FastTabs as Tabs` from `src/ui/navigation/FastTabNavigator` — the custom high-speed bottom tab navigator that replaces the standard React Navigation `createBottomTabNavigator`.

  - **L184–185:** Imports `createBottomTabPressGate` from `src/ui/navigation/bottomTabPressGate` — a gesture gate factory that prevents a single tap from firing twice (once on touch-start and once on release).

  - **L187–188:** Imports `commitFastTabPress` and `FastTabPressNavigationContext` from `src/ui/navigation/commitFastTabPress` — commits a tab switch to React Navigation using live navigator state.

  - **L190–209:** Imports the fast-tab visual controller utilities: `registerFastTabSidebarChromeApplier` (registers callback for native opacity updates), `fastTabVisualController` (global controller tracking visual tab state and revision counter), `scheduleFastTabNavigation` (schedules real React Navigation route commit after visual switch), `showFastTabVisual` (immediately shows target tab screen on native layer, returns revision number), `TAB_BAR_NAVIGATION_SETTLE_DELAY_MS` (delay in ms before committing route), `FastTabRouteName` (TypeScript union of valid tab route names).

  - **L211–224:** Defines the `icons` constant object mapping non-chart tab route names to Ionicons outline icon names. Quotes uses `swap-vertical-outline`, Trade uses `trending-up-outline`, History uses `time-outline`, Settings uses `settings-outline`. Cast `as const` for type safety.

  - **L226–232:** Defines `iosActiveIcons` — native iPhone UITabBar filled active glyphs used on iOS only. Quotes uses `swap-vertical`, Trade uses `trending-up`, History uses `time`, Settings uses `settings`. Android keeps outline icons unchanged. Cast `as const` for type narrowing.

  - **L234–250:** Defines `tabLabelKeys` — a `Record<FastTabRouteName, string>` mapping each tab route name to its translation key: quotes→'Quotes', chart→'Chart', trade→'Trade', history→'History', settings→'Settings'. These keys are resolved through the i18n system.

  - **L252–253:** Defines `PUBLIC_CHART_HISTORY_STARTUP_PREFETCH_DELAY_MS = 500` — the idle wait time (500ms) before prefetching public chart history for logged-out users at startup.

  - **L255–256:** Defines `PUBLIC_CHART_HISTORY_STARTUP_PREFETCH_TIMEOUT_MS = 1500` — maximum time (1500ms) the idle scheduler waits before running the startup chart history prefetch. This is a safety cap to prevent prefetch from blocking indefinitely.

  - **L258–259:** Defines `TabPressEvent` type — extracts the event parameter type expected by React Navigation's `onPress` tab button callback using `Parameters<NonNullable<BottomTabBarButtonProps['onPress']>>[0]`.

  - **L261–262:** Defines `TabPressInEvent` type — extracts the event parameter type for `onPressIn` callback similarly.

  - **L264–265:** Defines `TabTouchEvent` as an alias for React Native's `GestureResponderEvent` type, used for `onTouchStart` handling.

  - **L267–286:** Defines `FastTabBarButtonProps` type — extends `BottomTabBarButtonProps` with additional custom properties: `routeKey` (React Navigation route instance key), `routeName` (logical tab name), `label` (localized text), `activeColor` (selected tint), `inactiveColor` (unselected tint), `inlineLabels` (boolean for landscape horizontal layout vs portrait vertical stacking).

  - **L288–307:** Defines `FastTabVisualItemProps` type — props for the dual-layer active/inactive visual item component: `routeName`, `label`, `activeColor`, `inactiveColor`, `inlineLabels`, and `initiallyActive` (whether React Navigation considers this tab selected on the current render).

  - **L309–332:** Defines `renderPlatformTabIcon` helper function. Takes `routeName`, `color`, and optional `activeOnIos` (default false). For iOS, it detects the platform and returns the appropriate icon: the Chart tab always uses `CandlestickChartIcon` (24pt on iOS, 27px on Android). Other tabs use filled glyphs on iOS active state (`iosActiveIcons`) and outline glyphs otherwise (`icons`), with fallback to `'ellipse'`/`'ellipse-outline'`. Returns `Ionicons` components with size 23 on iOS and 25 on Android.

  - **L334–397:** Defines `IosLiquidGlassFastTabLayers` — a memoized component for the 120Hz UI-thread active/inactive layer switcher on the iOS Liquid Glass tab bar. It receives `slotHighlight` (containing `slotIndex` and `highlightedIndexShared`), `inlineLabels`, `inactiveContent`, and `activeContent` as props. Uses `useAnimatedStyle` to create two animated styles: `inactiveLayerAnimatedStyle` (opacity 0 when highlighted, 1 otherwise) and `activeLayerAnimatedStyle` (inverse). Both are driven by `highlightedIndexShared.value === slotIndex`. Renders a root `View` containing two `Animated.View` layers — each with `collapsable={false}` and `pointerEvents="none"`, applying landscape styles conditionally. This enables gliding the Liquid Glass droplet across tabs without lifting the finger to instantly light up the hovered tab with zero React re-renders.

  - **L399–422:** Defines `FastTabVisualItem` — a memoized component that keeps each tab's icon and label inside the same native opacity layer. Comments explain: "A visual-route change can therefore never composite one as active without the other, even when taps arrive faster than React Navigation can commit." Props are destructured from `FastTabVisualItemProps`.

  - **L423–425:** Reads `iosSlotHighlight` from `IosLiquidGlassTabSlotHighlightContext` via `useContext`. This determines whether the component should use the native 120Hz opacity driving (iOS Liquid Glass) or `setNativeProps` arrays.

  - **L427–431:** Creates `activeLayerRef` and `inactiveLayerRef` — refs pointing to the native Views holding the pre-rendered active (highlighted) and inactive (dimmed) icon + label layers. These are used for direct `setNativeProps` manipulation.

  - **L433–434:** Creates `appliedActiveRef` — a ref tracking whether this tab was most recently painted as active or inactive, initialized to `null`. Used to skip redundant native updates when the active state hasn't changed.

  - **L436–440:** Destructures `width: tabWindowWidth` and `fontScale: tabFontScale` from `useWindowDimensions()`. Defines `renderTabIcon` helper that calls `renderPlatformTabIcon` with the platform detection and active color comparison to determine iOS filled vs outline glyphs.

  - **L442–473:** Defines `applyVisualRoute` callback via `useCallback`. This is the critical method invoked by `fastTabVisualController` when the user taps any tab. Logic: (1) check if `visualRouteName === routeName` to determine active state, (2) early return if `appliedActiveRef.current === active && !force` (skip redundant updates), (3) record new state in `appliedActiveRef`, (4) set `activeLayerRef` native props with opacity 1/0 based on active state, (5) set `inactiveLayerRef` native props with inverse opacity. Dependency array: `[inlineLabels, routeName]`.

  - **L475–483:** Uses `useLayoutEffect` to synchronously register `applyVisualRoute` with the global fast-tab visual controller via `registerFastTabSidebarChromeApplier`. Also sets `appliedActiveRef.current = initiallyActive` to synchronize with the React-rendered state. Returns the cleanup function for unmount/re-registration. Dependency array: `[applyVisualRoute, initiallyActive]`.

  - **L485–533:** Defines `renderPresentation` — a helper function that builds the inner icon + label JSX for a given color. Renders: (1) a fixed-size icon slot `View` with platform-specific sizing, (2) for the 'trade' tab, renders `TradeTabFloatingPnl` with `fallbackLabel`, `fallbackColor`, conditional `hiddenLayer` (for iOS without Liquid Glass slot highlight), and `labelStyle` (landscape vs portrait), (3) for all other tabs, renders a standard `Text` label with `maxFontSizeMultiplier`, `numberOfLines={1}`, conditional `adjustsFontSizeToFit` (disabled for short iOS labels, enabled for long labels or large font scales or narrow screens), `minimumFontScale={0.72}`, and platform-specific styles.

  - **L535–581:** Constructs the `presentation` JSX. On iOS with Liquid Glass slot highlight, renders `IosLiquidGlassFastTabLayers` with both inactive and active content. Otherwise, renders a standard `View` container (`collapsable={false}`, `pointerEvents="none"`) with two child `View` layers: Layer 1 (inactive, ref=`inactiveLayerRef`, opacity based on `initiallyActive`) and Layer 2 (active, ref=`activeLayerRef`, inverse opacity). Both layers have `pointerEvents="none"` and apply landscape styles conditionally.

  - **L583–587:** Final return of `FastTabVisualItem`: if `routeName === 'trade'`, wraps the presentation in `TradeTabFloatingPnlProvider` so both layers share a single live P/L calculation; otherwise returns the bare presentation.

  - **L589–626:** Defines `FastTabBarButton` — a memoized component that handles a bottom-menu tap as soon as the finger goes down. Props destructured: `routeName`, `routeKey`, `label`, `activeColor`, `inactiveColor`, `inlineLabels`, `children` (as `_children`, ignored), `onPress`, `onPressIn`, `onPressOut`, and `...props` (accessibility/layout props from React Navigation's BottomTabBar).

  - **L627–634:** Reads the live tab navigation dispatcher from `FastTabPressNavigationContext` via `useContext`. Creates `navigationRef` as a mutable ref to the latest navigation helper so delayed callbacks always read current state. Updates `navigationRef.current` on every render.

  - **L636–637:** Creates `pressGateRef` using `createBottomTabPressGate(interactionLifecycle.getEpoch)` — a per-button gesture gate ensuring one finger tap triggers tab activation only once. Uses the interaction lifecycle's epoch for stale interaction detection.

  - **L639–643:** Creates `disabledRef` as a mutable ref to the button's `disabled` prop for synchronous checks inside touch handlers. Updates `disabledRef.current = props.disabled` on every render to keep it in sync.

  - **L645–650:** Creates `pressCallbacksRef` — a ref storing the latest `onPress`, `onPressIn`, and `onPressOut` callbacks. Updated on every render via `pressCallbacksRef.current = { onPress, onPressIn, onPressOut }`. This pattern keeps `runTabPress` referentially stable while always having access to the latest callback implementations.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This file is purely a UI/navigation layout component. Backend interactions are deferred to the feature modules and controllers it imports.

- **Strengths:**
  - **L9–13:** The dual-phase tab activation (native touch-down visual switch + deferred React Navigation commit) is a sophisticated latency optimization that achieves MetaTrader 5-level responsiveness.
  - **L433–434:** The `appliedActiveRef` pattern with early-return optimization (L451) prevents redundant native style updates on unchanged tabs, which is critical for 60/120Hz performance.
  - **L190–209:** The comprehensive fast-tab visual controller import surface demonstrates a well-architected separation of concerns between visual state and navigation state.
  - **L252–256:** The dedicated timeout constants (`PUBLIC_CHART_HISTORY_STARTUP_PREFETCH_DELAY_MS`, `PUBLIC_CHART_HISTORY_STARTUP_PREFETCH_TIMEOUT_MS`) provide explicit, tunable control over background prefetch behavior.
  - **L334–397:** The `IosLiquidGlassFastTabLayers` component correctly uses `useAnimatedStyle` with shared value dependencies for zero-re-render 120Hz tab highlighting on iOS.
  - **L445–473:** The `applyVisualRoute` callback with `force` parameter allows both automatic deduplication and forced re-application when needed (e.g., after React re-renders).
  - **L476–483:** Using `useLayoutEffect` for synchronous registration ensures the visual controller is registered before the browser paints, preventing flash-of-wrong-state.
  - **L493–508:** The conditional rendering of `TradeTabFloatingPnl` with `hiddenLayer` properly handles the edge case where iOS Liquid Glass is not available but the Trade tab needs P/L display.
  - **L515–519:** The conditional `adjustsFontSizeToFit` logic avoids CoreText binary-search overhead for normal-length iOS tab labels — a thoughtful performance optimization.
  - **L636–637:** The press gate with interaction lifecycle epoch prevents double-fire from both `onTouchStart` and `onPress` racing conditions.

- **Issues, Bugs & Risks:**
  - **L70:** The comment line numbers appear duplicated/incorrect ("70:" appears twice in the source — once for `ThemeModeRenderPriorityContext` import at line 70 and again as part of the comment). This suggests a copy-paste error in the source file's inline documentation.
  - **L438:** `useWindowDimensions()` is called unconditionally inside `FastTabVisualItem`. If this component is rendered many times (5 tabs × 2 layers = 10 instances), each instance subscribes to window dimension changes independently. While `memo` helps, this could be optimized with a shared context.
  - **L445–473:** The `applyVisualRoute` callback dependency array is `[inlineLabels, routeName]`. If `inlineLabels` changes (e.g., device rotation), the callback is recreated, but `appliedActiveRef.current` is NOT reset, which could cause a stale comparison on the next invocation if `force` is not passed.
  - **L536–581:** When `Platform.OS === 'ios' && iosSlotHighlight` is true, the component renders `IosLiquidGlassFastTabLayers` which does NOT set `activeLayerRef` or `inactiveLayerRef`. However, `applyVisualRoute` (L445) still tries to call `setNativeProps` on these null refs. The comment at L443–444 acknowledges this is "a zero-cost no-op" due to optional chaining (`?.`), but it means the non-Liquid-Glass `setNativeProps` path is dead code on Liquid Glass devices — this is correct but fragile if the context value changes dynamically.
  - **L645–649:** The `pressCallbacksRef` is updated on every render inside the component body (not inside an effect). This is intentional for synchronous access, but it means the ref is updated during render, which is technically a side effect in the render phase. This works in practice with React 18's rendering model but could be flagged by strict linting rules.
  - **L637:** `createBottomTabPressGate` is called inside `useRef` initializer, which means it's created once per component mount. If the `interactionLifecycle.getEpoch` function reference changes between renders, the press gate will use a stale epoch getter. This is likely fine if `getEpoch` is a stable reference, but it's an implicit assumption.

- **Recommended Changes & Improvements:**
  - **L438:** Consider hoisting `useWindowDimensions()` to a parent component or shared context to avoid 10+ independent subscriptions when rendering 5 tabs × 2 layers.
  - **L445–473:** After `inlineLabels` changes, explicitly reset `appliedActiveRef.current = null` to force a full re-application on the next visual route change, preventing potential stale state after device rotation.
  - **L637:** Document the assumption that `interactionLifecycle.getEpoch` is referentially stable. If it's not, consider reading it inside the press gate factory call or using a ref for the epoch getter.
  - **L70:** Fix the duplicate line number comment to avoid confusion during maintenance.
  - **L536–581:** Add an explicit comment or assertion that `activeLayerRef`/`inactiveLayerRef` are intentionally null when `IosLiquidGlassFastTabLayers` is used, to make the dual-path rendering contract clearer to future maintainers.
  - **General:** Consider extracting the extensive import block (L31–209) into clearly grouped sections with separators, as the file is 1582 lines total and this slice covers only 650 lines of imports and component definitions. The remaining 932 lines presumably contain the main layout component and effects.


---
<!-- chunk:m03-c005 in=10890 out=2132 verified=true -->

## `app/(tabs)/_layout.tsx` (Lines 651–1300 of 1582)

- **Purpose:** This file segment is the implementation of a custom bottom tab bar (`FastTabBar`) and navigation layout for RTX5, a mobile trading application. It includes the custom tab button (`TabButton`) with a press-gating state machine, the `GlobalActionSheetHost` for managing global and scoped action sheets, headless prefetch components for chart history (`AnonymousChartHistoryStartupPrefetch` and `ChartStartupModuleAndHistoryWarmup`), a `SidebarTabNavigationRegistrar`, and the main `TabsLayout` and `ThemedTabsChrome` components that configure the bottom tab navigator, responsive layout, and iOS Liquid Glass native tabs integration.

- **Why We Use It:** The custom tab bar replaces React Navigation's default `MaterialBottomTabBar` to achieve instant-feeling tab transitions ("fast tab" pattern: visual state updates immediately, actual navigation commits on the next frame). The press-gating state machine prevents double-fires on native touch events. Action sheet preloading and scoped sheets enable instant modal presentation. Headless prefetch components warm chart data before the user explicitly navigates, reducing perceived latency. The `SidebarTabNavigationRegistrar` bridges the sidebar drawer navigation to the bottom tab navigator. The `ThemedTabsChrome` isolates theme-dependent re-renders from the tab screen content.

- **Line-by-Line & Comment Walkthrough:**
  - **L651–652:** `runTabPress` is a memoized callback implementing the instant two-step tab switch. It accepts a `TabPressEvent`.
  - **L654:** Early return guard: if the button is disabled (`disabledRef.current`) or the app is not in the foreground (`!interactionLifecycle.isForeground()`), the press is silently ignored.
  - **L657:** Step 1 of the two-step pattern: `showFastTabVisual(routeName)` immediately applies visual activation to the target tab and returns a `visualRevision` token for tracking.
  - **L660:** Closes any open global ActionSheet immediately when switching tabs to prevent stale overlay state.
  - **L663:** Calls `persist()` on the synthetic event to ensure it remains valid inside the deferred callback (React synthetic event pooling workaround).
  - **L666–677:** Step 2: `commitNavigation` is defined as a closure. It reads `pressCallbacksRef.current` at execution time (not capture time) to get the latest navigation callbacks. If `navigationRef.current` exists, it attempts `commitFastTabPress`; otherwise falls back to the default React Navigation `onPress`.
  - **L680–696:** After navigating to the `chart` tab, an idle prefetch is scheduled for chart candle history. It checks `visualRevision` consistency before executing to avoid starting work for a superseded tap. Reads `chartSymbol` and `chartTimeframe` from user preferences and calls `prefetchChartSelectionHistory` with a 500ms timeout.
  - **L700–706:** If `visualRevision` is non-null, uses `scheduleFastTabNavigation` to defer the commit until the visual frame settles. Otherwise, commits immediately.
  - **L707:** Dependency array: `[routeKey, routeName]`.
  - **L710–718:** `handleTouchStart`: Resets the press gate at the start of a new gesture (`pressGateRef.current.beginGesture()`). On non-web platforms, claims the press via `claimPressIn()` and runs `runTabPress` before `onPressIn`/`onPress` can fire.
  - **L722:** `handlePressIn`: Forwards `onPressIn` to the upstream React Navigation callback via `pressCallbacksRef.current.onPressIn?.(event)`.
  - **L733–735:** `handlePress`: Uses `pressGateRef.current.claimPress(event)` to prevent duplicate activation; only runs `runTabPress` if the gate hasn't been claimed by `handleTouchStart`.
  - **L738–741:** `handlePressOut`: Forwards `onPressOut` to the upstream React Navigation callback.
  - **L744–777:** Render returns a `PlatformPressable` with `android_ripple` set to `undefined` values to suppress Android ripple effects. Uses `FastTabVisualItem` for the icon/label rendering. `unstable_pressDelay={0}` eliminates click delay.
  - **L780–864:** `GlobalActionSheetHost`: A memoized component managing global and route-scoped action sheets. Reads multiple `useUIState` slices for action sheet configurations, preloaded configs, and scoped action sheets. Resolves `activeConfig` with priority chain: `actionSheet || scopedActionSheet || scopedPreloadConfig || preloadConfig`. Renders the `ActionSheet` component with all forwarded props.
  - **L874–937:** `AnonymousChartHistoryStartupPrefetch`: A headless controller component for logged-out users. Subscribes to `subscribeStartupBackgroundWork` via `useSyncExternalStore`. Checks `hasHydrated`, `isLoggedIn`, and normalized symbol/timeframe. Uses a `dispatchedKeyRef` to prevent duplicate prefetches. Schedules idle work with configurable delay and timeout.
  - **L945–1008:** `ChartStartupModuleAndHistoryWarmup`: Warms the Chart JS/HTML module and authenticated broker chart history. Subscribes to `subscribeStartupBackgroundWork` and `subscribeActiveBrokerSession`. Uses refs to track warmed module state and dispatched auth prefetch keys. Schedules idle work with 300ms delay and 1100ms timeout.
  - **L1011–1028:** `SidebarTabNavigationRegistrar`: Registers a handler for sidebar drawer tab navigation via `registerSidebarTabNavigationHandler`. Converts path strings (e.g., `/quotes`) to route names via `path.slice(1)`.
  - **L1037–1116:** `TabsLayout`: The main exported component. Reads `pathname` from `usePathname()`. On pathname change, performs comprehensive cleanup of retained overlays: sidebar destinations, chart config/settings, symbol picker, about details, history filters, trade position actions, quotes symbol action sheet, and action sheets (global and scoped). Has special handling for `isRestoringAccountsFromBrokerFlow` to avoid incorrectly hiding sidebar destinations during broker flow restoration.
  - **L1122–1300:** `ThemedTabsChrome`: Memoized component isolating theme-dependent tab chrome. Reads UI state for chart fullscreen, bar replay, search, inline input, keyboard lift, and trade position action. Computes `shouldHideMenu` based on multiple conditions. Uses `resolveBottomTabBarLayout` for responsive layout. Builds `tabBarStyle` with theme-aware colors and safe-area insets. Supports iOS Liquid Glass native tabs via `loadIosNativeLiquidGlassTabsRuntime`.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This file handles UI rendering and navigation, not direct backend communication. The `prefetchChartSelectionHistory` function referenced here is defined elsewhere and likely triggers backend API calls.

- **Strengths:**
  - **L652–707:** Sophisticated two-step tab press pattern with visual revision tracking prevents race conditions between visual feedback and actual navigation.
  - **L710–741:** Press gating state machine with `claimPress`/`claimPressIn` prevents double-fires from overlapping touch and press events.
  - **L755–764:** Explicit suppression of Android ripple effects ensures consistent cross-platform visual behavior.
  - **L874–937:** Headless prefetch component pattern enables background data warming without rendering UI.
  - **L1048–1109:** Comprehensive overlay cleanup on route changes prevents stale UI state across tab navigation.
  - **L1185–1189:** Well-structured `shouldHideMenu` logic handles multiple edge cases (fullscreen, bar replay, inline input, search).

- **Issues, Bugs & Risks:**
  - **L654:** The `!interactionLifecycle.isForeground()` check may silently drop legitimate taps if the lifecycle detection is unreliable on certain platforms.
  - **L685:** The visual revision check `fastTabVisualController.getSnapshot().revision !== visualRevision` could have timing issues if the controller's snapshot is updated asynchronously.
  - **L1023:** `path.slice(1)` assumes the path always starts with `/`. If a malformed path like `quotes` (without leading `/`) is passed, this would produce an empty string.
  - **L1271–1273:** The `loadIosNativeLiquidGlassTabsRuntime` call is wrapped in `useMemo` with empty deps, but if the runtime is dynamically loaded and the module becomes available after initial mount, this memoization may cache a stale `null` result.

- **Recommended Changes & Improvements:**
  - **L654:** Add logging when `interactionLifecycle.isForeground()` returns false to aid debugging of dropped taps.
  - **L1023:** Add validation: `const routeName = path.startsWith('/') ? path.slice(1) : path;` to handle edge cases.
  - **L1271–1273:** Consider using a state variable instead of `useMemo` for `iosNativeTabsRuntime` if the runtime can change after initial mount, or document that this is intentionally a one-time load.
  - **General:** Consider extracting the extensive overlay cleanup logic (L1048–1105) into a dedicated utility function for better testability and separation of concerns.


---
<!-- chunk:m03-c006 in=8847 out=5968 verified=true -->

## `app/(tabs)/_layout.tsx` (Lines 1301–1582 of 1582)
- **Purpose:** This file segment completes the Expo Router tab layout configuration for the RTX5 mobile trading terminal. It renders the 5-tab navigator (Quotes, Chart, Trade, History, Settings) with platform-specific styling, deferred overlay/portal host mounting for performance optimization, custom tab bar button rendering, and responsive style arrays for portrait/landscape orientations.
- **Why We Use It:** This is the core navigation shell of the app. The layout uses `memo` barriers, `detachInactiveScreens={false}` for instant tab switching, deferred portal hosts to remove cold-start overhead, and pre-allocated style arrays to minimize garbage collection pressure during rapid tab interactions—critical for a real-time trading application where UI responsiveness directly impacts trading decisions.
- **Line-by-Line & Comment Walkthrough:**
  - **L1301–1314:** Conditional rendering of `IosNativeLiquidGlassTabs` for iOS native tab rendering. Uses `NativeTabs` from `iosNativeTabsRuntime`, passes theme-aware `containerBg` (dark/light), `activeColor`, `profitColor` from trading theme, `hidden` boolean for menu concealment during trade actions, and `labels` for native tab bar text.
  - **L1316–1330:** Fallback `Tabs` navigator from React Navigation. `renderTabsLayout` wraps the navigator body to enable `SidebarTabNavigationRegistrar` for left drawer tab switching. `backBehavior='firstRoute'` ensures hardware back button returns to quotes tab. `detachInactiveScreens={false}` keeps all 5 tab screens mounted in memory for instant switching. Explicit `safeAreaInsets` handles device notch/home indicator.
  - **L1333–1367:** `screenOptions` function configuring per-tab behavior. `headerShown: false` because each screen renders custom headers. Complex `tabBarStyle` conditional: hidden when `shouldHideMenu`, opacity 0 with translateY when `shouldConcealMenuForTradeAction`, absolute positioning when `shouldLiftChartTabBar` (chart tab with keyboard). `tabBarActiveTintColor` and `tabBarInactiveTintColor` use theme colors. `tabBarIcon: () => null` and `tabBarLabel: () => null` disable React Navigation's built-in rendering because `FastTabBarButton` handles custom rendering. `tabBarHideOnKeyboard: !isChartTab` lets chart manage its own keyboard lift.
  - **L1369–1384:** Custom `tabBarButton` renderer using `FastTabBarButton` component for "zero-latency" tab interactions. Passes `routeName`, `routeKey`, localized `label` via i18n `t()`, active/inactive colors, and `inlineLabels` for landscape mode. `lazy: false` mounts all tab screens eagerly so first tap never lags.
  - **L1386–1407:** Five `Tabs.Screen` declarations: `quotes` (watchlist), `chart` (candlestick with explicit `lazy: false` and `sceneStyle`), `trade` (positions/orders), `history` (closed deals), `settings` (account/preferences). Each uses localized `title` via `t()`.
  - **L1411–1449:** `TabsLayoutInner` memoized component. Takes `isChartTab` boolean prop. Uses `ChartTradeSheetPortalProvider` for root-level dialog rendering. Contains `AnonymousChartHistoryStartupPrefetch` and `ChartStartupModuleAndHistoryWarmup` headless helpers for background data prefetching. Platform-conditional `BlurTargetView` wrapper on Android for quotes symbol action sheet. `ThemeModeRenderPriorityContext.Provider value="immediate"` ensures tab bar theme updates immediately on toggle.
  - **L1451–1494:** `DeferredTabRetainedHosts` component. Uses `useState(false)` + `useEffect` with `scheduleAfterVisualFrame` to defer mounting until after Frame 0 paints. This removes 6 heavy modal/sheet subtrees from cold-start critical path. Contains `ChartTradeSheetPortalHost`, `ChartTradeFeedbackPortalHost`, `OrderTicketLaunchHost`, `GlobalActionSheetHost`, `QuotesSymbolActionSheetHost`, and `ChartSymbolPickerSheetHost`—all pre-mounted but deferred. Uses `value="retained"` theme priority so background hosts don't block foreground theme switches.
  - **L1496–1523:** StyleSheet definitions. `root`: `{ flex: 1, minHeight: 0, minWidth: 0 }` allows children to shrink. `tabVisualItemRoot`: `minHeight: 44` ensures 44pt accessible touch target. `tabVisualItemLayer`: absolute fill with platform-specific justifyContent (center for iOS, flex-start for Android). `tabVisualItemLayerLandscape`: row direction for wide landscape layouts with gap: 4.
  - **L1525–1567:** Icon and label styles. `tabIconSlot`: 28×31pt box. `tabIconSlotIos`: 25×28pt for Apple HIG compliance. `tabLabel`: uses `FONT_SIZE.sm`, `LINE_HEIGHT.sm`, `FONT_WEIGHT.medium`. `tabLabelIos`: 10pt micro font with `LETTER_SPACING.subtle`. `tabLabelLandscape`: flex layout for inline landscape mode.
  - **L1570–1582:** Pre-allocated style arrays outside render path. `TAB_LABEL_STYLE_PORTRAIT`: platform-conditional array combining `tabLabel` + `tabLabelIos` (iOS only). `TAB_LABEL_STYLE_LANDSCAPE`: includes `tabLabelLandscape` modifier for landscape layout. Pre-allocation avoids creating new arrays on every render.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice (UI layout file only).
- **Strengths:**
  - L1327: `detachInactiveScreens={false}` is critical for trading UX—zero-latency tab switching when monitoring multiple instruments.
  - L1383: `lazy: false` ensures first tap on any tab is instant, eliminating cold-start lag on tab interaction.
  - L1457–1468: `DeferredTabRetainedHosts` pattern removes 6 overlay portals from Frame 0, significantly reducing cold-start time while keeping sheets pre-mounted for instant reveal.
  - L1570–1582: Pre-allocated style arrays outside component prevent array allocation on every render cycle.
- **Issues, Bugs & Risks:**
  - L1308: `shouldHideMenu || shouldConcealMenuForTradeAction` hides native iOS tabs but fallback Tabs navigator (L1338) uses `display: 'none'`—inconsistent hiding behavior could cause visual artifacts during platform transitions.
  - L1373: `route.name as FastTabRouteName` type assertion assumes all route names are valid tab names—if router config changes, this could cause runtime errors.
  - L1432–1442: Platform-conditional `BlurTargetView` wrapping could cause React reconciliation issues if platform detection is unreliable (e.g., iPad multitasking, platform detection bugs).
- **Recommended Changes & Improvements:**
  - Add runtime validation for `route.name` before type casting to `FastTabRouteName` to catch configuration errors early.
  - Document the relationship between `IosNativeLiquidGlassTabs` and fallback `Tabs` rendering to clarify when each path executes.
  - Consider extracting theme constants (`T.bg`, `T.trading.profit`) to avoid theme object property access in render path.

## `app/(tabs)/chart.tsx` (Lines 1–25 of 25)
- **Purpose:** Thin Expo Router entry point for the `/chart` tab route. Acts as a bridge between Expo Router's file-based routing and the actual `ChartScreen` implementation in `src/features/chart/`.
- **Why We Use It:** Separates routing concerns from feature implementation. The `memo` wrapper creates a render barrier preventing parent navigator updates from cascading into the chart screen unnecessarily. This pattern is used consistently across all 5 tabs for performance isolation.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–13:** File header comment explaining the file's purpose, the architecture decision (thin connectors in `app/` vs business logic in `src/features/`), and the relationship between route files and feature components.
  - **L15:** Import `memo` from React for render optimization.
  - **L16:** Import `ChartScreen` from feature module—note the relative path `../../src/features/chart/ChartScreen` follows Expo's standard project structure.
  - **L18:** `MemoChartScreen = memo(ChartScreen)` creates memoized wrapper. No props passed, so re-renders only occur when internal state or store subscriptions change.
  - **L21–24:** `ChartRoute` default export function. Renders `MemoChartScreen` directly. Simple wrapper pattern—no additional props, transforms, or logic.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:**
  - L18: `memo(ChartScreen)` is essential for the chart tab which has complex internal state (candle data, drawing tools, indicators) that shouldn't re-render on parent tab bar updates.
  - L1–13: Comprehensive header comment documenting architecture decisions helps new developers understand the codebase structure.
- **Issues, Bugs & Risks:**
  - None observed in this slice.
- **Recommended Changes & Improvements:**
  - None—this is an appropriately minimal route file following the established pattern.

## `app/(tabs)/history.tsx` (Lines 1–32 of 32)
- **Purpose:** Expo Router entry point for the `/history` tab route where users view closed deals, orders, and account history summary.
- **Why We Use It:** Same architectural pattern as other tab routes—thin bridge file separating routing from feature implementation. The `memo` barrier prevents navigator re-renders from cascading into the history screen.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–14:** Header comment explaining this is the History tab entry point, the URL path `/history`, and why `memo` is used (render barrier for navigator updates).
  - **L17:** Import `memo` from React.
  - **L20:** Import `HistoryScreen` from `../../src/features/history` (note: index barrel export, not direct file).
  - **L22–25:** Comment explaining memo barrier rationale: "navigator re-renders must not cascade into the screen body—HistoryScreen takes no props, so it only re-renders when its own internal state or store subscriptions change." Then `MemoHistoryScreen = memo(HistoryScreen)`.
  - **L27–31:** `HistoryRoute` default export. Simple wrapper rendering `MemoHistoryScreen`.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:**
  - L20: Uses barrel import `../../src/features/history` allowing future refactoring of internal file structure without breaking route.
  - L22–25: Explicit comment documenting memo rationale helps maintainers understand performance optimization intent.
- **Issues, Bugs & Risks:**
  - None observed in this slice.
- **Recommended Changes & Improvements:**
  - None—follows established pattern correctly.

## `app/(tabs)/quotes.tsx` (Lines 1–24 of 24)
- **Purpose:** Expo Router entry point for the `/quotes` tab route—this is the first/primary tab shown when the app launches. Displays live market watchlist, bid/ask prices, spreads, and symbol actions.
- **Why We Use It:** Thin bridge file pattern. The `memo` wrapper prevents unnecessary re-renders from parent navigator. Quotes is the default landing screen, making performance optimization critical.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–12:** Header comment explaining file purpose, URL path `/quotes`, and architecture decision (thin route files vs feature implementation in `src/features/quotes/QuotesScreen`).
  - **L14:** Import `memo` from React.
  - **L15:** Import `QuotesScreen` from `../../src/features/quotes/QuotesScreen` (direct file import, not barrel).
  - **L17:** `MemoQuotesScreen = memo(QuotesScreen)` creates memoized wrapper.
  - **L20–23:** `QuotesRoute` default export rendering `MemoQuotesScreen`.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:**
  - L15: Direct import (not barrel) may be intentional for faster cold-start if Quotes is the initial route and barrel exports would add overhead.
  - L6: Comment explicitly notes this is the "first tab shown when the app opens"—useful context for understanding app launch flow.
- **Issues, Bugs & Risks:**
  - L15: Inconsistent with `history.tsx` which uses barrel import—if standardizing, should document why some use direct imports and others use barrels.
- **Recommended Changes & Improvements:**
  - Document import strategy (direct vs barrel) for consistency, or standardize across all tab routes.

## `app/(tabs)/settings.tsx` (Lines 1–31 of 31)
- **Purpose:** Expo Router entry point for the `/settings` tab route where users manage trading accounts, mailbox, economic news, interface preferences, OTP, journal logs, and app information.
- **Why We Use It:** Thin bridge file following established pattern. `memo` barrier prevents tab-navigator re-renders from cascading into settings screen.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–13:** Header comment explaining file purpose, URL path `/settings`, feature scope (accounts, mailbox, news, preferences, OTP, journal, app info), and why `memo` is used.
  - **L16:** Import `memo` from React.
  - **L19:** Import `SettingsScreen` from `../../src/features/settings/SettingsScreen`.
  - **L21–24:** Comment documenting memo barrier rationale, then `MemoSettingsScreen = memo(SettingsScreen)`.
  - **L27–30:** `SettingsRoute` default export rendering `MemoSettingsScreen`.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:**
  - L7: Comprehensive comment listing all settings features (mailbox, economic news, OTP, journal logs) provides good context for feature discovery.
  - Follows established memo pattern consistently.
- **Issues, Bugs & Risks:**
  - None observed in this slice.
- **Recommended Changes & Improvements:**
  - None—follows established pattern correctly.

## `app/(tabs)/trade.tsx` (Lines 1–31 of 31)
- **Purpose:** Expo Router entry point for the `/trade` tab route where users monitor live account balance, equity, margin, open positions, and pending orders.
- **Why We Use It:** Thin bridge file following established pattern. Critical for trading operations—live position monitoring requires stable rendering without parent navigator re-renders interfering.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–13:** Header comment explaining file purpose, URL path `/trade`, features (account balance, equity, margin, positions, orders), and why `memo` is used.
  - **L16:** Import `memo` from React.
  - **L19:** Import `TradeScreen` from `../../src/features/trade/TradeScreen`.
  - **L21–24:** Comment: "TradeScreen takes no props, so it only re-renders when its own internal state or live trading subscriptions change." Then `MemoTradeScreen = memo(TradeScreen)`.
  - **L27–30:** `TradeRoute` default export rendering `MemoTradeScreen`.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:**
  - L21–24: Explicit mention of "live trading subscriptions" acknowledges this screen has WebSocket/data stream dependencies, making memoization more critical.
  - Clear documentation of real-time nature ("live account metrics").
- **Issues, Bugs & Risks:**
  - None observed in this slice.
- **Recommended Changes & Improvements:**
  - None—follows established pattern correctly with good documentation.

## `app/+native-intent.ts` (Lines 1–42 of 42)
- **Purpose:** Native deep link redirect handler that maps cold-boot native root URLs (`'/'`, `'/index'`, custom scheme URLs like `rtx5:///`) directly to `/quotes` before Expo Router constructs initial navigation state. Eliminates the traditional redirect chain overhead.
- **Why We Use It:** Critical performance optimization for cold starts. Without this, the app would mount `app/index.tsx` → `<Redirect href="/quotes" />` → wait for effect → tear down index → mount `(tabs)/quotes`. This file makes the Stack land directly on `/quotes` on Render 1, eliminating one navigation hop and enabling faster splash screen dismissal.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–16:** Comprehensive header comment explaining the performance benefit: eliminates mounting `index.tsx` → Redirect → effect → teardown → mount tabs sequence. Notes non-root deep links (e.g., `rtx5:///chart`) pass through untouched.
  - **L18:** Export `redirectSystemPath` function—Expo Router's native intent handling API.
  - **L19–24:** Type signature: takes `path: string` and `initial: boolean` (whether this is the initial navigation), returns transformed path string.
  - **L25–27:** Early return for non-initial navigation: `if (!initial) return path`—only transform cold-boot root paths, pass through runtime navigations.
  - **L29:** Defensive string trim: `typeof path === 'string' ? path.trim() : ''`—handles edge cases where path might not be a string.
  - **L30–38:** Conditional redirect logic. Redirects to `/quotes` if path is empty, equals `/`, equals `/index`, matches custom scheme root pattern (`/^[a-z][a-z0-9+.-]*:\/\/\/?$/i`), or matches Expo scheme root pattern (`/^exps?:\/\/[^/?#]+(?:\/(?:--\/?)?)?$/i`).
  - **L40:** Default return `path`—passes through all non-root deep links unchanged.
- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - Custom URL scheme: `rtx5://` (custom protocol handler)
  - Expo dev schemes: `exp://` and `exps://`
  - Root path patterns: `/`, `/index`, `rtx5:///`, `exps://host/`
  - Redirect target: `/quotes`
- **Strengths:**
  - L34: Regex `/^[a-z][a-z0-9+.-]*:\/\/\/?$/i` correctly matches any custom URL scheme root (not just `rtx5`), making it future-proof for other schemes.
  - L35: Regex `/^exps?:\/\/[^/?#]+(?:\/(?:--\/?)?)?$/i` handles both `exp://` and `exps://` with optional trailing slash variations.
  - L25–27: Early return for non-initial navigation prevents redirecting in-app navigations.
- **Issues, Bugs & Risks:**
  - L29: `typeof path === 'string'` check is defensive but unnecessary if Expo Router guarantees string type—could be simplified to just `path.trim()` if contract is guaranteed.
  - L34–35: Complex regex patterns could be fragile if URL formats change—consider unit tests for edge cases like `rtx5:///?` or `exp://host//`.
- **Recommended Changes & Improvements:**
  - Add unit tests covering: empty string, `/`, `/index`, `rtx5:///`, `rtx5://host/path`, `exp://localhost:19006/`, `exps://localhost:19006//`, deep links like `/chart` or `/trade/order-ticket`.
  - Document expected URL formats in comment for maintainability.
  - Consider extracting regex patterns to named constants for readability.

## `app/chart/alerts.tsx` (Lines 1–22 of 22)
- **Purpose:** Expo Router entry point for `/chart/alerts` route—Price Alerts feature where users set server-saved alerts triggered when symbols move above/below target levels, and view/delete active and triggered alerts.
- **Why We Use It:** Thin re-export pattern delegating to `PriceAlertsScreen` in feature folder. Separates routing from feature logic. The comment notes this screen can also run inside hosted chart overlays, making the feature component reusable.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–15:** Header comment explaining file purpose (price alerts creation/management), URL path `/chart/alerts`, and architecture rationale (minimal route file, feature logic in `src/features/chart/`, reusability in chart overlays).
  - **L18:** Import `PriceAlertsScreen` from `../../src/features/chart/PriceAlertsScreen`.
  - **L21:** `export default PriceAlertsScreen`—direct re-export without wrapper component or memo.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice (route file only).
- **Strengths:**
  - L14: Comment explicitly mentions reusability ("lets the same screen also run inside hosted chart overlays")—good documentation of component versatility.
  - L21: Direct re-export (no memo wrapper) is appropriate since this is a pushed screen, not a persistent tab.
- **Issues, Bugs & Risks:**
  - None observed in this slice.
- **Recommended Changes & Improvements:**
  - None—appropriate thin re-export pattern for pushed route.

## `app/chart/analytics.tsx` (Lines 1–21 of 21)
- **Purpose:** Expo Router entry point for `/chart/analytics` route—Chart Analytics feature showing symbol performance snapshots, daily price ranges, high-margin requirement windows, trading signals, economic events, and market news.
- **Why We Use It:** Thin re-export pattern. Accessed from chart's "More" menu. Comment notes this keeps live quote/candle subscriptions and calculations organized in the feature component.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–14:** Header comment explaining file purpose (performance snapshot, ranges, margin windows, signals, events, news), URL path `/chart/analytics`, and architecture rationale (thin re-export for route registration, feature logic in feature folder).
  - **L17:** Import `ChartAnalyticsScreen` from `../../src/features/chart/ChartAnalyticsScreen`.
  - **L20:** `export default ChartAnalyticsScreen`—direct re-export.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:**
  - L6–8: Detailed comment listing all analytics features (performance, ranges, margin windows, signals, events, news) provides excellent feature documentation.
  - Consistent thin re-export pattern.
- **Issues, Bugs & Risks:**
  - None observed in this slice.
- **Recommended Changes & Improvements:**
  - None—follows established pattern correctly.

## `app/chart/calculator.tsx` (Lines 1–21 of 21)
- **Purpose:** Expo Router entry point for `/chart/calculator` route—Trading Calculator feature for simulating Buy/Sell trades with lot size, entry/close prices, and previewing margin, free margin, spread, swap, pip value, and projected P&L.
- **Why We Use It:** Thin re-export pattern. Comment notes all live market data hooks, server calculations, and UI rendering live inside the feature component.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–14:** Header comment explaining file purpose (trade simulation, lot/entry/close price inputs, margin/spread/swap/P&L calculations), URL path `/chart/calculator`, and architecture rationale (lightweight entry point, feature logic separated).
  - **L17:** Import `ChartTradingCalculatorScreen` from `../../src/features/chart/ChartTradingCalculatorScreen`.
  - **L20:** `export default ChartTradingCalculatorScreen`—direct re-export.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:**
  - L6–8: Comprehensive feature description (lot size, entry price, close price, margin, spread, swap, pip value, projected P&L) provides excellent business context.
  - Consistent pattern with other chart sub-routes.
- **Issues, Bugs & Risks:**
  - None observed in this slice.
- **Recommended Changes & Improvements:**
  - None—follows established pattern correctly.

## `app/chart/colors.tsx` (Lines 1–22 of 22)
- **Purpose:** Expo Router entry point for `/chart/colors` route—Chart Colors customization feature where users customize individual colors for candles (uptrend/downtrend), hollow candles, bars, and price lines, saving choices to a "Custom" chart color scheme in user preferences.
- **Why We Use It:** Thin re-export pattern. Comment notes header is configured in `app/_layout.tsx` while color palette picker and preference-saving logic live in the feature component.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–15:** Header comment explaining file purpose (candle color customization, hollow candles, bars, price lines, preference saving), URL path `/chart/colors`, and architecture rationale (simple re-export, header in layout, logic in feature).
  - **L18:** Import `ChartColorsScreen` from `../../src/features/chart/ChartColorsScreen`.
  - **L21:** `export default ChartColorsScreen`—direct re-export.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:**
  - L7–8: Clear description of customization scope (uptrend, downtrend, hollow candles, bars, price lines) and persistence ("saving those choices into a 'Custom' chart color scheme in user preferences").
  - L12: Cross-reference to layout file ("with its header configured in 'app/_layout.tsx'") helps developers understand component hierarchy.
- **Issues, Bugs & Risks:**
  - None observed in this slice.
- **Recommended Changes & Improvements:**
  - None—follows established pattern correctly with good cross-referencing documentation.


---
<!-- chunk:m03-c007 in=5925 out=11343 verified=true -->

## `app/chart/dom.tsx` (Lines 1–10 of 10)
- **Purpose:** Defines the Expo Router screen for the "/chart/dom" route (Level 2 Depth of Market). Acts as a minimal route entry point, mapping the URL path to the corresponding feature screen component.
- **Why We Use It:** Expo Router requires a default export per route file. By re-exporting `DepthOfMarketScreen` directly as the default export, this file avoids any unnecessary wrapper component, keeping the route layer as thin as possible.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–5:** Header block comment. Identifies the file as `app/chart/dom.tsx`, describes its purpose as the Expo Router screen for `/chart/dom`, and clarifies that this corresponds to the "Level 2 Depth of Market" feature.
  - **L6:** Blank line separating the header comment from the import block.
  - **L7:** Imports `DepthOfMarketScreen` from `../../src/features/chart/DepthOfMarketScreen`. This is the actual UI component that renders the DOM depth ladder. The relative path goes up two directories from `app/chart/` into the `src/features/chart/` feature module.
  - **L8:** Blank line for visual separation.
  - **L9:** `export default DepthOfMarketScreen;` — Directly re-exports the feature component as the route's default export. No wrapper function is used here; the component is aliased directly. This is the leanest possible route definition.
  - **L10:** Trailing blank line at end of file.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:**
  - L9: Direct re-export (`export default DepthOfMarketScreen`) is the most minimal route pattern—zero overhead, no extra React component instance on the tree.
  - L7: Correct relative path from `app/chart/` to `src/features/chart/`.
- **Issues, Bugs & Risks:**
  - L9: Unlike some other route files in this codebase (e.g., `indicator-config.tsx`), this file uses a direct re-export rather than a named wrapper function (`export default Component`). This is a stylistic inconsistency. A direct re-export means the component receives any Expo Router-injected props (like `navigation`, `params`) directly, which may be intentional but could cause confusion when different route files use different patterns.
  - No inline comments on L9 explaining why a direct re-export (without a wrapper function) was chosen here.
- **Recommended Changes & Improvements:**
  - Add a brief inline comment on L9 explaining that the direct re-export is intentional (e.g., "No wrapper needed since DepthOfMarketScreen requires no route-level prop transformation.").
  - Consider standardizing all route files to use either direct re-exports or named wrapper functions, not both, for consistency.

## `app/chart/indicator-config.tsx` (Lines 1–25 of 25)
- **Purpose:** Defines the Expo Router screen for "/chart/indicator-config" (Indicator Settings). This screen is opened when the user taps an indicator in the Indicators list or edits an active chart indicator, allowing parameter, line style, horizontal level, and timeframe visibility configuration.
- **Why We Use It:** The wrapper function pattern here (L21–L23) provides a named route component (`IndicatorConfigRoute`) that gives Expo Router a clean default component without forwarding router props, while delegating all registry lookups and edit-store logic to the feature module.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–15:** Extensive header comment block. Lines 4–8 describe what the file does: defines the "/chart/indicator-config" screen for indicator settings, opened by tapping indicators. Lines 10–14 explain the structural rationale: wrapping `IndicatorConfigScreen` in a small route function gives Expo Router a clean default component while keeping complex logic inside the feature module.
  - **L16:** Blank line after header.
  - **L17:** Inline comment: "Import the IndicatorConfigScreen component that renders the MT5-style indicator settings UI." Explains the import's purpose.
  - **L18:** `import { IndicatorConfigScreen } from '../../src/features/chart/IndicatorConfigScreen';` — Imports the feature component. Uses a named import (not default), indicating the feature module uses named exports. The relative path `../../src/features/chart/` is correct.
  - **L19:** Blank line.
  - **L20:** Inline comment describing the default export's role in Expo Router navigation.
  - **L21:** `export default function IndicatorConfigRoute() {` — Named function wrapper. Using a named function (rather than direct re-export) is a deliberate choice here; the function name `IndicatorConfigRoute` is descriptive and follows Expo Router conventions for route components.
  - **L22:** Inline comment: "Render the IndicatorConfigScreen component on screen." Redundant but consistent with the documentation style.
  - **L23:** `return <IndicatorConfigScreen />;` — Renders the feature component with no props passed through. This means any route parameters (e.g., which indicator to configure) must be handled internally by `IndicatorConfigScreen` (likely via its own hooks/context).
  - **L24:** Blank line.
  - **L25:** End of file.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:**
  - L21: Named wrapper function provides a descriptive component name for React DevTools.
  - L18: Named import from the feature module follows a clean separation-of-concerns pattern.
  - L1–15: Comprehensive header comment explains both what and why.
- **Issues, Bugs & Risks:**
  - L23: No route parameters are passed to `IndicatorConfigScreen`. If `IndicatorConfigScreen` needs to know which indicator to configure (e.g., via URL params like `?id=rsi`), this information is not forwarded here. This could be a contract mismatch if the feature screen expects router params.
  - **Inconsistency:** Other files in this audit (e.g., `dom.tsx`, `menu-order.tsx`) use direct re-exports while this one uses a wrapper function. Both patterns are valid but using both creates inconsistency.
- **Recommended Changes & Improvements:**
  - Verify that `IndicatorConfigScreen` handles its own parameter retrieval (e.g., via `useLocalSearchParams()`) rather than expecting props from this route.
  - Standardize route export patterns across all route files to reduce cognitive overhead.

## `app/chart/indicator-level.tsx` (Lines 1–24 of 24)
- **Purpose:** Defines the Expo Router screen for "/chart/indicator-level" (Indicator Level Editor). Opens when the user taps a horizontal level row (e.g., 30 or 70 on RSI) inside Indicator Settings to edit its value, description, color, line style, stroke width, or delete the level.
- **Why We Use It:** The thin route wrapper separates file-based routing in `app/` from the level editor UI and shared indicator edit store in `src/features/chart/IndicatorLevelScreen`.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–14:** Header comment block. Lines 4–8 describe the file's purpose as the "/chart/indicator-level" route for editing indicator horizontal levels. Lines 10–13 explain the structural rationale: a thin wrapper keeps routing separate from feature logic.
  - **L15:** Blank line.
  - **L16:** Inline comment: "Import the IndicatorLevelScreen component that edits a single horizontal level of an indicator."
  - **L17:** `import { IndicatorLevelScreen } from '../../src/features/chart/IndicatorLevelScreen';` — Named import from the feature module. The component name `IndicatorLevelScreen` aligns with the route path `/chart/indicator-level`.
  - **L18:** Blank line.
  - **L19:** Inline comment describing the default route's role.
  - **L20:** `export default function IndicatorLevelRoute() {` — Named wrapper function. Follows the same pattern as `indicator-config.tsx`.
  - **L21:** Inline comment: "Render the IndicatorLevelScreen component on screen."
  - **L22:** `return <IndicatorLevelScreen />;` — Renders the feature component with no props. Route parameters (which level to edit, which indicator) must be handled internally.
  - **L23:** Blank line.
  - **L24:** End of file.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:**
  - L20: Descriptive function name `IndicatorLevelRoute` is clear in React DevTools.
  - Good separation: routing concern (`app/`) is isolated from feature logic (`src/features/`).
- **Issues, Bugs & Risks:**
  - L22: No route parameters are forwarded. The screen likely needs context about which indicator's level is being edited. If `IndicatorLevelScreen` relies on `useLocalSearchParams()` or navigation state from the parent screen, this works; if it expects props, this is a bug.
  - **Naming mismatch risk:** The import is `IndicatorLevelScreen` from a file called `IndicatorLevelScreen`, but the comment on L19 says the route is "/chart/indicator-level". This is correct (Expo Router converts hyphenated URLs to camelCase file names), but the mapping between `indicator-level.tsx` and `IndicatorLevelScreen` should be verified.
- **Recommended Changes & Improvements:**
  - Confirm `IndicatorLevelScreen` uses `useLocalSearchParams()` to receive which indicator/level is being edited.
  - Add a comment noting what parameters this screen expects from navigation.

## `app/chart/indicator-line-style.tsx` (Lines 1–24 of 24)
- **Purpose:** Defines the Expo Router screen for "/chart/indicator-line-style" (Indicator Line Style Editor). Opens when the user taps an indicator's plotted line (e.g., Moving Average, MACD signal line) in Indicator Settings to choose color, solid/dashed/dotted style, and width.
- **Why We Use It:** A minimal route wrapper maps the URL to the feature component while keeping color-palette, preview, and edit-store code inside `src/features/chart/IndicatorLineStyleScreen`.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–3:** Header block start. Identifies file path as `app/chart/indicator-line-style.tsx`.
  - **L4:** Blank line within header.
  - **L5–8:** Lines 5–8 describe the screen's purpose: the "Indicator Line Style Editor" opened from Indicator Settings for configuring line appearance. The comment on L8 references "solid/dashed/dotted style, and width" indicating this is a styling-focused screen.
  - **L9:** Blank line within header.
  - **L10–13:** Lines 10–13 explain the structural rationale: minimal wrapper keeping feature logic separate. Note: L13 references the code inside `"src/features/chart/IndicatorLineStyleScreen"`.
  - **L14:** `// =============================================================================` — Closing delimiter of the header comment block.
  - **L15:** Blank line.
  - **L16:** Inline comment: "Import the IndicatorLineStyleScreen component that edits the visual appearance of one indicator line."
  - **L17:** `import { IndicatorLineStyleScreen } from '../../src/features/chart/IndicatorLineStyleScreen';` — Named import from the feature module.
  - **L18:** Blank line.
  - **L19:** Inline comment: "Default route component rendered by Expo Router when navigating to '/chart/indicator-line-style'."
  - **L20:** `export default function IndicatorLineStyleRoute() {` — Named wrapper function, consistent with `indicator-config.tsx` and `indicator-level.tsx`.
  - **L21:** Inline comment: "Render the IndicatorLineStyleScreen component on screen."
  - **L22:** `return <IndicatorLineStyleScreen />;` — Renders the feature component. No props forwarded.
  - **L23:** Blank line.
  - **L24:** End of file.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:**
  - Consistent pattern with sibling indicator route files.
  - Descriptive wrapper function name aids debugging.
- **Issues, Bugs & Risks:**
  - L22: Same parameter-forwarding concern as `indicator-level.tsx`—the screen likely needs to know which indicator line is being styled, handled internally via params/state.
  - No route parameters passed through props.
- **Recommended Changes & Improvements:**
  - Ensure `IndicatorLineStyleScreen` documents what navigation params it expects.
  - Consider whether these three indicator-related routes (`indicator-config`, `indicator-level`, `indicator-line-style`) could be nested or grouped to reduce navigation complexity.

## `app/chart/indicators.tsx` (Lines 1–23 of 23)
- **Purpose:** Defines the Expo Router screen for "/chart/indicators" (Technical Indicators List). Opened from the chart menu, this screen allows users to browse and add technical indicators grouped into Trend, Oscillators, Volumes, and Bill Williams categories.
- **Why We Use It:** The thin route wrapper registers the "/chart/indicators" URL in Expo Router while delegating the categorized indicator list, fast launch cover handoff, and navigation to Indicator Settings to `src/features/chart/IndicatorsScreen`.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–13:** Header comment block. Lines 4–7 describe the purpose as the Technical Indicators List screen with grouped categories. Lines 9–12 explain the structural rationale: thin wrapper for clean route registration, logic stays in the feature module.
  - **L14:** Blank line.
  - **L15:** Inline comment: "Import the IndicatorsScreen component that displays the categorized list of technical indicators."
  - **L16:** `import { IndicatorsScreen } from '../../src/features/chart/IndicatorsScreen';` — Named import. Note the file is `indicators.tsx` (plural) while the component is `IndicatorsScreen`.
  - **L17:** Blank line.
  - **L18:** Inline comment: "Default route component rendered by Expo Router when navigating to '/chart/indicators'."
  - **L19:** `export default function IndicatorsRoute() {` — Named wrapper function. Consistent with sibling indicator routes.
  - **L20:** Inline comment: "Render the IndicatorsScreen component on screen."
  - **L21:** `return <IndicatorsScreen />;` — Renders the feature component with no props.
  - **L22:** Blank line.
  - **L23:** End of file.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:**
  - Clear, well-documented wrapper with consistent pattern.
  - L16: Named import pattern is consistent.
- **Issues, Bugs & Risks:**
  - None observed in this slice. This is a straightforward route file.
- **Recommended Changes & Improvements:**
  - No changes needed. Pattern is clean and consistent.

## `app/chart/menu-order.tsx` (Lines 1–20 of 20)
- **Purpose:** Defines the Expo Router screen for "/chart/menu-order" ("Order of menu items" inside chart settings). Provides the screen shell and back header for chart menu ordering.
- **Why We Use It:** Keeps this route file as a direct re-export, registering the URL in Expo Router while keeping all layout and theme styling inside `ChartMenuOrderScreen` in `src/features/chart/`.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–13:** Header comment block. Lines 4–7 describe the screen as "Order of menu items" inside chart settings. Lines 9–12 explain the structural rationale: direct re-export keeps layout/theme styling separate.
  - **L14:** Blank line.
  - **L15:** Inline comment: "Import the ChartMenuOrderScreen UI component from the chart features folder."
  - **L16:** `import { ChartMenuOrderScreen } from '../../src/features/chart/ChartMenuOrderScreen';` — Named import from feature module.
  - **L17:** Blank line.
  - **L18:** Inline comment: "Export ChartMenuOrderScreen as the default route component so Expo Router displays it at '/chart/menu-order'."
  - **L19:** `export default ChartMenuOrderScreen;` — Direct re-export (no wrapper function). This is a different pattern from the indicator routes—uses direct aliasing rather than a wrapper function.
  - **L20:** Blank line.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:**
  - L19: Direct re-export is the most minimal pattern possible—no extra component overhead.
  - Comprehensive header comment.
- **Issues, Bugs & Risks:**
  - **Pattern inconsistency:** Uses direct re-export (`export default Component`) while sibling routes like `indicator-config.tsx` use wrapper functions (`export default function ComponentRoute() { return <Component /> }`). This inconsistency could confuse developers.
  - L19: With direct re-export, the component receives Expo Router's injected props directly, which may or may not be intended.
- **Recommended Changes & Improvements:**
  - Standardize the export pattern across all route files to use one consistent approach.

## `app/chart/objects.tsx` (Lines 1–25 of 25)
- **Purpose:** Defines the Expo Router screen for "/chart/objects" (Chart Objects / Drawings Manager). Opened from the chart's "More" menu, allows users to add, view, rename, lock, hide, clone, delete, or edit drawings (trend lines, Fibonacci levels, Elliott waves, XABCD patterns, position boxes, text labels, etc.).
- **Why We Use It:** Wrapping `ObjectsScreen` in a default-exported route component maps the "/chart/objects" URL cleanly in Expo Router while keeping all drawing tools, sub-editors, and user-preference updates inside the feature module.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–15:** Header comment block. Lines 4–9 describe the screen as a Drawings Manager for various drawing types. Lines 11–14 explain the structural rationale: thin wrapper, feature logic separation.
  - **L16:** Blank line.
  - **L17:** Inline comment: "Import the ObjectsScreen component that manages and edits all drawings on the chart."
  - **L18:** `import { ObjectsScreen } from '../../src/features/chart/ObjectsScreen';` — Named import from feature module.
  - **L19:** Blank line.
  - **L20:** Inline comment: "Default route component rendered by Expo Router when navigating to '/chart/objects'."
  - **L21:** `export default function ObjectsRoute() {` — Named wrapper function pattern, consistent with `indicator-config.tsx` and `indicators.tsx`.
  - **L22:** Inline comment: "Render the ObjectsScreen component on screen."
  - **L23:** `return <ObjectsScreen />;` — Renders the feature component with no props.
  - **L24:** Blank line.
  - **L25:** End of file.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:**
  - L21: Wrapper function pattern is consistent with indicator route files.
  - L18: Correct feature module path.
  - Thorough header comment.
- **Issues, Bugs & Risks:**
  - None observed in this slice. The pattern is clean and well-documented.
- **Recommended Changes & Improvements:**
  - No changes needed. The file follows a clean, documented pattern.

## `app/chart/open-order-mode.tsx` (Lines 1–21 of 21)
- **Purpose:** Defines the Expo Router screen for "/chart/open-order-mode" (Open Order Mode). Opened from Chart Preferences, allows users to choose how chart trade orders open: Regular, Risk Calculator, or One-Click trading.
- **Why We Use It:** Directly re-exporting `ChartOpenOrderModeScreen` gives Expo Router a route at "/chart/open-order-mode" while letting `ChartConfigDestinationHost` also mount the exact same screen component in fast hosted-overlay mode without duplicating UI or preference-saving code.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–14:** Header comment block. Lines 4–7 describe the screen as "Open Order Mode" with Regular, Risk Calculator, and One-Click trading options. Lines 9–13 explain the structural rationale: direct re-export allows dual mounting in both route and hosted-overlay contexts.
  - **L15:** Blank line.
  - **L16:** Inline comment: "Import the ChartOpenOrderModeScreen UI component from the chart features folder."
  - **L17:** `import { ChartOpenOrderModeScreen } from '../../src/features/chart/ChartOpenOrderModeScreen';` — Named import from feature module.
  - **L18:** Blank line.
  - **L19:** Inline comment: "Export ChartOpenOrderModeScreen as the default route component so Expo Router displays it at '/chart/open-order-mode'."
  - **L20:** `export default ChartOpenOrderModeScreen;` — Direct re-export (no wrapper function). This is the same pattern used by `menu-order.tsx`.
  - **L21:** Blank line.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:**
  - L20: Direct re-export supports the stated dual-mount pattern (route + hosted overlay) without code duplication.
  - The comment explicitly documents the reuse pattern.
- **Issues, Bugs & Risks:**
  - L20: With direct re-export, `ChartOpenOrderModeScreen` receives all Expo Router-injected props (e.g., `navigation`, `route` params). If this component is also mounted in "hosted-overlay mode" by `ChartConfigDestinationHost`, the host must provide compatible props. This is a potential prop-contract mismatch risk.
  - **Pattern inconsistency:** Same issue as `menu-order.tsx`—mix of direct re-exports and wrapper functions across route files.
- **Recommended Changes & Improvements:**
  - Document what props `ChartOpenOrderModeScreen` expects when used in hosted-overlay mode vs. route mode.
  - Ensure the hosted-overlay mount point in `ChartConfigDestinationHost` passes compatible props.

## `app/chart/preferences.tsx` (Lines 1–21 of 21)
- **Purpose:** Defines the Expo Router screen for "/chart/preferences" (Chart Preferences). Where users configure chart appearance, scale controls, One-Click trading panel placement, on-chart display switches (OHLC, grid, trade levels, trade history), and price alerts.
- **Why We Use It:** Re-exporting `ChartPreferencesScreen` (an alias of `ChartSettingsScreen`) keeps the route layer minimal so navigating directly to "/chart/preferences" renders the exact same screen used by `ChartSettingsHost`.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–14:** Header comment block. Lines 4–8 describe the screen's purpose: chart appearance, scale controls, One-Click trading, display switches, and price alerts. Lines 10–13 explain the rationale: `ChartPreferencesScreen` is an alias of `ChartSettingsScreen`, and this keeps the route minimal.
  - **L15:** Blank line.
  - **L16:** Inline comment: "Import the ChartPreferencesScreen UI component from the chart features folder."
  - **L17:** `import { ChartPreferencesScreen } from '../../src/features/chart/ChartPreferencesScreen';` — Named import. Note the component is `ChartPreferencesScreen` but the comment on L11 says it's an "alias of ChartSettingsScreen."
  - **L18:** Blank line.
  - **L19:** Inline comment: "Export ChartPreferencesScreen as the default route component so Expo Router displays it at '/chart/preferences'."
  - **L20:** `export default ChartPreferencesScreen;` — Direct re-export (no wrapper function).
  - **L21:** Blank line.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:**
  - L17: The alias relationship (`ChartPreferencesScreen` = `ChartSettingsScreen`) is documented, reducing confusion about duplicate screens.
  - Clean, minimal route file.
- **Issues, Bugs & Risks:**
  - L11/L17: The comment says `ChartPreferencesScreen` is "an alias of `ChartSettingsScreen`." If both `/chart/preferences` and `/chart/settings` exist as routes (and they do—see `settings.tsx`), users could navigate to two different URLs that render the same screen. This creates a potential UX/confusion issue and may lead to back-navigation loops or redundant screens in the navigation stack.
  - L20: Direct re-export means the component gets router props. If `ChartPreferencesScreen` is also used elsewhere (as the comment implies), prop compatibility must be verified.
- **Recommended Changes & Improvements:**
  - Verify that `/chart/settings` and `/chart/preferences` don't create redundant navigation stack entries.
  - Consider consolidating into one route or explicitly documenting why two URLs exist for the same screen.

## `app/chart/price-source.tsx` (Lines 1–20 of 20)
- **Purpose:** Defines the Expo Router screen for "/chart/price-source" (Price Source). Opened from Chart Preferences, allows users to choose whether the chart plots the live Bid (sell) price stream or the live Ask (buy) price stream.
- **Why We Use It:** Directly re-exporting `ChartPriceSourceScreen` registers the route while allowing `ChartConfigDestinationHost` to reuse the same component in fast hosted-overlay mode.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–13:** Header comment block. Lines 4–7 describe the screen as "Price Source" for choosing Bid vs. Ask price stream. Lines 9–12 explain the rationale: direct re-export for route + hosted-overlay reuse.
  - **L14:** Blank line.
  - **L15:** Inline comment: "Import the ChartPriceSourceScreen UI component from the chart features folder."
  - **L16:** `import { ChartPriceSourceScreen } from '../../src/features/chart/ChartPriceSourceScreen';` — Named import from feature module.
  - **L17:** Blank line.
  - **L18:** Inline comment: "Export ChartPriceSourceScreen as the default route component so Expo Router displays it at '/chart/price-source'."
  - **L19:** `export default ChartPriceSourceScreen;` — Direct re-export (no wrapper function), same pattern as `open-order-mode.tsx`.
  - **L20:** Blank line.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:**
  - Clean, minimal route file.
  - Well-documented dual-mount pattern.
- **Issues, Bugs & Risks:**
  - Same prop-compatibility concern as `open-order-mode.tsx`: the component must work both as a route screen and as a hosted overlay child.
- **Recommended Changes & Improvements:**
  - Document the expected props interface for `ChartPriceSourceScreen` in both route and overlay contexts.

## `app/chart/schema-colors.tsx` (Lines 1–22 of 22)
- **Purpose:** Defines the Expo Router screen for "/chart/schema-colors" (Chart Schema & Colors). Users can preview changes on a live mini-chart, choose preset color schemes (Green on Black, Black on White), customize individual chart element colors, and adjust display options.
- **Why We Use It:** Re-exporting the shared `ChartPropertiesScreen` from `src/features/settings/` lets both the Chart Preferences flow and the main Settings flow share one single implementation without duplicating code.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–15:** Header comment block. Lines 4–8 describe the screen as a color scheme picker with live preview. Lines 10–14 explain the rationale: shared component between Chart Preferences and main Settings flows.
  - **L16:** Blank line.
  - **L17:** Inline comment: "Import the shared ChartPropertiesScreen UI component from the settings features folder."
  - **L18:** `import { ChartPropertiesScreen } from '../../src/features/settings/ChartPropertiesScreen';` — Named import. **Notable:** This imports from `src/features/settings/` rather than `src/features/chart/`, breaking the pattern of all other chart route files importing from `src/features/chart/`.
  - **L19:** Blank line.
  - **L20:** Inline comment: "Export ChartPropertiesScreen as the default route component so Expo Router displays it at '/chart/schema-colors'."
  - **L21:** `export default ChartPropertiesScreen;` — Direct re-export (no wrapper function).
  - **L22:** Blank line.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:**
  - L18: Cross-feature import is intentional and documented—`ChartPropertiesScreen` lives in `settings/` because it's shared between chart and settings flows.
  - Clear documentation of the reuse pattern.
- **Issues, Bugs & Risks:**
  - L18: Importing from `src/features/settings/` instead of `src/features/chart/` is a cross-boundary dependency. If the settings feature module refactors or restructures, this chart route could break. This cross-feature coupling should be monitored.
  - L21: Direct re-export—same prop-compatibility concerns for dual-mount scenarios.
  - The naming mismatch between the file (`schema-colors.tsx`) and the component (`ChartPropertiesScreen`) could confuse developers. "Schema & Colors" vs. "Properties" is semantically different.
- **Recommended Changes & Improvements:**
  - Add a comment on L18 noting why the import comes from `settings/` rather than `chart/` (the comment on L17 partially addresses this but could be more explicit about the cross-feature dependency risk).
  - Consider whether `ChartPropertiesScreen` should be promoted to a shared/common feature location rather than living in `settings/` if it's used from both chart and settings contexts.

## `app/chart/settings.tsx` (Lines 1–21 of 21)
- **Purpose:** Defines the Expo Router screen for "/chart/settings" (Chart Settings / Chart Preferences). Provides a direct stack route to configure chart scale, color/price-source links, One-Click trading placement, visible chart lines, and price alerts.
- **Why We Use It:** A thin re-export connects the "/chart/settings" URL in Expo Router directly to `ChartSettingsScreen` in `src/features/chart/`, sharing the exact same UI used by "/chart/preferences" and `ChartSettingsHost`.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–14:** Header comment block. Lines 4–8 describe the screen as "Chart Settings / Chart Preferences" with various configuration options. Lines 10–13 explain the rationale: thin re-export sharing UI with "/chart/preferences" and `ChartSettingsHost`.
  - **L15:** Blank line.
  - **L16:** Inline comment: "Import the ChartSettingsScreen UI component from the chart features folder."
  - **L17:** `import { ChartSettingsScreen } from '../../src/features/chart/ChartSettingsScreen';` — Named import from the chart features module. This is the canonical location for the settings screen.
  - **L18:** Blank line.
  - **L19:** Inline comment: "Export ChartSettingsScreen as the default route component so Expo Router displays it at '/chart/settings'."
  - **L20:** `export default ChartSettingsScreen;` — Direct re-export (no wrapper function).
  - **L21:** Blank line.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:**
  - Clean, minimal route file.
  - Well-documented relationship with `/chart/preferences`.
- **Issues, Bugs & Risks:**
  - **Redundant routes:** Both `/chart/settings` and `/chart/preferences` exist as separate routes pointing to the same or aliased screen (`ChartSettingsScreen` vs. `ChartPreferencesScreen`). This creates a navigation stack risk: if a user navigates from one to the other, the back button may create a confusing loop. The comment on L13 acknowledges they share the same UI but doesn't address the UX concern.
  - L20: Direct re-export—standard prop behavior for route screens.
- **Recommended Changes & Improvements:**
  - Evaluate whether both routes are truly needed. If `/chart/preferences` is just an alias, consider redirecting one to the other (similar to `contest-login.tsx` → `/login`).
  - Add documentation about the navigation relationship between `/chart/settings` and `/chart/preferences` to prevent back-stack confusion.

## `app/chart/specification.tsx` (Lines 1–21 of 21)
- **Purpose:** Defines the Expo Router screen for "/chart/specification" (Contract Specification). Opened from the chart's "More" menu, displays a symbol's trading rules (lot size limits, contract size, spread, swap rates, margin requirements) along with live market open/close status and trading hours.
- **Why We Use It:** A clean re-export registers the route in Expo Router while keeping instrument metadata hooks, countdown timers, and UI layout inside `ChartSpecificationScreen` in the feature module.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–14:** Header comment block. Lines 4–8 describe the screen as "Contract Specification" with trading rules and market status. Lines 10–13 explain the rationale: clean re-export, logic stays in feature module.
  - **L15:** Blank line.
  - **L16:** Inline comment: "Import the ChartSpecificationScreen UI component from the chart features folder."
  - **L17:** `import { ChartSpecificationScreen } from '../../src/features/chart/ChartSpecificationScreen';` — Named import from the chart features module.
  - **L18:** Blank line.
  - **L19:** Inline comment: "Export ChartSpecificationScreen as the default route component so Expo Router displays it at '/chart/specification'."
  - **L20:** `export default ChartSpecificationScreen;` — Direct re-export (no wrapper function).
  - **L21:** Blank line.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:**
  - Clean, well-documented route file.
  - L17: Correct import path and named import pattern.
- **Issues, Bugs & Risks:**
  - None observed in this slice. This is a straightforward, well-implemented route file.
- **Recommended Changes & Improvements:**
  - No changes needed. The file is clean and well-documented.

## `app/contest-login.tsx` (Lines 1–22 of 22)
- **Purpose:** Defines the Expo Router screen for "/contest-login" route. Currently serves as a redirect from the contest login path to the standard "/login" screen, since trading contest accounts sign in through the same standard login screen.
- **Why We Use It:** Provides a URL alias for contest participants. If a dedicated contest login flow is implemented in the future, this route can be replaced with the actual screen rather than a redirect, maintaining backward compatibility for any deep links.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–9:** Header comment block. Lines 4–8 explain that this route currently redirects to "/login" because contest accounts use the same standard login. The comment explicitly states "Right now, trading contest accounts sign in through the exact same standard login screen as normal accounts."
  - **L10:** Blank line.
  - **L11:** Inline comment: "Import the Redirect component from Expo Router so we can forward the user to another route automatically."
  - **L12:** `import { Redirect } from 'expo-router';` — Imports the `Redirect` component. This is a declarative redirect that happens immediately on render, not a programmatic navigation call.
  - **L13:** Blank line.
  - **L14–16:** JSDoc comment block: "Specialized login screen for participating in trading contests or competitions." Note: this JSDoc is misleading—it says "Specialized login screen" but the actual behavior is just a redirect. The comment should acknowledge the redirect behavior.
  - **L17:** Inline comment: "Export the default route component that Expo Router renders whenever someone visits '/contest-login'."
  - **L18:** `export default function ContestLoginScreen() {` — Named wrapper function. The function name `ContestLoginScreen` is descriptive.
  - **L19:** Inline comment: "Immediately send the user to the main '/login' screen instead of rendering a separate form here."
  - **L20:** `return <Redirect href="/login" />;` — Uses Expo Router's `<Redirect>` component. This is a declarative, immediate redirect. Note the `href` value is `"/login"` (absolute path).
  - **L21:** Blank line.
  - **L22:** Blank line at end of file.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** Redirects to `/login` (absolute path). No direct backend API calls in this slice.
- **Strengths:**
  - L12: Using `<Redirect>` from Expo Router is the correct declarative pattern for route-level redirects (as opposed to `useEffect` + `router.replace`).
  - L20: The redirect uses an absolute path `/login`, which is unambiguous.
  - The comment on L8 clearly documents the temporary nature of this redirect.
- **Issues, Bugs & Risks:**
  - L14–16: The JSDoc comment says "Specialized login screen for participating in trading contests or competitions" but the actual implementation is just a redirect. This is misleading for developers who might expect a specialized form. The comment should be updated to reflect the redirect behavior.
  - L20: If `/login` route doesn't exist or has been renamed, this will fail at runtime. The target route should be verified.
  - **Potential navigation loop:** If `/login` ever redirects back to `/contest-login` (e.g., based on some detection logic), this could create an infinite redirect loop. Unlikely but worth noting.
- **Recommended Changes & Improvements:**
  - Update the JSDoc on L14–16 to accurately describe the behavior: "Redirects to the standard login screen. A dedicated contest login screen may be implemented in the future."
  - Add a comment noting when/why this redirect exists and under what conditions it should be replaced with an actual screen.

## `app/history/filter.tsx` (Lines 1–36 of 36)
- **Purpose:** Defines the Expo Router page for the "/history/filter" route. Shows `HistoryFilterScreen` where users pick the period of the History screen (Today, Last week, Custom dates, etc.). The screen draws its own custom top bar, so the Stack header is hidden.
- **Why We Use It:** This route provides a dedicated date-filter screen for the history view. The comment on L12–14 notes that a previously existing second screen ("Closed Trade Net Profit/Loss breakdown" with `?view=net-pnl`) was removed, simplifying the route.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–15:** Header comment block. Lines 4–7 describe the file as the "/history/filter" route for picking history periods. Lines 9–10 explain that `headerShown: false` is set because the screen has its own top bar. Lines 12–14 note the removal of the "Closed Trade Net Profit/Loss breakdown" screen, clarifying that the route now always shows the date filter.
  - **L16:** Blank line.
  - **L17:** Inline comment: "Bring in Stack (to configure the navigation bar for this route)."
  - **L18:** `import { Stack } from 'expo-router';` — Imports the `Stack` layout component from Expo Router. This is used for `<Stack.Screen>` options configuration. Note: `Stack` here is the layout primitive, not the navigation API.
  - **L19:** Blank line.
  - **L20:** Inline comment: "Bring in the History Filter screen where the user chooses a date range."
  - **L21:** `import { HistoryFilterScreen } from '../../src/features/history/HistoryFilterScreen';` — Named import from the history feature module. The path `../../src/features/history/` is correct for a file in `app/history/`.
  - **L22:** Blank line.
  - **L23:** Inline comment: "Default component rendered by Expo Router when the user opens '/history/filter'."
  - **L24:** `export default function HistoryFilterRoute() {` — Named wrapper function pattern.
  - **L25:** `return (` — Start of JSX return.
  - **L26:** Inline comment: "React Fragment (<>...</>) groups the header setting and the screen together cleanly."
  - **L27:** `<>` — Fragment opening. Used because there are two children: the `Stack.Screen` options element and the `HistoryFilterScreen`.
  - **L28:** Inline comment: "Turn off Expo Router's default top header because HistoryFilterScreen has its own top bar."
  - **L29:** `<Stack.Screen options={{ headerShown: false }} />` — Configures the Stack navigator to hide the default header for this route. This is the standard Expo Router pattern for per-route Stack.Screen options. The `options` prop accepts `{ headerShown: false }`.
  - **L30:** Blank line.
  - **L31:** Inline comment: "Show the History Filter screen where the user selects preset or custom dates."
  - **L32:** `<HistoryFilterScreen />` — Renders the feature screen component. No props passed.
  - **L33:** `</>` — Fragment closing.
  - **L34:** `);` — End of return.
  - **L35:** Blank line.
  - **L36:** End of file.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:**
  - L29: Using `<Stack.Screen options={{ headerShown: false }} />` is the correct Expo Router pattern for per-screen header configuration.
  - L26–33: Using a Fragment to group multiple JSX elements is necessary when `Stack.Screen` options and the main screen content coexist.
  - L12–14: Historical note about the removed `?view=net-pnl` screen provides useful context for developers.
  - Thorough inline comments throughout.
- **Issues, Bugs & Risks:**
  - L18: The `Stack` import from `expo-router` must be available in the navigation tree. If this route is not inside a `<Stack>` navigator, the `<Stack.Screen>` element will be ignored or cause a warning. This should be verified against the root layout's navigator configuration.
  - L29: If the parent navigator is not a `Stack` (e.g., if it's a `Tabs` navigator), `Stack.Screen` will not work. The route's position in the navigation hierarchy must be verified.
  - The comment on L12–14 about the removed "Closed Trade Net Profit/Loss breakdown" screen is helpful but could be more actionable—it doesn't explain where the replacement functionality lives or if it was entirely removed.
- **Recommended Changes & Improvements:**
  - Verify the navigation hierarchy includes a `<Stack>` navigator that this route belongs to.
  - Add a note about where the removed `?view=net-pnl` functionality moved to (if it was relocated rather than deleted).
  - Consider adding a TypeScript type for the `Stack.Screen` options to ensure type safety.

## `app/index.tsx` (Lines 1–19 of 19)
- **Purpose:** Defines the root entry route ("/") for Expo Router. Instead of showing a blank home page, it immediately redirects the user to "/quotes" so the live Quotes watchlist tab is the first screen shown on app launch.
- **Why We Use It:** Users expect to see the main content (quotes watchlist) immediately on app launch, not an empty landing page. The redirect ensures the most important screen loads first without requiring an extra tap.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–8:** Header comment block. Lines 4–7 describe the file as the root entry route that redirects to "/quotes" on launch. The comment explains the rationale: showing the live Quotes watchlist as the first screen.
  - **L9:** Blank line.
  - **L10:** Inline comment: "Import the Redirect component from Expo Router so this route can jump straight to another screen."
  - **L11:** `import { Redirect } from 'expo-router';` — Imports the `Redirect` component for declarative redirects.
  - **L12:** Blank line.
  - **L13:** Inline comment: "Export the default component that Expo Router runs when the app lands on the root '/' path."
  - **L14:** `export default function Index() {` — Named wrapper function. The function name `Index` is simple and conventional for a root index route.
  - **L15:** Inline comment: "Automatically redirect the user from '/' to the '/quotes' screen on launch."
  - **L16:** `return <Redirect href='/quotes' />;` — Uses `<Redirect>` with `href='/quotes'`. **Note:** The `href` uses single quotes (`'/quotes'`) rather than double quotes, which is inconsistent with L20 in `contest-login.tsx` where `"/login"` uses double quotes.
  - **L17:** `}` — End of function.
  - **L18:** Blank line.
  - **L19:** Blank line (trailing).
- **Backend URLs, Endpoints, Protocols & Response Contracts:** Redirects to `/quotes` (absolute path). No direct backend API calls in this slice.
- **Strengths:**
  - L16: Using `<Redirect>` (declarative) rather than `useEffect` + `router.replace()` is the correct and modern Expo Router pattern.
  - Clear, concise file with minimal code.
  - Well-documented purpose and rationale.
- **Issues, Bugs & Risks:**
  - L16: Inconsistency in quote style (`'/quotes'` uses single quotes vs. `"/login"` in `contest-login.tsx` which uses double quotes). While both are valid JSX attribute strings, the inconsistency is a minor style issue.
  - L16: If `/quotes` route doesn't exist or is misconfigured, this will fail at runtime. The target route must exist in the file-based routing tree.
  - **Potential issue:** If the app later adds a splash screen or loading state before reaching this route, the redirect happens after the splash screen disappears, which could cause a brief flash. This is likely handled by Expo's splash screen configuration but should be verified.
  - L19: Extra trailing blank line (cosmetic, but inconsistent with other files that end with a single newline).
- **Recommended Changes & Improvements:**
  - Standardize quote style for `href` attributes across redirect routes (use double quotes consistently).
  - Verify that the `/quotes` route exists and is correctly registered in the file-based routing tree.
  - Ensure the splash screen transition to the redirected `/quotes` screen is smooth (test on cold start).

---

## Cross-Cutting Audit Summary

### Architecture Pattern Analysis

All 16 files follow the **thin route wrapper** pattern for Expo Router file-based routing. Each file maps a URL path to a feature screen component in `src/features/`. Three distinct sub-patterns are used:

1. **Direct re-export** (`export default Component`): Used in `dom.tsx`, `menu-order.tsx`, `open-order-mode.tsx`, `preferences.tsx`, `price-source.tsx`, `schema-colors.tsx`, `settings.tsx`, `specification.tsx`.
2. **Named wrapper function** (`export default function ComponentRoute() { return <Component /> }`): Used in `indicator-config.tsx`, `indicator-level.tsx`, `indicator-line-style.tsx`, `indicators.tsx`, `objects.tsx`, `history/filter.tsx`.
3. **Redirect** (`export default function Screen() { return <Redirect href="..." /> }`): Used in `contest-login.tsx` and `index.tsx`.

### Key Issues Across All Files

| Issue | Files Affected | Severity |
|-------|---------------|----------|
| Inconsistent export patterns (direct re-export vs. wrapper function) | `dom.tsx`, `menu-order.tsx` vs. `indicator-config.tsx`, etc. | Low (style) |
| `/chart/settings` and `/chart/preferences` redundancy | `preferences.tsx`, `settings.tsx` | Medium (UX risk) |
| Cross-feature import dependency | `schema-colors.tsx` imports from `settings/` | Medium (coupling risk) |
| Misleading JSDoc on redirect route | `contest-login.tsx` L14–16 | Low (documentation) |
| No route parameters forwarded to feature screens | All wrapper function routes | Medium (verify param handling) |
| Quote style inconsistency in `href` attributes | `index.tsx` (single) vs. `contest-login.tsx` (double) | Low (style) |

### Recommendations

1. **Standardize export pattern:** Choose one pattern (direct re-export for simple cases, wrapper functions when props transformation is needed) and apply consistently.
2. **Resolve `/chart/settings` vs. `/chart/preferences` overlap:** Document the relationship or consolidate.
3. **Add TypeScript types** to route components that accept or expect navigation parameters.
4. **Document cross-feature dependencies** explicitly (e.g., `schema-colors.tsx` → `settings/ChartPropertiesScreen`).
5. **Verify all redirect targets** (`/login`, `/quotes`) exist in the routing tree at build time.


---
<!-- chunk:m03-c008 in=8227 out=5542 verified=true -->

# Audit: `app/login.tsx` (Lines 1–487 of 3135)

## `app/login.tsx` (Lines 1–487 of 3135)

- **Purpose:** This file implements the `/login` route for the RTX5 Mobile App — an Expo Router screen where traders authenticate against a broker server by selecting a broker, entering their login ID and password, and optionally providing a 2FA/OTP code. It manages broker directory pre-warming (health-check probes), secure credential persistence via SecureStore, keyboard-aware form scrolling, atomic session commit coordination, and deferred post-login bootstrapping. Lines 1–487 cover the file header comment block, all imports, static constants, helper functions/types, and the beginning of the `AccountLoginScreen` component's state declarations.

- **Why We Use It:** This is the primary authentication gate for the entire trading application. Without a valid session, no market data, trading, or account management is accessible. The file uses Expo Router's file-based routing convention (`app/login.tsx` → `/login` route), integrates React Query for server-state caching, Zustand stores for client state management, and coordinates with multiple backend APIs (broker directory, health checks, auth login, profile enrichment). The separation of constants and helpers at the top ensures testability and avoids re-creation on each render cycle.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–24:** Block comment documenting the file's purpose and key features: broker directory pre-warming with health probes, saved credentials with dev prefill, keyboard-aware scrolling, and atomic session commit with V2/legacy token support. This serves as developer documentation for the login flow's architecture.

  - **L26–28:** Import `AuthEntryScreen` (the unified auth entry point used by the default `/login` route export) and `useAutofillHighlightReset` (resets browser/OS autofill visual highlights after form interactions).

  - **L30–31:** Import `FastPressable` aliased as `Pressable` — a custom component that responds to touch on the very first frame (touch-down) rather than the default React Native touch-up pattern, reducing perceived latency on login submission.

  - **L33–34:** Import `Stack` and `router` from `expo-router`. `Stack` is used to configure `headerShown: false` (hiding the default navigation header), and `router` provides programmatic navigation after successful login or on back-press.

  - **L36–37:** Import React and core hooks (`useState`, `useEffect`, `useMemo`, `useRef`, `useCallback`) for form state management, side effects, memoized derived values, mutable references (e.g., abort controllers), and stable callback references.

  - **L39–40:** Import `getSecureItemAsync`, `setSecureItemAsync`, `removeSecureItemAsync` from a custom secure storage utility wrapping React Native's `SecureStore` / Keychain/EncryptedSharedPreferences for persisting login credentials.

  - **L42–47:** Import React Native UI primitives: `ActivityIndicator` (loading spinners), `Image` (broker logos), `Keyboard` / `KeyboardAvoidingView` (keyboard-aware layout), `Platform` (platform-specific behavior), `ScrollView` (scrollable form container), `StyleSheet` (styles), `Text`, `TextInput` (form inputs), `View`, `useWindowDimensions` (responsive layout), plus TypeScript types `NativeSyntheticEvent` and `TextInputEndEditingEventData` for input event handling.

  - **L49–50:** Import `Ionicons` vector icon set for UI decorative icons (back arrows, user/lock icons, eye toggle for password visibility, checkboxes, status badges).

  - **L52–53:** Import `useSafeAreaInsets` and `EdgeInsets` type from `react-native-safe-area-context` to position content away from device notches, status bars, and home indicators.

  - **L55–56:** Import `useThemeMode` hook returning `'dark'` or `'light'` string to toggle visual theme.

  - **L58–65:** Import saved-accounts store utilities: `useSavedAccounts` (Zustand store for account list), `setSavedAccountPassword` / `getSavedAccountPassword` / `removeSavedAccountPassword` (secure password storage per saved account), `resolveSavedCredentialsForBroker` (retrieves stored credentials for a specific broker).

  - **L66–69:** Import `clearSavedLoginPassword` and `saveSavedLoginCredentials` from a separate `savedLoginCredentials` module for managing the "Remember me" credential persistence.

  - **L71–77:** Import login API helpers: `isLoginOtpChallengeError` (detects 2FA challenge responses), `isLoginOtpRequiredResponse` (checks if OTP is required), `isLoginRequestAbortedError` (detects aborted requests), `loginAPI` (the actual HTTP login call function).

  - **L79–80:** Import `redactAuthPayload` and `redactSensitiveString` — security utilities that strip/mask passwords and tokens from log output and error alerts to prevent credential leakage.

  - **L82–84:** Import broker config helpers: `checkBrokerServerHealth` (probes broker `/health` endpoint), `switchTcpBroker` (switches active TCP connection to a different broker), `BrokerServer` type. Also `clearLegacyAuthSessionCredentials` (removes old-format stored credentials during migration).

  - **L86–102:** Import broker routing utilities: `getBrokerBackendDomainUnavailableMessage` (user-friendly error for unreachable brokers), `isBrokerServerUrlForApiBase` (validates server URL matches broker's verified API base), `normalizeBrokerServerUrl` (trims/normalizes URL), `resolveBrokerEndpointSet` (validates and extracts REST/WS endpoint sets from broker directory rows), `ValidatedBrokerEndpointSet` type.

  - **L104–105:** Import `useTheme` hook and `ThemeColors` type for accessing the active color palette.

  - **L107–108:** Import `useQueryClient` from `@tanstack/react-query` for cache invalidation after login.

  - **L110–111:** Import `useBrokerServers` React Query hook that fetches/caches the broker directory list from the backend.

  - **L113–116:** Import `invalidateSessionQueryRoots` to clear session-scoped React Query caches for a specific account namespace after login succeeds.

  - **L118–119:** Import `useTranslation` hook providing `t()` function for i18n of all UI strings.

  - **L121–122:** Import `useUserPreferences` Zustand hook for reading persistent user preferences (e.g., guest broker ID when logged out).

  - **L124–129:** Import demo broker constants: `ORRNN_DEMO_PUBLIC_BROKER_ID`, `ORRNN_DEMO_PUBLIC_GATEWAY_BASE_URL`, `ORRNN_PUBLIC_DEMO_LOGIN_BROKER_ID` for mapping logged-out demo quotes to the V2 demo login broker.

  - **L131–132:** Import `consumePendingTradeAuthIntent` — retrieves and clears any trade action the user attempted before being prompted to log in (trade-gate pattern).

  - **L134–150:** Import account environment helpers: `buildAccountEnvironmentKey` (canonical broker+login key), `mergeAccountEnvironment` (saves demo/real classification), `readRawAccountGroup` (extracts MT5 group from response), `resolveAccountEnvironment` (classifies account as demo/real/unknown), `AccountEnvironmentState` type.

  - **L152–153:** Import `safeRouterBack` — utility that pops navigation history if available or falls back to `/` safely.

  - **L155–156:** Import `runImmediateAction` — measures touch-to-action latency and runs immediate UI work synchronously.

  - **L158–168:** Import broker picker components: `createLoginBrokerPickerStore` (isolated Zustand store for picker open/close state, preventing whole-form re-renders), `LoginBrokerPickerExpandedState` (render-prop wrapper for accessibility), `LoginBrokerPickerSheet` (searchable bottom-sheet modal for broker selection).

  - **L170–171:** Import `bootstrapApp` — post-login routine that fetches account summary, open positions, and pending orders.

  - **L173–174:** Import `recordAccountJournalEvent` — writes audit entries (login requested/succeeded/blocked/failed) to the Terminal Journal for compliance/debugging.

  - **L176–177:** Import `preloadRegisterScreen` — preloads the Demo Account registration screen code before navigating to it, reducing navigation latency.

  - **L179–195:** Import atomic session coordinator functions: `authorizeBrokerSessionCommit` (reserves a commit ticket preventing older logins from overwriting newer ones), `cancelBrokerSessionCommitAuthorization` (releases ticket on failure/cancel), `commitBrokerSession` (atomically saves credentials to SecureStore + updates runtime state), `isStaleBrokerSessionCommitError` (detects if error was caused by a superseding session), `BrokerSessionCommitAuthorization` type.

  - **L197–210:** Import auth session parsing helpers: `isSameBrokerId` (case-insensitive broker ID comparison), `readLoginAccountLogin` (reads/validates login ID from response), `resolveLoginExpiresAtIso` (computes ISO-8601 expiry from `expires_at`/`expires_in`), `resolveLoginServerName` (chooses best display server name).

  - **L212–213:** Import `enrichSignedInAccountProfile` — background profile enrichment filling real trader name/server name after login commits.

  - **L215–216:** Import `isInvestorReadOnlySession` — detects read-only "investor" password sessions (restricted permissions).

  - **L218–219:** Import `useBrokerSignUpGate` — hook checking broker config to determine if "Register an account" link should be shown/hidden.

  - **L221–222:** Import `getActiveBrokerSessionProvenance` — retrieves session provenance metadata to guard post-login fetches against stale writes.

  - **L224–226:** Import `resolveLoginFieldScrollOffset` (calculates scroll offset for keyboard avoidance) and `FONT_SIZE`/`FONT_WEIGHT` constants from typography theme.

  - **L228–238:** Define `LOGIN_SCREEN_COPY` static object containing hardcoded UI strings: `headerTitle` ("Login Account"), `sectionTitle` ("Sign in to your trading account"), `savedLoginKey` ("rtx5_saved_login" — the SecureStore key for remembered credentials).

  - **L240–241:** Define `LOGIN_TOUCH_HIT_SLOP` (8px padding on all sides) for smaller controls like checkboxes/pickers to improve touch accessibility.

  - **L243–244:** Define `LOGIN_BUTTON_HIT_SLOP` (12px padding on all sides) for primary action buttons (LOGIN, Register) for larger touch targets.

  - **L246–247:** Define `LOGIN_BUTTON_PRESS_RETENTION_OFFSET` (24px drift tolerance) — allows finger to drift up to 24px from button bounds before press is cancelled.

  - **L249–250:** Define `LOGIN_SUBMIT_PRESS_GUARD_MS` (120ms) — cooldown window blocking accidental double-taps on the LOGIN button within the same gesture.

  - **L252–253:** Define `PINNED_LOGIN_BROKER_NAMES` array containing `['MetaQuotes Ltd.']` — broker names pinned to top of picker dropdown before alphabetical sorting.

  - **L255–271:** Define `DEV_DEFAULT_LOGIN` object reading test credentials from `EXPO_PUBLIC_*` environment variables: `brokerId`, `brokerName`, `serverUrl` (normalized), `username`, `password`. Each field defaults to empty string if env var is unset. Used for developer convenience prefill.

  - **L273–283:** Define `DEV_LOGIN_PREFILL_ENABLED` boolean — true only when `__DEV__` is true, prefill isn't explicitly disabled via `EXPO_PUBLIC_PREFILL_TEST_LOGIN !== 'false'`, AND all four required env vars (`brokerId`, `serverUrl`, `username`, `password`) are provided. This gates dev credential prefill to prevent accidental exposure in production.

  - **L285–313:** Define `LoginBrokerOption` type — shape of a validated broker entry in the picker: `key` (lowercased for deduplication), `brokerId` (exact case-sensitive ID for API), `brokerName` (display name), `serverUrl` (normalized URL), `logoUrl` (broker logo), `region` (geographic label), `protocol` (e.g., "MT5"/"TCP"), `endpoints` (validated REST/WS endpoint set), optional `domain` (Clearbit logo fallback).

  - **L315–316:** Define `normalizeBrokerKey` helper — trims whitespace and lowercases broker ID for case-insensitive matching against directory rows.

  - **L318–321:** Define `BROKER_HEALTH_REPROBE_DELAYS_MS` array `[2000, 4000, 8000, 15000]` — exponential backoff delays for retrying failed `/health` probes while the same broker stays selected, preventing a transient network failure from permanently blocking login.

  - **L323–337:** Define `formatLoginBrokerInitials` helper — generates 1-2 letter uppercase avatar badge from broker name by stripping parenthesized notes, splitting on whitespace, taking first char of first two words, uppercasing. Falls back to "BR" if no letters found.

  - **L339–342:** Define `formatBrokerOptionSubtitle` helper — formats subtitle line in broker picker sheet (e.g., "orrnn-v2 / IN / MT5") by joining `brokerId`, `region`, and uppercase `protocol` with " / " separator, filtering out empty values.

  - **L344–347:** Define `formatSelectedBrokerHint` helper — formats compact hint below Broker Server input when a broker is selected (e.g., "MetaQuotes Ltd. / EU") by joining `brokerName` and `region` with " / ".

  - **L349–364:** Define `schedulePostLoginWork` helper — schedules non-urgent post-login tasks (saving account, profile fetch, SecureStore write) after navigation paints. Uses `requestAnimationFrame` when available (waits one frame then executes task via `setTimeout(task, 0)`) for smooth route transition; falls back to bare `setTimeout(task, 0)` in test/non-browser environments.

  - **L366–379:** Define `scheduleLoginKeyboardDismiss` helper — dismisses software keyboard on the next animation frame so keyboard teardown animation doesn't delay the LOGIN request. Uses `requestAnimationFrame` when available; falls back to `setTimeout(dismissKeyboard, 0)`.

  - **L381–403:** Define `LoginCredentialsSnapshot` type — immutable snapshot of all form values captured synchronously at the exact moment the user taps LOGIN: `brokerId` (trimmed), `serverUrl` (validated or empty), `logoUrl`, `accountId` (trimmed), `password` (raw, not trimmed to preserve intentional edge spaces), `otpCode` (2FA/TOTP/recovery code), `endpoints` (validated REST/WS set or null). This immutability prevents race conditions from state changes during async login.

  - **L405–408:** JSDoc comment and export declaration for `AccountLoginScreen` — the main login form component.

  - **L410–411:** `upsertSavedAccount` — Zustand store action selector to insert/update account rows in the saved-accounts list after successful login.

  - **L413–414:** `queryClient` — React Query client instance for invalidating session-scoped queries after login succeeds.

  - **L416–417:** `screenCopy` — local reference to `LOGIN_SCREEN_COPY` constants for use within the component.

  - **L419–420:** `t` — localization function from `useTranslation()` for translating UI strings.

  - **L422–425:** `requestedLoggedOutBrokerId` — reads the guest broker ID from user preferences when user is logged out (empty string if logged in). Used to pre-select the broker the user was browsing before being asked to log in.

  - **L427–428:** `accountId` / `setAccountId` — state for the typed trading account/login ID.

  - **L430–431:** `password` / `setPassword` — state for the typed account password.

  - **L433–434:** `showPassword` / `setShowPassword` — boolean toggle for password visibility (dots vs. plaintext).

  - **L436–440:** OTP/2FA states: `otpCode` (entered TOTP/recovery code), `showOtpField` (whether OTP input is visible), `otpRequired` (whether challenge requires OTP), `otpErrorMessage` (validation error for OTP field).

  - **L442–443:** `savePassword` / `setSavePassword` — "Remember me" checkbox state, defaults to `true` so credentials are saved securely by default.

  - **L445–446:** `isLoading` / `setIsLoading` — controls LOGIN button loading spinner state.

  - **L448–449:** `brokerId` / `setBrokerId` — currently typed/selected Broker ID text.

  - **L451–452:** `brokerServerUrl` / `setBrokerServerUrl` — normalized server URL for the selected broker.

  - **L454–455:** `brokerLogoUrl` / `setBrokerLogoUrl` — broker logo image URL for display in the form.

  - **L457–458:** `brokerLogoFailed` / `setBrokerLogoFailed` — record of failed logo URLs mapped to `true` so the UI falls back to broker initials instead of showing a broken image.

  - **L460–462:** `brokerPickerStore` — isolated Zustand store instance for the broker picker's open/closed state. Created via `createLoginBrokerPickerStore` factory. Living outside the component's main render scope prevents opening the picker sheet from re-rendering the entire login form.

  - **L464–465:** `brokerHealthWarning` / `setBrokerHealthWarning` — warning text displayed under the Broker Server input when the `/health` check fails (e.g., "Broker is unavailable").

  - **L467–468:** `isBrokerHealthChecking` / `setIsBrokerHealthChecking` — boolean indicating whether a `/health` probe is actively running for the selected broker.

  - **L470–471:** `healthVerifiedBrokerServerUrl` / `setHealthVerifiedBrokerServerUrl` — stores the normalized server URL whose `/health` probe most recently succeeded, used to validate the current selection hasn't changed mid-probe.

  - **L473–474:** `savedCredentialsChecked` / `setSavedCredentialsChecked` — boolean flag set to `true` after SecureStore has been checked on mount for previously saved login credentials.

  - **L476–477:** `modalState` / `setModalState` — state object controlling a centered Success/Error popup modal overlay with fields: `visible` (boolean), `type` ('success' | 'error'), `title` (string), `message` (string).

  - **L479–480:** `themeMode` — current theme mode string ('dark' or 'light') from `useThemeMode()` hook.

  - **L482–483:** `T` — active theme color palette object from `useTheme()` hook, providing all color tokens.

  - **L485–487:** `isDark` — convenience boolean derived from `themeMode === 'dark'`, used for conditional styling throughout the component.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - `POST /auth/login` — referenced in comments (L290) as the login endpoint; actual call via `loginAPI`.
  - `/health` — broker health probe endpoint (L11, L318–320, L464–465) used for pre-warming DNS/TCP/TLS connections.
  - Broker directory endpoint — fetched via `useBrokerServers` React Query hook (L111).
  - Demo broker constants: `ORRNN_DEMO_PUBLIC_BROKER_ID`, `ORRNN_DEMO_PUBLIC_GATEWAY_BASE_URL`, `ORRNN_PUBLIC_DEMO_LOGIN_BROKER_ID` (L126–129).
  - No explicit URL literals in this slice; all URLs are resolved through `resolveBrokerEndpointSet` and `normalizeBrokerServerUrl` helpers.

- **Strengths:**
  - **L1–24:** Excellent documentation header explaining the file's purpose and key features — aids maintainability.
  - **L31:** `FastPressable` eliminates touch-up delay for critical login button, reducing perceived latency.
  - **L79–80:** Security-conscious redaction of credentials in logs prevents sensitive data leakage.
  - **L179–195:** Atomic session coordinator pattern prevents race conditions from overlapping login/switch operations.
  - **L249–250:** Double-tap guard (120ms) prevents accidental duplicate submissions.
  - **L273–283:** Dev prefill is properly gated behind `__DEV__` and requires all env vars to be set, preventing credential exposure in production.
  - **L349–364:** Post-login work scheduling via `requestAnimationFrame` ensures route navigation paints smoothly before heavy work executes.
  - **L381–403:** Immutable `LoginCredentialsSnapshot` pattern captures form state atomically, preventing stale reads during async operations.
  - **L460–462:** Isolated picker store prevents unnecessary re-renders of the entire form when the broker picker opens/closes.

- **Issues, Bugs & Risks:**
  - **L255–271:** `DEV_DEFAULT_LOGIN` reads `process.env.EXPO_PUBLIC_TEST_PASSWORD` — while gated by `DEV_LOGIN_PREFILL_ENABLED` (L274–283) which checks `__DEV__`, Expo `EXPO_PUBLIC_*` env vars are inlined into the bundle at build time. If a production build accidentally includes these vars, passwords could be exposed in the JS bundle. The `DEV_LOGIN_PREFILL_ENABLED` check at L274–283 mitigates this by also requiring `__DEV__` to be truthy, but tree-shaking effectiveness depends on the bundler configuration.
  - **L476–477:** `modalState` uses an inline object type `{ visible: boolean; type: 'success' | 'error'; title: string; message: string; }` — this creates a new type reference on every render if not extracted. While functional, extracting it would be cleaner for type inference.
  - **L423–425:** `requestedLoggedOutBrokerId` reads from `useUserPreferences` state with a ternary — if `state.isLoggedIn` changes mid-render due to a race with another component updating preferences, the broker ID could be stale. This is a minor Zustand subscription timing concern.

- **Recommended Changes & Improvements:**
  - Extract the inline modal state type at L477 into a named type alias (e.g., `type LoginModalState = { ... }`) for better reusability and type-checking clarity.
  - Add a comment at L255 explicitly noting that `EXPO_PUBLIC_TEST_PASSWORD` must never be set in production `.env` files, and consider adding a build-time assertion that strips these vars in release mode.
  - Consider using `useSyncExternalStore` or a `useRef` guard for the `brokerPickerStore` if React strict mode double-invokes the factory in development.
  - The `formatLoginBrokerInitials` helper (L323–337) could benefit from handling edge cases where the broker name starts with punctuation (e.g., "-Broker") — currently `charAt(0)` would return `-` rather than a letter.


---
<!-- chunk:m03-c009 in=10524 out=6270 verified=true -->

## `app/login.tsx` (Lines 488–1137 of 3135)

- **Purpose:** This file slice is the core state-management, ref-synchronization, keyboard-avoidance, and broker-health-probing logic of the login screen in RTX5's mobile app. It defines synchronous ref mirrors for form field values, handles safe-area insets and window dimensions, manages keyboard-driven scroll positioning for input fields, probes broker server health via HTTP, resolves saved credentials from SecureStore, and wires up broker picker selection with autofill and health re-probe scheduling. It sits within the Expo Router-based `app/` directory as the user-facing authentication gateway.

- **Why We Use It:** This pattern is necessary because the login screen is highly interactive with many concurrent asynchronous concerns: network health checks, saved credential resolution, keyboard management, and race-prone broker selection. Synchronous ref mirrors eliminate stale-closure bugs common in React Native where event handlers capture outdated state values. The health-probe deduplication pattern prevents redundant network calls when multiple code paths (picker selection, re-probe timer, manual broker typing) converge on the same server URL. The keyboard scroll logic ensures inputs are never hidden behind the native keyboard on mobile devices.

- **Line-by-Line & Comment Walkthrough:**

  - **L488–489:** Uses `useSafeAreaInsets()` to get device-specific safe area insets (top status bar, bottom home indicator, side notch cutouts). This ensures the login form is not obscured by hardware cutouts or system UI elements. The `insets` object is later passed into `makeStyles` to apply padding/margin adjustments.

  - **L491–492:** Destructures `width`, `height`, and `fontScale` from `useWindowDimensions()`. These values are used to recompute styles responsively — the login form must adapt to different screen sizes and accessibility font scaling settings.

  - **L494–495:** Memoizes the StyleSheet computation with `useMemo`. The dependency array `[T, isDark, insets, width, fontScale]` ensures styles are only recomputed when the theme object changes, dark mode toggles, safe area insets change, window dimensions change, or the accessibility font scale changes. This avoids unnecessary style recalculations on every render.

  - **L497–498:** `loginRequestInFlightRef` is a `useRef(false)` boolean that acts as a synchronous mutex. It prevents two login HTTP POST requests from firing simultaneously (e.g., user double-taps the LOGIN button faster than React can re-render with a loading state). Being a ref rather than state, it's readable/writable synchronously without waiting for a render cycle.

  - **L500–501:** `loginMountedRef` is a `useRef(true)` that tracks whether the component is still mounted. This prevents "setState on unmounted component" warnings and avoids executing async callbacks (health probes, credential resolution) after the user has navigated away from the login screen.

  - **L503–507:** `activeLoginAttemptRef` stores the current in-flight login attempt's data: a `BrokerSessionCommitAuthorization` token (for the broker's session commit protocol) and an `AbortController` (for cancelling the HTTP request). On unmount, both are cancelled to prevent orphaned network requests and dangling authorization tickets.

  - **L509–510:** `loginSubmitPressGuardRef` is a synchronous boolean guard that prevents rapid double-touches on the LOGIN button within a 120ms window. This is a lower-level guard than the HTTP request deduplication — it prevents the UI from even registering two taps.

  - **L512–513:** `loginSubmitPressGuardTimerRef` holds the timeout handle for releasing the press guard after 120ms. This allows the button to become tappable again after the debounce window expires.

  - **L515–528:** A block of synchronous ref mirrors for form field values: `brokerIdValueRef`, `brokerServerUrlValueRef`, `brokerLogoUrlValueRef`, `accountIdValueRef`, `passwordValueRef`. These exist because React state updates are asynchronous — if a user taps LOGIN before a re-render occurs (e.g., after typing), the handler would see stale state values from the closure. The refs provide immediate synchronous reads.

  - **L530–533:** `otpCodeValueRef` mirrors the 2FA OTP input value synchronously. `otpFieldRef` and `otpInputRef` are refs to the OTP field's wrapper View and TextInput respectively, used for programmatic focus/blur and keyboard scroll positioning.

  - **L535–536:** `loginScrollRef` is a ref to the main form's `ScrollView`. This enables programmatic scrolling to keep focused inputs visible above the keyboard.

  - **L538–545:** Field wrapper refs (`brokerFieldRef`, `loginIdFieldRef`, `passwordFieldRef`) for measuring the screen position of each input field during keyboard avoidance calculations. These are needed because `measureInWindow` gives the absolute position of the wrapper, not just the input itself.

  - **L546–547:** `accountIdInputRef` and `passwordInputRef` are refs to the actual `TextInput` instances, used to programmatically call `.blur()` when needed (e.g., by the autofill highlight reset mechanism).

  - **L548–556:** `useAutofillHighlightReset` is a custom hook that detects when the OS (Android/iOS) autofills credentials and resets the visual highlight/shield indicator. It tracks `accountId` and `password` fields, is disabled on web or while loading, enables an "empty shield" indicator on Android, and provides a `blurField` callback that blurs the appropriate input ref. This handles platform-specific autofill behavior detection.

  - **L558–559:** `focusedFieldRef` points to whichever field View currently has keyboard focus (or null). This is used by the keyboard scroll logic to determine which field needs to be kept visible.

  - **L561–562:** `loginScrollOffsetRef` tracks the ScrollView's current vertical scroll offset in pixels. This is necessary because during nested `measureInWindow` callbacks, the scroll offset may have changed between the outer and inner callback invocations.

  - **L564–565:** `keyboardScrollFrameRef` stores the `requestAnimationFrame` ID for a pending keyboard-visibility scroll check. This allows cancellation of stale frame callbacks when a new keyboard event fires before the previous frame executes.

  - **L567–611:** `keepFocusedFieldVisible` is a `useCallback` that implements keyboard avoidance by scrolling the ScrollView to keep the focused input above the keyboard. It: (1) cancels any previously queued animation frame (L570–572), (2) schedules a new frame via `requestAnimationFrame` to wait for native layout to settle (L576), (3) reads the ScrollView instance, focused field, and keyboard metrics (L581–583), (4) aborts early if any are null/undefined (L586), (5) measures the ScrollView viewport position via `measureInWindow` (L589), (6) measures the focused field position (L591), (7) validates that focus hasn't changed between the nested callbacks (L593), (8) computes the target scroll offset using `resolveLoginFieldScrollOffset` (L599–602), and (9) smoothly scrolls only if the adjustment exceeds 1 pixel (L605–606). The `[]` dependency array means this callback is stable across renders since it only reads from refs.

  - **L613–617:** `focusLoginField` is a helper called by each `TextInput`'s `onFocus` handler. It updates `focusedFieldRef.current` to the field's wrapper View and triggers `keepFocusedFieldVisible()` to scroll the field into view if the keyboard is already open.

  - **L619–632:** A `useEffect` subscribes to `keyboardDidShow` and `keyboardDidChangeFrame` events, both calling `keepFocusedFieldVisible`. The cleanup function removes both listeners and cancels any pending animation frame. The dependency is `[keepFocusedFieldVisible]`, which is stable due to the empty deps array in the callback.

  - **L634–635:** `brokerHealthProbeRef` is a monotonically increasing counter used to discard results from outdated health probes. Each new probe increments this counter, so older probe promises can check if their probeId is still current before applying results.

  - **L637–638:** `brokerHealthInFlightRef` stores the currently running health probe's URL, probeId, and promise. This enables deduplication — if multiple code paths request a health check for the same URL, they can await the same promise instead of firing duplicate network requests.

  - **L640–641:** `brokerHealthReprobeTimerRef` holds the timer ID for automatic background retry of a failed health check. This enables exponential backoff retry behavior.

  - **L643–644:** `brokerHealthReprobeAttemptRef` counts consecutive health retry attempts for the current broker URL, used to compute backoff delay timing.

  - **L646–647:** `brokerHealthReprobeUrlRef` remembers which server URL the retry counter belongs to, so switching to a different broker resets the backoff to the first step.

  - **L649–650:** `selectedBrokerServerUrlRef` holds the normalized server URL of the currently selected broker. Used by re-probe timers to verify the user hasn't switched brokers.

  - **L652–653:** `healthVerifiedBrokerServerUrlRef` holds the exact server URL whose health check has already passed. Once set, subsequent health checks for the same URL short-circuit without network calls.

  - **L655–656:** `warmedBrokerServerUrlRef` tracks which broker server URL has been pre-warmed by the mount/selection effect. This prevents redundant pre-warming when the user re-selects the same broker.

  - **L658–659:** `hasSavedCredentialsRef` remembers whether saved credentials were found in SecureStore. This prevents dev/guest defaults from overwriting real user credentials on initial load.

  - **L661–662:** `userEditedPasswordRef` tracks whether the user manually typed a password for the current login ID. When true, autofill will not clobber the user's manual edit.

  - **L664–665:** `lastAutofilledBrokerKeyRef` remembers the last broker key for which saved credentials were resolved. This prevents redundant credential resolution when the picker selects the same broker multiple times.

  - **L667–668:** `hasAppliedDevDefaultsRef` ensures `__DEV__` test login prefill only runs once per screen mount, preventing repeated overwrites during re-renders.

  - **L670–671:** `hasResolvedLoggedOutBrokerDefaultRef` ensures the initial logged-out public demo broker default is applied at most once and never overrides user edits. This is a separate guard from `hasAppliedDevDefaultsRef` for the logged-out state specifically.

  - **L673–681:** Uses `useBrokerServers(true)` React Query hook to fetch the active list of broker servers from the broker directory API. Destructures `data` (defaulting to `[]`), `isLoading`, `isFetching`, `isError`, `error`, and `refetch`. The `true` argument likely enables background fetching or initial fetch immediately.

  - **L683–772:** A `useEffect` that runs on mount (and when `screenCopy.savedLoginKey` changes) to check SecureStore for saved credentials. It: (1) reads `rtx5_saved_login` from SecureStore (L689), (2) parses JSON fields: `broker`, `server_url`, `logo_url`, `login`, `pass` with type guards and trimming (L699–708), (3) if no password was found, attempts per-account password resolution via `getSavedAccountPassword` (L715) with fallback to `resolveSavedCredentialsForBroker` (L722), (4) applies resolved credentials to refs and state only if the corresponding ref is currently null/empty (L736–759), preventing overwrites of user-typed values, (5) always sets `savePassword` to true if any credentials were resolved (L760), (6) sets `savedCredentialsChecked` to true in the finally block (L764), and (7) uses a `cancelled` flag pattern for cleanup on unmount (L686, L770).

  - **L774–801:** A `useEffect` for mount/unmount lifecycle management. On mount, sets `loginMountedRef.current = true`. On cleanup: (1) marks unmounted (L780), (2) aborts any in-flight HTTP login request and cancels its session-commit authorization (L783–786), (3) clears the OTP value (L787), (4) clears the double-tap press guard timer (L790–793), and (5) clears any scheduled broker health retry timer (L796–799). This is critical for preventing memory leaks and stale callbacks.

  - **L803–813:** `clearBrokerHealthReprobe` is a `useCallback` helper that clears the retry timer and optionally resets the backoff attempt counter to 0. Used by both `probeBrokerHealth` and `scheduleBrokerHealthReprobe`.

  - **L815–820:** `clearBrokerHealthVerification` is a `useCallback` that resets the health verification state: clears `healthVerifiedBrokerServerUrlRef`, clears the React state, and turns off the "checking" indicator. Called when switching to a new unverified broker.

  - **L822–907:** `probeBrokerHealth` is an async `useCallback` that probes a broker's `/health` endpoint. Logic flow: (1) normalizes the server URL, returns false if empty/invalid (L825–833), (2) short-circuits if already verified for this exact host (L836–840), (3) joins an in-flight probe for the same URL/probeId instead of superseding it (L845–852), (4) increments the probe generation counter (L855–856), (5) cancels pending retry timers (L859), (6) sets checking=true but does NOT clear prior verification until probe fails (L863–864), (7) runs the actual health check via `checkBrokerServerHealth` (L870), (8) on success: if probeId is still current, stores verified URL, resets attempt counter (L873–880), (9) on failure: if probeId is current, clears verification, shows warning, schedules re-probe (L883–887), (10) in finally: turns off checking indicator and clears dedup slot if probeId matches (L889–897). Dependencies include `clearBrokerHealthReprobe`, `clearBrokerHealthVerification`, and `t` (translation function).

  - **L909–911:** `probeBrokerHealthRef` is a mutable ref that always points to the latest `probeBrokerHealth` callback. This is necessary because `scheduleBrokerHealthReprobe` is a regular function (not useCallback) that needs to invoke the freshest version of the probe callback even if the component has re-rendered with new dependencies.

  - **L913–953:** `scheduleBrokerHealthReprobe` is a regular function (not useCallback) that schedules background health re-probing with exponential backoff. It: (1) cancels existing retry timer (L917), (2) returns early if unmounted (L920–922), (3) resets backoff counter if the server URL changed (L925–928), (4) picks delay from `BROKER_HEALTH_REPROBE_DELAYS_MS` array (2s, 4s, 8s, max 15s) based on attempt count (L931–935), (5) schedules a setTimeout that re-invokes `probeBrokerHealthRef.current` (L938–952), with guards for unmount, broker switch, and already-verified state (L942–948).

  - **L955–961:** `resetOtpChallengeState` is a `useCallback` that resets all OTP-related state: clears the OTP code value ref, React state for OTP code, `otpRequired` flag, `showOtpField` visibility, and error message. Called when the broker changes or account ID changes.

  - **L963–990:** `updateBrokerId` handles direct user typing in the Broker ID TextInput. It: (1) sets `hasResolvedLoggedOutBrokerDefaultRef` to true (L965), (2) checks if the normalized broker key matches the current one — if so, just updates the ref and state without invalidating health (L972–976), (3) if it's a genuinely different broker, resets OTP state, increments probe counter, clears health verification, resets re-probe attempts, and clears broker URL/logo/warning state (L978–989). The comment at L967–971 explains why this guard exists: onEndEditing re-sends unchanged text on blur, and wiping health state without re-probing would leave LOGIN disabled.

  - **L992–1024:** `selectBrokerOption` is a `useCallback` that applies a complete broker option (ID, server URL, logo URL) and starts health checking. It: (1) checks if the broker key changed from previous and resets OTP if so (L994–997), (2) normalizes and stores the server URL in refs and state (L999–1006), (3) short-circuits if the server is already health-verified (L1009–1016), (4) for new servers: increments probe counter, clears re-probe, clears verification, stores warmed URL, and fires health probe (L1018–1023). Dependencies include all the clear/probe helpers plus `resetOtpChallengeState`.

  - **L1026–1047:** `selectBrokerOptionFromPicker` is a `useCallback` wrapper for picker selections that: (1) marks logged-out default as resolved (L1029), (2) calls `selectBrokerOption` for the core broker switching logic (L1030), (3) checks if the new broker key differs from the last autofilled one (L1032), (4) if different: resets `userEditedPasswordRef`, resolves saved credentials asynchronously, and applies them if still on the same broker (L1033–1045). Uses `.catch(() => undefined)` to suppress credential resolution errors silently.

  - **L1049–1058:** `updateAccountId` updates the Login ID field. It: (1) checks if the trimmed value differs from the current ref value — if so, resets `userEditedPasswordRef` and clears OTP state (L1051–1054), (2) stores the value in the ref and React state (L1055–1056), (3) notifies the autofill reset hook about the field change (L1057).

  - **L1060–1067:** `updateOtpCode` updates the OTP input value in both the ref and React state. Clears the error message if one exists (L1064–1066).

  - **L1069–1075:** `updatePassword` updates the password field. Sets `userEditedPasswordRef.current` to true if the value is non-empty (L1071), stores in ref and state (L1072–1073), and notifies the autofill reset hook (L1074).

  - **L1077–1099:** A `useEffect` that auto-fills saved passwords when the user enters a previously saved Login ID for the selected broker. It: (1) exits early if credentials haven't been checked, broker/login is empty, or user has manually edited the password (L1082–1084), (2) calls `getSavedAccountPassword` asynchronously (L1086), (3) validates the result against current refs to detect races: checks cancellation, saved password existence, user edit flag, login match, broker match, and password mismatch before applying (L1087–1090), (4) applies the saved password to refs, state, and sets `savePassword` to true (L1091–1093), (5) uses `cancelled` flag for cleanup (L1096–1098). Dependencies are `[savedCredentialsChecked, brokerId, accountId]`.

  - **L1101–1120:** Three `update*FromEndEditing` wrapper functions for native `onEndEditing` events on Broker ID, Login ID, and Password TextInputs respectively. These capture the final committed text when the native keyboard/IME dismisses, which may differ from the last `onChangeText` value due to platform-specific text composition behavior. Each simply delegates to the corresponding `update*` function.

  - **L1122–1137:** `brokerOptions` is a `useMemo` that transforms raw `brokerServers` API rows into sorted, deduplicated picker options. It: (1) builds a lowercase Set of pinned broker names from `PINNED_LOGIN_BROKER_NAMES` (L1125), (2) filters out disabled or blank-ID brokers (L1129), (3) sorts with pinned brokers first (priority 0) vs others (priority 1) (L1133–1135), (4) then sorts alphabetically by `broker_name` (with fallback to `broker_id`) using `localeCompare` (L1136–1137). This ensures a consistent, user-friendly broker picker experience.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - `GET {serverUrl}/health` — Broker health probe endpoint. Called via `checkBrokerServerHealth(normalizedServerUrl)`. Response contract: expects HTTP 200 for success; any error triggers warning state and re-probe scheduling.
  - SecureStore key: `rtx5_saved_login` (via `screenCopy.savedLoginKey`) — JSON structure with fields: `broker` (string), `server_url` (string), `logo_url` (string), `login` (string), `pass` (string).
  - `useBrokerServers(true)` — React Query hook that fetches broker server list (endpoint not visible in this slice but implied as a directory API call).
  - `getSavedAccountPassword(brokerId, login)` — SecureStore lookup for per-account saved passwords.
  - `resolveSavedCredentialsForBroker(brokerId)` — Fallback credential resolution function.
  - No WebSocket or Binary TCP endpoints in this slice.

- **Strengths:**
  - **L498, L510:** Synchronous ref-based mutexes (`loginRequestInFlightRef`, `loginSubmitPressGuardRef`) provide robust race condition prevention that React state alone cannot achieve due to async batching.
  - **L634–653:** Monotonically increasing probe counter pattern (L635, L855–856, L873) correctly handles race conditions between overlapping health probes from different sources (picker selection, timer retry, manual typing).
  - **L567–611:** Nested `measureInWindow` callbacks with stale-closure detection (L593) prevent incorrect scroll calculations when focus changes between callback invocations.
  - **L686, L770:** Consistent `cancelled` flag pattern in async effects prevents state updates after unmount.
  - **L736–759:** Null-guard checks before applying resolved credentials (`!brokerIdValueRef.current`, `!passwordValueRef.current`) prevent overwriting user-typed values with autofill data.
  - **L909–911:** The `probeBrokerHealthRef` pattern ensures retry timers always invoke the latest callback version, avoiding stale closures in setTimeout callbacks.
  - **L972–976:** The `normalizeBrokerKey` comparison in `updateBrokerId` prevents unnecessary health re-probing when the same broker's text is re-sent by `onEndEditing`.
  - **L930–935:** Capped exponential backoff with `Math.min` prevents unbounded delay growth.

- **Issues, Bugs & Risks:**
  - **L611:** The empty dependency array `[]` on `keepFocusedFieldVisible` means it never gets recreated. This is intentional for stability but means if the function ever needs to access state variables, it would use stale values. Currently safe because it only reads from refs, but fragile to future changes.
  - **L867–901:** The inner IIFE `probe` captures `brokerHealthProbeRef` by reference. If `brokerHealthProbeRef.current` changes between the time the IIFE starts and when it checks (L873, L883, L890), the stale probe's results are correctly discarded. However, the pattern relies on ref identity being stable across renders — this is correct for `useRef` but worth noting.
  - **L1045:** The `.catch(() => undefined)` silently swallows errors from `resolveSavedCredentialsForBroker`. If SecureStore access fails due to a device security policy change, the user won't see any indication that credential autofill failed.
  - **L1089:** The comparison `(brokerIdValueRef.current ?? brokerId).trim().toLowerCase() !== trimmedBroker.toLowerCase()` is redundant since broker keys are already normalized elsewhere, but the inconsistency could mask normalization bugs.
  - **L1137:** The slice cuts off mid-expression inside the `sort` comparator. The `brokerOptions` memo is incomplete in this slice, meaning the full implementation (including deduplication and endpoint validation mentioned in the L1122 comment) is not visible. This is a slice boundary limitation, not a bug.
  - **General Risk:** The sheer number of refs (L498–565: 20+ refs) creates a complex state management surface. Each ref must be kept in sync with its corresponding state variable, and any missed update could cause subtle bugs. A state reducer pattern might be more maintainable.

- **Recommended Changes & Improvements:**
  - **L1045:** Add a `console.warn` or debug logging in the `.catch(() => undefined)` handler to aid in debugging credential resolution failures on devices with restricted SecureStore access.
  - **Consider consolidating refs into a single `useReducer` or a custom hook** that encapsulates all login form state transitions. This would reduce the surface area for sync bugs and make the state machine more testable.
  - **L583:** `Keyboard.metrics()` is a synchronous call that may not reflect the most recent keyboard state on some Android versions. Consider adding a small delay or using the `keyboardDidChangeFrame` event's `endCoordinates` property directly instead.
  - **L1122–1137:** The `brokerOptions` memo should include deduplication logic (by `broker_id`) to prevent duplicate entries in the picker if the API returns overlapping data. The comment mentions deduplication but it's not visible in this slice — ensure it's implemented in the continuation.
  - **L686–772:** The saved credentials effect should handle the case where `JSON.parse(val)` throws on corrupted SecureStore data more gracefully. Currently the `catch` block (L706–708) silently ignores malformed JSON, but could log a warning for debugging purposes.


---
<!-- chunk:m03-c010 in=10303 out=4462 verified=true -->

## `app/login.tsx` (Lines 1138–1787 of 3135)

- **Purpose:** This file segment contains the core broker-selection and login workflow logic for the RTX5 mobile trading terminal's Login screen. It handles broker directory validation/deduplication, broker health pre-warming, credential snapshotting, and a multi-step `handleLogin` workflow that validates inputs, verifies broker health, dispatches the POST `/auth/login` request, and processes the response (including OTP/2FA challenge handling and defensive response parsing for contract v3).

- **Why We Use It:** This is the central authentication gateway for the entire mobile app. It ensures that only validated, reachable brokers can be selected for login, prevents duplicate submissions, handles the Orrnn Demo broker's special numeric login requirements, and defensively parses login responses that may use different field names across V1 and V2 server deployments. The pre-warming logic (L1290–L1337) specifically exists to reduce perceived login latency on mobile networks by pre-establishing TCP+TLS connections before the user presses LOGIN.

- **Line-by-Line & Comment Walkthrough:**

  - **L1138–L1140:** End of a sort comparator — `a.id - b.id` sorts broker rows by ascending `id` so directory order is deterministic.

  - **L1142–L1144:** A `Set<string>` called `seen` tracks already-processed broker keys to skip duplicate directory rows. `options` is typed `LoginBrokerOption[]` to collect validated broker picker entries.

  - **L1146–L1149:** Iterates over each `broker` row. Calls `resolveBrokerEndpointSet(broker)` to validate REST and WebSocket endpoints. If `!resolution.ok`, the broker is silently skipped (`continue`).

  - **L1150–L1158:** Computes `exactServerUrl` via `normalizeBrokerServerUrl(broker.server_url)`. Then checks whether the exact URL is valid and consistent with the resolved `apiBase` via `isBrokerServerUrlForApiBase`. The comment at L1152 explains that the directory `server_url` is kept exact and the REST API base is `{server_url}/api/v2`. If validation fails, the broker is skipped.

  - **L1160–L1163:** Extracts `brokerIdValue` by trimming `broker.broker_id`, normalizes it into a `key` via `normalizeBrokerKey`. If the key was already seen, skip; otherwise add to the `seen` set.

  - **L1165–L1179:** Pushes a validated `LoginBrokerOption` object into `options`. Fields include `key`, `brokerId`, `brokerName` (with fallback to `brokerIdValue`), `serverUrl`, `logoUrl`, `region`, `protocol`, `endpoints`, and `domain`. Comment at L1176–L1177 explains that branding uses the exact host from the rich-record validator and that domains are never inferred from broker names.

  - **L1182–L1183:** Returns the cleaned `options` array. The `useMemo` depends on `[brokerServers]`.

  - **L1185–L1200:** `selectedBrokerOption` is a `useMemo` that finds the broker option matching the currently entered/selected `brokerId` via `normalizeBrokerKey`. It returns `undefined` if no `selectedKey`.

  - **L1191–L1236:** A `useEffect` handles one-time initial default: if the user opened Login from the public Orrnn Demo guest feed and has no saved credentials, it preselects the Orrnn V2 public demo broker. It uses refs (`hasSavedCredentialsRef`, `hasResolvedLoggedOutBrokerDefaultRef`) and checks `requestedLoggedOutBrokerId !== ORRNN_DEMO_PUBLIC_BROKER_ID`. When conditions are met, it finds the `publicDemoOption` matching the demo broker ID and `ORRNN_DEMO_PUBLIC_GATEWAY_BASE_URL`, clears existing credentials (accountId, password), and calls `selectBrokerOption(publicDemoOption)`. The comment at L1222–L1224 explains the logged-out Demo market is served by Orrnn V2, not the offline legacy host.

  - **L1238–L1243:** Derives `selectedBrokerServerUrl` and `selectedBrokerLogoUrl` from explicit state or the matched directory option. `selectedBrokerLogoUri` uses the verified logo URL directly (comment notes Clearbit Logo API was permanently sunset).

  - **L1245–L1251:** `selectedBrokerLogoFailed` checks if a logo image URL previously errored. `selectedBrokerInitials` computes 2-letter fallback initials via `formatLoginBrokerInitials`.

  - **L1253–L1257:** `isBrokerDirectoryBusy` is true while the broker directory is loading/refreshing. `isBrokerDirectoryUnavailable` is true when the directory finished but returned zero usable brokers.

  - **L1259–L1288:** `brokerDirectoryFailureMessage` is a `useMemo` that translates technical directory fetch errors into user-friendly messages. It pattern-matches error messages via regex: "not configured" → configuration missing, "timed out|abort" → connection timeout, "network|fetch|connection" → unreachable, "broker list unavailable" → unexpected response, "contract|invalid json|schema" → invalid data. Falls back to a generic retry message.

  - **L1290–L1337:** A `useEffect` pre-warms the broker connection (DNS + TCP + TLS) as soon as the screen knows the target server URL. Comment at L1290–L1297 explains this cuts POST `/auth/login` from ~1.1s to ~0.4s on mobile networks. If `selectedBrokerOption?.serverUrl` is empty, it increments the health probe ref, clears verification state. If the verified URL differs from the new server URL, it clears the old verification. If the warmed URL already matches, it skips. Otherwise it calls `probeBrokerHealth(serverUrl)` and optionally `switchTcpBroker`.

  - **L1339–L1343:** A `useEffect` that runs once on mount (`[]` deps) to clear retired legacy SecureStore keys, preventing 7 redundant `SecItemDelete` XPC calls during iOS login session commit.

  - **L1345–L1380:** `resolveBrokerSelectionError` is a `useCallback` that validates whether a typed/selected Broker ID matches a usable broker in the loaded directory. Returns empty string if no candidate key or if matched with a valid serverUrl. Returns specific error messages for: directory still loading, directory unavailable, or typed broker ID not in the list.

  - **L1382–L1386:** Computes `brokerSelectionError` by calling `resolveBrokerSelectionError` with the current broker ID and server URL from refs/state.

  - **L1388–L1390:** Computes `exactSelectedBrokerServerUrl` and mirrors it into `selectedBrokerServerUrlRef.current` for retry timers.

  - **L1392–L1394:** `signUpGate` is computed via `useBrokerSignUpGate(exactSelectedBrokerServerUrl)` — hides sign-up when the broker's `/broker/config` says `registration_enabled:false`.

  - **L1396–L1407:** `isSelectedBrokerHealthVerified` is true only when the selected broker's exact server URL has passed its "/health" check. `isLoginSubmitDisabled` is true when loading, broker selection error exists, or health is not verified. Comment at L1402–L1404 explains this gates only on verified health, not on background re-probes.

  - **L1409–L1432:** A `useEffect` syncs `brokerServerUrl` and `brokerLogoUrl` state whenever a typed Broker ID matches a loaded directory option. It compares current vs. next server/logo URLs and skips if they already match. Updates both refs and React state (`setBrokerServerUrl`, `setBrokerLogoUrl`).

  - **L1434–L1471:** A `useEffect` for `__DEV__` builds that optionally prefill `EXPO_PUBLIC_TEST_*` login credentials if no saved credentials exist and fields are empty. Guards on `DEV_LOGIN_PREFILL_ENABLED`, `savedCredentialsChecked`, `hasSavedCredentialsRef`, `hasAppliedDevDefaultsRef`, and whether any field already has content. Finds the test broker in the directory and populates accountId/password.

  - **L1473–L1507:** `brokerPickerActions` is a `useMemo` that builds action rows for the "Select Broker" bottom sheet. When no brokers are available, shows a disabled "Loading brokers..." or "Retry broker list" row. Otherwise maps every validated broker option into a clickable sheet row with name, subtitle, and `onPress` handler.

  - **L1509–L1536:** `getLoginCredentialsSnapshot` reads the latest committed form values synchronously from refs (falling back to React state). It normalizes the server URL, reads/trimms the broker ID, matches against validated directory options, and returns an immutable `LoginCredentialsSnapshot` with `brokerId`, `serverUrl`, `logoUrl`, `accountId`, `password`, `otpCode`, and `endpoints`.

  - **L1538–L1545:** `handleModalClose` closes the Success/Error modal popup. If the modal type is 'success', it replaces the route with `/(tabs)/quotes`.

  - **L1547–L1552:** `handleLogin` is the core async login workflow. It first guards against duplicate concurrent submissions via `loginRequestInFlightRef.current`.

  - **L1554–L1561:** Unpacks all fields from the captured credentials snapshot: `normalizedBrokerId`, `normalizedServerUrl`, `selectedEndpoints`, `selectedLogoUrl`, `normalizedAccountId`, `currentPassword`, `currentOtpCode`.

  - **L1563–L1570:** Step 1: Ensures Broker ID was provided. If missing, records a journal error event and shows an error modal.

  - **L1572–L1589:** Step 2: Checks that the Broker ID matches a valid broker via `resolveBrokerSelectionError`. If mismatched, records journal event and shows error modal.

  - **L1591–L1611:** Step 3: Verifies that server URL and endpoint set match the broker's REST API base. If invalid, shows "broker login server unavailable" error.

  - **L1613–L1628:** Step 4: If health verification hasn't completed for the normalized server URL, awaits the running (or new) health probe. Sets `loginRequestInFlightRef.current = true` during the probe, then resets in `finally`. Checks `loginMountedRef.current` to stop if the screen unmounted.

  - **L1630–L1649:** Step 5: If health is still not verified after probing, blocks login with "Selected broker is unavailable" error.

  - **L1651–L1662:** Step 6: Ensures both Login ID and Password were entered. Shows error modal if either is missing.

  - **L1664–L1680:** Step 7: For the public Orrnn Demo broker (`ORRNN_DEMO_PUBLIC_BROKER_ID`), requires a positive numeric integer login ID. Validates via `Number.isSafeInteger` and `> 0` check.

  - **L1682–L1694:** If OTP is required but no OTP code is entered, shows a challenge prompt modal and focuses the OTP input ref via `setTimeout`.

  - **L1696–L1703:** Locks in-flight state, reserves an atomic session-commit authorization ticket via `authorizeBrokerSessionCommit()`, creates an `AbortController`, and stores both in `activeLoginAttemptRef.current`.

  - **L1705–L1706:** Tracks `didStartSuccessNavigation` to prevent `finally` from flickering the button spinner after successful navigation.

  - **L1708–L1735:** Kicks off the `loginAPI` POST request. For the Orrnn Demo broker, sends `login` as `Number(numericDemoLogin)` with `broker_id: ORRNN_DEMO_PUBLIC_BROKER_ID`. For other brokers, sends `username` with the exact directory `broker_id` (comment at L1729–L1730 notes `broker_id` is case-sensitive on the server). OTP fields are included as `otp_code`, `totp_code`, and `code` for backward compatibility. Passes `serverUrl` and `signal` from the AbortController.

  - **L1737–L1741:** Sets loading state to true and records a journal event for the login attempt.

  - **L1743–L1745:** Awaits the `loginRequestPromise` response (typed as `any`).

  - **L1747–L1763:** Checks if the response indicates OTP is required via `isLoginOtpRequiredResponse`. If so, sets OTP state, shows a 2FA challenge modal, and focuses the OTP input.

  - **L1765–L1771:** Defensive response parsing: accepts both `access_token` and `token` field names, and both `refresh_token` and `refreshToken`. Comment explains V2 uses `token` + nested `user` while older deployments use flat `access_token` + `account_login`.

  - **L1773–L1776:** Fails closed if the server returned 200 OK without an access token — throws an error.

  - **L1778–L1787:** Reads `accountLogin` via `readLoginAccountLogin` (contract v3: null means no trading account). Account name uses fallback chain: `response.account_name ?? response.accountName ?? response.name ?? ...` (continues beyond this slice).

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **POST `/auth/login`** — The main login endpoint called via `loginAPI()`. Request body varies by broker type:
    - Orrnn Demo: `{ login: number, password: string, broker_id: ORRNN_DEMO_PUBLIC_BROKER_ID, otp_code?, totp_code?, code? }`
    - Other brokers: `{ username: string, password: string, broker_id: string (exact directory value, case-sensitive), otp_code?, totp_code?, code? }`
  - **`/health`** — Broker health probe endpoint (hit by `probeBrokerHealth()`).
  - **`/broker/config`** — Used by `useBrokerSignUpGate` to check `registration_enabled`.
  - **`/account/{login}`** — Referenced in comments as enrichment endpoint after session commit.
  - **Response contracts:** Accepts `access_token` OR `token` for JWT; `refresh_token` OR `refreshToken` for refresh; `account_name` OR `accountName` OR `name` for display name. OTP required response detected via `isLoginOtpRequiredResponse()`.
  - **No WebSocket events** in this slice.
  - **No Binary TCP opcodes** in this slice.

- **Strengths:**
  - **L1142–L1163:** Deduplication via `Set<string>` prevents duplicate broker entries from corrupting the picker.
  - **L1290–L1337:** Pre-warming DNS+TCP+TLS is a well-documented performance optimization that measurably reduces login latency on mobile networks.
  - **L1339–L1343:** Pre-scrubbing legacy SecureStore keys avoids redundant iOS Keychain XPC calls — thoughtful iOS-specific optimization.
  - **L1549–L1552:** Guard against duplicate concurrent login submissions prevents race conditions from double-tap.
  - **L1563–L1611:** Multi-step validation with clear error messages and journal events provides excellent debuggability and user feedback.
  - **L1613–L1628:** Handling the case where health probe is still running during login submission (joining an in-flight probe) is a robust design.
  - **L1696–L1703:** Atomic session-commit authorization ticket pattern prevents stale callbacks from committing after a newer attempt supersedes.
  - **L1765–L1776:** Defensive response parsing handles both V1 and V2 field naming conventions, preventing silent breakage during server migrations.

- **Issues, Bugs & Risks:**
  - **L1745:** `response: any` — Using `any` type for the login response defeats TypeScript's type safety. This should be typed with a discriminated union or at minimum an interface.
  - **L1710–L1716:** Sending `otp_code`, `totp_code`, AND `code` simultaneously (L1712–L1714) is unusual redundancy. If the server processes multiple fields, this could cause unexpected behavior. This should be documented as intentional backward compatibility or cleaned up.
  - **L1665–L1680:** The Orrnn Demo numeric validation only applies to `ORRNN_DEMO_PUBLIC_BROKER_ID` but doesn't validate that `numericDemoLogin` is `NaN` vs. `0` — `Number("")` returns `0`, and `Number.isSafeInteger(0)` passes but `<= 0` check catches it. However, if `normalizedAccountId` is `"12.5"`, `Number("12.5")` is a safe integer? No — `Number.isSafeInteger(12.5)` is `false`, so this is correctly caught.
  - **L1617–L1622:** The `loginRequestInFlightRef` is set to true then immediately false in a `finally` block during the health probe await. If the probe throws, the ref is reset but no error handling beyond the finally is shown — the error propagates unhandled to the caller of `handleLogin`.
  - **L1384:** `brokerIdValueRef.current ?? brokerId` — the nullish coalescing means if the ref is `undefined` (not `null`), it falls through to `brokerId`. This is correct for React refs initialized as `useRef('')` but worth noting.
  - **L1434–L1471:** The DEV prefill effect depends on `[accountId, brokerId, password]` in its dependency array, which means it re-runs every time these values change. While the guard conditions prevent actual re-application, this could cause unnecessary effect executions in development builds.

- **Recommended Changes & Improvements:**
  1. **L1745:** Replace `any` type with a proper response interface (e.g., `LoginResponse | OtpChallengeResponse`) to leverage TypeScript's type narrowing.
  2. **L1710–L1716:** Add a comment explaining which OTP field name is canonical vs. legacy, or consolidate to a single field name if the server supports it.
  3. **L1617–L1622:** Add explicit error handling around the health probe await — if the probe throws, show a user-facing error rather than propagating silently.
  4. **L1434–L1471:** Consider using a `useRef` guard instead of depending on `accountId`, `brokerId`, `password` in the dependency array to avoid unnecessary re-runs.
  5. **General:** The 7-step validation in `handleLogin` is thorough but could benefit from extracting each step into a named validation function for testability and reuse.


---
<!-- chunk:m03-c011 in=8289 out=3109 verified=true -->

## `app/login.tsx` (Lines 1788–2274 of 3135)

- **Purpose:** This file segment contains the tail end of the login submission handler (`handleLogin`), several UI interaction handlers (broker picker, register navigation, press guards), and the beginning of the JSX render tree for the Login screen. It orchestrates broker identity resolution, token commitment, environment classification (demo/real), saved-account persistence, post-login bootstrap, navigation routing, credential storage, and error handling (including OTP challenge detection). The render section lays out the header, broker server picker field with avatar/hint rendering, and structural containers for the login form.

- **Why We Use It:** This is the core authentication flow for RTX5's trading terminal. It handles multi-broker login with session provenance tracking, account environment classification for regulatory compliance (demo vs. real account), secure credential persistence via SecureStore, and deferred post-login work to avoid blocking the UI thread. The pattern exists because mobile trading requires careful handling of race conditions (duplicate taps, stale sessions), broker directory validation, and secure secret management on-device.

- **Line-by-Line & Comment Walkthrough:**

  - **L1788–1793:** Fallback chain for resolving the account display name from the login response. Checks `response.user?.account_name`, then `response.user?.accountName`, then `response.user?.name`, then `response.username`, then `response.user?.username`, defaulting to `'Trader'`. This handles inconsistent API response shapes across different broker backends.

  - **L1795–1796:** Comment explains `expires_at` uses epoch seconds while `expires_in` is the fallback. Calls `resolveLoginExpiresAtIso(response)` to compute an ISO-8601 expiration timestamp for token storage.

  - **L1798–1803:** Validates that the response `broker_id` (or `brokerId`) matches the user's selected broker using case-insensitive comparison via `isSameBrokerId()`. Throws a localized error if mismatched, preventing cross-broker session hijacking.

  - **L1805–1806:** Stores the case-sensitive `selectedEndpoints.brokerId` as the canonical broker identifier for all downstream operations (storage keys, API calls).

  - **L1808–1811:** Looks up the human-readable broker display name from `brokerOptions` array using `normalizeBrokerKey()` for case-insensitive matching against the canonical `canonicalBrokerId`.

  - **L1813–1818:** Calls `resolveLoginServerName()` with multiple fallback sources: `response.server`, `response.broker_server`, `response.brokerServer`, plus `directoryBrokerName` and `canonicalBrokerId`. Resolves a server label to display until background enrichment completes.

  - **L1820–1821:** Converts the account login ID to a string key via `String(accountLogin)` for storage and session state management.

  - **L1823–1825:** Calls `resolveAccountEnvironment(response, true)` to inspect login response fields and determine if the account is demo, real, or unknown. Stores the resolved type in `resolvedAccountType`.

  - **L1827–1831:** Builds a unique composite key `"brokerId:login"` via `buildAccountEnvironmentKey()` to check if this account was previously saved on the device.

  - **L1833–1847:** Searches `useSavedAccounts.getState().accounts` for a matching saved account using the composite key. If found and `accountType !== 'unknown'`, creates a `previousAccountEnvironment` object with the account key, type, source, and `isDemoAccount` boolean flag.

  - **L1849–1855:** Merges prior saved evidence with fresh login-response evidence via `mergeAccountEnvironment()`. The `allowInitialFallback: true` flag permits fallback to defaults when no definitive evidence exists.

  - **L1857–1858:** Extracts `accountType` and `accountEnvironmentSource` from the merged environment result for persistence.

  - **L1860–1861:** Calls `readRawAccountGroup(response)` to extract the MT5 group string (e.g., "EU-Real-1") from the login payload for the saved account row.

  - **L1863–1890:** Calls `commitBrokerSession()` atomically to persist tokens in SecureStore and switch the app's active runtime session. Passes: session object (brokerId, accountLogin, apiBase, feedWsBase, tradeWsBase, feedStatusUrl, servicesDomain, configVersion, investor flag), credentials (accessToken, refreshToken, expiresAt), and account metadata (name, serverName, logoUrl, accountType, accountEnvironmentSource). Uses `commitAuthorization` for race condition protection.

  - **L1892–1893:** Captures `committedProvenance` via `getActiveBrokerSessionProvenance()` to ensure background tasks only apply if this session remains current (prevents stale data persistence).

  - **L1895–1899:** Records a success event in the Terminal Journal with level `'success'` and the account login.

  - **L1901–1926:** Checks for pending trade intent (user tapped Trade/New Order while logged out). If intent exists with a symbol and kind is `'order-ticket'`, `'market-order'`, or `'pending-order'`, navigates to `/trade/order-ticket` with symbol/side/origin params. Otherwise, navigates to `/(tabs)/trade` for general trade-tab intents, or `/(tabs)/quotes` for normal login.

  - **L1928–1930:** Sets `didStartSuccessNavigation = true` to prevent the `finally` block from resetting the loading spinner. Resets OTP challenge state via `resetOtpChallengeState()`.

  - **L1932–2005:** Defers post-login work via `schedulePostLoginWork()`. Inside: upserts saved account (login, name, brokerId, server, serverUrl, logoUrl, accountType, accountEnvironmentSource, optional rawGroup, lastUsedAt, hasCredentials); bootstraps app with `bootstrapApp()` using `committedProvenance` for provenance checking; enriches account profile via `enrichSignedInAccountProfile()` with provenance; invalidates session-scoped React Query caches (`accountDetail`, `brokerConfig`); persists credentials to SecureStore based on `savePassword` toggle (saves both per-account and remembered-login credentials, or clears them).

  - **L2007–2015:** Catches errors, silently ignores if: component unmounted (`!loginMountedRef.current`), request intentionally aborted (`isLoginRequestAbortedError`), or stale session (`isStaleBrokerSessionCommitError`).

  - **L2017–2022:** Redacts sensitive tokens/credentials from error messages using `redactSensitiveString()`, defaulting to `'Invalid credentials'` if error message is empty.

  - **L2024–2039:** Handles OTP challenge errors: sets `otpRequired`, `showOtpField`, `otpErrorMessage`; records error in Terminal Journal; shows error modal with "Two-Factor Authentication" title; focuses OTP input via `setTimeout(() => otpInputRef.current?.focus(), 0)`.

  - **L2042–2048:** Records login failure in Terminal Journal and shows generic error modal with localized "Login Failed" title.

  - **L2049–2063:** Finally block: releases in-flight lock (`loginRequestInFlightRef.current = false`), cancels commit authorization ticket, clears `activeLoginAttemptRef` if authorization matches, resets loading spinner only if navigation didn't start and component is mounted.

  - **L2066–2076:** `releaseLoginSubmitPressGuard()` function: clears existing timer, sets a new timeout of `LOGIN_SUBMIT_PRESS_GUARD_MS` (120ms) to reset `loginSubmitPressGuardRef.current` and timer ref to prevent rapid duplicate taps.

  - **L2078–2095:** `handleLoginPress()` immediate touch-down handler: ignores if request in-flight or press guard active; engages press guard; runs login submission inside `runImmediateAction('login.submit.touch')` telemetry; snapshots credentials via `getLoginCredentialsSnapshot()`; calls `handleLogin(snapshot)`; schedules keyboard dismiss; releases press guard.

  - **L2097–2112:** `handleBrokerPickerPress()` handler: runs inside telemetry; dismisses keyboard; opens broker picker store; if `brokerOptions.length === 0` and not loading/fetching, uses `requestAnimationFrame()` to delay `refetchBrokerServers()` to avoid re-render during sheet opening frame.

  - **L2114–2121:** `handleRegisterAccountPress()` handler: runs inside telemetry; dismisses keyboard; preloads Register screen via `preloadRegisterScreen()`; navigates to `/register-entry`.

  - **L2123–2142:** JSX render begins. Hides Expo Router default header via `Stack.Screen options={{ headerShown: false }}`. Conditionally injects web-specific CSS to override browser autofill highlight boxes using theme colors (`T.bg`, `T.text`) with 5000s transition.

  - **L2144–2167:** `KeyboardAvoidingView` with platform-specific behavior (iOS: padding, Android: height). Header row with back button (`hitSlop` 20px all sides, calls `safeRouterBack(router, '/')`, uses `Ionicons` arrow-back icon) and localized screen title.

  - **L2169–2180:** `ScrollView` with `loginScrollRef`, scroll handlers (`onLayout`, `onContentSizeChange`, `onScroll`), `scrollEventThrottle={16}` (60fps), `keyboardShouldPersistTaps="always"`, iOS-specific `canCancelContentTouches`.

  - **L2182–2197:** Section title container with main heading (`adjustsFontSizeToFit`, `minimumFontScale={0.72}`) and subtitle "Secure access to your broker workspace".

  - **L2199–2234:** Broker Server Field: wrapper View with `brokerFieldRef` and `collapsable={false}` for Android measurement. Input row with broker avatar (conditional Image with `onError` handler setting `brokerLogoFailed` state, or fallback 2-letter initials Text).

  - **L2236–2270:** Broker ID TextInput with custom styling (transparent background, no borders), `onEndEditing={updateBrokerIdFromEndEditing}`, various autofill/accessibility attributes (`importantForAutofill="no"`, `autoComplete="off"`, `textContentType="none"`, `spellCheck={false}`, `autoCorrect={false}`, `disableFullscreenUI={true}`). Inline hint rendering: error state, matched broker option, or directory fetch error.

  - **L2272–2274:** Comment explains health status slot showing "/health" check progress or unavailability warning. `<View style={styles.brokerHealthStatusSlot}>` begins (truncated).

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None directly visible in this slice (URLs are constructed via `selectedEndpoints` object and referenced indirectly through `apiBase`, `feedWsBase`, etc.). References to `/account/{login}` and `/broker/config` endpoints in comments. `/health` endpoint mentioned for broker health checks.

- **Strengths:**
  - Excellent race condition handling via `commitAuthorization` ticket pattern (L1864, L2052-2054) and provenance tracking (L1893).
  - Comprehensive credential redaction via `redactSensitiveString()` and `redactAuthPayload()` (L2018, L1960).
  - Graceful error handling for unmounted components, aborted requests, and stale sessions (L2009-2014).
  - Platform-aware keyboard handling (L2147, L2179) and web-specific autofill overrides (L2130-2141).
  - Deferred post-login work via `schedulePostLoginWork()` prevents UI blocking (L1933).
  - Press guard pattern (L2066-2076, L2081) prevents duplicate submissions.
  - Case-insensitive broker matching with case-sensitive canonical storage (L1800-1806).

- **Issues, Bugs & Risks:**
  - L1948: `hasCredentials: savePassword` may incorrectly persist credential presence flag even if SecureStore write fails silently.
  - L1959-1961: `bootstrapPromise.catch()` logs error but doesn't surface to user or retry mechanism.
  - L2038: `setTimeout(() => otpInputRef.current?.focus(), 0)` is fragile; may not work reliably on all platforms or may cause focus flicker.
  - L2107-2109: `requestAnimationFrame` fallback for broker refetch may not guarantee paint completion on all devices.
  - L2240: Heavy use of `as any` type assertions for Web-specific styles suggests TypeScript friction.

- **Recommended Changes & Improvements:**
  - Add retry logic or user notification for `bootstrapPromise` failures (L1959-1961).
  - Replace `setTimeout(() => otpInputRef.current?.focus(), 0)` with `requestAnimationFrame` or `InteractionManager.runAfterInteractions()` for more reliable focus handling.
  - Add explicit error handling for SecureStore write failures in credential persistence block (L1981-2003).
  - Consider extracting the complex `commitBrokerSession` call into a separate function with its own error boundary for better testability.
  - Add integration tests for the pending trade intent routing logic (L1901-1926) to verify correct parameter passing.


---
<!-- chunk:m03-c012 in=10496 out=4824 verified=true -->

## `app/login.tsx` (Lines 2275–2924 of 3135)

- **Purpose:** This slice covers the rendering of the login form's input fields (Login ID, Password, OTP/2FA), the broker picker trigger button, the Save Password checkbox, the Login submit button, the Register account prompt, a broker picker bottom sheet modal, a success/error modal overlay, and the complete `makeStyles` function that defines all theme-aware styles for the login screen. It is the final visible UI of the authentication flow in RTX5's mobile app.

- **Why We Use It:** This is the primary entry point for traders to authenticate into the RTX5 mobile trading terminal. The login form must handle multiple concerns: numeric account IDs, password masking, optional 2FA, broker server selection via a searchable bottom sheet, credential persistence ("Remember me"), and error/success feedback modals. The styles are dynamically generated from a `ThemeColors` object to support dark/light mode switching and responsive sizing across device widths and font scale settings.

- **Line-by-Line & Comment Walkthrough:**

  - **L2275–2283:** Conditional rendering of broker health status inline hints. If `isBrokerHealthChecking` is true, shows "Checking broker server..." text. If `brokerHealthWarning` is truthy (and not checking), shows the warning message with error styling. Otherwise renders `null`. Uses `styles.brokerInlineHint` and `styles.brokerInlineHintError` for visual styling. The `numberOfLines` prop is 1 for "checking" state and 2 for warning state.

  - **L2284–2285:** Closing tags for parent `<View>` elements wrapping the broker server field block.

  - **L2286–2314:** `LoginBrokerPickerExpandedState` is a render-prop or context provider that passes `brokerPickerExpanded` as a boolean to its child. Inside, a `<Pressable>` triggers the broker picker sheet. It has pressed-state styling, accessibility state that reflects `expanded` and `busy` states (derived from `isBrokerServersLoading || isBrokerServersFetching`). The button conditionally shows either an `ActivityIndicator` spinner (during loading/fetching) or a `chevron-down` Ionicons arrow. The comment explains this spinner/chevron swap signals broker directory fetch state to the user.

  - **L2315–2317:** Closing tags for wrapper `<View>` elements.

  - **L2318–2319:** A spacer/divider `View` between the Broker Server block and the Login ID block, styled with `styles.fieldDivider`.

  - **L2321–2363:** The Login ID field block. A measurable wrapper `<View>` with `ref={loginIdFieldRef}` and `collapsable={false}` (Android-specific, prevents view collapse during animations). Contains a label "Login ID" and a styled input row with a `person-outline` leading icon. The inner `<View>` with `flex: 1, minWidth: 0` conditionally renders a 2px-wide accent-colored fallback caret when `autofillReset.showFieldFallbackCaret('accountId')` is true (simulates a visible cursor for iOS autofill detection workaround). The `<TextInput>` uses `autofillReset.getFieldKey('accountId')` as a dynamic `key` to force re-mount when needed, applies shield styling, tracks focus/blur via `autofillReset.handleFieldFocus/Blur`, uses `onEndEditing` for `updateAccountIdFromEndEditing`, restricts to numeric keyboard, disables autofill/autocorrect, and sets `importantForAutofill="no"`, `textContentType="none"`, `spellCheck={false}`, `autoCorrect={false}`, and `disableFullscreenUI={true}`.

  - **L2365–2366:** Spacer divider between Login ID and Password blocks.

  - **L2368–2415:** Password field block. Measurable wrapper with `ref={passwordFieldRef}`, label "Password", `lock-closed-outline` leading icon, same autofill reset pattern with fallback caret. The `<TextInput>` uses `secureTextEntry={!showPassword}` for masked input, and a `<Pressable>` eye button on the right toggles `showPassword` state to reveal/hide the password. The eye icon alternates between `eye-off-outline` and `eye-outline`. The `hitSlop` is 15 (tighter than other buttons since it's inside a row).

  - **L2417–2418:** Spacer divider below the Password block.

  - **L2420–2477:** Conditional OTP/2FA field block rendered when `showOtpField || otpRequired` is true. The label row includes an optional "Required" badge when `otpRequired` is true. The input has `maxLength={16}`, `autoComplete="one-time-code"`, `textContentType="oneTimeCode"` to enable iOS/Android native OTP autofill. It shows an error message via `otpErrorMessage` styled with `styles.otpErrorText`. A close button (`close-outline` icon) appears only when `!otpRequired` (i.e., the 2FA field is optional), allowing the user to dismiss it by clearing `otpCode`, setting `showOtpField(false)`, and clearing `otpErrorMessage`.

  - **L2478–2493:** When OTP is not required and not shown, renders a toggle row with "Have a 2FA code?" text that, on press, sets `showOtpField(true)` and uses `setTimeout(() => otpInputRef.current?.focus(), 0)` to immediately focus the newly rendered OTP input field.

  - **L2495–2512:** Save Password checkbox implemented as a `<Pressable>` row. Toggles `savePassword` state. Shows either a filled `checkbox` icon in `T.trading.buy.primary` color (checked) or a `square-outline` in `T.textSub` (unchecked). Label text reads "Remember me". This controls whether credentials are stored in SecureStore after successful login.

  - **L2514–2540:** Primary LOGIN submit button. Uses dynamic styles for pressed/disabled state. Fires `handleLoginPress` on press. Uses `activateOnPressIn`/`activateOnTouchStart` for non-iOS platforms for faster touch response. Has `hitSlop`, `pressRetentionOffset`, `latencyLabel`, `journalActionLabel`, `journalActionSource`, and `unstable_pressDelay={0}`. Shows an `ActivityIndicator` with white color while `isLoading`, otherwise displays "LOGIN" text.

  - **L2542–2569:** Conditional "Register an account" prompt rendered only when `signUpGate.any` is truthy. Contains question text "Don't have an account?" and a pressable button "Register an account" that calls `handleRegisterAccountPress`. Has full accessibility props, latency/journal labels, and `unstable_pressDelay={0}` for immediate response.

  - **L2570–2572:** Closing `</View>` for form container and `</ScrollView>` tag.

  - **L2574–2591:** `LoginBrokerPickerSheet` component — a searchable bottom-sheet modal for selecting brokers from the verified broker directory. Receives `store`, `title`, `actions`, `searchable` (conditional on `brokerOptions.length > 0`), `searchPlaceholder`, `detent="large"`, `instantOpen`. The comment explains why `entryMotion="instant"`, `immediateHostHideOnClose`, and `runActionAfterClose={false}` are used: to prevent the picker sheet from reflowing/shrinking when a broker is selected and the login form re-renders with new health/status state.

  - **L2593–2614:** Success/Error modal overlay. Conditionally rendered when `modalState.visible` is true. Contains a full-screen backdrop `Pressable` for dismiss-on-tap-outside via `handleModalClose`. A scrollable modal card with `keyboardShouldPersistTaps="always"` and `canCancelContentTouches` set for iOS. The card shows a circular icon badge (green checkmark for success, red X for error), a title, and a description message. The `maxHeight` is dynamically computed from screen height minus safe area insets.

  - **L2615–2618:** Closing `</KeyboardAvoidingView>` and `</>`, then closing brace of the main component function (`AccountLoginScreen`).

  - **L2620–2627:** Comment block explaining the RTX5 dynamic theme section. `LegacyLoginScreen` is a legacy wrapper component that simply renders `<AccountLoginScreen />` directly, likely for backward compatibility with existing navigation references.

  - **L2629–2650:** `makeStyles` function signature accepts `T: ThemeColors`, `isDark: boolean`, `insets: EdgeInsets`, `width: number`, and `fontScale: number`. Computes theme-dependent values: `pageBg` (theme background), `fieldBg` (glass1 in dark, white in light), `fieldBorder` (theme border in dark, `#DFE7F1` in light), `shadowColor` (black in dark, `T.textDark` in light), `secondaryText` (light blue in dark, trading buy primary in light), and `pageGutter` (20px for screens <360px, 34px otherwise).

  - **L2650–2664:** `StyleSheet.create` begins. `bg` style: full-screen root with `flex: 1`, theme background color, top padding accounting for safe area insets + 8px, and left/right padding from insets. `container` style: `flex: 1` for main ScrollView area.

  - **L2666–2673:** `headerRow` style: horizontal flex row, centered items, 16px horizontal padding, 12px vertical padding. Holds the back button and title.

  - **L2675–2684:** `backBtn` style: 40x40 circular button with 20px border-radius, centered content, 8px right margin, glass1 background color.

  - **L2686–2694:** `headerTitle` style: `flex: 1`, `minWidth: 0`, theme text color, heading font size, medium font weight, zero letter spacing.

  - **L2696–2700:** `scrollContent` style: 20px top padding, bottom padding as `Math.max(36, insets.bottom + 16)` to ensure clearance above the home indicator.

  - **L2702–2711:** `sectionTitleContainer` style: full width, max-width 760px, self-centered, horizontal padding from `pageGutter`, zero top padding, 30px bottom padding. Responsive wrapper for hero title and subtitle.

  - **L2713–2721:** `sectionTitle` style: theme text color, heading font size, 28px line height, semi-semibold weight, left-aligned, zero letter spacing.

  - **L2723–2730:** `sectionSubtitle` style: `T.textSub` color, `FONT_SIZE.lg`, 21px line height, regular weight, 12px top margin.

  - **L2733–2740:** `formContainer` style: full width, max-width 760px, self-centered, `pageGutter` horizontal padding, zero top margin. Contains all input fields and buttons.

  - **L2742–2746:** `fieldBlock` style: 14px bottom margin. Vertical spacing below each labeled field.

  - **L2748–2767:** `inputRow` style: full width, horizontal flex, centered items, 58px minimum height, zero vertical padding, 14px left padding, 12px right padding, zero bottom margin, 1px border with `fieldBorder` color, 8px border-radius, `fieldBg` background, shadow properties (zero opacity in dark mode, 0.035 opacity in light mode, 8px radius, offset 0/3), and `elevation` of 0 in dark mode, 1 in light mode. This creates the card-like input container.

  - **L2769–2774:** `brokerInputRow` style: minimum height as `Math.max(80, Math.ceil(80 * fontScale))`, 12px vertical padding, centered alignment. Taller variant for the Broker Server field to fit inline hints and health status text.

  - **L2776–2784:** `inputLabel` style: theme text color, base font size, 18px line height, medium weight, 8px bottom margin, transparent background.

  - **L2786–2804:** `input` style: `flex: 1`, `minWidth: 0`, theme text color, xl font size, 22px line height, regular weight, zero padding/margin on all sides, `textAlignVertical: 'center'`, transparent background, zero border-width, transparent border color, zero border-radius, zero shadow opacity, zero elevation. Fully borderless base TextInput style.

  - **L2806–2811:** `fieldValueColumn` style: `flex: 1`, `minWidth: 0`, `justifyContent: 'center'`. Used inside the Broker Server field for the vertical stack of TextInput + hint text + health status.

  - **L2813–2818:** `stackedInput` style: height as `Math.max(40, Math.ceil(22 * fontScale + 16))`, minimum height 40px, zero top margin. Font-scale-aware height for single-line Login ID and Password TextInputs.

  - **L2820–2826:** `brokerInput` style: `flex: 0`, height as `Math.max(25, Math.ceil(22 * fontScale + 3))`, minimum height 25px, zero top margin. More compact variant for the Broker ID TextInput stacked above hint text.

  - **L2828–2838:** `brokerPickerBtn` style: 36x36 circular button, centered content, 8px left margin, zero border-width, transparent background. Right-side button for opening the broker picker sheet.

  - **L2840–2843:** `brokerPickerBtnPressed` style: opacity 0.78. Subtle dim when the chevron button is pressed.

  - **L2845–2852:** `brokerInlineHint` style: `T.textSub` color, sm font size, regular weight, 16px line height, 1px top margin. Secondary text showing broker/region match or health check status.

  - **L2854–2857:** `brokerInlineHintError` style: `T.trading.sell.primary` color. Red error color override applied on top of `brokerInlineHint` when broker selection or health fails.

  - **L2859–2864:** `brokerHealthStatusSlot` style: `minHeight: 0`. The comment explains this prevents layout shifts when the status text is empty; the row can grow when a checking/error message is present but won't push content when idle.

  - **L2866–2872:** `fieldDivider` style: zero height, transparent background, zero left margin. Structural divider between field blocks that occupies no visible space.

  - **L2874–2884:** `eyeIconBtn` style: 36x36 circular button, centered content, 8px left margin, transparent background. Touch target for the show/hide password eye icon toggle.

  - **L2886–2891:** `inputLeadingIcon` style: fixed width 32px, centered text alignment, 10px right margin. Ensures leading icons (person/lock) align consistently across input rows.

  - **L2893–2905:** `brokerAvatar` style: 32x32 dimensions, 9px border-radius, centered content, 10px right margin, overflow hidden, transparent background, 1px border with conditional color (rgba white in dark mode, rgba dark in light mode). Container for the broker logo image.

  - **L2907–2911:** `brokerAvatarFallback` style: trading buy primary background color, zero border-width. Applied when the broker has no logo and falls back to showing 2-letter text initials on a solid blue background.

  - **L2913–2924:** `brokerAvatarImage` style: 24x24 dimensions for the inner broker logo `<Image>`. `brokerAvatarInitials` style: white color, xs font size, medium weight, zero letter spacing. Bold white 11px uppercase initials text inside `brokerAvatarFallback`.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This slice contains only UI rendering, styles, and local state management. Backend URL construction and API calls are handled elsewhere in the file (outside this segment).

- **Strengths:**
  - **L2306–2311:** Clean conditional rendering pattern for spinner vs. chevron based on loading state, with clear user feedback.
  - **L2334–2336:** Clever fallback caret implementation for detecting iOS autofill interference, using a positioned absolute overlay.
  - **L2421–2493:** Well-structured conditional OTP field with both optional (dismissible) and required (non-dismissible) modes.
  - **L2514–2540:** The Login button uses `journalActionLabel` and `journalActionSource` for telemetry/journaling, showing production-grade observability.
  - **L2584–2591:** Detailed inline comment explaining the broker picker sheet animation geometry decisions, showing thorough consideration of edge cases.
  - **L2647:** Responsive `pageGutter` that adapts to screen width (<360px threshold) for better mobile ergonomics.
  - **L2770–2774:** Font-scale-aware minimum height calculation for broker input row ensures accessibility across device font settings.
  - **L2859–2864:** The `brokerHealthStatusSlot` with `minHeight: 0` prevents layout shifts — a thoughtful UX detail.

- **Issues, Bugs & Risks:**
  - **L2340:** The `as any` type assertion on the style array bypasses TypeScript type checking. This could mask style configuration errors.
  - **L2387:** Same `as any` type assertion issue on the password input style array.
  - **L2434:** Same `as any` type assertion on the OTP input style array. These assertions suggest the style types don't perfectly match what React Native expects, but the root cause (likely custom style utilities like `getFieldShieldStyle`) isn't addressed.
  - **L2483:** `setTimeout(() => otpInputRef.current?.focus(), 0)` — the zero-delay timeout is a common React Native pattern for focusing a newly mounted element, but it's fragile if the component re-renders between the `setShowOtpField(true)` and the timeout execution.
  - **L2529:** `unstable_pressDelay={0}` — the use of an "unstable" API suggests reliance on internal/undocumented React Native behavior that could break with library updates.
  - **L2535:** Hard-coded `color="#fff"` for the ActivityIndicator. This won't adapt if the button background color changes in future theme variations.
  - **L2601:** `canCancelContentTouches={Platform.OS === 'ios'}` — this is iOS-specific behavior that may cause inconsistent touch handling across platforms in the modal.
  - **L2625–2627:** `LegacyLoginScreen` simply wraps `AccountLoginScreen` without any memoization (`React.memo`). If the legacy wrapper is used in multiple places, unnecessary re-renders could occur.

- **Recommended Changes & Improvements:**
  - Replace `as any` type assertions (L2340, L2387, L2434) with properly typed style helper utilities that return correctly typed `StyleProp<ViewStyle>` objects.
  - Consider using `useEffect` with a dependency on `showOtpField` instead of `setTimeout` for focusing the OTP input (L2483), or use an `onLayout` callback for more reliable focus timing.
  - Extract the hardcoded `#fff` color (L2536) to a theme constant to maintain consistency across theme changes.
  - Add `React.memo` to `LegacyLoginScreen` (L2625) to prevent unnecessary re-renders if it's used in navigation trees.
  - Consider adding `platform: { ios: {}, android: {} }` specific style overrides rather than inline `Platform.OS` conditionals in component props (e.g., L2294–2295, L2521–2522) for better style organization.
  - The `brokerAvatarFallback` at L2907–2911 uses `T.trading.buy.primary` for background but doesn't define font size or weight for the initials text inline — ensure `brokerAvatarInitials` is always applied alongside it in the JSX (would need to verify in the JSX rendering code above this slice).


---
<!-- chunk:m03-c013 in=7888 out=8050 verified=true -->

## `app/login.tsx` (Lines 2925–3135 of 3135)

- **Purpose:** This is the final segment of the login screen file. It contains the bottom half of the `StyleSheet.create()` call, defining styles for: the "Remember me" checkbox row, the solid login button, the registration prompt row, OTP-related styles (error badge, error text, toggle row), and a success/error modal overlay with its internal content elements (icon box, title, description, action button). The file also exports the default route component `SharedAuthenticationEntry`.

- **Why We Use It:** The stylesheet provides a comprehensive, theme-driven visual design for every interactive element on the login screen. The modal overlay pattern provides user feedback for login success/error states. The default export enables Expo Router to mount the screen at the `/login` route path. Using `AuthEntryScreen form="login"` indicates a shared authentication component pattern that can render both login and registration forms from a single reusable component.

- **Line-by-Line & Comment Walkthrough:**
  - **L2925:** Closes a previous style definition with a comma separator. This is the tail end of a style block that preceded the checkbox section.
  - **L2927–2936:** Defines `checkboxRow` — a horizontal flex row for the "Remember me" checkbox and its label. Uses `flexDirection: 'row'`, centers items vertically, aligns to the start of the container, has a small top margin of 2px, bottom margin of 14px for spacing before the login button, and 2px vertical padding for touch target expansion.
  - **L2938–2945:** Defines `checkboxText` — secondary text next to the checkbox. Uses `flexShrink: 1` for responsive text wrapping, `T.textSub` for muted secondary color, base font size, regular weight, and 12px left margin to separate from the checkbox icon.
  - **L2947–2963:** Defines `loginBtn` — the primary login submit button. Full-width with `minHeight: 56` for a large tap target, green background (`T.trading.buy.primary`), 10px border radius, centered content, and a glowing shadow effect using `shadowColor`, `shadowOpacity: 0.3`, `shadowRadius: 16`, and `shadowOffset: { width: 0, height: 8 }`. Android `elevation: 6` provides platform-appropriate depth.
  - **L2965–2968:** Defines `loginBtnPressed` — reduces opacity to 0.85 when the button is actively pressed or disabled, providing tactile feedback.
  - **L2970–2978:** Defines `loginBtnText` — white (#ffffff) label text inside the login button. Uses XL font size, semibold weight, centered alignment, and `flexShrink: 1` for responsive sizing.
  - **L2980–2987:** Defines `registerPromptRow` — a centered wrapping row below the login button for the "Don't have an account? Register an account" prompt. Uses `flexWrap: 'wrap'` to handle narrow screens, centered alignment, and 16px top margin.
  - **L2989–2996:** Defines `registerPromptText` — muted secondary text (`T.textSub`), medium font size, regular weight, centered, with 20px line height for readability.
  - **L2998–3007:** Defines `registerAccountBtn` — touchable wrapper for the "Register an account" inline button. Row layout, centered, `minHeight: 32` for touch target, 6px horizontal padding, 4px left margin to separate from the prompt text, and transparent background.
  - **L3009–3012:** Defines `registerAccountBtnPressed` — opacity 0.82 dim feedback when pressing the register button.
  - **L3014–3020:** Defines `registerAccountText` — bold blue accent text using `secondaryText` color variable, medium font size, and `FONT_WEIGHT.uiSemibold` weight for emphasis.
  - **L3022–3027:** Defines `otpLabelRow` — a horizontal row for OTP field label with `justifyContent: 'space-between'` to position the "Required" badge on the right side, and 8px bottom margin.
  - **L3029–3033:** Defines `otpRequiredBadge` — amber/yellow (#F59E0B) colored "Required" badge text, extra-small font size, semibold weight.
  - **L3035–3037:** Defines `otpInputRowError` — red border color (`T.trading.sell.primary`) applied to the OTP input row when there's a validation error.
  - **L3039–3044:** Defines `otpErrorText` — error message text below the OTP input in red (`T.trading.sell.primary`), small font size, 16px line height, 6px top margin.
  - **L3046–3051:** Defines `otpToggleRow` — right-aligned row for toggling OTP input visibility, with negative top margin (-4px) for tight spacing and 8px bottom margin.
  - **L3053–3057:** Defines `otpToggleText` — toggle link text in accent color (`secondaryText`), medium font size, medium weight.
  - **L3059–3067:** Defines `modalOverlay` — full-screen translucent backdrop (`rgba(0, 0, 0, 0.6)`) shown when `modalState.visible` is true. Uses `StyleSheet.absoluteFillObject` spread for full coverage, centered content, `zIndex: 999` and `elevation: 999` to ensure it renders above all other content.
  - **L3069–3078:** Defines `successModal` — the centered glass dialog box. Width 100% with max 340px, glass background (`T.glass2`), 24px border radius, 1px border (`T.borderMedium`), and shadow effects. Multiple shadow properties are defined inline on a single line (L3077).
  - **L3080–3084:** Defines `successModalContent` — inner content area with 24px padding and horizontal centering for the modal's ScrollView content.
  - **L3086–3095:** Defines `successIconBox` — a 64×64px circular badge (border-radius 32px) with green background (#34C759) for the success checkmark icon, centered content, 16px bottom margin.
  - **L3097–3103:** Defines `successTitle` — bold heading text in the modal, `T.text` color, heading font size, semibold weight, 8px bottom margin.
  - **L3105–3112:** Defines `successDesc` — secondary description text, `T.textSub` color, base font size, centered, 24px bottom margin, 20px line height.
  - **L3114–3121:** Defines `successBtn` — full-width accent button for modal confirmation actions, `T.accent` background, 100% width, 14px vertical padding, 12px border radius, centered content.
  - **L3123–3128:** Defines `successBtnText` — white (#fff) label text inside the success button, XL font size, `FONT_WEIGHT.uiSemibold`.
  - **L3129:** Closes the `StyleSheet.create()` call with `});`.
  - **L3130:** Closes the `useMemo`/`useCallback` or component function that wraps the styles with `}`.
  - **L3132–3133:** Exports the default route component `SharedAuthenticationEntry` as a simple function that renders `<AuthEntryScreen form="login" />`. This maps the `/login` route path to the shared authentication screen component in "login" mode.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is purely a style definition and route export.

- **Strengths:**
  1. **Theme-consistent styling** (L2941, L2950, L2992, L3017, L3030, L3036, L3040, L3054, L3073, L3076, L3091, L3099, L3107, L3116): All colors reference theme tokens (`T.textSub`, `T.trading.buy.primary`, `T.trading.sell.primary`, `T.glass2`, `T.borderMedium`, `T.accent`, `T.text`), ensuring consistency and theme-switching support.
  2. **Typography constants** (L2942, L2975, L3018, L3031, L3041, L3055, L3100, L3108, L3126): Font sizes and weights use named constants (`FONT_SIZE.xl`, `FONT_WEIGHT.semibold`, etc.) rather than magic numbers, improving maintainability.
  3. **Large touch targets** (L2951, L3003): `minHeight: 56` for login button and `minHeight: 32` for register button ensure accessibility compliance.
  4. **Shadow/elevation pattern** (L2958–2962, L3077): Dual shadow definitions (iOS shadow properties + Android elevation) provide cross-platform visual depth.
  5. **Clean route export** (L3133): Simple one-line export delegates to a shared component pattern.

- **Issues, Bugs & Risks:**
  1. **Hardcoded colors** (L3030): `#F59E0B` for the OTP required badge is hardcoded rather than using a theme token, which may break in dark/light theme switching.
  2. **Hardcoded colors** (L3063): `rgba(0, 0, 0, 0.6)` for modal overlay is hardcoded rather than theme-aware.
  3. **Hardcoded colors** (L3074, L3091, L3125): `#ffffff`/`#fff` for button text and icon backgrounds are hardcoded; if the theme changes these colors, they won't adapt.
  4. **Multiple shadow properties on one line** (L3077): `shadowColor`, `shadowOffset`, `shadowOpacity`, `shadowRadius`, and `elevation` are all on a single line, which reduces readability and makes diff-tracking harder.
  5. **No iOS/Android platform distinction for modal overlay** (L3065–3066): `zIndex: 999` and `elevation: 999` may conflict on Android; typically elevation values should be smaller integers (0–15 range in newer RN versions).
  6. **Comment at L3132 is stale** (L3133): The comment says "AuthEntryScreen in 'login' mode" but the actual component is `SharedAuthenticationEntry` — the comment may be misleading about what component is actually rendered.

- **Recommended Changes & Improvements:**
  1. Replace hardcoded `#F59E0B`, `#ffffff`, `#fff` colors with theme tokens for consistency.
  2. Split L3077 shadow properties onto separate lines for better readability and diff tracking.
  3. Consider using lower `elevation` values (e.g., 6–8 range) for the modal overlay on Android to comply with Material Design elevation guidelines.
  4. Ensure `successIconBox` background color is parameterized for error states (red on error vs. green on success) via a prop or conditional style.

---

## `app/mail.tsx` (Lines 1–6 of 6)

- **Purpose:** This file defines the Expo Router screen route for `/mail`. It is a thin wrapper that imports and renders the `MailboxScreen` component from the feature layer.

- **Why We Use It:** Expo Router requires route files in the `app/` directory to map URL paths to screen components. This thin wrapper pattern decouples the routing layer from the feature implementation, allowing the actual `MailboxScreen` to live in `src/features/mail/` and be developed/tested independently. The route file only handles routing concerns.

- **Line-by-Line & Comment Walkthrough:**
  - **L1:** Imports `MailboxScreen` from `../src/features/mail/MailboxScreen` — the actual mailbox feature component that will be rendered at the `/mail` route.
  - **L3:** Defines `MailRoute` as the default export function component — this is the component Expo Router will mount when navigating to the `/mail` path.
  - **L4:** Returns `<MailboxScreen />` — renders the mailbox screen directly with no additional props, wrapper views, or configuration.
  - **L5:** Closing brace for the `MailRoute` function.
  - **L6:** Empty trailing line (standard file ending).

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.

- **Strengths:**
  1. **Minimal boilerplate** (L1–6): The file is as simple as possible — no unnecessary state, no complex logic, just a route-to-component mapping.
  2. **Clear naming** (L3): `MailRoute` clearly identifies its purpose as a route component.
  3. **Proper separation of concerns** (L1): The actual implementation lives in `src/features/mail/` while the route file only handles navigation mapping.

- **Issues, Bugs & Risks:**
  1. **No error boundary** (L1–6): Unlike other route files in the codebase (e.g., `quotes/details.tsx`), this route has no `DeferredRouteModule` wrapper, no fallback UI, and no lazy-loading strategy. If `MailboxScreen` is heavy, the navigation to `/mail` may feel slow.
  2. **No header/navigation configuration** (L1–6): The route does not configure any navigation header, back button behavior, or stack options that might be needed.

- **Recommended Changes & Improvements:**
  1. Consider wrapping with `DeferredRouteModule` if the `MailboxScreen` component is heavy, similar to the pattern used in `quotes/details.tsx`.
  2. Add navigation options configuration if the mail screen requires specific header settings or back button behavior.

---

## `app/news.tsx` (Lines 1–6 of 6)

- **Purpose:** This file defines the Expo Router screen route for `/news`. It is a thin wrapper that imports and renders the `NewsScreen` component from the feature layer.

- **Why We Use It:** Following the same Expo Router pattern as `mail.tsx`, this file maps the `/news` URL path to the `NewsScreen` feature component. The separation allows the news feature to be independently developed while keeping the routing layer clean.

- **Line-by-Line & Comment Walkthrough:**
  - **L1:** Imports `NewsScreen` from `../src/features/news/NewsScreen` — the news feature component rendered at the `/news` route.
  - **L3:** Defines `NewsRoute` as the default export function component — Expo Router mounts this at the `/news` path.
  - **L4:** Returns `<NewsScreen />` — renders the news screen directly without additional configuration or props.
  - **L5:** Closing brace for the `NewsRoute` function.
  - **L6:** Empty trailing line.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.

- **Strengths:**
  1. **Minimal boilerplate** (L1–6): Clean, simple route-to-component mapping with no unnecessary complexity.
  2. **Consistent naming pattern** (L3): `NewsRoute` follows the same naming convention as `MailRoute`, providing consistency across route files.

- **Issues, Bugs & Risks:**
  1. **No error boundary or lazy-loading** (L1–6): Like `mail.tsx`, there is no `DeferredRouteModule` wrapper or fallback UI for a potentially heavy screen component.
  2. **No navigation configuration** (L1–6): No header or stack options are configured for this route.

- **Recommended Changes & Improvements:**
  1. Consider using `DeferredRouteModule` with a lightweight fallback shell if `NewsScreen` is resource-intensive to load.
  2. Add navigation options if the news screen requires specific header configuration.

---

## `app/quotes/details.tsx` (Lines 1–125 of 125)

- **Purpose:** This file defines the Expo Router screen for `/quotes/details` — the Symbol Properties / Quote Details screen that opens when a user taps "Properties" on a symbol. It uses a deferred loading pattern (`DeferredRouteModule`) to show a fast preview shell (`QuoteInfoLaunchShell`) while the full `SymbolDetailsScreen` loads in the background. It also renders an `OrderTicketStackLaunchCover` for smooth Order Ticket transitions.

- **Why We Use It:** The heavy SymbolDetailsScreen component would cause slow navigation if loaded synchronously. The `DeferredRouteModule` pattern provides immediate visual feedback with a preview shell while the real screen loads asynchronously. The `OrderTicketStackLaunchCover` is needed because this route sits above the bottom tabs, covering the tab-level `OrderTicketLaunchHost`, so a route-level cover is required for the "Trade Now" button to feel instant.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–16:** File header comment block explaining the purpose of the file (Expo Router screen for `/quotes/details`), the deferred loading rationale (heavy screen component), and the dual-layer rendering approach (preview shell + Order Ticket cover).
  - **L18–20:** Imports `router` for navigation and `useLocalSearchParams` from `expo-router` to read URL query parameters like `?symbol=EURUSD`. Also imports `Platform` from `react-native` for platform-specific back navigation logic.
  - **L22–23:** Imports `QuoteInfoLaunchShell` — the lightweight preview shell displayed while the full screen loads.
  - **L25–32:** Imports back cover helpers from `quoteInfoLaunchController`: `beginQuoteInfoBackCover` (shows temporary back cover shell and returns a revision ID) and `scheduleQuoteInfoBackCoverRemoval` (removes the cover after the underlying screen paints).
  - **L34–41:** Imports lazy-loading utilities from `quotesRoutePreloads`: `SYMBOL_DETAILS_ROUTE_MODULE_CACHE_KEY` (unique cache name for memory-cached screen module) and `loadSymbolDetailsScreenRoute` (dynamic import function for the heavy screen component).
  - **L43–44:** Imports `OrderTicketStackLaunchCover` for rendering the Order Ticket preview at the route level.
  - **L46–47:** Imports `DeferredRouteModule` wrapper component that renders a fallback UI first and swaps in the lazy-loaded screen when ready.
  - **L49–56:** Imports navigation helpers: `safeRouterBack` (goes back or redirects to fallback) and `scheduleBackNavigationAfterVisualFrame` (waits one frame before popping to avoid lag).
  - **L58–59:** Defines the default export `DetailsRoute` function component — the route component rendered by Expo Router at `/quotes/details`.
  - **L60–61:** Reads the `symbol` query parameter using `useLocalSearchParams<{ symbol?: string }>()` — typed generic ensures TypeScript safety.
  - **L63–64:** Resolves the symbol with a fallback: `symbol || 'EURUSD'` — provides a safe default when no symbol parameter is provided in the URL.
  - **L66–68:** Returns a React Fragment (`<>...</>`) to group the deferred route module and the Order Ticket cover without adding an extra View wrapper.
  - **L70–71:** Renders `DeferredRouteModule` — the wrapper that handles lazy-loading and caching of the heavy screen.
  - **L73–74:** Sets `cacheKey={SYMBOL_DETAILS_ROUTE_MODULE_CACHE_KEY}` — uses the predefined cache key for memory-based module caching.
  - **L76–77:** Sets `load={loadSymbolDetailsScreenRoute}` — provides the dynamic import function for the heavy SymbolDetailsScreen.
  - **L79–80:** Provides the `fallback` prop with `QuoteInfoLaunchShell` — the lightweight preview shown immediately while the full screen loads.
  - **L84–85:** Passes `active` prop to enable live bid/ask tick updates in the preview shell.
  - **L87–88:** Sets `destination="details"` — configures the shell to display the Quote Details layout with SELL/BUY prices.
  - **L90–91:** Passes `symbol={resolvedSymbol}` — displays the correct trading instrument in the preview.
  - **L93–94:** Sets `backLatencyLabel="quoteInfo.route.properties.back"` — performance monitoring tag for measuring Back button response speed.
  - **L96–113:** Defines the `onBack` handler for the preview shell:
    - **L98–101:** Platform check: if iOS or Android, calls `safeRouterBack(router, '/(tabs)/quotes')` and returns early — these platforms handle back navigation natively without the cover shell pattern.
    - **L103:** Calls `beginQuoteInfoBackCover('details', resolvedSymbol)` — places a retained cover shell over the stack and stores the revision number for other platforms (likely web).
    - **L106–112:** Calls `scheduleBackNavigationAfterVisualFrame()` — waits one visual frame, then performs `safeRouterBack` and `scheduleQuoteInfoBackCoverRemoval` to ensure smooth transition.
  - **L118–121:** Renders `OrderTicketStackLaunchCover` — because this route sits above the bottom tabs, it needs its own Order Ticket cover to provide instant "Trade Now" previews.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** 
  - Route: `/quotes/details?symbol=EURUSD` — reads `symbol` query parameter (optional, defaults to "EURUSD").
  - Fallback route: `/(tabs)/quotes` — used as the safe fallback when back navigation fails.

- **Strengths:**
  1. **Deferred loading pattern** (L71–116): Prevents navigation jank by showing a lightweight preview shell while the heavy screen loads asynchronously.
  2. **Module caching** (L74): Uses a predefined cache key for instant reuse of already-loaded screen modules.
  3. **Platform-aware back navigation** (L98–101): Different back navigation logic for iOS/Android vs. other platforms, handling each appropriately.
  4. **Frame-synchronized navigation** (L106–112): Waits for visual frame paint before executing back navigation, preventing visual glitches.
  5. **Performance monitoring** (L94): Includes a latency label for measuring back button response speed.
  6. **Order Ticket stack cover** (L121): Properly handles the "Trade Now" button at the route level for screens above the tab navigator.
  7. **Comprehensive inline comments** (L1–125): Every import, prop, and logic branch is documented with clear explanations.

- **Issues, Bugs & Risks:**
  1. **Platform check redundancy** (L98): The condition `Platform.OS === 'ios' || Platform.OS === 'android'` covers virtually all RN platforms — the else branch (L102–112) may be dead code for web targets only. This is intentional but worth documenting.
  2. **Hardcoded fallback symbol** (L64): `'EURUSD'` is hardcoded as the default symbol — if the app's default instrument changes, this must be updated in multiple route files (`details.tsx`, `market-statistics.tsx`, `properties.tsx`).
  3. **Back latency label consistency** (L94 vs L40 in properties.tsx): Both `details.tsx` and `properties.tsx` use `"quoteInfo.route.properties.back"` — this may cause confusion in performance monitoring since two different routes share the same label.

- **Recommended Changes & Improvements:**
  1. Extract the default fallback symbol `'EURUSD'` into a shared constant to avoid duplication across route files.
  2. Use unique back latency labels for each route (e.g., `"quoteInfo.route.details.back"` vs `"quoteInfo.route.properties.back"`) to avoid performance monitoring confusion.
  3. Consider extracting the repeated back navigation pattern (L98–112) into a shared utility function since the same pattern appears in `market-statistics.tsx` and `properties.tsx`.

---

## `app/quotes/market-statistics.tsx` (Lines 1–111 of 111)

- **Purpose:** This file defines the Expo Router screen for `/quotes/market-statistics` — the Market Statistics screen opened when a user selects "Market Statistics" from a symbol's options. It follows the same deferred loading pattern as `details.tsx` with a preview shell and back cover management.

- **Why We Use It:** The full `MarketStatisticsScreen` is heavy to build, so this route uses `DeferredRouteModule` to show an immediate preview shell (`QuoteInfoLaunchShell`) while loading the real screen in the background. This prevents navigation latency and provides instant visual feedback.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–14:** File header comment block explaining the purpose (Expo Router screen for `/quotes/market-statistics`), the user flow (tap symbol → choose "Market Statistics"), and the deferred loading rationale.
  - **L16–18:** Imports `router` and `useLocalSearchParams` from `expo-router` for URL parameter reading. Imports `Platform` from `react-native` for platform-specific back handling.
  - **L20–21:** Imports `QuoteInfoLaunchShell` — the lightweight preview shell for immediate display.
  - **L23–30:** Imports back cover helpers from `quoteInfoLaunchController`: `beginQuoteInfoBackCover` and `scheduleQuoteInfoBackCoverRemoval` for smooth back transitions.
  - **L32–39:** Imports from `quotesRoutePreloads`: `MARKET_STATISTICS_ROUTE_MODULE_CACHE_KEY` (cache name for this screen) and `loadMarketStatisticsScreenRoute` (dynamic import function for the heavy screen).
  - **L41–42:** Imports `DeferredRouteModule` wrapper component.
  - **L44–51:** Imports navigation helpers: `safeRouterBack` and `scheduleBackNavigationAfterVisualFrame`.
  - **L53–54:** Defines the default export `MarketStatisticsRoute` function component.
  - **L55–56:** Reads the `symbol` query parameter using `useLocalSearchParams<{ symbol?: string }>()`.
  - **L58–59:** Resolves symbol with fallback to `'EURUSD'`.
  - **L61–62:** Returns the `DeferredRouteModule` wrapper.
  - **L65–66:** Sets `cacheKey={MARKET_STATISTICS_ROUTE_MODULE_CACHE_KEY}` for module caching.
  - **L68–69:** Sets `load={loadMarketStatisticsScreenRoute}` for dynamic screen import.
  - **L71–72:** Provides the `fallback` prop with `QuoteInfoLaunchShell`.
  - **L76–77:** Passes `active` prop for live bid/ask tick updates.
  - **L79–80:** Sets `destination="market-statistics"` — configures the shell to show BID/ASK and Session Statistics layout.
  - **L82–83:** Passes `symbol={resolvedSymbol}` for the correct instrument display.
  - **L85–86:** Sets `backLatencyLabel="quoteInfo.route.marketStatistics.back"` — performance monitoring tag.
  - **L88–105:** Defines the `onBack` handler:
    - **L90–93:** iOS/Android platform check — uses `safeRouterBack` directly and returns early.
    - **L95:** Calls `beginQuoteInfoBackCover('market-statistics', resolvedSymbol)` — places cover shell for other platforms.
    - **L98–104:** `scheduleBackNavigationAfterVisualFrame()` — frame-synchronized back navigation with cover removal.
  - **L106–110:** Closing tags for the component JSX and function.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - Route: `/quotes/market-statistics?symbol=EURUSD` — reads `symbol` query parameter (optional, defaults to "EURUSD").
  - Fallback route: `/(tabs)/quotes`.

- **Strengths:**
  1. **Consistent pattern** (L54–110): Follows the same deferred loading pattern as `details.tsx`, providing a consistent user experience.
  2. **Proper caching** (L66): Uses dedicated cache key for this screen's module.
  3. **Performance monitoring** (L86): Unique latency label for this specific route.
  4. **Platform-aware navigation** (L90–93): Correct platform-specific back handling.

- **Issues, Bugs & Risks:**
  1. **Code duplication** (L88–105): The `onBack` handler is nearly identical to the one in `details.tsx` and `properties.tsx` — this violates DRY principles and increases maintenance burden.
  2. **No OrderTicketStackLaunchCover** (L108–110): Unlike `details.tsx`, this route does not render `OrderTicketStackLaunchCover`. If the Market Statistics screen has a "Trade Now" button, the Order Ticket preview may not appear.
  3. **Hardcoded default symbol** (L59): Same `'EURUSD'` hardcoding issue as `details.tsx`.

- **Recommended Changes & Improvements:**
  1. Extract the `onBack` handler pattern into a shared factory function to reduce code duplication across quote info routes.
  2. Verify whether `OrderTicketStackLaunchCover` is needed here (if the screen contains trading actions).
  3. Extract the default symbol fallback into a shared constant.

---

## `app/quotes/properties.tsx` (Lines 1–57 of 57)

- **Purpose:** This file defines the Expo Router screen for `/quotes/properties` — the Symbol Properties / Contract Specification screen. It follows the same deferred loading pattern as `details.tsx` and `market-statistics.tsx`.

- **Why We Use It:** This route allows users to view contract specifications and symbol properties. Like other quote detail screens, it uses `DeferredRouteModule` to show a fast preview shell while the full screen loads asynchronously.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–7:** File header comment block — explains the purpose (Symbol Properties / Contract Specification screen), the user flow (opened from Quotes or Quote Details), and the route path.
  - **L9–10:** Imports `router` and `useLocalSearchParams` from `expo-router`, and `Platform` from `react-native`.
  - **L12:** Imports `QuoteInfoLaunchShell` for the lightweight preview.
  - **L13–16:** Imports `beginQuoteInfoBackCover` and `scheduleQuoteInfoBackCoverRemoval` from the quote info launch controller.
  - **L17–20:** Imports `SYMBOL_PROPERTIES_ROUTE_MODULE_CACHE_KEY` and `loadSymbolPropertiesScreenRoute` from `quotesRoutePreloads`.
  - **L21:** Imports `DeferredRouteModule` wrapper component.
  - **L22–25:** Imports `safeRouterBack` and `scheduleBackNavigationAfterVisualFrame` navigation helpers.
  - **L27:** Defines the default export `PropertiesRoute` function component.
  - **L28:** Reads the `symbol` query parameter using `useLocalSearchParams<{ symbol?: string }>()`.
  - **L29:** Resolves symbol with fallback to `'EURUSD'`.
  - **L31–55:** Returns the `DeferredRouteModule` with cache key, load function, and fallback shell.
  - **L33:** Sets `cacheKey={SYMBOL_PROPERTIES_ROUTE_MODULE_CACHE_KEY}`.
  - **L34:** Sets `load={loadSymbolPropertiesScreenRoute}`.
  - **L35–53:** Provides `fallback` prop with `QuoteInfoLaunchShell`:
    - **L37:** `active` prop for live tick updates.
    - **L38:** `destination="properties"` — configures the shell for properties layout.
    - **L39:** `symbol={resolvedSymbol}` — passes the trading instrument.
    - **L40:** `backLatencyLabel="quoteInfo.route.properties.back"` — performance monitoring tag.
    - **L41–51:** `onBack` handler — identical pattern to `details.tsx` and `market-statistics.tsx` with platform check, cover shell management, and frame-synchronized navigation.
  - **L54–56:** Closing tags for the component.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - Route: `/quotes/properties?symbol=EURUSD` — reads `symbol` query parameter (optional, defaults to "EURUSD").
  - Fallback route: `/(tabs)/quotes`.

- **Strengths:**
  1. **Consistent pattern** (L27–56): Follows the established deferred loading pattern used across all quote info routes.
  2. **Minimal code** (L1–57): The file is compact and focused, with only the necessary imports and configuration.
  3. **Fewer inline comments than sibling files** (L27–56): The stripped-down comment style suggests this file was created by developers familiar with the pattern, reducing boilerplate.

- **Issues, Bugs & Risks:**
  1. **Back latency label conflict** (L40): Uses `"quoteInfo.route.properties.back"` — this is the SAME label used in `details.tsx` (L94), which means performance monitoring cannot distinguish between back presses on the Details route vs. the Properties route. This is a significant monitoring issue.
  2. **No OrderTicketStackLaunchCover** (L54–56): Like `market-statistics.tsx`, this route does not render `OrderTicketStackLaunchCover`. If the Properties screen has trading actions, this is a missing feature.
  3. **Code duplication** (L41–51): The `onBack` handler is duplicated from `details.tsx` and `market-statistics.tsx`.
  4. **Hardcoded default symbol** (L29): `'EURUSD'` hardcoded fallback.

- **Recommended Changes & Improvements:**
  1. **Fix the back latency label** (L40): Change to a unique label like `"quoteInfo.route.symbolProperties.back"` to avoid collision with `details.tsx`'s identical label.
  2. Extract the `onBack` handler into a shared factory function across all three quote info routes (`details.tsx`, `market-statistics.tsx`, `properties.tsx`).
  3. Extract default symbol constant.
  4. Verify if `OrderTicketStackLaunchCover` is needed for trading actions from this screen.


---
<!-- chunk:m03-c014 in=9570 out=4550 verified=true -->

## `app/register-entry.tsx` (Lines 1–597 of 597)

- **Purpose:** This file defines the Expo Router screen for the `/register-entry` route, which handles the user flow of registering a new Demo trading account. It provides two components: `LegacyRegisterEntryScreen` (a retained handoff wrapper with preview covers and lazy-loaded registration form) and `SharedAuthenticationEntry` (the active default export using the unified `AuthEntryScreen` in "demo" mode).

- **Why We Use It:** This pattern exists to provide a smooth visual transition during the registration flow. The `LegacyRegisterEntryScreen` uses placeholder previews (`RegisterHandoffPreview`) and root-level launch covers (`registerLaunchController`) to prevent visual flash when users navigate between Broker Detail and the Registration form. The unified `SharedAuthenticationEntry` default export consolidates the registration flow into a single reusable component.

---

- **Line-by-Line & Comment Walkthrough:**

  - **L1–16:** File header comment block explaining the file's purpose and structure. Documents that the active default export is `SharedAuthenticationEntry` rendering `AuthEntryScreen` in demo mode, and that `LegacyRegisterEntryScreen` is a retained legacy wrapper with fast handoff preview behavior.

  - **L18–19:** Imports `AuthEntryScreen` from the auth feature module, which renders the unified demo/login authentication flow.

  - **L21–22:** Imports `useIsFocused` from `@react-navigation/native` to detect whether this screen is currently visible on top of the navigation stack.

  - **L24–25:** Imports `Stack` (for hiding default navigation header), `router` (for navigation operations), and `useLocalSearchParams` (for reading URL query parameters) from `expo-router`.

  - **L27–28:** Imports React for using hooks (`useState`, `useRef`, `useCallback`, `useEffect`, `useLayoutEffect`) and JSX.

  - **L30–31:** Imports `BackHandler` for Android hardware back button interception, `StyleSheet` for styling, `GestureResponderEvent` type for touch events, and `View` container component.

  - **L33–43:** Imports broker detail launch preview helpers:
    - `brokerDetailLaunchController`: Tracks broker detail preview visibility and selected broker.
    - `hideBrokerDetailLaunch`: Hides the Broker Detail launch preview when registration route appears.
    - `showBrokerDetailReturnLaunch`: Re-shows Broker Detail preview before popping back for seamless transitions.

  - **L45–46:** Imports `RegisterHandoffPreview` — a lightweight placeholder UI shown while the full registration form loads.

  - **L48–49:** Imports `subscribeRegisterScreenReady` — a subscription helper that fires when the real Register screen has painted and is ready to be revealed.

  - **L51–52:** Imports `getPreloadedRegisterScreen` and `preloadRegisterScreen` — helpers that return cached Register screen components or initiate background preloading.

  - **L54–70:** Imports launch cover coordination helpers:
    - `hideRegisterLaunch`: Immediately hides root-level Register launch cover for a specific revision.
    - `markRegisterLaunchRouteMounted`: Tells launch controller this route mounted and checks for pending back requests.
    - `registerLaunchController`: Controller holding latest Register launch cover state.
    - `requestRegisterLaunchBack`: Notifies launch controller of back tap and returns navigation action.
    - `scheduleRegisterLaunchCoverRemoval`: Removes root-level Register launch cover after real form paints.

  - **L72–79:** Imports safe back-navigation utilities:
    - `safeRouterBack`: Goes back if history exists, or redirects to fallback route.
    - `scheduleBackNavigationAfterVisualFrame`: Waits for next visual frame before popping to ensure smooth transitions.

  - **L81–82:** Defines TypeScript type alias `RegisterScreenComponent` for a React component with no required props.

  - **L85:** Defines constant `REGISTER_ENTRY_FORM_IMPORT_DELAY_MS = 0` — delay before importing registration form when scheduled on a timer.

  - **L88:** Defines constant `REGISTER_ENTRY_PREVIEW_READY_HIDE_DELAY_MS = 0` — delay before hiding preview shell after real form reports ready.

  - **L90–91:** Defines constant `REGISTER_ENTRY_PREVIEW_FALLBACK_HIDE_DELAY_MS = 3200` — safety timeout to prevent preview cover from staying stuck if ready notification is missed.

  - **L93–94:** Defines constant `REGISTER_BACK_FALLBACK_HREF = '/(tabs)/settings'` — fallback route when pressing Back with no navigation history.

  - **L96–99:** Comment block introducing `LegacyRegisterEntryScreen` as a legacy wrapper component displaying a fast preview shell.

  - **L100:** Function declaration for `LegacyRegisterEntryScreen()` component.

  - **L101–102:** `const isScreenFocused = useIsFocused()` — checks whether this screen currently owns navigation focus.

  - **L104–111:** `useLocalSearchParams` destructures optional URL query parameters:
    - `origin?: string`: Name of the screen that opened this route (e.g., 'broker-detail').
    - `registerLaunchRevision?: string`: Numeric launch ID as URL text matching root Register launch cover revision.

  - **L113–114:** `const returnsToBrokerDetail = origin === 'broker-detail'` — determines if Back should return to Broker Detail.

  - **L116–117:** `const parsedRegisterLaunchRevision = Number(registerLaunchRevision)` — converts string query parameter to number for comparison.

  - **L119–120:** `const registerLaunchSnapshot = registerLaunchController.getSnapshot()` — reads current state from Register launch controller.

  - **L122–136:** Complex conditional expression determining `rootLaunchRevision`:
    - Must have arrived from Broker Detail (`returnsToBrokerDetail`).
    - Parsed revision must be a valid integer (`Number.isInteger(parsedRegisterLaunchRevision)`).
    - Root-level launch cover must be visible (`registerLaunchSnapshot.visible`).
    - Cover's revision must match URL parameter revision.
    - Returns `parsedRegisterLaunchRevision` if all conditions match, otherwise `null`.

  - **L138–139:** `const [RegisterScreen, setRegisterScreen] = React.useState<RegisterScreenComponent | null>(null)` — stores dynamically loaded Register component in state.

  - **L141–142:** `const [previewVisible, setPreviewVisible] = React.useState(true)` — tracks whether local placeholder preview should stay visible.

  - **L144–145:** `const [rootPreviewActive, setRootPreviewActive] = React.useState(rootLaunchRevision !== null)` — tracks whether root-level launch preview is active.

  - **L147–148:** `const loadRegisterTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)` — ref for mount timer ID.

  - **L150–151:** `const readyHideTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)` — ref for ready-hide timer ID.

  - **L153–154:** `const fallbackHideTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)` — ref for 3.2-second safety fallback timer ID.

  - **L156–157:** `const loadRegisterFrameRef = React.useRef<number | null>(null)` — ref for animation frame ID.

  - **L159–160:** `const readyUnsubscribeRef = React.useRef<(() => void) | null>(null)` — ref for ready-state subscription cleanup function.

  - **L162–163:** `const loadCancelledRef = React.useRef(false)` — ref flag set true when screen unmounts to prevent stale callbacks.

  - **L165–166:** `const registerScreenLoadedRef = React.useRef(false)` — ref flag tracking whether RegisterScreen has been mounted.

  - **L168–169:** `const backNavigationStartedRef = React.useRef(false)` — ref guard preventing duplicate Back navigations.

  - **L171–217:** `clearHandoffTimers` callback that cancels all pending timers and subscriptions:
    - Lines 174–180: Clear `loadRegisterTimerRef` if set.
    - Lines 183–189: Clear `readyHideTimerRef` if set.
    - Lines 192–198: Clear `fallbackHideTimerRef` if set.
    - Lines 201–207: Cancel `loadRegisterFrameRef` animation frame if set.
    - Lines 210–216: Call and clear `readyUnsubscribeRef` if set.

  - **L219–224:** `scheduleRegisterScreenMount` callback signature accepting `screenComponent` and optional `options` with `immediate` flag.

  - **L225–228:** Early return if `loadCancelledRef.current` is true (user pressed Back or left screen).

  - **L230–245:** Inner `mountScreen` helper function:
    - Clears `loadRegisterTimerRef.current` (line 233).
    - Double-checks `loadCancelledRef.current` (lines 236–238).
    - Sets `registerScreenLoadedRef.current = true` (line 241).
    - Uses function syntax `setRegisterScreen(() => screenComponent)` to avoid treating component as state updater (line 244).

  - **L247–252:** If `options?.immediate` is true, mount immediately and return early (preloaded module path).

  - **L254–261:** `scheduleMountTimer` helper that schedules `mountScreen` after `REGISTER_ENTRY_FORM_IMPORT_DELAY_MS`.

  - **L263–268:** If `requestAnimationFrame` available, queue mount timer on next animation frame.

  - **L270–271:** Fallback for environments without `requestAnimationFrame`: start mount timer immediately.

  - **L274–311:** `finishRootLaunchBack` callback for Back navigation with root launch cover:
    - Lines 277: Guard against duplicate Back navigation via `backNavigationStartedRef`.
    - Lines 280–283: Verify revision matches and broker selection exists.
    - Lines 286–292: Lock Back navigation, cancel lazy load, clear timers.
    - Lines 295–298: Show Broker Detail return preview, hide Register launch cover.
    - Lines 301–310: Schedule back navigation after visual frame with fallback to `/settings/broker-detail`.

  - **L313–334:** `useLayoutEffect` for focus-triggered coordination:
    - Lines 316: Only run when screen is focused.
    - Lines 319–328: If root launch revision exists, mark route mounted and handle back-requested state.
    - Lines 331–333: Hide Broker Detail launch cover if visible.

  - **L336–452:** Main `useEffect` for loading Register screen and handling ready events:
    - Lines 339–341: Skip if screen not focused.
    - Lines 344–353: Reset flags and set preview visibility states.
    - Lines 356–398: Subscribe to Register screen ready event with revision filtering, clear fallback timer, schedule preview hide.
    - Lines 400–413: Check for preloaded screen module and mount immediately or start preload.
    - Lines 415–442: Safety fallback timer that handles stuck preview cover scenario after 3.2 seconds.
    - Lines 444–451: Cleanup function setting `loadCancelledRef` and calling `clearHandoffTimers`.

  - **L454–512:** `startBackToOrigin` callback for Back navigation:
    - Lines 457–459: Guard against duplicate navigation.
    - Lines 462–464: Lock navigation and cancel lazy load.
    - Lines 467–487: Handle root launch revision cases with `requestRegisterLaunchBack`.
    - Lines 490–506: Handle Broker Detail return with preview cover.
    - Lines 508–511: Default fallback to `REGISTER_BACK_FALLBACK_HREF`.

  - **L514–524:** `handleBack` touch handler:
    - Lines 517–518: Prevent default event behavior.
    - Lines 520–521: Stop event propagation.
    - Lines 523–524: Call `startBackToOrigin`.

  - **L526–542:** `useEffect` for Android hardware Back button interception:
    - Lines 529: Only register listener when focused.
    - Lines 532–538: Register `hardwareBackPress` listener that calls `startBackToOrigin` and returns `true`.
    - Lines 540–541: Cleanup subscription on unmount.

  - **L544–549:** Conditional render: return `null` if screen is not focused (preserve state, remove native tree).

  - **L551–579:** JSX return structure:
    - Lines 553–555: Fragment wrapper with `Stack.Screen` hiding header.
    - Lines 557–558: `View` container with screen styles.
    - Lines 559–560: Conditional render of `RegisterScreen` component.
    - Lines 562–576: Conditional render of `RegisterHandoffPreview` with `onBack` handler and telemetry label.

  - **L582–592:** Static `StyleSheet.create` with `screen` style (flex: 1, backgroundColor: '#F2F4F8').

  - **L594–595:** Default export `SharedAuthenticationEntry` returning `<AuthEntryScreen form="demo" />`.

  - **L596–597:** Empty lines at end of file.

---

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - Fallback navigation route: `/(tabs)/settings` (line 94)
  - Fallback pathname for broker detail: `/settings/broker-detail` (lines 305, 500)
  - No direct REST/API endpoints in this slice; navigation routes only.

---

- **Strengths:**
  1. **Robust Timer Cleanup (L171–217):** Comprehensive `clearHandoffTimers` callback cancels all five distinct timer/ref types preventing memory leaks and stale callbacks.
  2. **Cancellation Guard Pattern (L162–163, L225–228):** `loadCancelledRef` flag prevents race conditions where async callbacks fire after unmount or navigation.
  3. **Double-Guard for Back Navigation (L168–169, L277, L457–459):** `backNavigationStartedRef` prevents duplicate pop operations from rapid back taps.
  4. **Revision-Based Filtering (L356–363):** Ready event subscription filters out stale events using revision comparison to prevent incorrect cover state changes.
  5. **Safety Fallback Timeout (L91, L415–442):** 3.2-second fallback timer ensures preview covers don't trap users indefinitely if the ready event fails to fire.
  6. **Function-Syntax State Update (L244):** `setRegisterScreen(() => screenComponent)` avoids React treating the component as a state updater function.
  7. **Conditional Render Optimization (L547–549):** Returns `null` when unfocused, preserving component state while removing native tree overhead.

---

- **Issues, Bugs & Risks:**
  1. **Potential Memory Leak in Effect Dependency (L452):** The `useEffect` at L337 includes `scheduleRegisterScreenMount` in its dependency array, but `scheduleRegisterScreenMount` is a `useCallback` with empty deps `[]` (L272), making it stable. However, if `scheduleRegisterScreenMount` were ever changed to depend on other state, this could cause re-subscription issues.
  2. **Missing Error Handling for Module Preload (L409–412):** The `preloadRegisterScreen().then()` has no `.catch()` handler. If the dynamic import fails, the promise rejection would be unhandled.
  3. **Complex Conditional Logic (L123–136):** The `rootLaunchRevision` calculation with five chained conditions using `&&` operators is difficult to read and debug. A multi-line if-statement or helper function would improve maintainability.
  4. **Hardcoded Color Value (L590):** The background color `'#F2F4F8'` is hardcoded rather than using a theme variable or design token system.
  5. **Unused Code Path (L547–549 vs L551–579):** The comment at L544–546 states "remove the loaded registration form from the native tree until this route owns focus again" but the component still renders `RegisterScreen` when focused — this is correct behavior, but the comment could be clearer.
  6. **No Teardown for Root Launch Cover Race (L324–327):** If `markRegisterLaunchRouteMounted` returns `'back-requested'`, `finishRootLaunchBack` is called, but the main `useEffect` at L337 will still execute afterward since it depends on `isScreenFocused`, potentially creating conflicting state updates.

---

- **Recommended Changes & Improvements:**
  1. **Add Error Handling for Preload (L409–412):** Add `.catch()` to the `preloadRegisterScreen()` promise chain:
     ```typescript
     void preloadRegisterScreen().then((screenComponent) => {
       scheduleRegisterScreenMount(screenComponent, { immediate: true });
     }).catch((error) => {
       console.error('Failed to preload RegisterScreen:', error);
       // Optionally show error state or retry
     });
     ```

  2. **Extract Revision Logic to Helper (L122–136):** Create a pure helper function for clarity:
     ```typescript
     function calculateRootLaunchRevision(
       returnsToBrokerDetail: boolean,
       parsedRegisterLaunchRevision: number,
       registerLaunchSnapshot: RegisterLaunchSnapshot
     ): number | null {
       if (!returnsToBrokerDetail) return null;
       if (!Number.isInteger(parsedRegisterLaunchRevision)) return null;
       if (!registerLaunchSnapshot.visible) return null;
       if (registerLaunchSnapshot.revision !== parsedRegisterLaunchRevision) return null;
       return parsedRegisterLaunchRevision;
     }
     ```

  3. **Use Design Token for Background Color (L590):** Replace `'#F2F4F8'` with a theme constant:
     ```typescript
     backgroundColor: Theme.colors.background.surface,
     ```

  4. **Add Effect Race Condition Guard (L324–327):** After calling `finishRootLaunchBack`, set a flag to skip subsequent effects:
     ```typescript
     if (mountResult === 'back-requested') {
       finishRootLaunchBack(rootLaunchRevision);
       return; // Effect chain terminates here
     }
     ```

  5. **Document the Unfocused Render Behavior (L547–549):** Clarify the comment:
     ```typescript
     // When unfocused, return null to preserve state in memory while removing 
     // the component from the native view tree for performance optimization.
     // State is restored when focus returns.
     ```

  6. **Consider Consolidating Legacy and Active Exports:** If `LegacyRegisterEntryScreen` is truly deprecated, consider removing it or adding `@deprecated` JSDoc annotation to encourage migration to `SharedAuthenticationEntry`.


---
<!-- chunk:m03-c015 in=10535 out=6739 verified=true -->

## `app/register.tsx` (Lines 1–650 of 2425)

- **Purpose:** This file implements the `/register` route in the RTX5 mobile trading terminal. It is the Demo Account registration screen where new or guest users fill in personal details (name, email, phone, master password, initial virtual balance, demo account group) to instantly open and sign into a live-quoted Demo trading account. The file sets up the component structure, imports, constants, state management hooks, refs for lifecycle management, keyboard avoidance, picker guards, back-navigation coordination, and query hooks for backend data (demo status, demo groups, broker servers). It represents the "setup" half of the component — the rendered JSX and submit handler logic would appear in subsequent lines beyond 650.

- **Why We Use It:** This is the primary user onboarding conversion point for demo/trial users. It uses deferred query patterns (`useDeferredActiveFlag`) to prioritize first paint, session commit coordination (`BrokerSessionCommitAuthorization`) for race-free account creation, auto-login into the newly provisioned MT5 demo account, and sophisticated launch-cover transitions for smooth UX when navigated from Broker Detail. The screen also supports i18n, theming, and safe-area insets for production-grade cross-platform rendering.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–22:** File header comment block. Describes the file's role: implements the `/register` route for Demo Account registration. Lists three key features: (1) Fast First Paint & Deferred Queries — form shell paints immediately, notifies handoff cover, defers network queries; (2) Real-Time Password Strength & Validation — email format, phone digits, balance, Terms checkbox; (3) End-to-End Demo Provisioning + Auto-Login — calls `POST /api/v1/public/demo-account`, signs into the new MT5 login, commits encrypted session, saves account, resumes pending trade intent.

  - **L24–25:** Imports `AuthEntryScreen` from `../src/features/auth/AuthEntryScreen`. This is the unified auth entry wrapper that the default export at the file bottom will render — the `LegacyRegisterScreen` is the inner implementation.

  - **L27–28:** Imports `FastPressable` (aliased as `Pressable`) from `../src/ui/components/FastPressable`. Used for instant touch-down responsiveness on Back button, pickers, and submit button — an optimization over standard `Pressable`.

  - **L30–31:** Imports `Stack` (to hide default top bar), `router` (navigation), and `useLocalSearchParams` (URL query params like `origin` and `registerLaunchRevision`) from `expo-router`.

  - **L33–34:** Imports `useIsFocused` from `@react-navigation/native` — used to drop the heavy form tree when another screen covers this route.

  - **L36–37:** Imports React and `useState` for managing form inputs, pickers, and loading state.

  - **L39–55:** Bulk React Native imports: `ActivityIndicator`, `Alert`, `Keyboard`, `KeyboardAvoidingView`, `GestureResponderEvent` type, `Linking`, `LayoutChangeEvent` type, `Platform`, `ScrollView`, `StyleSheet`, `Text`, `TextInput`, `View`, `useWindowDimensions`. These provide the form UI primitives, keyboard avoidance, alert dialogs, and responsive sizing.

  - **L57–58:** Imports `Ionicons` from `@expo/vector-icons/Ionicons` — used for icons inside form fields, password eye toggle, and checkboxes.

  - **L60–61:** Imports `Svg` and `Path` from `react-native-svg` — draws a crisp custom vector Back arrow in the top header.

  - **L63–64:** Imports `LinearGradient` from `expo-linear-gradient` — renders the blue gradient background on the "Register a demo account" button.

  - **L66–67:** Imports `useSafeAreaInsets` and `EdgeInsets` type from `react-native-safe-area-context` — ensures headers and scroll padding clear device notches and home bars.

  - **L69–70:** Imports `useThemeMode` from `../src/state/themeMode` — returns the active theme mode ('dark' or 'light').

  - **L72–75:** Imports `useSavedAccounts` and `setSavedAccountPassword` from `../src/state/savedAccounts`, `saveSavedLoginCredentials` from `../src/state/savedLoginCredentials`, and `getSecureItemAsync`/`setSecureItemAsync` from `../src/utils/secureStorage` — these handle persisting newly created demo accounts and their credentials securely.

  - **L77–78:** Imports `isLoginRequestAbortedError` and `loginAPI` from `../src/api/auth` — used to sign into the newly created demo account after registration and check if the login request was aborted.

  - **L80–81:** Imports `isInvestorReadOnlySession` from `../src/api/investorSession` — helper checking whether a login token belongs to a read-only investor session.

  - **L83–84:** Imports `getBrokerConfig` from `../src/api/broker` — fetches `/broker/config` metadata such as `server_name` for the demo broker.

  - **L86–87:** Imports `useTheme` and `ThemeColors` type from `../src/ui/theme/useTheme` — active theme color palette.

  - **L89–90:** Imports `useDeferredActiveFlag` from `../src/hooks/useDeferredActiveFlag` — delays non-urgent background queries until after screen paints smoothly.

  - **L92–93:** Imports `useQueryClient` from `@tanstack/react-query` — refreshes cached account queries after registration succeeds.

  - **L95–96:** Imports `useBrokerServers` from `../src/query/broker` — fetches broker directory list to resolve the demo broker's auth server route.

  - **L98–99:** Imports `invalidateSessionQueryRoots` from `../src/query/authenticatedQueryScope` — invalidates session-scoped React Query caches for the newly signed-in account.

  - **L101–102:** Imports `useTranslation` from `../src/i18n/useTranslation` — localizes all form labels, placeholders, and error alerts.

  - **L104–105:** Imports `useAutofillHighlightReset` from `../src/features/auth/autofillHighlightReset` — clears OS autofill highlight tints after credential autofill.

  - **L107–108:** Imports `consumePendingTradeAuthIntent` from `../src/features/trade/tradeAuthGate` — consumes any pending trade intent (e.g., opening Order Ticket) that triggered authentication.

  - **L110–111:** Imports `getConfiguredPrivacyPolicyUrl`, `getConfiguredTermsUrl`, `resolveLegalUrl` from `../src/config/legalLinks` — resolves verified HTTPS URLs for Privacy Policy and Terms & Conditions.

  - **L113–120:** Imports Orrnn public demo constants and helpers: `ORRNN_DEMO_BROKER_ID`, `ORRNN_DEMO_INITIAL_BALANCE`, `ORRNN_DEMO_ORIGIN_BROKER`, `isOrrnnDemoHealthy`, `resolveOrrnnDemoBrokerAuthRoute` from `../src/api/publicDemo` — configuration and health check for the demo provisioning service.

  - **L122–127:** Imports React Query hooks: `useCreateOrrnnDemoAccount`, `useOrrnnDemoGroups`, `useOrrnnDemoStatus` from `../src/query/publicDemo` — for checking demo service status, listing demo groups, and creating a demo account.

  - **L129–130:** Imports `notifyRegisterScreenReady` from `../src/features/settings/registerHandoffState` — tells RegisterEntry/RegisterLaunchHost when the form has painted on screen.

  - **L132–136:** Imports `safeRouterBack` and `scheduleBackNavigationAfterVisualFrame` from `../src/utils/navigation` — safe back-navigation helpers that keep Back taps responsive and crash-free.

  - **L138–142:** Imports `brokerDetailLaunchController` and `showBrokerDetailReturnLaunch` from `../src/features/settings/brokerDetailLaunchController` — launch-cover helpers for smooth return transitions when opened from Broker Detail.

  - **L144–149:** Imports `hideRegisterLaunch`, `registerLaunchController`, `requestRegisterLaunchBack` from `../src/features/settings/registerLaunchController` — coordinates Back presses during launch handoffs.

  - **L151–152:** Imports `isValidEmail` and `isValidPhoneNumber` from `../src/utils/contactValidation` — validation helpers for email syntax and international phone number length/digits.

  - **L154–155:** Imports `ActionSheet` from `../src/ui/components/ActionSheet` — searchable bottom-sheet component for picking Country Code and Demo Group.

  - **L157–158:** Imports `recordAccountJournalEvent` from `../src/state/terminalJournalState` — records demo registration requests, blocks, successes, and failures.

  - **L160–167:** Imports session coordinator helpers: `authorizeBrokerSessionCommit`, `cancelBrokerSessionCommitAuthorization`, `commitBrokerSession`, `isStaleBrokerSessionCommitError`, and `BrokerSessionCommitAuthorization` type from `../src/services/brokerSessionCoordinator` — atomic session commit to avoid races during registration auto-login.

  - **L169–170:** Imports `redactAuthPayload` and `redactSensitiveString` from `../src/api/authRedaction` — strips passwords and tokens before logging or showing errors.

  - **L172–177:** Imports domain helpers: `buildAccountEnvironmentKey`, `mergeAccountEnvironment`, `AccountEnvironmentSource` type from `../src/domain/accountType`, and `FONT_SIZE`, `FONT_WEIGHT` from `../src/ui/theme/typography` — stamps newly registered demo accounts with `accountType: 'demo'` and provides typography constants.

  - **L180–187:** Defines `RegisterFieldKey` union type — lists all text fields whose vertical Y position is tracked for keyboard auto-scrolling: 'firstName', 'lastName', 'email', 'phone', 'password', 'initialBalance'.

  - **L189–190:** `REGISTER_FIELD_SCROLL_OFFSET_Y` — constant 232px (Android) or 176px (iOS) vertical breathing room kept above a focused input when scrolling clear of the keyboard.

  - **L192–193:** `REGISTER_FIELD_FOCUS_DELAY_MS` — 260ms (Android) or 80ms (iOS) delay before scrolling to a newly focused input, allowing the native keyboard to start opening.

  - **L195–196:** `REGISTER_KEYBOARD_BOTTOM_PADDING` — 220px (Android) or 120px (iOS) extra bottom scroll padding so lowest fields can scroll comfortably above the open keyboard.

  - **L198–199:** `REGISTER_QUOTES_LIGHT_BACKGROUND` — '#F2F4F8' soft light-mode page background matching the Quotes screen and registration preview cover.

  - **L201–202:** `REGISTER_BACK_FALLBACK_HREF` — '/(tabs)/settings' fallback route used when pressing Back if there is no previous screen in the router stack.

  - **L204–205:** `REGISTER_INITIAL_PICKER_PRESS_GUARD_MS` — 150ms touch-guard window on focus to prevent carry-over taps from the previous screen accidentally opening a picker.

  - **L207–208:** `REGISTER_ROUTE_DATA_DELAY_MS` — 180ms delay after first paint before starting background demo status/group/broker network queries.

  - **L210–215:** `getRegisterInteractionNow()` — high-resolution monotonic clock helper using `performance.now()` with fallback to `Date.now()`. Used for timing picker press guards.

  - **L217–247:** `DEMO_COUNTRY_OPTIONS` — static list of 28 supported country dial codes (US, IN, GB, AE, CA, AU, DE, FR, IT, ES, NL, CH, SG, MY, ID, TH, VN, PH, JP, KR, CN, HK, ZA, NG, BR, MX, TR, SA). Each entry has `label`, `code` (ISO 2-letter), and `dialCode`. Declared `as const` for type safety.

  - **L249–250:** `DEFAULT_DEMO_COUNTRY` — defaults to `DEMO_COUNTRY_OPTIONS[0]` (United States, +1).

  - **L252–253:** `DemoCountryCode` type — TypeScript union of all 2-letter ISO country codes extracted from `DEMO_COUNTRY_OPTIONS`.

  - **L255–258:** `RegisterPickerHostKey` type — union of 'phoneCountry' and 'group', identifying the two lazy-mounted searchable ActionSheets.

  - **L260–268:** `formatDemoPhoneForSubmission` — helper that prepends the selected country dial code (e.g., "+91") to the phone number. Returns `undefined` if phone is empty/blank; otherwise prepends dial code unless the phone already starts with "+".

  - **L270–273:** JSDoc and comment block describing the `LegacyRegisterScreen` function as the full Demo Account registration form component.

  - **L274–276:** `LegacyRegisterScreen()` function declaration. Retrieves `upsertSavedAccount` action from `useSavedAccounts` Zustand store via selector `(s) => s.upsertAccount` — persists newly registered demo account in local saved-accounts list.

  - **L278–279:** `queryClient` from `useQueryClient()` — used to invalidate stale session queries after auto-login.

  - **L281–282:** `{ t }` from `useTranslation()` — localization function for translating labels, alerts, and button text.

  - **L284–285:** `isScreenFocused` from `useIsFocused()` — true when this screen is actively focused at the top of the navigation stack.

  - **L287–291:** `origin` and `registerLaunchRevision` from `useLocalSearchParams` — reads optional query parameters indicating navigation origin and launch cover revision number.

  - **L293–294:** `returnsToBrokerDetail` — boolean true when `origin === 'broker-detail'`, meaning pressing Back should return smoothly to Broker Detail.

  - **L296–297:** `parsedRegisterLaunchRevision` — `Number(registerLaunchRevision)` converts the URL query string to a numeric launch revision ID.

  - **L299–329:** `firstPaintReady` state and effect — uses `useState(false)` initialized to false; effect sets it to `true` on the first animation frame via `requestAnimationFrame` (or 16ms fallback timer). Cleanup function cancels animation frame/timer to prevent state updates after unmount. This gates heavy queries so they don't compete with initial mount.

  - **L331–335:** `registerDataActive` from `useDeferredActiveFlag(isScreenFocused && firstPaintReady, REGISTER_ROUTE_DATA_DELAY_MS)` — waits 180ms after focus + first paint before enabling background demo status, demo groups, and broker queries. Combines both conditions with a delay.

  - **L337–342:** `useOrrnnDemoStatus(registerDataActive)` — React Query hook checking whether the public Orrnn Demo provisioning service is online and healthy. Returns `data: demoStatus`, `isLoading: isDemoStatusLoading`, `error: demoStatusError`.

  - **L344–345:** `isDemoServiceReady` — derived boolean true once the demo status endpoint reports the service is healthy, using `isOrrnnDemoHealthy(demoStatus)`.

  - **L347–352:** `useOrrnnDemoGroups(registerDataActive && isDemoServiceReady)` — fetches allowed MT5 demo account groups (name, leverage, currency) once demo service is confirmed healthy. Returns `data: demoGroups`, `isLoading: isDemoGroupsLoading`, `error: demoGroupsError`.

  - **L354–358:** `useBrokerServers(registerDataActive)` — fetches broker directory list to resolve the exact login gateway URL for the demo broker. Returns `data: brokerServers` (defaults to `[]`), `refetch: refetchBrokerServers`.

  - **L360–361:** `createDemoAccount` from `useCreateOrrnnDemoAccount()` — mutation hook calling `POST /api/v1/public/demo-account` to create a new demo trading account.

  - **L363–372:** `selectedGroupName` state defaults to empty string. `demoGroupOptions` defaults to `demoGroups?.groups ?? []`. `selectedDemoGroup` finds the group matching `selectedGroupName` or falls back to the first available group (`demoGroupOptions[0]`).

  - **L374–378:** `isPreparingDemoAccount` — compound boolean: true when `!registerDataActive` OR `isDemoStatusLoading` OR `(isDemoServiceReady && isDemoGroupsLoading)`. Comment explains cold-start network checks should never hide the form — they only control whether the submit button is enabled once the live demo contract is ready.

  - **L380–381:** `registerButtonLabel` — localized label `t('Register a demo account')` shown inside the primary submit button.

  - **L383–423:** Form field states: `firstName` (required), `lastName` (optional), `email` (required), `phone` (optional), `phoneCountryCode` (defaults to US code), `phoneCountryPickerOpen` (ActionSheet visibility), `groupPickerOpen` (ActionSheet visibility), `password` (required), `initialBalance` (defaults to `String(ORRNN_DEMO_INITIAL_BALANCE)`), `mountedPickerHosts` (Record tracking which ActionSheets have been opened at least once for lazy-mount optimization), `termsAccepted` (Terms & Privacy consent), `showPassword` (password visibility toggle), `isLoading` (submit button spinner state).

  - **L425–426:** `registerSubmitInFlightRef` — `React.useRef(false)` synchronous ref lock preventing duplicate registration submissions on rapid double-taps.

  - **L428–429:** `registerMountedRef` — `React.useRef(true)` tracks whether component is still mounted so async callbacks never update state after unmount.

  - **L431–435:** `activeRegisterAttemptRef` — `React.useRef<{ authorization: BrokerSessionCommitAuthorization; controller: AbortController } | null>(null)` holds the active registration attempt's session-commit ticket and login AbortController for clean cancellation.

  - **L437–448:** Refs for credential inputs (`emailInputRef`, `passwordInputRef`) for autofill highlight reset. `useAutofillHighlightReset` hook configured with fields ['email', 'password'], values `{ email, password }`, disabled during `isLoading` or on web, `enableEmptyShield` on Android, and a `blurField` callback that blurs the appropriate input.

  - **L450–451:** `scrollViewRef` — ref to the form's ScrollView for scrolling focused lower inputs above the software keyboard.

  - **L453–454:** `fieldYPositionsRef` — `React.useRef<Partial<Record<RegisterFieldKey, number>>>({})` stores each input row's measured `y` coordinate inside the form container for keyboard auto-scrolling.

  - **L456–457:** `fieldFocusTimerRef` — ref used to delay keyboard-avoidance scrolling slightly after an input receives focus.

  - **L459–460:** `registerBackNavigationStartedRef` — `React.useRef(false)` synchronous ref guard ensuring Back navigation only triggers once even if tapped repeatedly.

  - **L462–463:** `registerReadyNotifiedRef` — `React.useRef(false)` ensures `notifyRegisterScreenReady` fires only once after the root View completes its first layout.

  - **L465–478:** `registerPickerPressBlockedUntilRef` — initialized to `getRegisterInteractionNow() + REGISTER_INITIAL_PICKER_PRESS_GUARD_MS`. Inline logic: if `registerPickerFocusSeenRef.current !== isScreenFocused`, updates the ref and refreshes the 150ms touch-guard window when screen regains focus. This is a render-side side effect (unusual but intentional for guard timing).

  - **L480–483:** `isRegisterInitialPickerPressBlocked` — `React.useCallback` returning true if we're still inside the 150ms initial focus press-guard window by comparing current time to `registerPickerPressBlockedUntilRef.current`.

  - **L485–490:** Theme/safe-area/dimensions: `themeMode` from `useThemeMode()`, `T` from `useTheme()`, `isDark` derived, `insets` from `useSafeAreaInsets()`, `width` and `fontScale` from `useWindowDimensions()`.

  - **L492–493:** `styles` memoized via `React.useMemo(() => makeStyles(T, isDark, insets, width, fontScale), [...])` — dynamic theme-aware styles dependent on theme colors, dark mode, safe-area insets, window width, and font scale.

  - **L495–505:** `privacyPolicyUrl` and `termsConditionsUrl` — resolved via `resolveLegalUrl()` with configured URLs and hardcoded fallbacks (`https://rtx5.orrnn.com/privacy-policy`, `https://rtx5.orrnn.com/terms-conditions`).

  - **L507–509:** `demoStatusUnavailableMessage` — user-facing fallback message when demo status service check fails, using `demoStatusError?.message` or localized fallback.

  - **L511–513:** `demoGroupsUnavailableMessage` — user-facing fallback message when no MT5 demo account groups are returned, using `demoGroupsError?.message` or localized fallback.

  - **L515–516:** `isRegisterButtonDisabled` — true when `isLoading` OR `!termsAccepted`, disabling the Register button during submission or before legal consent checkbox is ticked.

  - **L518–532:** Lifecycle effect — sets `registerMountedRef.current = true` on mount. Cleanup: sets `mountedRef = false`, aborts active attempt's controller, cancels broker session commit authorization, nullifies ref, clears field focus timer. This ensures no stale async work runs after unmount.

  - **L534–539:** Effect resetting `registerBackNavigationStartedRef.current = false` when `isScreenFocused` becomes true — allows Back navigation to work again after screen regains focus.

  - **L541–548:** `cancelActiveRegisterAttempt` — `React.useCallback` that aborts any in-progress registration auto-login: aborts the controller, cancels authorization, nullifies ref, and resets `registerSubmitInFlightRef` to false.

  - **L550–573:** `handleRegisterRootLayout` — `React.useCallback` fired once when root View lays out. Checks `registerReadyNotifiedRef` guard, sets it to true, then calls `notifyRegisterScreenReady` with the parsed launch revision (or undefined) on the next animation frame via `requestAnimationFrame` (or 16ms setTimeout fallback). Dependency: `[parsedRegisterLaunchRevision]`.

  - **L575–639:** `handleRegisterBack` — complex Back button handler. Steps: (1) prevents default and stops propagation; (2) cancels active registration attempt; (3) ignores duplicate taps via guard ref; (4) clears keyboard scroll timer; (5) if opened through a root Register launch cover revision, coordinates smooth return cover with Broker Detail using `registerLaunchController.getSnapshot()`, `requestRegisterLaunchBack()`, checks for 'pop'/'wait'/'handled' results, shows broker detail return launch, hides register launch, schedules safe router back navigation; (6) handles stale result case; (7) locks back navigation and returns to Broker Detail if `returnsToBrokerDetail` is true, otherwise navigates to fallback `REGISTER_BACK_FALLBACK_HREF`. Dependencies: `[cancelActiveRegisterAttempt, parsedRegisterLaunchRevision, returnsToBrokerDetail]`.

  - **L641–644:** `handleFieldLayout` — `React.useCallback` returning a layout event handler that stores each field's `y` coordinate in `fieldYPositionsRef.current[field]` for keyboard auto-scrolling.

  - **L646–650:** `scrollFieldAboveKeyboard` — `React.useCallback` that reads the field's Y position from `fieldYPositionsRef`. If position is not a number (field hasn't been laid out), returns early. The function continues beyond line 650 (the slice ends mid-function).

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - `POST /api/v1/public/demo-account` — creates a new demo trading account (mutation hook `useCreateOrrnnDemoAccount`).
  - Demo Status endpoint — checked via `useOrrnnDemoStatus` (path not explicit in this slice, inferred from `isOrrnnDemoHealthy`).
  - Demo Groups endpoint — fetched via `useOrrnnDemoGroups` (response contains `{ groups: [{name, ...}] }`).
  - Broker Directory endpoint — fetched via `useBrokerServers` (response is an array of broker server objects).
  - `/broker/config` — fetched via `getBrokerConfig` (metadata including `server_name`).
  - `https://rtx5.orrnn.com/privacy-policy` — fallback privacy policy URL.
  - `https://rtx5.orrnn.com/terms-conditions` — fallback terms & conditions URL.
  - No explicit HTTP methods, headers, status codes, WebSocket events, or binary TCP opcodes defined in this slice.

- **Strengths:**
  - **L300–329:** Excellent deferred rendering pattern — `firstPaintReady` gates heavy network queries behind the first animation frame, ensuring form shell paints immediately.
  - **L425–426:** Synchronous ref lock (`registerSubmitInFlightRef`) prevents double-submission race conditions on rapid taps — more reliable than state-based guards.
  - **L431–435:** Active attempt ref pattern with session-commit authorization enables clean cancellation and prevents stale commits.
  - **L459–478:** Comprehensive touch-guard mechanism with monotonic clock prevents accidental picker opens from carry-over taps during focus transitions.
  - **L518–532:** Thorough cleanup on unmount — aborts controllers, cancels authorizations, clears timers — preventing memory leaks and stale state updates.
  - **L575–639:** Sophisticated back-navigation handling with multiple fallback paths, launch cover coordination, and guard refs for crash-free UX.
  - **L260–268:** Clean phone formatting helper that handles edge cases (empty phone, pre-formatted "+" numbers).
  - **L190–208:** Platform-aware constants for keyboard offsets, delays, and colors demonstrate cross-platform polish.

- **Issues, Bugs & Risks:**
  - **L472–478:** Render-side side effect — modifying `registerPickerFocusSeenRef.current` and `registerPickerPressBlockedUntilRef.current` directly during render (outside `useEffect`) is a React anti-pattern. While it works for refs (which don't trigger re-renders), it can cause inconsistencies in concurrent mode/Strict Mode where renders may be discarded and re-executed.
  - **L297:** `Number(registerLaunchRevision)` — if `registerLaunchRevision` is `undefined` (query param not present), `Number(undefined)` produces `NaN`. This is later checked with `Number.isInteger()` (L561, L596), which safely returns false for `NaN`, so it's functionally correct but could be made more explicit.
  - **L356:** `brokerServers = []` default — if the query is still loading, `brokerServers` will be an empty array, which might cause downstream code to resolve an incorrect auth route before data arrives. However, the `registerDataActive` gate should prevent premature access.
  - **L218–247:** The `DEMO_COUNTRY_OPTIONS` list is hardcoded with 28 countries. This may not cover all international users and would require code changes to add new countries rather than being configurable from the backend.
  - **L496–505:** Hardcoded fallback URLs (`https://rtx5.orrnn.com/privacy-policy`) could become stale if the domain changes. The `resolveLegalUrl` pattern mitigates this but the fallback is still a maintenance risk.

- **Recommended Changes & Improvements:**
  - **L472–478:** Move the picker press-guard ref update into a `useEffect` with `[isScreenFocused]` dependency to be safe with React's concurrent mode. This avoids render-phase side effects that could be replayed.
  - **L297:** Add an explicit check: `const parsedRegisterLaunchRevision = registerLaunchRevision ? Number(registerLaunchRevision) : undefined;` to make the NaN case clearer and avoid implicit coercion confusion.
  - **L218–247:** Consider making `DEMO_COUNTRY_OPTIONS` configurable from a remote config or backend endpoint to allow adding new countries without app store updates.
  - **L550–573:** Consider adding a guard in `handleRegisterRootLayout` to check `registerMountedRef.current` before calling `notifyRegisterScreenReady`, to prevent notifications after unmount in edge cases.
  - **General:** The file is 2425 lines total. Consider extracting the picker ActionSheet configurations, keyboard scroll logic, and back-navigation logic into custom hooks or separate modules to improve maintainability and testability.


---
<!-- chunk:m03-c016 in=10799 out=6547 verified=true -->

## `app/register.tsx` (Lines 651–1300 of 2425)

---

**Purpose:** This segment covers the core registration logic, password strength visualization, picker integration (country code and demo group), and the JSX form rendering for the Demo Account registration screen. It is the primary user-facing component for creating new MT5 demo trading accounts via the Orrnn broker directory, handling validation guards, session commit lifecycle, credential persistence, and post-registration navigation.

---

### Line-by-Line & Comment Walkthrough

**L651:** Closes a preceding block (the `useEffect` setup block that initializes scroll behavior and field layout tracking on mount). The closing brace ends the dependency array closure.

**L653–656:** A `ScrollView.scrollTo` call using the `scrollViewRef` ref. Scrolls to `fieldY - REGISTER_FIELD_SCROLL_OFFSET_Y` with `Math.max(0, ...)` to prevent negative Y offsets. This is the scroll-into-view logic triggered during field focus events.

**L657:** Closes the `useCallback` for the scroll-to-field helper with an empty dependency array `[]`, meaning this callback is stable and never recreated.

**L659:** Comment explaining the `handleFieldFocus` callback: waits briefly for keyboard animation before scrolling the focused field into view.

**L660–662:** `handleFieldFocus` is a `React.useCallback` accepting a `RegisterFieldKey` parameter. For `'email'` or `'password'` fields, it delegates to `autofillReset.handleFieldFocus(field)` to reset any active autofill shields.

**L665–667:** Clears any previously running `setTimeout` via `clearTimeout(fieldFocusTimerRef.current)` to debounce rapid focus changes and prevent stale scroll targets.

**L669–671:** Sets a new `setTimeout` with `REGISTER_FIELD_FOCUS_DELAY_MS` delay before calling `scrollFieldAboveKeyboard(field)`. The delay allows the keyboard animation to complete before measuring field positions.

**L672:** Dependency array `[autofillReset.handleFieldFocus, scrollFieldAboveKeyboard]` — recreates when either autofill reset handler or scroll helper changes.

**L674–679:** `handleOpenPrivacyPolicy` — a `useCallback` that opens the `privacyPolicyUrl` in the device browser via `Linking.openURL`. The `.catch()` fallback shows the URL in an `Alert.alert` if the link fails to open. Uses `t()` for the alert title localization.

**L681–686:** `handleOpenTermsAndConditions` — identical pattern to privacy policy, opening `termsConditionsUrl` with an Alert fallback for the Terms and Conditions.

**L688–693:** Comment explains `handleRegister` is the main submit handler. Lines 691–693 implement a guard against duplicate taps: if `registerSubmitInFlightRef.current` is `true`, the method returns early to prevent concurrent registration attempts.

**L695–704:** **Guard 1** — blocks submission if `isPreparingDemoAccount` is true (demo status/groups still loading). Records a journal event at `'error'` level and shows an Alert explaining the demo account is unavailable. The code references `t('Demo account unavailable')` for the alert title and a localized message about loading.

**L706–715:** **Guard 2** — blocks submission if `!isDemoServiceReady` (the public demo provisioning service is offline/unhealthy). Records a journal event with `demoStatusUnavailableMessage` and shows an Alert. Note: the line numbers in the source (708, 711, 712, 713, 715) appear to be out-of-sequence in the provided code, suggesting the segment has been extracted with some interleaved content from a different context or the line numbering is non-contiguous. The logic blocks registration and shows a "Demo account unavailable" Alert.

**L717–725:** **Guard 3** — checks if `selectedDemoGroup?.name` exists. If no demo group is selected, records a journal event with `demoGroupsUnavailableMessage` and shows an Alert with "Demo account unavailable" title. Returns early to prevent submission without a valid group.

**L728–737:** Input trimming phase. Trims `firstName`, `lastName`, `email`, `phone` fields. Resolves `selectedPhoneCountry` from `DEMO_COUNTRY_OPTIONS` using `phoneCountryCode` with a fallback to `DEFAULT_DEMO_COUNTRY`. Trims `trimmedOriginBroker` from `ORRNN_DEMO_ORIGIN_BROKER`. Parses `parsedInitialBalance` as `Number(initialBalance)`. Formats `submissionPhone` using `formatDemoPhoneForSubmission(selectedPhoneCountry.dialCode, trimmedPhone)`.

**L739–744:** **Guard 4** — requires `trimmedFirstName`, `trimmedEmail`, and `password` to all be non-empty. Records journal event `'demo account registration blocked: required fields missing'` and shows Alert "Please fill in all required fields".

**L746–751:** **Guard 5** — validates email syntax via `isValidEmail(trimmedEmail)`. Records journal event and shows Alert "Please enter a valid email address (e.g. you@example.com)".

**L753–758:** **Guard 6** — if phone is provided, validates the international phone number has 7–15 digits via `isValidPhoneNumber`. Uses `submissionPhone ?? trimmedPhone` as fallback. Records journal event and shows Alert.

**L760–765:** **Guard 7** — requires explicit user acceptance of Terms & Conditions (`termsAccepted` must be `true`). Records journal event and shows Alert.

**L767–772:** **Guard 8** — requires `parsedInitialBalance` to be a finite number greater than 0. Records journal event and shows Alert.

**L774–779:** **Guard 9** — validates that `ORRNN_DEMO_BROKER_ID` and `trimmedOriginBroker` are present (non-empty). This is a contract integrity check ensuring the app's broker configuration constants are properly set. Records journal event and shows Alert.

**L781–790:** Sets `registerSubmitInFlightRef.current = true` to lock against duplicate submissions. Enables loading spinner via `setIsLoading(true)`. Records a journal event `'demo account registration requested'`. Creates a `commitAuthorization` ticket via `authorizeBrokerSessionCommit()` and an `AbortController` for the login request. Stores both in `activeRegisterAttemptRef.current` for cancellation support.

**L792–795:** Defines `isRegisterAttemptCancelled()` helper — returns `true` if either the `loginAbortController.signal.aborted` is set (user pressed Back) or `!registerMountedRef.current` (component unmounted). This prevents stale async operations from writing state after cleanup.

**L797–810:** **Try block begins.** Resolves the demo broker's login gateway URL via `resolveOrrnnDemoBrokerAuthRoute(ORRNN_DEMO_BROKER_ID, brokerServers)`. If the route source is not `'broker-directory'`, it refetches broker servers via `refetchBrokerServers()`, then re-resolves the auth route with refreshed data. Checks for cancellation after the refetch.

**L812–819:** Validates that `demoAuthRoute.serverUrl` and `demoAuthRoute.endpoints` exist — throws an error if the demo broker login server is unavailable. Also validates `demoAuthRoute.endpoints.brokerId === ORRNN_DEMO_BROKER_ID` to ensure the directory response matches the configured broker.

**L821–827:** Optionally fetches `/broker/config` via `getBrokerConfig(ORRNN_DEMO_BROKER_ID)` to read `server_name`. Errors are caught and silently ignored (falls back to broker contract defaults).

**L829:** Checks cancellation after the config fetch.

**L831–844:** **Core registration API call.** `createDemoAccount.mutateAsync()` sends a POST to `/api/v1/public/demo-account` with payload: `{ group, email, master_pass, first_name, last_name, phone, initial_balance, origin_broker }`. The comment confirms this is an intentionally unauthenticated public endpoint. The backend enforces `broker_id=orrnn-demo`.

**L846:** Post-mutation cancellation check.

**L848–853:** Extracts `createdAccountGroup` from `response.group` and `createdAccountLogin` from `response.login` (cast to `String`, trimmed). Throws if the login is empty.

**L855–859:** Verifies `response.broker_id` matches `ORRNN_DEMO_BROKER_ID`. Throws on mismatch — this is a security validation ensuring the backend created the account on the expected broker.

**L861–870:** Builds `accountName` from `${trimmedFirstName} ${trimmedLastName}`. Calls `loginAPI()` with `{ login, password, broker_id }` against `demoAuthRoute.serverUrl` with the `loginAbortController.signal`. The login API authenticates the newly created demo account.

**L872:** Post-login cancellation check.

**L874–882:** Extracts `sessionToken` from `authResponse.access_token ?? authResponse.token ?? ''` (handles both OAuth2 and custom token field names). Extracts `sessionRefreshToken` from `authResponse.refresh_token ?? authResponse.refreshToken ?? ''`. Resolves `authenticatedAccountLogin` from multiple possible response field names (`account_login`, `accountLogin`, `user?.account_login`) with fallback to `createdAccountLogin`.

**L884–886:** Validates `authenticatedAccountLogin === createdAccountLogin`. Throws on mismatch — ensures the login response corresponds to the account just created.

**L888:** Assigns `sessionLogin = authenticatedAccountLogin` as the canonical session identifier.

**L890–898:** Computes `sessionExpiresAt` ISO timestamp. First checks `authResponse.expires_at` (epoch seconds or milliseconds — auto-detects via `> 1e12` threshold). Falls back to `authResponse.expires_in` (seconds) with default 86400 (24 hours). Uses `Date.now()` as base for relative calculations.

**L900–903:** **Fail-closed guard** — throws if `sessionToken` is empty. This prevents committing a session without a valid access token.

**L905–912:** Stamps the account environment. Creates `demoRegistrationSource: AccountEnvironmentSource = 'demo-registration'`. Calls `mergeAccountEnvironment(null, {...})` with the broker ID, session login, `'demo'` resolved status, and the registration source. The non-null assertion `!` indicates this should always return a valid result.

**L914–939:** **Session commit.** Calls `commitBrokerSession()` with a comprehensive session object: `brokerId`, `accountLogin`, `apiBase`, `feedWsBase`, `tradeWsBase`, `feedStatusUrl`, `servicesDomain`, `configVersion`, `investor` (from `isInvestorReadOnlySession(authResponse)`), credentials (`accessToken`, `refreshToken`, `expiresAt`), and account metadata (`name`, `serverName`, `logoUrl`, `accountType`, `accountEnvironmentSource`). Uses `commitAuthorization` for atomic session replacement.

**L941–945:** Records success journal event: `'demo account created and signed in on ${canonicalBrokerId}'` with level `'success'` and the session login.

**L947–963:** Persists the new demo account. Calls `upsertSavedAccount()` with login, name, brokerId, server, serverUrl, logoUrl, accountType, accountEnvironmentSource, rawGroup, lastUsedAt timestamp, and `hasCredentials: true`. This enables the user to switch back to this account without re-entering credentials.

**L965–977:** Saves credentials to secure storage. `setSavedAccountPassword()` persists the master password for account switching. `saveSavedLoginCredentials()` saves broker, server_url, logo_url, login, and pass using `getSecureItemAsync`/`setSecureItemAsync` SecureStore adapters. Both operations use `.catch()` to silently handle persistence failures.

**L979–984:** Invalidates cached queries via `invalidateSessionQueryRoots()` for `accountDetail` and `brokerConfig` within the committed session's `cacheNamespace`.

**L986–1008:** **Post-registration navigation.** Consumes any pending trade auth intent via `consumePendingTradeAuthIntent()`. If the intent is `'order-ticket'`, `'market-order'`, or `'pending-order'` with a valid symbol, navigates to `/trade/order-ticket` with symbol, side, and origin params. Otherwise navigates to `/(tabs)/trade` or falls back to `safeRouterBack(router, '/')`.

**L1009–1017:** **Catch block.** Quietly returns if the component is unmounted (`!registerMountedRef.current`), the error is a login request abort (`isLoginRequestAbortedError`), or the session commit is stale (`isStaleBrokerSessionCommitError`). This prevents unnecessary error dialogs for expected cancellation scenarios.

**L1019–1028:** Redacts sensitive strings from error messages via `redactSensitiveString()` before logging to the journal. Falls back to `'Unable to register account.'` if no message is available. Records journal event with level `'error'`.

**L1030:** Shows a native `Alert.alert` with title "Registration Failed" and the redacted error message.

**L1031–1042:** **Finally block.** Cancels the `commitAuthorization` ticket. Clears `activeRegisterAttemptRef` if it still references this commit's authorization. Resets `registerSubmitInFlightRef.current = false`. Conditionally sets `isLoading(false)` only if the component is still mounted.

**L1045–1051:** **Password strength scoring.** Computes a score 0–4 based on four boolean criteria: length ≥ 8, uppercase letter present, digit present, special symbol present. Uses `.filter(Boolean).length` to count how many criteria are met.

**L1053–1054:** `visiblePasswordStrengthScore` — shows the score only when `password` is non-empty, otherwise 0 (hides strength indicator on empty field).

**L1056–1063:** `passwordStrengthLabel` — maps score to human-readable translated labels: ≥3 → "Strong", ≥2 → "Medium", else "Weak". Empty password shows empty string.

**L1065–1072:** `passwordStrengthColor` — maps score to colors: ≥3 → green `#22C55E`, ≥2 → amber `#F59E0B`, else red `#EF4444`. Empty password gets slate `#64748B`.

**L1074–1076:** Derived read-only values from the selected demo group: `selectedCurrency` (defaults to `'USD'`) and `selectedLeverage`.

**L1078–1080:** `selectedPhoneCountry` — looks up the active country option from `DEMO_COUNTRY_OPTIONS` using `phoneCountryCode`, with fallback to `DEFAULT_DEMO_COUNTRY`.

**L1082–1087:** `mountPickerHost` — a `useCallback` that marks a picker host key as mounted. Uses functional state update with `current[key] ? current : { ...current, [key]: true }` to avoid unnecessary re-renders if already mounted.

**L1089–1090:** `phoneCountryPickerMounted` — computed as true once either `mountedPickerHosts.phoneCountry` or `phoneCountryPickerOpen` is set. This lazy-mounting pattern defers building the phone country picker until first use.

**L1092–1100:** `phoneCountryPickerActions` — a `useMemo` that builds ActionSheet rows from `DEMO_COUNTRY_OPTIONS` only when `phoneCountryPickerMounted` is true. Each row shows `dialCode + label` as the main text, the country `code` as subtitle, and sets `phoneCountryCode` on press. Returns empty array when not mounted.

**L1102–1112:** `handleOpenPhoneCountryPicker` — checks `isRegisterInitialPickerPressBlocked()` (a 150ms initial focus guard), dismisses the keyboard, calls `handleFieldFocus('phone')` to scroll the phone field into view, mounts the picker host, and opens the picker sheet.

**L1114–1115:** `groupPickerMounted` — similar lazy-mount pattern for the demo group picker.

**L1117–1125:** `groupPickerActions` — a `useMemo` building ActionSheet rows from `demoGroupOptions` with group name as label and `currency / 1:leverage` as subtitle. Only built when `groupPickerMounted` is true.

**L1127–1140:** `handleOpenGroupPicker` — checks initial press block guard, verifies `demoGroupOptions.length > 0`, dismisses keyboard, mounts picker host, and opens the group picker sheet.

**L1142–1147:** Theme-derived colors: `fieldIconColor` (dark: `T.textSub`, light: `T.textMuted`), `fieldAccentColor` (dark: `T.accent`, light: `T.trading.buy.primary`), `fieldPlaceholderColor` (`T.textMuted`), `heroBackIconColor` (`T.text`), `autofillBackgroundColor` (dark: `T.bg`, light: `REGISTER_QUOTES_LIGHT_BACKGROUND`).

**L1149–1154:** **Early return guard.** If `!isScreenFocused`, returns `null`. Comment explains this component may remain mounted below a newer screen; hook state is preserved while the form tree is dropped. Only renders when focused.

**L1156–1159:** JSX return begins with a `<>` fragment. `Stack.Screen` sets `headerShown: false` to hide the default Expo Router stack header since a custom header row is drawn instead.

**L1161–1174:** Platform-conditional web autofill CSS override. Uses `Platform.OS === 'web'` guard. Injects a `<style>` tag (with `@ts-ignore`) that overrides `-webkit-autofill` box-shadow and text-fill-color to match the app's theme background, preventing the default yellow autofill highlight.

**L1176–1205:** Root `View` with `styles.bg` and `onLayout={handleRegisterRootLayout}` for preview cover detection. Custom header row with: a `Pressable` Back button (hitSlop, accessibility, latency optimization with `unstable_pressDelay={0}`), an SVG left-arrow icon, a centered "Demo Account" title, and a right spacer for visual balance.

**L1207–1219:** `KeyboardAvoidingView` with iOS/Android behavior split. `ScrollView` with `scrollViewRef`, conditional `canCancelContentTouches` (iOS only), `contentContainerStyle`, `keyboardDismissMode` (iOS: interactive, Android: on-drag), and `keyboardShouldPersistTaps="always"`.

**L1221–1247:** **First Name field.** `View` with `onLayout={handleFieldLayout('firstName')}` for scroll tracking. Contains an `Ionicons` person icon, a `TextInput` with value/placeholder/onChangeText bindings, `autoCapitalize="words"`, `selectionColor`/`cursorColor` from `fieldAccentColor`, `underlineColorAndroid="transparent"`, `importantForAutofill={"no"}`, `autoComplete="name"`, `textContentType="name"`, `spellCheck={false}`, `autoCorrect={false}`, and `disableFullscreenUI`.

**L1249–1275:** **Last Name field (Optional).** Similar structure to First Name but with `({t('optional')})` label suffix, `id-card-outline` icon, `autoComplete="name-family"`, and `textContentType="familyName"`.

**L1277–1300:** **Email field (Required).** Uses `onLayout={handleFieldLayout('email')}`. Contains conditional rendering for `autofillReset.isFieldShielded('email')` — when shielded, shows an overlay `Text` with placeholder text to mask the real input. Also conditionally shows a fallback caret `View` when `autofillReset.showFieldFallbackCaret('email')`. The `TextInput` uses `key={autofillReset.getFieldKey('email')}` for remounting on autofill detection, `ref={emailInputRef}` for programmatic focus, and applies `autofillReset.getFieldShieldStyle('email')` to the style array. The `onChangeText` handler updates both `setEmail(next)` and `autofillReset.handleFieldChange('email', next)`.

---

### Backend URLs, Endpoints, Protocols & Response Contracts

| Endpoint | Method | Payload/Params | Purpose |
|---|---|---|---|
| `/api/v1/public/demo-account` | POST (via `createDemoAccount.mutateAsync`) | `{ group, email, master_pass, first_name, last_name?, phone, initial_balance, origin_broker }` | Create a public demo MT5 account. Intentionally unauthenticated; backend enforces `broker_id=orrnn-demo`. |
| Login API (dynamic `demoAuthRoute.serverUrl`) | POST (via `loginAPI`) | `{ login, password, broker_id }` | Authenticate the newly created demo account. Response includes `access_token`/`token`, `refresh_token`/`refreshToken`, `account_login`/`accountLogin`, `expires_at`/`expires_in`. |
| `/broker/config` (via `getBrokerConfig`) | GET | None explicit | Fetch friendly `server_name` display name. Errors silently ignored. |
| `refetchBrokerServers()` | Network (React Query) | None explicit | Refresh broker directory when `demoAuthRoute.source !== 'broker-directory'`. |

**WebSocket endpoints referenced (not called in this slice):** `feedWsBase`, `tradeWsBase`, `feedStatusUrl` — passed through in the session commit payload.

---

### Strengths

1. **Comprehensive guard chain (L691–779):** Nine sequential guards prevent invalid submissions — duplicate tap protection, demo service availability, group selection, required fields, email syntax, phone format, terms acceptance, balance validation, and broker contract integrity. This defense-in-depth approach is production-grade.

2. **Cancellation pattern (L792–795, L805, L829, L846, L872):** The `isRegisterAttemptCancelled()` helper checks both the `AbortController` signal and the `registerMountedRef` at every async boundary, preventing stale writes and memory leaks on unmount.

3. **Session commit atomicity (L785–790, L1033–1036):** Uses `authorizeBrokerSessionCommit()` to obtain a `commitAuthorization` ticket, then `cancelBrokerSessionCommitAuthorization()` in the finally block. This prevents race conditions between concurrent session commits.

4. **Credential redaction (L1020–1024):** Error messages are passed through `redactSensitiveString()` before logging or displaying, preventing password/token leakage in journal events and UI alerts.

5. **Lazy picker mounting (L1082–1100, L1114–1125):** ActionSheet rows are only built when `pickerMounted` is true, reducing initial render cost. The `current[key] ? current : { ...current, [key]: true }` pattern avoids unnecessary state updates.

6. **Autofill shield mechanism (L1283–1294):** The email field uses `autofillReset.isFieldShielded()` to overlay a mask and `getFieldKey()` for remounting, providing robust protection against browser autofill corruption.

7. **Pending trade intent resumption (L986–1008):** After registration, the component checks for a pending trade/order-ticket intent and navigates directly to it, providing seamless UX for users who were redirected to login during a trade flow.

---

### Issues, Bugs & Risks

1. **Non-contiguous line numbering (L698–715):** The source shows lines 698, 701, 703, 704, 706, 708, 711, 712, 713, 715 interleaved with 695, 696, 697, etc. This suggests the provided code segment has been extracted with gaps or reordering. While not a runtime bug, it makes precise line-referencing difficult for audit traceability.

2. **Silent error swallowing in `getBrokerConfig` (L825–827):** The `catch (e)` block is completely empty with only a comment. If the broker config endpoint is persistently failing, there is no telemetry, journal event, or diagnostic signal — this could mask infrastructure issues.

3. **`saveSavedLoginCredentials` stores raw password (L968–977):** The `pass: password` field is passed to `saveSavedLoginCredentials` which persists to SecureStore. While SecureStore provides OS-level encryption, the comment at L947–949 acknowledges this is intentional for account switching, but the security model depends entirely on SecureStore's reliability. If SecureStore fails silently (`.catch(() => undefined)`), the user loses the ability to switch accounts without re-entering credentials, with no recovery path.

4. **Token fallback chain ambiguity (L875–876):** `authResponse.access_token ?? authResponse.token ?? ''` and `authResponse.refresh_token ?? authResponse.refreshToken ?? ''` handle multiple response formats, but if the backend returns an unexpected field name, the fallback to `''` will trigger the fail-closed guard at L901–903 with a somewhat misleading error message ("login token was not returned" vs. "unexpected response format").

5. **`isRegisterInitialPickerPressBlocked()` not defined in this slice (L1104, L1129):** This function is referenced but its definition is outside the provided segment. If it has a bug or unexpected behavior, picker opening could be silently broken.

6. **Missing `t()` wrapping for some alert messages (L699, L721–722):** Lines like `t('Demo account unavailable')` wrap the title but the body message `demoGroupsUnavailableMessage` (L722) and `demoStatusUnavailableMessage` (L711) are variable references that must already be translated upstream — if these variables are not properly localized, users see untranslated strings.

7. **Potential stale `demoAuthRoute` after refetch (L800–809):** If `refetchBrokerServers()` returns data but the re-resolved `demoAuthRoute` still doesn't have a valid source, the code proceeds to the `!demoAuthRoute.serverUrl` check at L813 but doesn't distinguish between "never resolved" and "resolved but invalid after refetch" — both produce the same generic error.

8. **`any` type usage (L822, L863):** `brokerConfig: any` and `authResponse: any` bypass TypeScript safety. If the backend response schema changes, these won't be caught at compile time.

---

### Recommended Changes & Improvements

1. **Add telemetry for `getBrokerConfig` failure (L825–827):** Replace the empty catch with a journal event recording the error, e.g., `recordAccountJournalEvent('broker config fetch failed, using fallback', { level: 'warn' })`.

2. **Strengthen token extraction with schema validation (L875–882):** Consider using a typed response parser (e.g., Zod schema) instead of fallback chains with `??` to make the contract explicit and catch mismatches earlier.

3. **Differentiate refetch failure modes (L800–814):** Add distinct error messages for "broker directory unreachable" vs. "broker ID mismatch after refresh" to aid debugging.

4. **Type `authResponse` and `brokerConfig` (L822, L863):** Replace `any` with proper interfaces derived from the API contracts, especially for `access_token`, `refresh_token`, and `expires_at` fields.

5. **Add retry logic for `setSavedAccountPassword` (L965–967):** The `.catch()` only logs — consider adding a retry mechanism or queuing the save for the next app launch if SecureStore is temporarily unavailable.

6. **Consider extracting the 9-guard chain into a reusable validator (L695–779):** The guards follow a consistent pattern (check condition → journal event → Alert → return). A `validateRegistrationInput()` function returning a result type would improve testability and reduce the handler's cyclomatic complexity.

7. **Validate `consumePendingTradeAuthIntent()` contract (L987–1003):** The intent kinds `'order-ticket'`, `'market-order'`, `'pending-order'` are checked but the fallback at L1004–1005 navigates to `/(tabs)/trade` for any other intent kind — ensure this is intentional and doesn't silently drop valid trade intents.


---
<!-- chunk:m03-c017 in=10061 out=5898 verified=true -->

## `app/register.tsx` (Lines 1301–1950 of 2425)

---

- **Purpose:** This file segment contains the lower half of the registration form's JSX (form fields for email, phone number, master password, currency/leverage, initial balance, origin broker, demo group picker, terms acceptance, and submit button), two lazy-mounted searchable ActionSheet overlays (phone country picker and group picker), and the beginning of the `makeStyles` function that defines the complete visual styling for the registration screen. It is the core user-facing form through which a new trader creates a demo account in RTX5, handling field rendering, autofill-reset logic, password strength visualization, and responsive layout.

- **Why We Use It:** This is the primary account-creation UI for the RTX5 mobile trading terminal. It uses Expo Router conventions, React Native cross-platform primitives, and a comprehensive `makeStyles` factory that adapts to dark/light theme, safe-area insets, device width, and font scaling. The registration form is a critical conversion point — users must be able to input credentials, select a demo group, and submit without friction. The `autofillReset` pattern guards against React Native's notoriously unreliable autofill handling on iOS and Android.

- **Line-by-Line & Comment Walkthrough:**

  - **L1301–1315:** Closing of the email `TextInput` props and its enclosing `View` hierarchy. `onFocus` calls `handleFieldFocus('email')` to track which field is active. `onBlur` delegates to `autofillReset.handleFieldBlur('email')` for autofill detection. Platform-specific props suppress autofill interference: `importantForAutofill={"no" as any}` (Android), `autoComplete="email"`, `textContentType="emailAddress"`, `spellCheck={false}`, `autoCorrect={false}`, `disableFullscreenUI={true}`. The `keyboardType="email-address"` and `autoCapitalize="none"` ensure proper email keyboard. `selectionColor` and `cursorColor` use `fieldAccentColor` for theming. `underlineColorAndroid="transparent"` removes the default Android underline. Lines 1316–1318 close the `inputShell` View, then the `inputRow` View, then the wrapping container.

  - **L1320–1343:** Phone number field with an integrated country dial-code picker button. The `onLayout` handler calls `handleFieldLayout('phone')` to measure the input for keyboard avoidance. A `call-outline` Ionicon serves as the row icon. The `Pressable` at L1327–1343 is the country dial-code button (e.g., "+1", "+91") that opens a searchable ActionSheet. It uses `handleOpenPhoneCountryPicker` as its press handler, has `hitSlop` for accessibility, `latencyLabel="register.phoneCountry.open"` for analytics/performance tracking, and `accessibilityState={{ expanded: phoneCountryPickerOpen }}` for screen-reader state. Inside, `Text` at L1339 displays `selectedPhoneCountry.dialCode` with `numberOfLines={1}`, and a `chevron-down` icon at L1342 indicates dropdown behavior.

  - **L1346:** A `View` with `styles.phoneCodeDivider` serves as a vertical hairline separator between the dial-code button and the phone digit input field.

  - **L1348–1364:** The phone `TextInput` for local subscriber digits. It uses `keyboardType="phone-pad"` for numeric entry, and the same autofill-suppression pattern: `importantForAutofill={"no" as any}`, `autoComplete="tel"`, `textContentType="telephoneNumber"`, `spellCheck={false}`, `autoCorrect={false}`, `disableFullscreenUI={true}`. The `onFocus` handler calls `handleFieldFocus('phone')`. `onChangeText` is bound to `setPhone`.

  - **L1368–1405:** Master password field with show/hide toggle. L1369: `onLayout` handler tracks layout for the `'password'` field. L1370: Label displays `t('Master password')`. L1372: `lock-closed-outline` icon. L1373: A flex container wrapping the `TextInput` and autofill caret. L1374–1376: A conditional pseudo-caret (`showFieldFallbackCaret('password')`) renders as an absolute-positioned 2×22px bar in `fieldAccentColor` when autofill detection fails — this is a visual fallback for unreliable platform autofill. L1377–1399: The `TextInput` uses a dynamic `key` from `autofillReset.getFieldKey('password')` to force React remount when autofill is detected. `secureTextEntry={!showPassword}` toggles masking. `onFocus` calls `handleFieldFocus('password')`. `onChangeText` calls both `setPassword(next)` and `autofillReset.handleFieldChange('password', next)`. `onBlur` calls `autofillReset.handleFieldBlur('password')`. Platform props: `autoCapitalize="none"`, `importantForAutofill={"no" as any}`, `autoComplete="off"`, `textContentType="none"` (intentionally suppresses system autofill for security-sensitive password field), `spellCheck={false}`, `autoCorrect={false}`, `disableFullscreenUI={true}`. L1380: `getFieldShieldStyle('password')` applies a conditional style to mask the field during autofill transitions. L1403–1405: An eye-toggle `Pressable` with `hitSlop={15}` switches `showPassword` state, toggling between `eye-off-outline` and `eye-outline` icons.

  - **L1408–1419:** Password strength meter — four horizontal segments rendered via `[0, 1, 2, 3].map()`. Each segment is a `View` with `styles.passwordStrengthBar`. Segments below `visiblePasswordStrengthScore` are colored with `passwordStrengthColor` (red/amber/green), providing visual feedback on password complexity.

  - **L1421–1424:** Textual password strength indicator showing `t('Password strength:')` followed by a colored `passwordStrengthLabel` (e.g., "Weak", "Medium", "Strong") using `passwordStrengthColor`.

  - **L1427–1448:** Read-only currency and leverage display in a `twoColumnRow`. L1430–1435: Left cell shows `t('Currency')` label, `cash-outline` icon, and `selectedCurrency` value. L1439–1447: Right cell shows `t('Leverage')` label, `speedometer-outline` icon, and `selectedLeverage` formatted as `1:${selectedLeverage}` (e.g., "1:100") or `'--'` if unavailable. Both are read-only `Text` elements inside `inputShell` containers, derived from the selected demo group.

  - **L1450–1472:** Initial virtual deposit balance field. Label is `t('Initial balance')`. Uses `wallet-outline` icon, `keyboardType="numeric"`, and the same autofill-suppression pattern. `onChangeText` bound to `setInitialBalance`. `onFocus` calls `handleFieldFocus('initialBalance')`.

  - **L1474–1483:** Read-only origin broker display field. Shows `ORRNN_DEMO_ORIGIN_BROKER` constant or falls back to `t('Not configured')`. Uses `business-outline` icon. This is informational — not user-editable.

  - **L1485–1510:** Selectable MT5 demo group picker row. Label is `t('Group')`. A `Pressable` wraps the entire row, opening `handleOpenGroupPicker` on press. Disabled when `demoGroupOptions.length === 0`. Shows `shield-checkmark-outline` icon, the selected group name (or `t('Demo groups unavailable')` fallback), and a `chevron-down` icon. `accessibilityState` tracks `expanded: groupPickerOpen` and `disabled` state.

  - **L1512–1542:** Legal consent checkbox row. L1515–1522: A `Pressable` checkbox toggles `termsAccepted` via functional updater `(value) => !value`. The checkbox square applies `styles.checkboxChecked` when accepted, showing a white checkmark `Ionicons`. L1525–1541: Legal text with two inline tappable `Text` links: `t('Terms and Conditions')` → `handleOpenTermsAndConditions` and `t('Privacy Policy')` → `handleOpenPrivacyPolicy`. Both use `styles.linkText` for visual styling.

  - **L1544–1570:** Primary "Register a demo account" submit button. A `Pressable` with conditional styling: `styles.registerBtnDisabled` when `isRegisterButtonDisabled`, `styles.registerBtnPressed` when pressed and not disabled. `onPress` calls `handleRegister`. `journalActionLabel` and `journalActionSource` provide analytics instrumentation. Inside, a `LinearGradient` (L1557–1561) fills the button surface with `#1597FF` → `#006DFF` diagonal gradient. L1564–1568: Conditional rendering shows `ActivityIndicator` (white) during `isLoading`, otherwise the `registerButtonLabel` text.

  - **L1571–1609:** Closing of the form `View` (L1571), `ScrollView` (L1573), `KeyboardAvoidingView` (L1574). L1576–1609: Two lazy-mounted searchable ActionSheets. L1577–1590: Phone country code picker, conditionally mounted via `phoneCountryPickerMounted`, with `searchable`, `searchPlaceholder={t('Search country codes...')}`, `detent="large"`, `instantOpen`, `runActionAfterClose={false}`, `androidKeyboardAvoidance="resize"`. L1592–1606: Demo group picker, similarly lazy-mounted via `groupPickerMounted`, with `searchable`, `searchPlaceholder={t('Search groups...')}`, `detent="large"`, `instantOpen`, `runActionAfterClose={false}`, `androidKeyboardAvoidance="resize"`. L1607–1610: Closes the root `View` and `<>` fragment.

  - **L1612–1613:** Comment describing the `makeStyles` function: builds responsive, safe-area-aware, light/dark-mode styles for `LegacyRegisterScreen`.

  - **L1614:** `makeStyles` function signature: accepts `T: ThemeColors`, `isDark: boolean`, `insets: EdgeInsets`, `width: number`, `fontScale: number`. Returns a `StyleSheet` object.

  - **L1616:** `pageBg`: Light mode uses `REGISTER_QUOTES_LIGHT_BACKGROUND` constant (`#F2F4F8`), dark mode uses `T.bg`.

  - **L1619:** `surface`: Light mode uses `#FFFFFF`, dark mode uses `T.glass2`.

  - **L1622:** `raisedSurface`: Light mode uses `rgba(15,23,42,0.04)`, dark mode uses `T.glass1`. Used for badges and phone dial-code button.

  - **L1625:** `selectedSurface`: Light mode uses `rgba(37,99,235,0.06)`, dark mode uses `T.glass3`. Highlight for selected group rows.

  - **L1628:** `divider`: Light mode uses `rgba(15,23,42,0.07)`, dark mode uses `T.borderSubtle`. Hairline divider color.

  - **L1631:** `border`: Light mode uses `#DFE7F1`, dark mode uses `T.border`. Standard input card border.

  - **L1634:** `borderStrong`: Light mode uses `#D8E2EF`, dark mode uses `T.borderMedium`. Prominent card border.

  - **L1637:** `primaryBlue`: Light mode uses `T.trading.buy.primary`, dark mode uses `T.accent`. Checkboxes, links, button accents.

  - **L1640:** `heroTitleColor`: Light mode uses `T.text`, dark mode uses `#FFFFFF`. High-contrast header title.

  - **L1643:** `secondaryText`: Uses `T.textSub` for both modes. Optional tags and legal copy.

  - **L1646:** `fieldText`: Uses `T.text` for both modes. Primary input value text.

  - **L1649:** `mutedText`: Uses `T.textMuted` for both modes. Caption text and section titles.

  - **L1652:** `actionTintBg`: Light mode uses `rgba(37,99,235,0.08)`, dark mode uses `raisedSurface`. Unchecked legal consent checkbox background.

  - **L1654–1655:** `singleColumn` responsive breakpoint: stacks Currency and Leverage vertically instead of side-by-side when viewport width (minus insets) is <360px or `fontScale > 1.3`. This handles small phones and accessibility font scaling.

  - **L1658–1666:** `bg` style: Full-screen root container with `flex: 1`, `pageBg` background, and safe-area insets for top, left, and right padding.

  - **L1668–1671:** `container` style: Flex wrapper around the `KeyboardAvoidingView` with `flex: 1`.

  - **L1673–1684:** `headerRow` style: Horizontal flex row with `divider` bottom border, `pageBg` background, `zIndex: 10`, `elevation: 0`. Contains back button, title, and right spacer.

  - **L1686–1695:** `headerBackButton` style: 44×44 touch target, centered content, `flexShrink: 0` to prevent squishing.

  - **L1697–1707:** `headerTitle` style: `T.text` color, `FONT_SIZE.titleSm` (17px), `FONT_WEIGHT.medium`, centered text, `flex: 1`, `paddingHorizontal: 12`.

  - **L1709–1714:** `headerRightSpacer` style: Empty 44×44 box to visually center the header title. `flexShrink: 0`.

  - **L1716–1720:** `scrollContent` style: `paddingBottom` uses `REGISTER_KEYBOARD_BOTTOM_PADDING + insets.bottom` for keyboard clearance, `paddingTop: 16`.

  - **L1722–1729:** `formContainer` style: `maxWidth: 760`, `alignSelf: 'center'`, responsive `paddingHorizontal` (16px for <360px, 24px otherwise).

  - **L1731–1743:** `inlineStatus` style: Informational banner card for service status messages. Horizontal flex row with `gap: 10`, rounded 16px corners, conditional border/background colors (blue tint in light, surface in dark).

  - **L1745–1749:** `inlineStatusError` style: Red-tinted override for `inlineStatus`, with conditional alpha values for dark/light.

  - **L1751–1759:** `inlineStatusIcon` style: 30×30 rounded icon badge inside `inlineStatus`.

  - **L1761–1765:** `inlineStatusBody` style: `flex: 1`, `minWidth: 0` for text truncation.

  - **L1767–1772:** `inlineStatusTitle` style: Bold 13px title (`FONT_SIZE.md`, `FONT_WEIGHT.medium`).

  - **L1774–1780:** `inlineStatusText` style: 11px description (`FONT_SIZE.xs`), `T.textSub` color, `lineHeight: 15`.

  - **L1782–1791:** `inlineRetryBtn` style: Compact 34px-tall retry button with `T.accent` background, 10px border radius.

  - **L1793–1798:** `inlineRetryBtnText` style: White 12px semibold label (`FONT_WEIGHT.uiSemibold`).

  - **L1800–1813:** `statusGate` style: Centered empty/error state gate card. 20px horizontal margin, 16px border radius, conditional border/background colors for dark/light.

  - **L1815–1824:** `statusGateIcon` style: 56×56 circular icon holder with `borderRadius: 28`.

  - **L1826–1833:** `statusGateTitle` style: Bold 16px heading (`FONT_SIZE.xl`, `FONT_WEIGHT.medium`), centered.

  - **L1835–1842:** `statusGateText` style: Muted 13px body (`FONT_SIZE.md`), centered.

  - **L1844–1854:** `retryBtn` style: Primary retry button. `T.accent` background, 120px min-width, 44px height, 12px border radius.

  - **L1856–1859:** `retryBtnPressed` style: 0.85 opacity when pressed.

  - **L1861–1866:** `retryBtnText` style: White 14px semibold label.

  - **L1868–1873:** `groupSelector` style: Outer spacing wrapper for inline group selector card. Transparent background, 12px bottom padding.

  - **L1875–1887:** `groupSurface` style: Elevated card with 16px border radius, `borderStrong` border, `surface` background, shadow (light mode only: `shadowOpacity: 0.06`, `elevation: 2`), `overflow: 'hidden'`.

  - **L1889–1896:** `groupHeaderRow` style: Horizontal flex row with `gap: 10`, 14px/12px padding.

  - **L1898–1906:** `groupHeaderIcon` style: 36×36 rounded icon badge (`borderRadius: 12`). Conditional background: `raisedSurface` in dark, `rgba(37,99,235,0.10)` in light.

  - **L1908–1912:** `groupHeaderCopy` style: `flex: 1`, `minWidth: 0` for text truncation.

  - **L1914–1921:** `groupSectionLabel` style: 11px uppercase muted label (`T.textMuted`, `textTransform: 'uppercase'`).

  - **L1923–1929:** `groupSectionSubtitle` style: 14px bold subtitle (`FONT_SIZE.base`, `FONT_WEIGHT.regular`).

  - **L1931–1943:** `groupSectionCount` style: Pill badge for demo group count. 28×28, `borderRadius: 14`, centered text, conditional background.

  - **L1945–1950:** `groupOptions` style: List container with a 1px top border (`divider`/`rgba(15,23,42,0.08)`).

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This segment contains only JSX rendering and style definitions. The actual API calls (`handleRegister`, group fetching, etc.) are defined in other parts of the file outside this segment.

- **Strengths:**
  - **Comprehensive autofill reset pattern** (L1303, L1374–1376, L1378, L1384, L1387, L1393–1395): Uses `autofillReset.getFieldKey()`, `handleFieldChange()`, `handleFieldBlur()`, `showFieldFallbackCaret()`, and `getFieldShieldStyle()` to handle unreliable platform autofill behavior on both iOS and Android. The dynamic `key` on L1378 forces React remount when autofill is detected.
  - **Responsive layout** (L1654–1655): The `singleColumn` breakpoint at 360px width and 1.3× font scale ensures usability on small phones and accessibility settings.
  - **Strong accessibility support** (L1335–1337, L1496–1502): `accessibilityRole`, `accessibilityLabel`, `accessibilityState` with `expanded` and `disabled` states for all interactive elements.
  - **Lazy-mounting of ActionSheets** (L1577, L1593): Conditional rendering via `phoneCountryPickerMounted` and `groupPickerMounted` prevents unnecessary overhead.
  - **Theme-aware styles** (L1614–1652): Every style variable has explicit dark/light mode branches, using semantic theme tokens rather than hardcoded values.
  - **Analytics instrumentation** (L1553–1554): `journalActionLabel` and `journalActionSource` on the register button provide audit trail for user actions.
  - **Password strength visualization** (L1408–1424): Dual visual feedback — four-segment bar meter plus textual label — provides clear, accessible password quality indication.

- **Issues, Bugs & Risks:**
  - **L1309, L1358, L1393, L1464:** `importantForAutofill={"no" as any}` — The `as any` type assertion bypasses TypeScript safety. While necessary for cross-platform compatibility, this suppresses type checking and could mask future React Native type changes. Consider using a typed platform-conditional prop pattern.
  - **L1349–1364:** The phone `TextInput` has `onFocus={() => handleFieldFocus('phone')}` but no corresponding `onBlur` handler calling `autofillReset.handleFieldBlur('phone')`, unlike the email field (L1303) and password field (L1387). This inconsistency means the phone field may not properly detect platform autofill events.
  - **L1350:** `style={[styles.input, { outlineStyle: 'none', outlineWidth: 0 }] as any}` — Inline style objects are recreated on every render, causing unnecessary re-renders. Consider hoisting these into `useMemo` or pre-defined constants.
  - **L1444:** `{selectedLeverage ? `1:${selectedLeverage}` : '--'}` — If `selectedLeverage` is `0`, the falsy check will display `'--'` instead of `'1:0'`. Should use `selectedLeverage != null` instead.
  - **L1480:** `ORRNN_DEMO_ORIGIN_BROKER || t('Not configured')` — If `ORRNN_DEMO_ORIGIN_BROKER` is an empty string, this falls back correctly, but if it's `undefined` vs `null`, the behavior may differ. Consider explicit null check.
  - **L1500:** `disabled: demoGroupOptions.length === 0` — When groups are unavailable, the group picker is disabled but there's no visual affordance (e.g., reduced opacity) beyond the text fallback on L1506. Users may not understand why the picker is unresponsive.
  - **L1655:** `fontScale > 1.3` threshold for `singleColumn` — This is a heuristic that may not account for all accessibility font scaling scenarios. Some languages (e.g., German, Chinese) may need layout adjustments at lower font scales.
  - **L1718:** `REGISTER_KEYBOARD_BOTTOM_PADDING + insets.bottom` — If `REGISTER_KEYBOARD_BOTTOM_PADDING` is excessively large on devices with large bottom insets (e.g., iPhone with home indicator), the scroll content may have excessive bottom padding, pushing content out of view.

- **Recommended Changes & Improvements:**
  1. **Add `onBlur` handler to phone `TextInput`** (around L1352): Add `onBlur={() => autofillReset.handleFieldBlur('phone')}` for consistency with email and password fields.
  2. **Fix leverage display for zero value** (L1444): Change `selectedLeverage ? `1:${selectedLeverage}` : '--'` to `selectedLeverage != null ? `1:${selectedLeverage}` : '--'`.
  3. **Extract inline style objects** (L1350, L1380, L1456, etc.): Move `{ outlineStyle: 'none', outlineWidth: 0 }` into pre-computed constants or `useMemo` to avoid recreation on every render.
  4. **Add visual disabled state for group picker** (L1502): Apply a reduced opacity style when `demoGroupOptions.length === 0` to visually communicate the disabled state.
  5. **Add `useMemo` for `makeStyles`** (L1614): Ensure `makeStyles` is memoized with `useMemo` keyed on `[T, isDark, insets, width, fontScale]` to prevent style recreation on unrelated re-renders.
  6. **Consider i18n-aware breakpoints** (L1655): The 360px and 1.3× thresholds should be tested across all supported languages, especially RTL and CJK locales.


---
<!-- chunk:m03-c018 in=9361 out=6952 verified=true -->

## `app/register.tsx` (Lines 1951–2425 of 2425)

- **Purpose:** This is the final segment of the Expo Router register screen file, containing the tail end of a large StyleSheet object with styles for grouped form sections, input fields, phone code pickers, password strength indicators, two-column layouts, checkbox/terms rows, register button states, and a login prompt link. It also contains the default export component `SharedAuthenticationEntry` which renders `AuthEntryScreen` in "demo" mode for the `/register` route.

- **Why We Use It:** This stylesheet is part of a unified authentication screen system. The styles define a design system for form elements (grouped selectors, input shells, radio buttons, pill badges, dividers, password strength meters, checkboxes) that must be consistent across dark/light themes. The default export at L2423 provides the Expo Router file-based routing entry point for the "register" navigation path, delegating to the shared `AuthEntryScreen` component with a `form="demo"` prop.

- **Line-by-Line & Comment Walkthrough:**
  - **L1951–1959:** `groupLoadingOption` style — a placeholder row inside `groupOptions` with minHeight 64, horizontal row layout, centered items, 10px gap, and 14px/12px horizontal/vertical padding. Used as a loading skeleton state for group selection rows.
  - **L1961–1966:** `groupLoadingText` — muted 12px loading label styled with `T.textSub` color, `FONT_SIZE.sm`, and regular weight. Renders inside `groupLoadingOption`.
  - **L1968–1977:** `groupOption` — an individual selectable group row with `position: 'relative'` (to anchor the absolute-positioned divider), horizontal layout, 64px minimum height, 10px gap, and 10px/14px vertical/horizontal padding.
  - **L1979–1982:** `groupOptionSelected` — applies `selectedSurface` background color when a group row is selected, creating a highlighted tint effect.
  - **L1984–1993:** `groupRadio` — a 22×22 circular radio button indicator with 11px borderRadius, 2px border. Uses conditional `borderColor`: `T.borderHi` in dark mode, `rgba(100,116,139,0.38)` in light mode. Centers content with `alignItems` and `justifyContent`.
  - **L1995–1999:** `groupRadioSelected` — fills the radio with `T.accent` for both border and background when selected, creating the filled radio state.
  - **L2001–2005:** `groupOptionTextWrap` — flex container with `minWidth: 0` to prevent flex overflow, wrapping the group name and description text.
  - **L2007–2013:** `groupOptionTopRow` — a row inside `groupOptionTextWrap` using `space-between` to place the group name and selection pill on opposite sides.
  - **L2015–2021:** `groupOptionName` — bold 14px group name text (`FONT_SIZE.base`, medium weight, `T.text` color, flex:1).
  - **L2023–2029:** `groupOptionDescription` — secondary 12px description showing currency/leverage info, using `T.textSub`, 16px lineHeight, 3px top margin.
  - **L2031–2037:** `groupSelectedPill` — small pill badge (8px/4px padding, 10px borderRadius) marking the active group. Uses `raisedSurface` in dark mode, `rgba(37,99,235,0.12)` in light mode for the background.
  - **L2039–2045:** `groupSelectedPillText` — uppercase 10px accent-colored label inside the pill, using `FONT_SIZE.micro` and medium weight.
  - **L2047–2055:** `groupOptionDivider` — absolutely positioned 1px hairline divider at the bottom of each group row, indented 46px from the left (past the radio button). Uses conditional color for dark/light mode.
  - **L2057–2067:** `formSectionTitle` — uppercase 11px section heading for grouped form cards, using `T.textMuted`, medium weight, with top/bottom margins.
  - **L2069–2082:** `formSectionBlock` — rounded (18px) bordered surface block wrapping grouped form sections. Has conditional shadow: `shadowOpacity: 0` in dark mode, `0.04` in light mode. Uses `elevation` for Android shadow compatibility.
  - **L2084–2087:** `inputRow` — simple bottom margin (11px) separating labeled form field rows.
  - **L2089–2093:** `inputRowIcon` — fixed 22px centered slot for leading Ionicons inside `inputShell`, with `textAlign: 'center'`.
  - **L2095–2103:** `inputLabel` — semi-bold 14px field label (`FONT_SIZE.base`, medium weight) placed above each input shell, using `heroTitleColor`.
  - **L2105–2111:** `inputOptionalLabel` — muted "(optional)" suffix inside `inputLabel`, using `secondaryText`, `FONT_SIZE.md`, and regular weight.
  - **L2113–2124:** `inputShell` — 48px minimum height rounded bordered box (8px borderRadius, 1px border) wrapping each field's icon, input control, and trailing icon. Horizontal layout with 8px gap and 12px horizontal padding.
  - **L2126–2129:** `inputShellPressed` — subtle opacity dim (0.86) when the input shell or phone code button is pressed/touched.
  - **L2131–2143:** `phoneCodeButton` — compact rounded pill button (54px minWidth, 36px minHeight) displaying the active phone dial code (e.g. "+1") with a chevron. Uses `raisedSurface` background, 7px borderRadius, 3px internal gap.
  - **L2145–2151:** `phoneCodeText` — semi-bold 14px dial-code label inside `phoneCodeButton`, using `fieldText` color, `FONT_SIZE.base`, and `includeFontPadding: false`.
  - **L2153–2158:** `phoneCodeDivider` — 1px vertical separator (28px height) between `phoneCodeButton` and the phone number TextInput, using `border` color.
  - **L2160–2180:** `input` — the main borderless TextInput style. Notable: uses `Math.max(44, Math.ceil(22 * fontScale + 16))` for dynamic height calculation that respects OS font scaling. Has transparent background/border, `textAlignVertical: 'center'`, and `includeFontPadding: false` for precise text positioning.
  - **L2182–2190:** `readonlyValue` — right-aligned read-only text value style, using `FONT_SIZE.xl`, medium weight, and `fieldText` color.
  - **L2192–2197:** `fieldDivider` — 1px indented horizontal divider (62px left margin) for stacked list-style inputs.
  - **L2199–2207:** `eyeIconBtn` — 30×30 circular touch target (15px borderRadius) for the Master Password show/hide toggle button, with transparent background.
  - **L2209–2216:** `passwordStrengthRow` — horizontal 4-segment bar container for the password strength visual indicator. Fixed 168px width, 4px gap, with 10px top and 5px bottom margins.
  - **L2218–2224:** `passwordStrengthBar` — individual 4px-tall rounded bar segment inside `passwordStrengthRow`. Uses conditional background color (dark: `divider`, light: `rgba(100,116,139,0.42)`).
  - **L2226–2232:** `passwordStrengthText` — 12px caption below the strength bars showing "Password strength: Strong/Medium/Weak" using `mutedText`, `FONT_SIZE.sm`, regular weight.
  - **L2234–2240:** `twoColumnRow` — responsive 2-column layout that switches to 1 column when `singleColumn` is true (narrow screens or high fontScale). Uses conditional `flexDirection`.
  - **L2242–2247:** `twoColumnCell` — equal-width cell inside `twoColumnRow` with conditional `flex` (undefined in single-column, 1 in 2-column) and `alignSelf: 'stretch'`.
  - **L2249–2256:** `selectValue` — 14px semi-bold text value for read-only/picker-style `inputShell` boxes (Currency, Leverage, Origin, Group).
  - **L2258–2262:** `originBrokerValueStack` — vertical text wrapper for multi-line origin broker displays with `minWidth: 0`.
  - **L2264–2271:** `originBrokerPrimaryValue` — primary 14px semi-bold line inside the broker value stack, `FONT_SIZE.base`, 17px lineHeight, `fieldText` color.
  - **L2273–2281:** `originBrokerSecondaryValue` — secondary 12px muted line inside the broker value stack, `secondaryText` color, `FONT_SIZE.sm`, 15px lineHeight, 2px top margin.
  - **L2283–2295:** `demoTypeRow` — bordered card row for the demo account type header with 48px minHeight, 8px borderRadius, 1px border, and `surface` background.
  - **L2297–2303:** `demoTypeText` — bold 16px title text inside `demoTypeRow`, using `FONT_SIZE.xl` and semibold weight.
  - **L2305–2312:** `termsRow` — horizontal row aligning the Terms & Privacy checkbox square beside the legal consent text, with flex-start alignment and 10px gap.
  - **L2314–2324:** `checkbox` — 22×22 rounded square checkbox outline (5px borderRadius) tinted with `primaryBlue` border and `actionTintBg` background.
  - **L2326–2329:** `checkboxChecked` — solid blue background fill applied when `termsAccepted` is true.
  - **L2331–2338:** `termsText` — 14px wrapping consent copy beside the checkbox, using `secondaryText`, 20px lineHeight, regular weight.
  - **L2340–2344:** `linkText` — highlighted semi-bold blue text for tappable "Terms and Conditions" and "Privacy Policy" links, using `primaryBlue` and `FONT_WEIGHT.uiSemibold`.
  - **L2346–2361:** `registerBtn` — outer shadow-casting button container for "Register a demo account". Has 54px minHeight, 8px borderRadius, `primaryBlue` background, colored shadow (opacity 0.28, radius 14, offset 8px), and Android elevation 6.
  - **L2363–2374:** `registerGradient` — full-bleed inner `LinearGradient` layout centering the spinner or button label, with stretch alignment and 18px/14px padding.
  - **L2376–2380:** `registerBtnPressed` — tactile press feedback (85% opacity, 0.98 scale transform) when tapping the enabled Register button.
  - **L2382–2387:** `registerBtnDisabled` — muted 55% opacity with shadow removed while `isRegisterButtonDisabled` is true.
  - **L2389–2397:** `registerBtnText` — crisp white 16px semi-bold label inside `registerGradient`, `flexShrink: 1` for overflow safety, centered, `FONT_SIZE.xl`.
  - **L2399–2405:** `loginPromptContainer` — centered bottom row for the "Already have an account? Sign in" link, with 24px top margin.
  - **L2407–2411:** `loginPromptText` — muted 14px prompt text inside the login container, using `T.textSub`.
  - **L2413–2418:** `loginLinkText` — accent 14px semi-bold link text, using `T.accent` and `FONT_WEIGHT.uiSemibold`.
  - **L2419:** Closes the `StyleSheet.create()` call with `});`.
  - **L2422:** Comment explaining the export — the default "/register" route opens the unified AuthEntryScreen in "demo" mode.
  - **L2423:** Default export: `SharedAuthenticationEntry` renders `<AuthEntryScreen form="demo" />`, making this file the Expo Router entry for the `/register` route.
  - **L2425:** Trailing empty line (EOF).

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice — this is purely a StyleSheet and route component definition.

- **Strengths:**
  - **L1990, L2036, L2054, L2223:** Consistent use of conditional theming (`isDark`) for colors across light/dark modes.
  - **L2170:** Dynamic font-scale-aware height calculation (`Math.max(44, Math.ceil(22 * fontScale + 16))`) ensures accessibility compliance with large system fonts.
  - **L2236, L2244:** Responsive `singleColumn` switch for narrow screens prevents layout overflow on smaller devices.
  - **L2376–2380:** Tactile press feedback (opacity + scale transform) provides clear user interaction affordance.
  - **L2382–2387:** Disabled state clearly communicates non-interactivity with reduced opacity and removed shadow.
  - **L2423:** Minimal default export delegating to `AuthEntryScreen` follows the thin-route pattern used throughout the app.

- **Issues, Bugs & Risks:**
  - **L2063:** `letterSpacing: 0` is redundant on most platforms (default is 0) and may conflict with iOS native letter-spacing defaults. Minor but unnecessary.
  - **L2036:** Hardcoded `rgba(37,99,235,0.12)` for the light-mode pill background — if `primaryBlue` changes, this won't update automatically, creating a potential color mismatch.
  - **L2054:** `left: 46` in `groupOptionDivider` is a magic number that assumes the radio button + gap width equals 46px. If the radio or gap dimensions change, this will become misaligned.
  - **L2195:** `marginLeft: 62` in `fieldDivider` is another magic number. Same fragility as L2054.
  - **L2213:** `width: 168` for `passwordStrengthRow` is a fixed width that may not adapt well on very small screens or with localization.
  - **L2423:** The route renders `AuthEntryScreen form="demo"` but there's no error boundary or Suspense wrapper visible here. If `AuthEntryScreen` throws during render, there's no local recovery.

- **Recommended Changes & Improvements:**
  - Replace magic numbers at L2050 (`left: 46`) and L2195 (`marginLeft: 62`) with named constants derived from the actual radio/icon widths and gaps to prevent drift.
  - Consider using the same `T.accent` token for the pill background at L2036 with an opacity modifier rather than a hardcoded RGBA value, to stay in sync with theme changes.
  - Add an `ErrorBoundary` wrapper around the default export at L2423, or verify that the parent router provides one.
  - Consider making `passwordStrengthRow` width responsive (e.g., percentage-based or flex-based) instead of hardcoded 168px at L2213.

---

## `app/settings/about.tsx` (Lines 1–26 of 26)

- **Purpose:** Defines the Expo Router file-based route for `/settings/about`. This is the "About" page screen showing app logo, version info, and quick action rows (Rate, User guide, Privacy Policy, Account Deletion, Report Bug). It delegates all UI to the shared `AboutScreen` component.

- **Why We Use It:** Expo Router maps files in the `app/` directory to URL routes. This thin route file exists so that direct navigation to `/settings/about` (via deep links, router pushes, or the sidebar) resolves to the shared `AboutScreen` implementation without code duplication. The header comment explicitly documents the relationship between the route file and the underlying feature component.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–16:** File-level documentation comment block. Explains the file's purpose (About route), its content (app logo, version, action rows), and the engineering rationale (delegating to `AboutScreen` to avoid code duplication between direct navigation and the pre-mounted sidebar).
  - **L18–19:** Imports `AboutScreen` from `../../src/features/settings/AboutScreen` using a named import. The relative path follows the Expo Router convention of referencing `src/` features from the `app/` directory.
  - **L21–25:** Default export `AboutRoute` function component. Renders `<AboutScreen />` as its return value. The comment explains this is the component Expo Router renders when navigating to "/settings/about". No props are passed to `AboutScreen`, indicating it manages its own state and navigation context internally.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.

- **Strengths:**
  - **L1–16:** Excellent inline documentation explaining both the "what" and "why" of this file's existence, making maintenance straightforward.
  - **L19:** Named import (`{ AboutScreen }`) clearly indicates the source module exports multiple components.
  - **L22–25:** Minimal route component delegates entirely to the feature module, following the project's established pattern for settings routes.

- **Issues, Bugs & Risks:**
  - **L19:** The import path uses `../../src/features/settings/AboutScreen` — if this module is missing or has a broken export, the route will fail at bundle time. No runtime guard exists, but this is standard Expo Router behavior.
  - No `Stack.Screen` options are configured here (unlike `account-deletion.tsx` and `accounts.tsx` which both set `headerShown: false`). This may be intentional if `AboutScreen` uses the default Expo Router header, or it could be an oversight.

- **Recommended Changes & Improvements:**
  - Verify whether `AboutScreen` draws its own header; if so, add `<Stack.Screen options={{ headerShown: false }} />` for consistency with sibling routes.
  - Consider adding an `ErrorBoundary` fallback if the About page can be reached from multiple entry points and needs graceful degradation.

---

## `app/settings/account-deletion.tsx` (Lines 1–41 of 41)

- **Purpose:** Defines the Expo Router screen for `/settings/account-deletion`. This route enables users to submit an Account Deletion request from within the app, satisfying Apple App Store and Google Play Store privacy requirements for in-app account deletion.

- **Why We Use It:** Apple (App Store Guideline 5.1.1(v)) and Google Play both require that apps offering account creation also provide in-app account deletion. This route reuses `DeveloperContactRequestScreen` in `"account-deletion"` mode, which pre-fills the subject, message body (including user's account ID and server), validates email, and prepares a support request. Having a dedicated route file (rather than only relying on the About screen's `AboutDetailDestinationHost`) ensures that direct deep links and router pushes to `/settings/account-deletion` work correctly.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–19:** File-level documentation comment block. Explains the compliance requirement, the reuse of `DeveloperContactRequestScreen` in "account-deletion" mode, and why a dedicated route file exists alongside the About screen integration.
  - **L21–22:** Imports `Stack` from `expo-router`. Comment explains it's used to configure the navigation header for this screen.
  - **L24–25:** Imports `DeveloperContactRequestScreen` from `../../src/features/settings/AboutScreen`. Comment notes this is a shared contact/request form component also used by the About screen's detail host.
  - **L27–28:** Default export `AccountDeletionRoute` function component. Comment identifies this as the route rendered at "/settings/account-deletion".
  - **L30–38:** Return statement wraps content in a React Fragment (`<>...</>`). Contains:
    - **L33–34:** `<Stack.Screen options={{ headerShown: false }} />` — hides the default Expo Router header bar because `DeveloperContactRequestScreen` draws its own custom header.
    - **L36–37:** `<DeveloperContactRequestScreen mode="account-deletion" />` — renders the contact request screen locked into "account-deletion" mode. The `mode` prop presumably controls pre-filled content, available categories, and form validation rules.
  - **L39–41:** Closing brace and trailing newline.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None directly in this slice, though `DeveloperContactRequestScreen` in "account-deletion" mode likely calls a backend support/contact API to submit the deletion request.

- **Strengths:**
  - **L1–19:** Thorough documentation explaining the Apple/Google compliance motivation and the engineering design decision to have a dedicated route file.
  - **L34:** Explicitly hides the default header to avoid duplicate headers — consistent with other settings routes.
  - **L37:** Uses the `mode` prop pattern to reuse the same component for multiple contact request types (deletion, bug report, etc.), following DRY principles.

- **Issues, Bugs & Risks:**
  - **L25:** Importing from `AboutScreen` (a settings feature module) creates a coupling between the account-deletion route and the About screen module. If `AboutScreen` is refactored or its exports change, this route breaks.
  - **L37:** The `mode="account-deletion"` prop is a string literal — if `DeveloperContactRequestScreen` uses strict prop validation or TypeScript discriminated unions, an invalid mode would cause a runtime error. No defensive handling is visible here.
  - No loading state, error boundary, or retry mechanism is visible at this route level — if the underlying component fails to load or the API call fails, error handling depends entirely on `DeveloperContactRequestScreen`'s internal implementation.

- **Recommended Changes & Improvements:**
  - Consider extracting `DeveloperContactRequestScreen` into its own dedicated module (e.g., `src/features/settings/DeveloperContactRequestScreen`) rather than exporting it from `AboutScreen`, to reduce cross-module coupling.
  - Add a comment or TypeScript type annotation clarifying the valid values for the `mode` prop.
  - Verify that the deletion request flow includes proper confirmation dialogs and post-submission feedback to avoid accidental deletions.

---

## `app/settings/accounts.tsx` (Lines 1–96 of 96)

- **Purpose:** Defines the Expo Router screen for `/settings/accounts`, where users can view saved trading accounts, switch between accounts, change passwords, remove accounts, or add new broker connections. This route uses a deferred loading pattern (`DeferredRouteModule`) to keep navigation feeling instant even though the full AccountsScreen is a large module.

- **Why We Use It:** The `AccountsScreen` module is intentionally large and complex. To prevent route transitions from feeling sluggish, the app uses a two-phase loading strategy: (1) startup idle warmup preloads the module into a shared `DeferredRouteModule` cache using `ACCOUNTS_ROUTE_MODULE_CACHE_KEY`, and (2) when the route is opened, a lightweight `SettingsRouteLaunchPreview` skeleton is shown immediately while the full screen mounts in the background. This pattern ensures fast perceived navigation even for heavy screens.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–18:** File-level documentation comment block. Explains the file's purpose (accounts management route), the deferred loading pattern using `DeferredRouteModule`, the shared cache key mechanism (`ACCOUNTS_ROUTE_MODULE_CACHE_KEY`), and the skeleton preview fallback behavior.
  - **L20–21:** Imports `Stack` (for header configuration) and `router` (for programmatic navigation) from `expo-router`.
  - **L23–24:** Imports `SettingsRouteLaunchPreview` — a lightweight skeleton preview UI shown while the full AccountsScreen is loading.
  - **L26–27:** Imports `DeferredRouteModule` — the wrapper component that loads heavy route components in the background and swaps them in when ready.
  - **L29–36:** Imports `ACCOUNTS_ROUTE_MODULE_CACHE_KEY` and `loadAccountsScreenRoute` from `../../src/features/settings/accountsScreenPreload`. The cache key is a unique string identifier (`'settings/accounts'`) used to look up or store the loaded module. The loader function dynamically imports `AccountsScreen` on demand.
  - **L38–39:** Imports `safeRouterBack` from `../../src/utils/navigation` — a utility that pops history if available, or safely redirects to a fallback route without crashing.
  - **L41–42:** Constant `SETTINGS_ROUTE_MOUNT_DELAY_MS = 0` — the delay before mounting the loaded screen. Set to 0 meaning it starts right away after initial paint frames.
  - **L44–45:** Default export `AccountsRoute` function component.
  - **L47–48:** Return wraps content in a React Fragment to group elements without an extra View wrapper.
  - **L50–51:** `<Stack.Screen options={{ headerShown: false }} />` — hides the default Expo Router header because both the preview and AccountsScreen render their own top bar.
  - **L53–92:** `<DeferredRouteModule>` configuration:
    - **L57:** `cacheKey={ACCOUNTS_ROUTE_MODULE_CACHE_KEY}` — reuses the pre-warmed AccountsScreen component from the shared cache.
    - **L60:** `load={loadAccountsScreenRoute}` — provides the async import function for cases where the screen was not preloaded.
    - **L63:** `mountDelayMs={SETTINGS_ROUTE_MOUNT_DELAY_MS}` — 0ms delay so the route transition paints without freezing.
    - **L66–91:** `fallback` prop — renders `SettingsRouteLaunchPreview` with:
      - **L71:** `title="Accounts"` — header title.
      - **L74:** `subtitle="Manage trading accounts"` — descriptive subtitle.
      - **L77:** `icon="server-outline"` — Ionicons server icon for the preview hero card.
      - **L80–89:** `onBack` handler — prevents default behavior (`event.preventDefault()`), stops propagation (`event.stopPropagation()`), then calls `safeRouterBack(router, '/(tabs)/settings')` to pop back or fall back to the settings tab. This ensures the Back button works even if the module hasn't finished loading.
  - **L93–95:** Closing tags and trailing newline.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None directly in this slice — the actual API calls happen inside `AccountsScreen` which is loaded dynamically.

- **Strengths:**
  - **L42:** Setting `SETTINGS_ROUTE_MOUNT_DELAY_MS = 0` is appropriate — it allows the route to mount as soon as the module resolves without artificial delay.
  - **L80–89:** The `onBack` handler correctly uses `event.preventDefault()` and `event.stopPropagation()` before calling `safeRouterBack`, preventing event interference and ensuring graceful fallback navigation.
  - **L88:** Uses `safeRouterBack` with a fallback route `'/(tabs)/settings'` — this prevents crashes when the navigation history is empty (e.g., deep link entry).
  - **L54–92:** The `DeferredRouteModule` pattern cleanly separates the loading skeleton from the full content, providing a better perceived performance experience.

- **Issues, Bugs & Risks:**
  - **L54–92:** The `DeferredRouteModule` component's contract is not fully visible here — if it doesn't properly handle the case where `load` rejects (e.g., network failure during dynamic import), the user may see the skeleton indefinitely with no error message or retry option.
  - **L42:** `SETTINGS_ROUTE_MOUNT_DELAY_MS = 0` means there's no debounce — if the user rapidly navigates away and back, multiple mount attempts could occur. The `DeferredRouteModule` should handle this internally, but it's worth verifying.
  - **L88:** The fallback route `'/(tabs)/settings'` is hardcoded. If the tab route structure changes (e.g., tabs are renamed or reorganized), this fallback will break silently, causing a navigation error instead of a graceful fallback.
  - **L30–36:** The imports from `accountsScreenPreload` create a hard dependency on that module existing and exporting both symbols. If the preload module is refactored or moved, this route will fail at bundle time.

- **Recommended Changes & Improvements:**
  - Add an error state or retry mechanism to `DeferredRouteModule`'s API so that if the dynamic import fails, the route can display an error message with a "Try Again" button rather than showing the skeleton forever.
  - Consider extracting the fallback route path `'/(tabs)/settings'` into a shared constant to keep it in sync with the actual tab configuration.
  - Verify that rapid back-and-forth navigation doesn't cause memory leaks or stale module references in `DeferredRouteModule`.
  - Add a comment documenting what happens if `loadAccountsScreenRoute` rejects — this makes the error contract explicit for future maintainers.


---
<!-- chunk:m03-c019 in=8568 out=3317 verified=true -->

## `app/settings/broker-detail.tsx` (Lines 1–213 of 213)
- **Purpose:** Defines the Expo Router screen for `/settings/broker-detail`. It serves as the sign-in/account-opening entry point after a user selects a broker. The file contains two distinct logical implementations: `LegacyBrokerDetailRoute` (a deferred module loader with smooth back/demo transitions) and `SharedAuthenticationEntry` (the active default export rendering the unified `AuthEntryScreen` in login mode).
- **Why We Use It:** This dual-export structure supports a transition phase in the application's architecture. While retaining a legacy route definition (`LegacyBrokerDetailRoute`) for reference or backward compatibility, the active route (`SharedAuthenticationEntry`) implements a unified authentication flow, reducing context switching and providing a seamless login modal experience over existing views.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–18:** Header comments describe the file's purpose and structure, highlighting the active default export vs. the retained legacy route implementation.
  - **L20–31:** Imports `AuthEntryScreen`, `useLocalSearchParams`, `useRouter`, and `BrokerDetailLaunchShell`. These establish the dependencies for the unified auth flow and the legacy fallback UI.
  - **L33–43:** Imports broker detail launch controller helpers (`brokerDetailLaunchController`, `hideBrokerDetailLaunch`, `normalizeBrokerDetailLaunchSelection`) to manage the singleton state and visibility of the broker selection UI.
  - **L45–55:** Imports registration flow controllers (`scheduleRegisterLaunchNavigation`, `showRegisterLaunch`) used by the legacy route to handle transitions to the account registration screen.
  - **L57–64:** Imports lazy-loading utilities (`BROKER_DETAIL_ROUTE_MODULE_CACHE_KEY`, `loadBrokerDetailScreenRoute`) for the deferred loading pattern.
  - **L66–76:** Imports `DeferredRouteModule` and navigation helpers (`safeRouterBack`, `scheduleBackNavigationAfterVisualFrame`) to ensure smooth navigation stack management and immediate visual feedback.
  - **L78–101:** Defines `LegacyBrokerDetailRoute`. Uses `useLocalSearchParams` to extract and type broker metadata (`brokerId`, `brokerName`, `brokerServer`, `brokerServerUrl`, `brokerLogoUrl`, `brokerDomain`).
  - **L104–130:** Computes a memoized `selection` object using `normalizeBrokerDetailLaunchSelection`. Dependencies include all six broker parameter fields to ensure re-computation only when necessary.
  - **L133–147:** Defines `handleBack`. Triggers `showBrokersReturnLaunch`, hides the broker detail launch controller if visible, and executes `safeRouterBack` via `scheduleBackNavigationAfterVisualFrame` to ensure the back press feels instantaneous.
  - **L150–171:** Defines `handleOpenDemo`. Shows the registration launch cover and schedules navigation to `/register-entry` with origin metadata (`broker-detail`) and the current launch revision ID.
  - **L173–207:** Renders `DeferredRouteModule`. Uses `BROKER_DETAIL_ROUTE_MODULE_CACHE_KEY` and `loadBrokerDetailScreenRoute`. Conditionally renders `BrokerDetailLaunchShell` as a fallback if the root launch controller is not visible.
  - **L210–213:** Defines the active default export `SharedAuthenticationEntry`, which simply returns `<AuthEntryScreen form="login" />`, bypassing the legacy logic above.
- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **Legacy Route:** Uses `brokerServerUrl` from params. Relies on `scheduleRegisterLaunchNavigation` (internal logic).
  - **Active Route:** Delegates to `AuthEntryScreen` (logic external to this file).
- **Strengths:**
  - Excellent separation between legacy implementation (L78-208) and active production logic (L211).
  - Robust parameter normalization (L104) prevents invalid state in child components.
  - `handleBack` (L133) correctly utilizes visual frame scheduling to prevent UI lag.
- **Issues, Bugs & Risks:**
  - **L211:** `SharedAuthenticationEntry` completely ignores the `brokerId` and other parameters extracted by the logic in `LegacyBrokerDetailRoute` (L83-101). If a user navigates here intending to log in to a *specific* broker selected in a list, this route currently opens a generic login modal without context.
- **Recommended Changes & Improvements:**
  - Verify if `SharedAuthenticationEntry` should accept params (e.g., `brokerId`) to pass to `AuthEntryScreen` if specific broker context is still required in the new flow.
  - Remove `LegacyBrokerDetailRoute` entirely if the migration to `SharedAuthenticationEntry` is complete, to reduce bundle size and confusion.

## `app/settings/brokers.tsx` (Lines 1–220 of 220)
- **Purpose:** Defines the `/settings/brokers` route, acting as the directory for selecting trading brokers. It handles the critical flow of validating a broker's availability (health check) before attempting to set it as the active guest broker and opening the authentication flow.
- **Why We Use It:** This file abstracts the complexity of the broker selection logic. It ensures that the user cannot select an unreachable broker (preventing errors later) and manages the complex interplay between the sidebar, the broker list, and the authentication modal.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–19:** Header comments explain the lazy-loading strategy and the safety mechanism (`selectedBrokerHealthGate`) used before opening authentication.
  - **L22–31:** Imports `router`, `Alert`, `BrokersLaunchShell`, and standard React/RN components.
  - **L34–43:** Imports `brokersLaunchController` helpers (`consumeBrokersReturnToHostedAccounts`, `hideBrokersLaunch`) to manage the visibility of the launch shell and handle the "return to accounts" logic from the sidebar.
  - **L46–58:** Imports `brokerDetailLaunchController` helpers (`toBrokerDetailLaunchSelection`, `showBrokerDetailLaunch`) for managing the transition to specific broker details.
  - **L61:** Imports `BrokerDirectoryRow` type for strict typing of broker list items.
  - **L64–70:** Imports `selectedBrokerHealthGate` and `SELECTED_BROKER_UNAVAILABLE_MESSAGE`. This is the core mechanism for preventing navigation to dead brokers.
  - **L73–80:** Imports `BROKERS_ROUTE_MODULE_CACHE_KEY` and `loadBrokersScreenRoute` for dynamic module loading.
  - **L82–85:** Imports `DeferredRouteModule` and `showSidebarDestination`.
  - **L88–94:** Imports navigation utilities `safeRouterBack` and `scheduleBackNavigationAfterVisualFrame`.
  - **L97–103:** Imports `selectGuestBrokerById`, `hideSidebarDestination`, and `openAuthFlow`. These are the action handlers for the user's intent.
  - **L106–120:** Defines `BrokersRoute` and uses `useEffect` to track `routeMountedRef`. This prevents state updates (like `Alert.alert`) if the user navigates away while a health check is pending.
  - **L123–128:** Defines `handleSelectBroker`. Returns early if `!broker.selectable`.
  - **L130–163:** Runs `selectedBrokerHealthGate.run`.
    - **L135–152:** On availability, checks `routeMountedRef`, calls `selectGuestBrokerById`, opens `openAuthFlow`, and hides launch controllers. Catches errors to show an `Alert`.
    - **L155–161:** On unavailability, checks `routeMountedRef` and shows the specific unavailability alert.
  - **L165–219:** Renders `DeferredRouteModule`. Uses `BrokersLaunchShell` as the fallback.
  - **L192–214:** Implements custom Back logic. Checks `consumeBrokersReturnToHostedAccounts`. If false, hides launch, calls `safeRouterBack`. If true, re-shows sidebar destination and hides launch before popping.
- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **Protocol:** HTTP/HTTPS.
  - **Endpoint:** Implicit via `selectedBrokerHealthGate.run` targeting `broker.serverUrl`.
  - **Contract:** Expects a success response from health gate to proceed to `openAuthFlow`.
- **Strengths:**
  - **L108-120 & L137:** rigorous race condition handling using `routeMountedRef` is a major strength for a network-dependent flow.
  - **L130:** Uses a centralized "Health Gate" pattern to validate server reachability before committing to a navigation action.
- **Issues, Bugs & Risks:**
  - None observed in this slice. The logic appears solid and defensively programmed.
- **Recommended Changes & Improvements:**
  - No specific changes. The separation of concerns between the shell and the deferred module is well-implemented.

## `app/settings/charts.tsx` (Lines 1–23 of 23)
- **Purpose:** A minimal wrapper route for `/settings/charts`. It exports the shared `ChartPropertiesScreen` component directly.
- **Why We Use It:** Used to share the same chart configuration UI between the main Settings stack and potentially other overlays (like the "Chart Schema" host) without duplicating code.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–16:** Header comments describe the file as a simple re-export for the "Chart Schema & Colors" screen.
  - **L19:** Imports `ChartPropertiesScreen`.
  - **L22:** Exports `ChartPropertiesScreen` directly as the default export.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:**
  - **L22:** extremely lightweight wrapper. Zero overhead.
- **Issues, Bugs & Risks:**
  - None observed.
- **Recommended Changes & Improvements:**
  - None.

## `app/settings/contact-developer.tsx` (Lines 1–38 of 38)
- **Purpose:** Defines the `/settings/contact-developer` route. It serves as the entry point for users to report bugs or contact the development team.
- **Why We Use It:** Provides a dedicated, reusable screen (`DeveloperContactRequestScreen`) for support interactions, configured specifically for the "Contact Developer" mode.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–16:** Header comments explain the reuse of `DeveloperContactRequestScreen` for bug reporting.
  - **L19:** Imports `Stack` from `expo-router`.
  - **L22:** Imports `DeveloperContactRequestScreen`.
  - **L25–37:** Defines `ContactDeveloperRoute`.
  - **L31:** Uses `Stack.Screen` to set `headerShown: false`, allowing the screen to render its own custom header.
  - **L34:** Renders `DeveloperContactRequestScreen` with `mode="contact-developer"`.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice (logic is inside the shared component).
- **Strengths:**
  - **L31:** Correct use of `Stack.Screen` to customize navigation UI context.
- **Issues, Bugs & Risks:**
  - None observed.
- **Recommended Changes & Improvements:**
  - None.

## `app/settings/economic-calendar.tsx` (Lines 1–24 of 24)
- **Purpose:** Defines the `/settings/economic-calendar` route. Displays global macroeconomic news events and filters.
- **Why We Use It:** Allows the Economic Calendar to be accessed via the Settings stack and potentially other sidebar overlays using a single shared implementation (`EconomicCalendarScreen`).
- **Line-by-Line & Comment Walkthrough:**
  - **L1–14:** Header comments describe the file as a minimal wrapper for the Economic Calendar.
  - **L17:** Imports `EconomicCalendarScreen`.
  - **L20–23:** Exports `EconomicCalendarRoute` returning `<EconomicCalendarScreen />`.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:**
  - **L22:** Clean, minimal re-export pattern.
- **Issues, Bugs & Risks:**
  - None observed.
- **Recommended Changes & Improvements:**
  - None.

## `app/settings/help.tsx` (Lines 1–25 of 25)
- **Purpose:** Defines the `/settings/help` route. Provides access to the FAQ center and support options.
- **Why We Use It:** Shares the `HelpScreen` implementation across different navigation contexts (Settings stack vs. Root sidebar).
- **Line-by-Line & Comment Walkthrough:**
  - **L1–15:** Header comments describe the file as a minimal wrapper for the Help screen.
  - **L18:** Imports `HelpScreen`.
  - **L21–24:** Exports `HelpRoute` returning `<HelpScreen />`.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:**
  - **L23:** Clean, minimal re-export pattern.
- **Issues, Bugs & Risks:**
  - None observed.
- **Recommended Changes & Improvements:**
  - None.
```markdown
## `app/settings/help.tsx` (Lines 1–25 of 25)
- **Purpose:** Defines the `/settings/help` route for the FAQ Center, providing users access to frequently asked questions, topic filters, and support submission options.
- **Why We Use It:** This file serves as a minimal wrapper to ensure the `HelpScreen` implementation is shared between the primary Settings stack and the pre-mounted root sidebar destination layer, preventing code duplication.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–15:** Header comments describe the file's purpose as the "Help" / FAQ Center and explain the structure which delegates state and UI rendering to the shared `HelpScreen` component in `src/features/settings/HelpScreen`.
  - **L17:** Imports the `HelpScreen` component from `../../src/features/settings/HelpScreen`.
  - **L20–25:** Defines and exports `HelpRoute` as the default component, which simply renders `<HelpScreen />`.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:**
  - Clean, minimal implementation that effectively decouples routing from feature implementation (**L20–24**).
- **Issues, Bugs & Risks:**
  - None observed in this slice.
- **Recommended Changes & Improvements:**
  - None.
```


---
<!-- chunk:m03-c020 in=4725 out=9181 verified=true -->

## `app/settings/interface.tsx` (Lines 1–24 of 24)

- **Purpose:** Defines the Expo Router screen route for `/settings/interface` ("Language Preference"), allowing users to pick their display language for the entire RTX5 mobile app. It serves as a thin route wrapper that delegates all implementation to a shared feature component.
- **Why We Use It:** The delegation pattern allows both direct route navigation and the pre-warmed root sidebar host layer to share a single `InterfaceScreen` implementation, avoiding code duplication across navigation contexts.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–14:** A multi-line block comment block serving as file-level documentation. Lines 1–2 identify the file path. Lines 4–7 describe the purpose: defines the Expo Router screen at `/settings/interface` for language preference selection. Lines 9–13 explain the architectural rationale: delegating language selection state, optimistic checkmark updates, and UI rendering to `InterfaceScreen` in `src/features/settings/InterfaceScreen` so that both direct route navigation and the pre-warmed root sidebar host layer share one implementation.
  - **L16:** Inline comment explaining that the import is the main `InterfaceScreen` language-picker component from the settings features folder.
  - **L17:** `import { InterfaceScreen } from '../../src/features/settings/InterfaceScreen';` — Named import of the shared feature component. The relative path traverses up two levels from `app/settings/` to the project root, then into `src/features/settings/InterfaceScreen`.
  - **L19:** Inline comment identifying this as the default route component rendered by Expo Router.
  - **L20:** `export default function InterfaceRoute() {` — Declares the default-exported function component. The name `InterfaceRoute` follows the convention of suffixing route components with "Route" to distinguish them from the underlying feature components.
  - **L21:** Inline comment explaining that this returns the shared `InterfaceScreen` component.
  - **L22:** `return <InterfaceScreen />;` — Renders the `InterfaceScreen` component with no props, meaning all language selection state and logic is self-contained within that feature component.
  - **L24:** Trailing empty line for file formatting.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:** Clean delegation pattern (L22) avoids duplicating language-picker logic across multiple navigation entry points. Descriptive naming (`InterfaceRoute`) distinguishes the route wrapper from the feature component. Comprehensive header documentation (L1–14) makes the file's purpose and architecture immediately clear to developers.
- **Issues, Bugs & Risks:** None observed in this slice. The component is a pure pass-through with no state, no error handling, and no side effects.
- **Recommended Changes & Improvements:** No changes needed. This is an appropriately minimal route wrapper.

---

## `app/settings/journal.tsx` (Lines 1–24 of 24)

- **Purpose:** Defines the Expo Router screen route for `/settings/journal` ("Journal"), which displays an MT5-style terminal log of server journal entries, account activity, and connection events for the active trading session.
- **Why We Use It:** Keeping the route wrapper minimal and delegating session-scoped server log queries and virtualized row rendering to `JournalScreen` allows direct route navigation, blown-account alerts, and the pre-mounted root sidebar layer to share one single UI implementation.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–14:** Multi-line block comment documenting the file. Lines 1–2 identify the file path. Lines 4–7 describe the purpose: displays server journal entries, account activity, and connection events. Lines 9–13 explain the delegation rationale: virtualized row rendering and session-scoped queries are delegated to `JournalScreen`, and multiple navigation entry points (sidebar drawer, blown-account alerts) share the same implementation.
  - **L16:** Inline comment identifying the import as the main `JournalScreen` UI component from the settings features folder.
  - **L17:** `import { JournalScreen } from '../../src/features/settings/JournalScreen';` — Named import of the shared journal feature component. The relative path pattern `../../src/features/settings/` is consistent with the project's feature-based module organization.
  - **L19:** Inline comment identifying this as the default route component for `/settings/journal`.
  - **L20:** `export default function JournalRoute() {` — Default-exported function component with a "Route" suffix convention.
  - **L21:** Inline comment explaining the return of the shared `JournalScreen` component.
  - **L22:** `return <JournalScreen />;` — Renders the journal screen with no props; all data fetching and virtualized list rendering is self-contained within the feature component.
  - **L24:** Trailing empty line for file formatting.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice (actual API calls for journal entries are delegated to `JournalScreen`).
- **Strengths:** Consistent pattern with other route wrappers (L20–L22). Clear documentation of multi-consumer usage (L9–13). The comment explicitly mentions "virtualized row rendering," indicating awareness of performance concerns for potentially large journal datasets.
- **Issues, Bugs & Risks:** None observed in this slice. Pure pass-through wrapper with no state or side effects.
- **Recommended Changes & Improvements:** No changes needed. The pattern is clean and well-documented.

---

## `app/settings/legal.tsx` (Lines 1–35 of 35)

- **Purpose:** Defines the Expo Router screen route for `/settings/legal`, which displays built-in legal documents (Terms & Conditions or Privacy Policy) inside the app without forcing users to an external web browser.
- **Why We Use It:** This route is more complex than a pure pass-through because it reads an optional `?document=...` query parameter from the route URL to determine which legal document to display, defaulting safely to "privacy" for unrecognized or missing values.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–16:** Multi-line block comment documenting the file. Lines 1–2 identify the file path. Lines 4–7 describe the purpose: displaying legal documents in-app. Lines 9–15 explain the query parameter parsing strategy: reads `?document=terms` or `?document=privacy`, defaults safely to "privacy" for unrecognized values, ensuring `LegalDocumentScreen` always receives a valid `LegalDocumentKind`.
  - **L18:** Inline comment explaining the `useLocalSearchParams` import from Expo Router for reading query parameters.
  - **L19:** `import { useLocalSearchParams } from 'expo-router';` — Imports the Expo Router hook for accessing local query parameters (e.g., `?document=terms`). This hook provides type-safe parameter access via generics.
  - **L21:** Inline comment explaining that both the `LegalDocumentScreen` component and the `LegalDocumentKind` TypeScript union type are imported.
  - **L22:** `import { LegalDocumentScreen, type LegalDocumentKind } from '../../src/features/settings/LegalDocumentScreen';` — Named import of the feature component and its associated union type (`'terms' | 'privacy'`). The `type` keyword ensures the type import is erased at compile time, avoiding runtime overhead.
  - **L24:** Inline comment identifying this as the default route component for `/settings/legal`.
  - **L25:** `export default function LegalDocumentRoute() {` — Default-exported function component.
  - **L26:** Inline comment explaining the extraction of the "document" query parameter.
  - **L27:** `const { document } = useLocalSearchParams<{ document?: string }>();` — Uses the generic type parameter to type the query params object. Destructures the optional `document` string parameter from the URL query string. If no `?document=` is present, `document` will be `undefined`.
  - **L29:** Inline comment explaining the conditional logic for choosing the document kind.
  - **L30:** `const documentKind: LegalDocumentKind = document === 'terms' ? 'terms' : 'privacy';` — Explicit type annotation as `LegalDocumentKind`. Uses strict equality (`===`) to check for `'terms'`; any other value (including `undefined`, `'Terms'`, empty string, or malicious input) safely defaults to `'privacy'`. This is a defensive design that prevents invalid document kinds from reaching the feature component.
  - **L32:** Inline comment explaining the rendering of the in-app legal document viewer.
  - **L33:** `return <LegalDocumentScreen document={documentKind} />;` — Passes the resolved `documentKind` as a prop to the feature component, ensuring it always receives a valid `'terms'` or `'privacy'` value.
  - **L35:** Trailing empty line for file formatting.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. The query parameter `?document=terms` or `?document=privacy` is a route-level URL parameter, not a backend endpoint. The actual legal document content is presumably bundled or fetched within `LegalDocumentScreen`.
- **Strengths:** Defensive defaulting on L30 ensures that invalid or missing query parameters never produce an invalid `LegalDocumentKind`, preventing potential crashes or undefined behavior. The explicit TypeScript type annotation on L30 provides compile-time safety. The `type` keyword on L22 for `LegalDocumentKind` follows best practices for type-only imports.
- **Issues, Bugs & Risks:** L27 uses `useLocalSearchParams<{ document?: string }>()` — the generic type parameter declares `document` as optional (`string | undefined`), which is correct. However, there is no explicit guard against prototype pollution or other query parameter injection vectors (e.g., `?document=__proto__`). The strict equality check on L30 (`=== 'terms'`) mitigates this for the value side, but the destructured `document` variable name could shadow a global in certain environments (minor concern).
- **Recommended Changes & Improvements:** Consider renaming the destructured variable from `document` to something like `documentParam` (L27, L30) to avoid potential naming collisions with the global `document` object in JavaScript/React Native environments. While React Native's JS runtime typically does not expose `document` as a global, the naming ambiguity could cause confusion during maintenance.

---

## `app/settings/security.tsx` (Lines 1–6 of 6)

- **Purpose:** Defines the Expo Router screen route for the security settings, rendering the `SecuritySettingsScreen` feature component. This route likely handles password changes, biometric authentication setup, or session management.
- **Why We Use It:** Follows the standard thin route wrapper pattern — the route file is a minimal entry point that delegates all implementation to a shared feature component, enabling reuse across navigation contexts.
- **Line-by-Line & Comment Walkthrough:**
  - **L1:** `import { SecuritySettingsScreen } from '../../src/features/settings/SecuritySettingsScreen';` — Named import of the feature component. Unlike other settings routes, this file lacks a block comment header explaining its purpose and delegation rationale.
  - **L3:** `export default function SecuritySettingsRoute() {` — Default-exported function component following the "Route" suffix convention.
  - **L4:** `return <SecuritySettingsScreen />;` — Renders the feature component with no props.
  - **L5–6:** Closing brace and trailing newline.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:** Minimal and clean (L1–L6). Follows the established route wrapper naming convention (`SecuritySettingsRoute`).
- **Issues, Bugs & Risks:** L1–L6: This file lacks the block comment header documentation (lines 1–14 style comments) present in all other settings route files (`interface.tsx`, `journal.tsx`, `legal.tsx`, `user-guide.tsx`). This is a documentation inconsistency that could reduce maintainability. The file is also notably terse at only 6 lines.
- **Recommended Changes & Improvements:** Add a block comment header consistent with other route files (e.g., `app/settings/interface.tsx`) explaining the file's purpose, its delegation to `SecuritySettingsScreen`, and the rationale for the route wrapper pattern.

---

## `app/settings/subscriptions.tsx` (Lines 1–6 of 6)

- **Purpose:** Defines the Expo Router screen route for subscription management, rendering the `SubscriptionsScreen` feature component. This likely handles plan viewing, subscription status, or renewal management.
- **Why We Use It:** Follows the standard thin route wrapper pattern, delegating all subscription management logic to the shared `SubscriptionsScreen` feature component.
- **Line-by-Line & Comment Walkthrough:**
  - **L1:** `import { SubscriptionsScreen } from '../../src/features/settings/SubscriptionsScreen';` — Named import of the subscription management feature component. No comment header explaining the file's purpose.
  - **L3:** `export default function SubscriptionsRoute() {` — Default-exported function component with the "Route" suffix convention.
  - **L4:** `return <SubscriptionsScreen />;` — Renders the feature component with no props.
  - **L5–6:** Closing brace and trailing newline.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:** Minimal and follows the established naming convention. Clean pass-through with no state management.
- **Issues, Bugs & Risks:** L1–L6: Same documentation inconsistency as `security.tsx` — lacks the block comment header present in other settings route files. This inconsistency across the `app/settings/` directory suggests these two files may have been added later or by a different developer without following the established documentation pattern.
- **Recommended Changes & Improvements:** Add a block comment header consistent with the project's other settings route files to explain the file's purpose, delegation to `SubscriptionsScreen`, and the reuse rationale.

---

## `app/settings/user-guide.tsx` (Lines 1–24 of 24)

- **Purpose:** Defines the Expo Router screen route for `/settings/user-guide` ("User Guide"), displaying the built-in RTX5 platform manual and step-by-step tutorials covering account setup, quotes, charts, and order execution.
- **Why We Use It:** The delegation pattern allows the Sidebar Drawer, the About screen's "User guide" row, and direct route pushes to share one single implementation of `UserGuideScreen` without duplicating code.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–14:** Multi-line block comment documenting the file. Lines 1–2 identify the file path. Lines 4–7 describe the purpose: displays the built-in platform manual and tutorials. Lines 9–13 explain the delegation rationale: manual sections, topic filter chips, and UI layout are delegated to `UserGuideScreen`, shared across Sidebar Drawer, About screen, and direct route pushes.
  - **L16:** Inline comment identifying the import as the main `UserGuideScreen` UI component.
  - **L17:** `import { UserGuideScreen } from '../../src/features/settings/UserGuideScreen';` — Named import of the user guide feature component from the settings features folder.
  - **L19:** Inline comment identifying this as the default route component for `/settings/user-guide`.
  - **L20:** `export default function UserGuideRoute() {` — Default-exported function component with "Route" suffix.
  - **L21:** Inline comment explaining the return of the shared component.
  - **L22:** `return <UserGuideScreen />;` — Renders the user guide screen with no props.
  - **L24:** Trailing empty line for file formatting.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:** Well-documented (L1–14). Clearly identifies three different navigation entry points that share this component (Sidebar Drawer, About screen, direct route pushes). The mention of "topic filter chips" in the comment suggests the underlying component supports complex filtering UI.
- **Issues, Bugs & Risks:** None observed in this slice. Pure pass-through wrapper.
- **Recommended Changes & Improvements:** No changes needed. This file is well-documented and follows the established pattern correctly.

---

## `app/trade/bulk.tsx` (Lines 1–16 of 16)

- **Purpose:** Defines the Expo Router route entry for `/trade/bulk`, rendering the `BulkOperationScreen` where traders can close multiple open positions at once (e.g., Close All, Close Profitable, Close Losing positions).
- **Why We Use It:** Provides a dedicated route for bulk position management operations, separating this high-impact functionality from individual position management screens.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–8:** Multi-line block comment. Lines 1–2 identify the file path. Lines 4–7 describe the purpose: Expo Router route for `/trade/bulk` that renders the `BulkOperationScreen` for closing multiple positions at once, with examples like "Close All," "Close Profitable," and "Close Losing positions."
  - **L10:** `import { BulkOperationScreen } from '../../src/features/trade/BulkOperationScreen';` — Named import from the trade features folder. The path `../../src/features/trade/` follows the same feature-based module organization as the settings routes.
  - **L12:** Inline comment explaining the mounting of the bulk operations screen.
  - **L13:** `export default function BulkOperationRoute() {` — Default-exported function component with "Route" suffix.
  - **L14:** `return <BulkOperationScreen />;` — Renders the bulk operation screen with no props.
  - **L16:** Trailing empty line.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:** Clean minimal wrapper (L10–L14). Good documentation (L1–8) that explicitly lists the operation types (Close All, Close Profitable, Close Losing). The "bulk" naming convention clearly communicates the destructive nature of the operations available.
- **Issues, Bugs & Risks:** No error handling or confirmation guard is visible at the route level (L14). For bulk position closing operations — which are highly destructive and potentially irreversible — there should be safeguards. However, these are likely handled within `BulkOperationScreen` itself. The comment on L12 ("Mounts the bulk position operations screen directly") implies no intermediate processing at the route level.
- **Recommended Changes & Improvements:** Consider adding a block comment noting that confirmation dialogs or guard logic should exist within `BulkOperationScreen` to prevent accidental mass position closures. This would make the safety architecture explicit at both the route and feature levels.

---

## `app/trade/close-by.tsx` (Lines 1–22 of 22)

- **Purpose:** Defines the Expo Router route entry for `/trade/close-by`, rendering the `CloseByScreen` where traders can close two opposite open positions on the same symbol (a BUY and a SELL) against each other to save spread cost.
- **Why We Use It:** Provides a dedicated route for the "Close By" operation, which is a specialized trading action that nets two opposite positions together. The route uses `Stack.Screen` options to customize the navigation header.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–8:** Multi-line block comment. Lines 1–2 identify the file path. Lines 5–7 describe the purpose: "Close By" screen for closing two opposite positions on the same symbol against each other to save spread cost.
  - **L10:** `import { Stack } from 'expo-router';` — Imports the `Stack` namespace from Expo Router to configure screen-level options (navigation header customization).
  - **L11:** `import { CloseByScreen } from '../../src/features/trade/CloseByScreen';` — Named import of the Close By feature component.
  - **L13:** Inline comment explaining the screen mounts with a centered navigation header title.
  - **L14:** `export default function CloseByRoute() {` — Default-exported function component.
  - **L15:** `return (` — JSX return begins.
  - **L16:** `<>` — React Fragment wrapper to group the `Stack.Screen` configuration and the feature component.
  - **L17:** `<Stack.Screen options={{ headerTitleAlign: 'center' }} />` — Configures the Expo Router stack navigation header to center the title. This is a UI customization applied at the route level, indicating that the Close By screen needs a visually centered header (possibly for branding or consistency with the trade flow UX).
  - **L18:** `<CloseByScreen />` — Renders the Close By feature component with no props.
  - **L19:** `</>` — Closes the React Fragment.
  - **L20:** `);` — Closes the return statement.
  - **L21:** `}` — Closes the function body.
  - **L22:** Trailing empty line.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:** The `Stack.Screen` configuration on L17 demonstrates proper use of Expo Router's screen options API for per-route header customization. The Fragment pattern (L16–L19) is the correct way to combine `Stack.Screen` options with a feature component. Good documentation (L1–8) explaining the "Close By" concept.
- **Issues, Bugs & Risks:** L17: The `headerTitleAlign: 'center'` option is applied but no `title` is explicitly set — the title likely comes from the route's filename or a layout-level configuration. If the title is not set elsewhere, users may see an empty or auto-generated header title. This is a minor concern as the parent layout likely provides a default title.
- **Recommended Changes & Improvements:** Consider explicitly setting the `title` option alongside `headerTitleAlign` on L17 (e.g., `options={{ title: 'Close By', headerTitleAlign: 'center' }}`) to ensure the header displays a meaningful, user-friendly title rather than relying on implicit route-name derivation.

---

## `app/trade/close-position.tsx` (Lines 1–16 of 16)

- **Purpose:** Defines the Expo Router route entry for `/trade/close-position`, rendering the screen used to fully or partially close a single open trading position at the current market price.
- **Why We Use It:** Provides a dedicated route for single-position closing operations, separated from bulk operations and other trade actions.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–8:** Multi-line block comment. Lines 1–2 identify the file path. Lines 5–7 describe the purpose: route for `/trade/close-position` used to fully or partially close a single open trading position at current market price.
  - **L10:** `import { ClosePositionScreen } from '../../src/features/trade/ClosePositionScreen';` — Named import from the trade features folder.
  - **L12:** Inline comment explaining the mounting of the single-position close screen.
  - **L13:** `export default function ClosePositionRoute() {` — Default-exported function component with "Route" suffix.
  - **L14:** `return <ClosePositionScreen />;` — Renders the feature component with no props.
  - **L16:** Trailing empty line.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:** Clean, minimal wrapper. Consistent naming convention. Good documentation explaining the "partially close" capability which is a meaningful trading feature.
- **Issues, Bugs & Risks:** None observed in this slice. However, unlike `close-by.tsx`, this route does not customize the `Stack.Screen` header, which may create a visual inconsistency if other trade routes use centered headers.
- **Recommended Changes & Improvements:** Verify that the navigation header styling is consistent with other trade routes (e.g., `close-by.tsx` uses `headerTitleAlign: 'center'`). If the trade section expects centered headers globally, this route may need a `Stack.Screen` configuration addition.

---

## `app/trade/modify-position.tsx` (Lines 1–16 of 16)

- **Purpose:** Defines the Expo Router route entry for `/trade/modify-position`, rendering the screen where traders edit Stop Loss (SL) and Take Profit (TP) protection prices on an existing open position.
- **Why We Use It:** Provides a dedicated route for position modification (SL/TP editing), separating this risk-management operation from position creation and closing.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–8:** Multi-line block comment. Lines 1–2 identify the file path. Lines 5–7 describe the purpose: route for `/trade/modify-position` where traders edit SL and TP protection prices.
  - **L10:** `import { ModifyPositionScreen } from '../../src/features/trade/ModifyPositionScreen';` — Named import from the trade features folder.
  - **L12:** Inline comment explaining the mounting of the SL/TP editor screen.
  - **L13:** `export default function ModifyPositionRoute() {` — Default-exported function component.
  - **L14:** `return <ModifyPositionScreen />;` — Renders the feature component with no props.
  - **L16:** Trailing empty line.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:** Clean and minimal. Good documentation explicitly mentioning "Stop Loss (SL) and Take Profit (TP)" which are critical trading concepts. The comment on L12 accurately describes the screen's purpose.
- **Issues, Bugs & Risks:** None observed in this slice. This is a standard pass-through wrapper.
- **Recommended Changes & Improvements:** No changes needed. Consistent with the established pattern.

---

## `app/trade/one-click-terms.tsx` (Lines 1–16 of 16)

- **Purpose:** Defines the Expo Router route entry for `/trade/one-click-terms`, showing the One-Click Trading disclaimer and acceptance screen. One-Click Trading allows users to place or close trades with a single tap without an extra confirmation ticket.
- **Why We Use It:** Provides a dedicated route for the one-click trading terms acceptance flow, which is a regulatory/compliance requirement before users can enable fast-trade functionality.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–8:** Multi-line block comment. Lines 1–2 identify the file path. Lines 5–7 describe the purpose: One-Click Trading disclaimer and acceptance screen that lets users place/close trades with a single tap without an extra confirmation ticket.
  - **L10:** `import { OneClickTermsScreen } from '../../src/features/trade/OneClickTermsScreen';` — Named import from the trade features folder.
  - **L12:** Inline comment explaining the mounting of the terms and acceptance screen.
  - **L13:** `export default function OneClickTermsRoute() {` — Default-exported function component.
  - **L14:** `return <OneClickTermsScreen />;` — Renders the feature component with no props.
  - **L16:** Trailing empty line.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:** Good documentation explaining the business/regulatory context of one-click trading (L5–7). The route name `one-click-terms` clearly indicates this is a terms acceptance gate, not the settings toggle itself.
- **Issues, Bugs & Risks:** None observed in this slice. This is a standard pass-through wrapper for a compliance-related screen.
- **Recommended Changes & Improvements:** No changes needed. The naming and documentation are clear.

---

## `app/trade/order-ticket.tsx` (Lines 1–49 of 49)

- **Purpose:** Defines the Expo Router route entry for `/trade/order-ticket` — the most complex route in this set. It lazily loads the heavy Order Ticket screen (used to place new Market or Pending trades) while showing a lightweight instant preview shell (`OrderTicketLaunchShell`) so navigation feels immediate on tap.
- **Why We Use It:** The order ticket is a performance-critical screen that traders open frequently. The lazy-loading pattern with a deferred module and instant fallback shell provides a fast perceived navigation experience while the heavy component loads in the background. This is a deliberate UX optimization for a high-traffic route.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–9:** Multi-line block comment. Lines 1–2 identify the file path. Lines 5–8 describe the purpose: lazily loads the heavy Order Ticket screen while showing a lightweight instant preview shell (`OrderTicketLaunchShell`) so navigation feels immediate.
  - **L11:** `import { router, useLocalSearchParams } from 'expo-router';` — Imports `router` (programmatic navigation) and `useLocalSearchParams` (query parameter access) from Expo Router.
  - **L12:** `import { OrderTicketLaunchShell } from '../../src/features/trade/OrderTicketLaunchShell';` — Imports the lightweight fallback shell component shown while the heavy order ticket module loads.
  - **L13–17:** Multi-line import from the order ticket launch controller: `getOrderTicketOriginHref`, `hideOrderTicketLaunch`, and `resolveOrderTicketOrigin`. These functions manage the launch shell's lifecycle, origin tracking, and back-navigation resolution.
  - **L18–21:** Multi-line import from the order ticket screen preload module: `ORDER_TICKET_ROUTE_MODULE_CACHE_KEY` (a cache key constant for the deferred module system) and `loadOrderTicketScreenRoute` (the async loader function for the heavy component).
  - **L22:** `import { DeferredRouteModule } from '../../src/ui/components/DeferredRouteMount';` — Imports the reusable deferred route module component from the UI components layer. This is a shared infrastructure component, not a feature-specific one.
  - **L23:** `import { safeRouterBack } from '../../src/utils/navigation';` — Imports a safe back-navigation utility that presumably handles edge cases (e.g., no navigation history, invalid origins).
  - **L25:** Inline comment explaining the lazy-mounting strategy with instant preview shell.
  - **L26:** `export default function OrderTicketRoute() {` — Default-exported function component.
  - **L27:** Inline comment explaining the extraction of trading symbol and origin for safe back navigation.
  - **L28:** `const { symbol, origin } = useLocalSearchParams<{ symbol?: string; origin?: string }>();` — Typed generic parameter declares both `symbol` and `origin` as optional strings. These come from the navigation URL (e.g., `/trade/order-ticket?symbol=EURUSD&origin=settings`).
  - **L29:** `const originHref = getOrderTicketOriginHref(resolveOrderTicketOrigin(origin));` — Resolves the origin parameter through two controller functions: `resolveOrderTicketOrigin` determines the origin type, and `getOrderTicketOriginHref` computes the safe back-navigation href. This chained resolution pattern is defensive — it handles unknown origins gracefully.
  - **L31:** Inline comment explaining the background loading strategy with instant preview shell fallback.
  - **L32:** `return (` — JSX return begins.
  - **L33:** `<DeferredRouteModule` — Uses the shared deferred module component to lazy-load the heavy order ticket.
  - **L34:** `cacheKey={ORDER_TICKET_ROUTE_MODULE_CACHE_KEY}` — Provides a stable cache key so the heavy module is loaded only once and cached for subsequent navigations.
  - **L35:** `load={loadOrderTicketScreenRoute}` — Provides the async loader function that dynamically imports the heavy order ticket module.
  - **L36:** `fallback={` — Defines the fallback content shown while the heavy module loads.
  - **L37:** `<OrderTicketLaunchShell` — Renders the lightweight shell component as the instant preview.
  - **L38:** `symbol={symbol || 'EURUSD'}` — Passes the trading symbol with a fallback to `'EURUSD'` if not provided in the URL. This is a safe default for the most common trading pair.
  - **L39:** `backLatencyLabel="orderTicket.route.preview.back"` — A localization key for the back button label, indicating i18n support in the shell component.
  - **L40–43:** `onBack={() => { hideOrderTicketLaunch(); safeRouterBack(router, originHref); }}` — Back button handler: first calls `hideOrderTicketLaunch()` to dismiss/hide the launch shell, then calls `safeRouterBack()` with the router instance and resolved origin href. The `safeRouterBack` utility likely handles cases where the navigation history is empty or the origin is invalid.
  - **L44:** `/>` — Closes the `OrderTicketLaunchShell` element.
  - **L45:** `)}` — Closes the `fallback` prop.
  - **L46:** `/>` — Closes the `DeferredRouteModule` element.
  - **L47:** `}` — Closes the return statement.
  - **L48:** Trailing empty line.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. The actual order submission API calls are within the lazily-loaded order ticket module.
- **Strengths:** Excellent performance optimization pattern (L33–L46): `DeferredRouteModule` with a cache key and fallback shell provides instant perceived navigation. The `cacheKey` on L34 ensures the heavy module is loaded only once. The `safeRouterBack` utility on L23 and L42 provides robust back-navigation handling. The `symbol || 'EURUSD'` fallback on L38 prevents undefined symbol errors. The localization key on L39 (`orderTicket.route.preview.back`) shows i18n awareness. The three-import controller pattern (L13–L21) separates concerns between launch shell lifecycle, module preloading, and origin resolution.
- **Issues, Bugs & Risks:** L38: The fallback symbol `'EURUSD'` is hardcoded — if the app supports symbols beyond Forex (e.g., crypto, commodities), this default may not be appropriate for all users. L28: If `symbol` is `undefined`, the shell displays `'EURUSD'` but the actual loaded module may receive `undefined` as the symbol prop, potentially causing an error in the heavy component. The route does not validate that `symbol` is present before rendering. L41–42: If `originHref` resolves to `undefined` or an invalid route, `safeRouterBack` must handle this gracefully — the safety depends entirely on the implementation of `safeRouterBack` in the utils layer.
- **Recommended Changes & Improvements:** 1) Consider adding a minimum validation on `symbol` at L28 to ensure the loaded order ticket module always receives a valid symbol, not just the fallback shell. 2) The `orderTicketLaunchController` import (L13–17) has three functions — verify that `resolveOrderTicketOrigin` handles all possible origin values (including `undefined`) without throwing. 3) Document the expected `origin` values in the route comment block to help developers understand what origins are valid.

---

## `app/trade/pending-bulk.tsx` (Lines 1–12 of 12)

- **Purpose:** Defines the Expo Router route entry for `/trade/pending-bulk`, rendering the `PendingBulkOperationScreen` so traders can cancel multiple waiting pending orders (Buy Limit, Sell Stop, etc.) in one step.
- **Why We Use It:** Provides a dedicated route for bulk pending order cancellation, separating batch pending order management from individual pending order creation/editing.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–8:** Multi-line block comment. Lines 1–2 identify the file path. Lines 5–7 describe the purpose: bulk pending order cancellation screen for Buy Limit, Sell Stop, and other waiting orders.
  - **L10:** Inline comment explaining the re-export pattern.
  - **L11:** `export { PendingBulkOperationScreen as default } from '../../src/features/trade/PendingBulkOperationScreen';` — Uses a re-export (`export { X as default } from`) instead of the import-then-export-default pattern used by other route files. This is a more compact pattern that directly re-exports the feature component as the default export without creating an intermediate wrapper function.
  - **L12:** Trailing empty line.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:** The re-export pattern on L11 is more concise than the wrapper function pattern used elsewhere. The comment on L10 clearly explains the re-export intent. Good documentation (L1–8) with specific examples of order types (Buy Limit, Sell Stop).
- **Issues, Bugs & Risks:** L11: The re-export pattern (`export { X as default } from`) differs from the wrapper function pattern used by all other route files in this audit (`export default function XRoute() { return <X />; }`). This inconsistency means `pending-bulk.tsx` does not have a named route function (e.g., `PendingBulkOperationRoute`), which could complicate debugging (React DevTools will show `PendingBulkOperationScreen` instead of a route-specific name). If route-level customization is needed later (e.g., `Stack.Screen` options), the re-export pattern would need to be refactored to a wrapper function.
- **Recommended Changes & Improvements:** Consider converting to the standard wrapper function pattern for consistency with other route files: `export default function PendingBulkOperationRoute() { return <PendingBulkOperationScreen />; }`. This would provide a distinct component name in React DevTools and allow future route-level configuration (header options, etc.) without refactoring.

---

## `app/trade/pending-order.tsx` (Lines 1–12 of 12)

- **Purpose:** Defines the Expo Router route entry for `/trade/pending-order`, rendering the `PendingOrderScreen` where traders create, edit, or cancel waiting orders that trigger automatically when the market reaches a chosen target price.
- **Why We Use It:** Provides a dedicated route for pending order creation/editing, separating conditional order management from market order execution.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–8:** Multi-line block comment. Lines 1–2 identify the file path. Lines 5–7 describe the purpose: pending order screen for creating, editing, or canceling waiting orders triggered at target prices.
  - **L10:** Inline comment explaining the re-export pattern.
  - **L11:** `export { PendingOrderScreen as default } from '../../src/features/trade/PendingOrderScreen';` — Same re-export pattern as `pending-bulk.tsx`. Directly re-exports the feature component as the default export.
  - **L12:** Trailing empty line.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:** Concise re-export pattern. Clear documentation with three distinct operations (create, edit, cancel) explicitly listed. Good separation from market order handling.
- **Issues, Bugs & Risks:** L11: Same inconsistency as `pending-bulk.tsx` — uses re-export instead of the wrapper function pattern. No named route function means less descriptive component names in React DevTools. If this route later needs `Stack.Screen` options or query parameter handling, it will need to be refactored.
- **Recommended Changes & Improvements:** Consider converting to the standard wrapper function pattern for consistency: `export default function PendingOrderRoute() { return <PendingOrderScreen />; }`. This would standardize the route file patterns across the `app/trade/` directory and provide better debugging visibility.

---

### Cross-Cutting Audit Summary

**Pattern Consistency:** The 14 files exhibit two distinct patterns:
1. **Wrapper function pattern** (10 files): `interface.tsx`, `journal.tsx`, `legal.tsx`, `security.tsx`, `subscriptions.tsx`, `user-guide.tsx`, `bulk.tsx`, `close-by.tsx`, `close-position.tsx`, `modify-position.tsx`, `one-click-terms.tsx`, `order-ticket.tsx`
2. **Re-export pattern** (2 files): `pending-bulk.tsx`, `pending-order.tsx`

The re-export pattern is more concise but creates inconsistency and limits future extensibility.

**Documentation Quality:** Files like `interface.tsx`, `journal.tsx`, and `legal.tsx` have thorough block comment headers. `security.tsx` and `subscriptions.tsx` lack this documentation, suggesting they may have been added outside the standard development process.

**Most Complex Route:** `order-ticket.tsx` (L1–L49) is the most architecturally significant file, implementing a lazy-loading pattern with `DeferredRouteModule`, fallback shells, and safe back-navigation. This is a well-engineered performance optimization.

**Security Considerations:** The `legal.tsx` route demonstrates good defensive programming with strict equality checks and safe defaults for query parameters. The `order-ticket.tsx` route's use of `safeRouterBack` suggests awareness of navigation security concerns.
