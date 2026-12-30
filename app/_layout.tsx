import 'react-native-gesture-handler';
import '../src/utils/installRuntimeConsole';

// =============================================================================
// FILE: app/_layout.tsx
//
// Note on lines 1-2 above:
// - `react-native-gesture-handler` MUST execute at character 0 of the root
//   module so native touch/gesture handling initializes first.
// - `installRuntimeConsole` MUST run immediately second so sensitive tokens are
//   redacted before any application module logs to the console.
//
// What this file does (in simple words):
// This file is the master root layout for the entire RTX5 mobile app. Every
// screen, tab, drawer, and popup in Expo Router lives inside this file.
//
// Main jobs handled here:
// 1. Startup & Splash Screen: Hides the plain OS launch screen right away,
//    loads icon fonts, restores saved user preferences and secure broker login
//    sessions, and keeps the branded X5 logo visible until the first real
//    screen has painted underneath.
// 2. Navigation Stack & Theme: Configures the root Expo Router <Stack> with
//    every app route (tabs, trade tickets, chart settings, account/broker
//    screens) and syncs light/dark theme colors without causing lag.
// 3. Retained Instant Hosts: Keeps frequently opened overlays and sheets
//    (Sidebar destinations, Add Symbol, Quote Info, History Filter, Trade
//    actions, Chart settings, Shake-to-Report, Guest flow) pre-mounted at the
//    root so opening and closing them feels instant.
// 4. Live Connections & App Lifecycle: Connects/disconnects real-time trading
//    WebSockets on login/logout, pauses sockets when the app goes to the
//    background, and automatically recovers the session when returning to the
//    foreground or regaining internet access.
// 5. Crash Protection & Updates: Wraps the app in Sentry error reporting and
//    an ErrorBoundary, while keeping the OTA (over-the-air) update modal
//    outside the ErrorBoundary so users can always install recovery updates.
//
// New to this codebase? Read JUNIOR_DEVELOPER_GUIDE.md in the repo root for
// plain-English definitions of "retained host", "hydration", "epoch", and "OTA".
// =============================================================================

// Initialize Reanimated's native UI-thread animation runtime at startup.
import 'react-native-reanimated';

// Import the Sentry wrapper + deferred SDK initializer so native Sentry init never stalls Frame 0.
import {
  ensureSentryInitialized,
  pauseSentryAppHangTracking,
  resumeSentryAppHangTracking,
  wrapWithSentry,
} from '../src/services/sentry';

// Import Expo Router's Stack navigator plus hooks to read the current URL path and navigate programmatically.
import { Stack, usePathname, useRouter } from 'expo-router';

// Import StatusBar so we can switch system status-bar icons between light and dark text to match the theme.
import { StatusBar } from 'expo-status-bar';

// Import core React hooks and types for memoization, state, refs, side effects, and child elements.
import { memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';

// Import AppState (to detect foreground/background transitions), Dimensions, Keyboard, Platform, TextInput, and View from React Native.
import { AppState, Dimensions, Keyboard, Platform, TextInput, View } from 'react-native';

// Import NetInfo to detect when the device reconnects to Wi-Fi or mobile data.
import NetInfo from '@react-native-community/netinfo';

// Import React Navigation's theme provider and built-in Dark/Light base theme objects.
import { ThemeProvider, DarkTheme, DefaultTheme } from '@react-navigation/native';

// Import enableFreeze so inactive background screens can pause unnecessary React re-renders.
import { enableFreeze } from 'react-native-screens';

// Import the global context wrapper (React Query, SafeAreaProvider, gesture root, etc.) for the whole app.
import {
  AppProviders,
  appQueryClient,
  setRootLayoutLifecycleOwnerActive,
} from '../src/state/providers/AppProviders';
import {
  shouldConserveDeviceMemory,
  subscribeDeviceMemoryConservation,
} from '../src/utils/devicePerformanceTier';
import { registerMemoryPressureListener } from '../src/utils/memoryPressure';
import {
  abortAllInFlightTimedFetches,
  abortInFlightSuspendableTimedFetches,
  isTimedFetchOtaReloadQuiesced,
  setTimedFetchBackgroundSuspended,
} from '../src/utils/apiLatency';
import { abortInFlightGatewayLatencyProbe } from '../src/state/connectionLatency';
import { isLinkDownNetwork } from '../src/utils/networkQuality';
import { abortStartupIoPrewarmFetch } from '../src/utils/startupIoPrewarm';

// Import the crash-catching ErrorBoundary component that prevents a UI bug from white-screening the app.
import { ErrorBoundary } from '../src/ui/components/ErrorBoundary';

// Import the branded X5 startup logo splash component shown while preferences and sessions restore.
import { X5StartupSplash } from '../src/components/X5StartupSplash';

// Import FastPressable, a low-latency button component that responds immediately on touch-down.
import { FastPressable } from '../src/ui/components/FastPressable';

// Import the slide-out left navigation drawer (hamburger menu).
import { SidebarDrawer } from '../src/ui/components/SidebarDrawer';

// Import global UI state hook (used here to check whether the sidebar drawer is currently open).
import { useUIState } from '../src/state/uiState';

// Import persistent user preferences store (login flag, hydrated flag, active account details, chart symbol).
import { useUserPreferences } from '../src/state/userPreferences';

// Import theme mode hooks and render-priority context so visible UI updates theme before hidden retained hosts.
import {
  // Context that tells child components whether to update theme immediately or defer until idle ('retained').
  ThemeModeRenderPriorityContext,

  // Hook that returns true when the active app theme is dark mode.
  useIsDarkTheme,

  // Hook that returns the current theme mode string ('dark' or 'light').
  useThemeMode,
} from '../src/state/themeMode';

// Import the app's dark (GDark) and light (GLight) color palettes.
import { GDark, GLight } from '../src/ui/theme/glass';
import { TYPE } from '../src/ui/theme/typography';

// Import the translation hook `t(...)` used to localize screen header titles into the user's chosen language.
import { useTranslation } from '../src/i18n/useTranslation';
import {
  normalizeLanguageCode,
  prewarmTranslationDictionary,
} from '../src/i18n/translations';

// Import Ionicons vector icons (used here for the custom left Back arrow in Stack headers).
import Ionicons from '@expo/vector-icons/Ionicons';

// Import safeRouterBack so tapping Back pops history when available or safely falls back to "/" without crashing.
import { flushPendingNavigation, safeRouterBack } from '../src/utils/navigation';

// Import the retained root host that renders sidebar menu destinations (Accounts, Interface, Journal, About, etc.) instantly.
import { SidebarDestinationHost } from '../src/ui/components/SidebarDestinationHost';

// Import the provider that coordinates background pre-warming of retained screen hosts when the CPU is idle.
import { RetainedRoutePrewarmProvider } from '../src/ui/components/RetainedRoutePrewarm';

// Import the retained host that opens the "Brokers" directory screen instantly without stack push lag.
import { BrokersLaunchHost } from '../src/features/settings/BrokersLaunchHost';

// Import the retained host for nested Chart configuration sub-screens (Colors, Price Source, Calculator, etc.).
import { ChartConfigDestinationHost } from '../src/features/chart/ChartConfigDestinationHost';

// Import the retained host for the main Chart Settings / Preferences screen.
import { ChartSettingsHost } from '../src/features/chart/ChartSettingsHost';

// Import the retained host for legal/detail screens opened from About (Privacy Policy, Contact, Account Deletion).
import { AboutDetailDestinationHost } from '../src/features/settings/AboutDetailDestinationHost';

// Import the root listener/modal host that opens a bug report sheet when the user physically shakes their phone.
import { ShakeToReportBugHost } from '../src/features/settings/shakeToReport/ShakeToReportBugHost';

// Import the opt-in draggable floating live running RAM overlay (returns null with zero overhead when disabled).
import { LiveRamOverlay } from '../src/ui/components/LiveRamOverlay';

// Import the lazy zero-visual native audio host for Buy/Sell/Close trade execution sounds.
import { TradeSoundHost } from '../src/ui/components/TradeSoundHost';

// Import the retained host that instantly opens the "+" Add Symbol search screen on the Quotes tab.
import { QuotesAddSymbolHost } from '../src/features/quotes/QuotesScreen';

// Import the retained host that instantly opens the History date-range filter screen.
import { HistoryFilterHost } from '../src/features/history/HistoryFilterHost';

// Import the retained host that handles Close Position, Close By, and Modify Position sheets with zero stack lag.
import { TradePositionActionHost } from '../src/features/trade/TradePositionActionHost';

// Import the retained host for the unified Modify Position modal (modify, partial close, and pending orders).
import { ModifyPositionModalHost } from '../src/features/modify-position/ModifyPositionModalHost';

// Import the host that manages logged-out guest mode, startup public quotes, and broker selection prompts.
import { GuestFlowHost } from '../src/features/auth/GuestFlowHost';

// Import the centered popup asking investor (read-only) sessions to login using a user password before trading.
import { InvestorPasswordRequiredHost } from '../src/features/trade/InvestorPasswordRequiredOverlay';

// Import the retained host for quick actions launched from the Chart radial/toolbar menu (Indicators, Objects, Alerts).
import { ChartActionLaunchHost } from '../src/features/chart/ChartActionLaunchHost';

// Import the listener/navigator that routes users to the Terminal Journal when a blown-account alert is tapped.
import { BlownAccountJournalNavigator } from '../src/features/settings/JournalScreen/BlownAccountJournalNavigator';
import { BiometricLockGate } from '../src/features/settings/BiometricLockGate';
import { installExpoBiometricAdapter } from '../src/services/biometricNativeAdapter';
import { installExpoPushTokenAdapter, subscribeExpoNotificationResponses } from '../src/services/pushNativeAdapter';

// Import Expo's native OS splash-screen controller so we can dismiss the static boot splash cleanly.
import * as SplashScreen from 'expo-splash-screen';

// Import Expo's font loader hook to ensure icon fonts are registered before rendering icons.
import { useFonts } from 'expo-font';

// Immediately hide any static OS / Expo Go white splash overlay as soon as the
// root module evaluates so our dark animated X5StartupSplash takes over immediately.
void SplashScreen.hideAsync().catch(() => undefined);

// Keep react-native-screens freezing enabled on iOS only: on Android Fabric, Suspense-based
// freezing races ScreenStackFragment detach/reattach against IntBufferBatchMountItem, causing
// `addViewAt: IndexOutOfBoundsException`, `child already has a parent`, and
// `Unable to find ViewManager for tag` (`RTX5-MOBILE-Y` / `1X` / `2R`).
if (Platform.OS === 'ios') {
  enableFreeze(true);
} else {
  enableFreeze(false);
}

/**
 * Renders the animated X5 startup splash screen while initial preference
 * hydration, secure broker session restore, and icon fonts are loading.
 * Hides the static OS boot splash as soon as X5StartupSplash lays out on
 * screen so the user sees a seamless transition to the pulsing X5 logo.
 */
// Tracks whether the 8s startup safety fallback has lifted entry-classic's boot
// overlay while RootLayout is still waiting on hydration/session restore, so
// StartupLogoScreen reveals X5StartupSplash instead of a blank #0a0c10 view.
let startupSplashFallbackLifted = false;
const startupSplashFallbackListeners = new Set<() => void>();

function subscribeStartupSplashFallback(listener: () => void): () => void {
  startupSplashFallbackListeners.add(listener);
  return () => {
    startupSplashFallbackListeners.delete(listener);
  };
}

function getStartupSplashFallbackLifted(): boolean {
  return startupSplashFallbackLifted;
}

function markStartupSplashFallbackLifted(): void {
  (globalThis as Record<string, unknown>).__rtx5BootstrapSplashActive = false;
  if (startupSplashFallbackLifted) {
    return;
  }
  startupSplashFallbackLifted = true;
  startupSplashFallbackListeners.forEach((listener) => listener());
}

// Temporary startup component shown until preferences, session restore, and fonts are ready.
function StartupLogoScreen() {
  // Read the current theme ('dark' or 'light') so the startup splash matches the user's appearance setting.
  const themeMode = useThemeMode();
  const fallbackLifted = useSyncExternalStore(
    subscribeStartupSplashFallback,
    getStartupSplashFallbackLifted,
    getStartupSplashFallbackLifted,
  );

  // Run once on mount to dismiss the native OS splash right away and again after the first visual frame paints.
  useEffect(() => {
    // Attempt to hide the native splash immediately, ignoring harmless errors if it is already hidden.
    void SplashScreen.hideAsync().catch(() => undefined);

    // Schedule one more hideAsync call after the visual frame paints, and return its cancel function for cleanup.
    return scheduleAfterVisualFrame(() => {
      // Ensure the native OS splash is definitely dismissed once the React view has painted.
      void SplashScreen.hideAsync().catch(() => undefined);
    });
  }, []);

  // When entry-classic.js's opaque StartupSplashOverlay is already covering the
  // screen, skip mounting a duplicate hidden X5StartupSplash SVG + Animated tree
  // underneath it so Frame 0 commits immediately with zero wasted work.
  // Once the 8s safety fallback lifts that overlay, render X5StartupSplash so a
  // stalled hydration never leaves the user staring at a blank dark screen.
  if (!fallbackLifted && (globalThis as Record<string, unknown>).__rtx5BootstrapSplashActive === true) {
    return (
      <View
        style={{ flex: 1, backgroundColor: themeMode === 'light' ? '#f0f2f5' : '#0a0c10' }}
        onLayout={() => {
          void SplashScreen.hideAsync().catch(() => undefined);
        }}
      />
    );
  }

  // Render the branded X5 splash logo screen (fallback when entry-classic overlay is not active).
  return (
    <X5StartupSplash

      // Pass the active 'dark' or 'light' theme mode to style the splash background and logo.
      theme={themeMode}

      // Enable single-splash mode so the logo stays steady without a redundant double intro animation.
      singleSplash

      // As soon as the splash container measures its layout on screen, hide any remaining native splash overlay.
      onLayout={() => {
        void SplashScreen.hideAsync().catch(() => undefined);
      }}
    />
  );
}

// Small isolated component that updates the phone's top status bar icons (battery, clock, Wi-Fi) when theme changes.
function AppStatusBar() {
  // Check whether dark mode is active.
  const isDark = useIsDarkTheme();

  // Use light (white) status-bar icons on dark backgrounds, and dark (black) icons on light backgrounds.
  return <StatusBar style={isDark ? 'light' : 'dark'} />;
}

// Android system font styles omit `fontFamily` so React Navigation / react-native-screens
// never trigger `ReactFontManager` asset lookups (`fonts/sans-serif-medium.ttf/.otf` IOExceptions)
// on cold start and instead resolve `Typeface.DEFAULT` with native weights immediately.
const ANDROID_SYSTEM_NAVIGATION_FONTS =
  Platform.OS === 'android'
    ? ({
        regular: { fontWeight: '400' },
        medium: { fontWeight: '500' },
        bold: { fontWeight: '600' },
        heavy: { fontWeight: '700' },
      } as unknown as typeof DarkTheme.fonts)
    : undefined;

// Pre-built React Navigation dark theme object customized with our exact GDark background color.
const DARK_NAVIGATION_THEME = {
  // Copy all standard dark theme defaults (fonts, notification colors, border defaults).
  ...DarkTheme,

  ...(ANDROID_SYSTEM_NAVIGATION_FONTS ? { fonts: ANDROID_SYSTEM_NAVIGATION_FONTS } : {}),

  // Override specific surface colors so screen transitions never flash a mismatched gray background.
  colors: {
    // Keep standard DarkTheme colors for text, primary, border, etc.
    ...DarkTheme.colors,

    // Set the main navigator background to our app's dark glass background color.
    background: GDark.bg,

    // Set header/card surfaces to the same dark background color.
    card: GDark.bg,
  },
};

// Pre-built React Navigation light theme object customized with our exact GLight background color.
const LIGHT_NAVIGATION_THEME = {
  // Copy all standard light theme defaults.
  ...DefaultTheme,

  ...(ANDROID_SYSTEM_NAVIGATION_FONTS ? { fonts: ANDROID_SYSTEM_NAVIGATION_FONTS } : {}),

  // Override surface colors so light-mode navigation cards and backgrounds match our design system.
  colors: {
    // Keep standard DefaultTheme colors for text, primary, border, etc.
    ...DefaultTheme.colors,

    // Set the main navigator background to our app's light background color.
    background: GLight.bg,

    // Set header/card surfaces to the same light background color.
    card: GLight.bg,
  },
};

// Reusable screen options object that simply hides the default navigation top header bar.
const NO_HEADER_SCREEN_OPTIONS = { headerShown: false } as const;

// Screen options for the main bottom "(tabs)" route: no stack header, never freeze tabs when blurred,
// and explicitly disable stack pop gestures on iOS so root tabs never enter a swipe-pop transition.
const TABS_SCREEN_OPTIONS = {
  headerShown: false,
  freezeOnBlur: false,
  gestureEnabled: false,
  fullScreenGestureEnabled: false,
} as const;

// Screen options that hide the top header and use each platform's built-in native transition:
// - iOS: Apple UIKit UINavigationController `ios_from_right` push/pop + left-edge interactive
//   swipe-back (`fullScreenGestureEnabled: false` avoids the react-native-screens cancel leak).
// - Android: Android native ScreenStackFragment `default` transition (Material 3 slide+fade on
//   Android 13+, native scale+fade on Android 7-12) with `containedTransparentModal` so `(tabs)`
//   and the warm Chart WebView stay attached underneath with zero remount stall on Back.
const NO_HEADER_NONE_ANIM_SCREEN_OPTIONS =
  Platform.OS === 'ios'
    ? ({
      headerShown: false,
      animation: 'ios_from_right',
      presentation: 'card',
      gestureEnabled: true,
      fullScreenGestureEnabled: false,
    } as const)
    : ({
      headerShown: false,
      animation: 'default',
      presentation: 'containedTransparentModal',
      freezeOnBlur: false,
    } as const);

/**
 * Theme-bound navigator shell only. Retained hosts stay as siblings of this
 * component so a theme tap does not reconcile every pre-mounted destination.
 */
// Component that owns the React Navigation ThemeProvider and the Expo Router <Stack> definition.
function ThemedNavigatorShell() {
  // Keep the root navigator, screen surface, and bottom menu on one visual
  // clock. Persistence is already deferred by the preference storage adapter,
  // so delaying the visible navigation theme only creates a light/dark flash.
  const navigationThemeMode = useThemeMode();

  // Boolean shorthand: true if the navigator is currently in dark mode.
  const isDark = navigationThemeMode === 'dark';

  // Pick the matching color token object (GLight for light mode, GDark for dark mode).
  const T = navigationThemeMode === 'light' ? GLight : GDark;

  // Grab the translation helper `t` so stack header titles translate dynamically when language changes.
  const { t } = useTranslation();

  // Grab the Expo Router instance so our custom header Back button can pop routes safely.
  const router = useRouter();

  // Flush any navigation queued while the router was not ready yet (for
  // example during activity recreation) as soon as this shell first commits.
  useEffect(() => {
    flushPendingNavigation();
  }, []);

  // Select the pre-built React Navigation theme object matching the current light/dark state.
  const navigationTheme = isDark ? DARK_NAVIGATION_THEME : LIGHT_NAVIGATION_THEME;

  // On iOS, use Apple's native UIKit UINavigationController horizontal push/pop (`ios_from_right`)
  // + interactive left-edge swipe-back. On Android, use Android's built-in ScreenStackFragment
  // transition (`default`: Material 3 slide+fade on Android 13+, native scale+fade on Android 7-12)
  // paired with `containedTransparentModal` so `(tabs)` and the warm Chart WebView stay mounted
  // underneath without detaching or remounting on Back.
  const isIosNativeStack = Platform.OS === 'ios';

  // Memoize screen options shared by Chart sub-pages so they open cleanly over the kept-alive Chart tab.
  const chartPageScreenOptions = useMemo(() => ({
    // Hide the built-in stack header because each Chart sub-page draws its own header.
    headerShown: false,

    // Use native UIKit push slide on iOS and Android's built-in Fragment transition on Android.
    animation: isIosNativeStack ? ('ios_from_right' as const) : ('default' as const),

    // Native card push on iOS; keep previous screen (and warm Chart WebView) mounted underneath on Android.
    presentation: isIosNativeStack ? ('card' as const) : ('containedTransparentModal' as const),

    // Enable native UIKit left-edge interactive swipe-back on iOS; keep full-screen pan
    // disabled so RNSScreenStack's RNSPanGestureRecognizer cancel leak cannot freeze navigation.
    gestureEnabled: isIosNativeStack,
    fullScreenGestureEnabled: false,

    // Do not freeze blurred screens in this flow so returning to the chart is immediate.
    freezeOnBlur: false,

    // Fill the route container with the active theme's background color.
    contentStyle: { backgroundColor: T.bg },
  } as const), [T.bg, isIosNativeStack]);

  // Memoize screen options for bulk-trade action routes.
  const historyFilterScreenOptions = useMemo(() => ({
    // Hide the default stack header because these screens render their own custom top bars.
    headerShown: false,

    // Use native UIKit push slide on iOS and Android's built-in Fragment transition on Android.
    animation: isIosNativeStack ? ('ios_from_right' as const) : ('default' as const),

    // Native card push on iOS; keep the History/Trade tab attached behind this route on Android.
    presentation: isIosNativeStack ? ('card' as const) : ('containedTransparentModal' as const),

    // Allow native left-edge swipe-back on iOS; Android uses system Back gesture / hardware Back natively.
    gestureEnabled: isIosNativeStack,
    fullScreenGestureEnabled: false,
    freezeOnBlur: false,

    // Paint the route background using the current theme background color.
    contentStyle: { backgroundColor: T.bg },
  } as const), [T.bg, isIosNativeStack]);

  // Memoize screen options for History Filter: genuine native iOS UISheetPresentationController
  // (`formSheet` with grabber + [0.75, 1.0] detents) on iOS, and native Android transition keeping
  // `(tabs)` and the warm Chart WebView attached underneath on Android.
  const historyFilterSheetOptions = useMemo(() => (
    Platform.OS === 'ios'
      ? {
        headerShown: false,
        presentation: 'formSheet' as const,
        sheetGrabberVisible: true,
        sheetAllowedDetents: [0.75, 1.0],
        gestureEnabled: true,
        contentStyle: { backgroundColor: T.bg },
      }
      : {
        headerShown: false,
        animation: 'default' as const,
        presentation: 'containedTransparentModal' as const,
        gestureEnabled: false,
        freezeOnBlur: false,
        contentStyle: { backgroundColor: T.bg },
      }
  ), [T.bg]);

  // Memoize screen options for Order Ticket: genuine native iOS UISheetPresentationController
  // (`formSheet` with grabber + [0.75, 1.0] detents) matching History Filter's smooth bottom-up
  // sheet on iOS, and native Android transition (`default` + `containedTransparentModal`) keeping
  // `(tabs)` and the warm Chart WebView attached underneath on Android.
  const orderTicketSheetOptions = useMemo(() => (
    Platform.OS === 'ios'
      ? {
        headerShown: false,
        presentation: 'formSheet' as const,
        sheetGrabberVisible: true,
        sheetAllowedDetents: [0.75, 1.0],
        gestureEnabled: true,
        // Provide explicit flex/height on the non-background style passed to RNSScreenContentWrapper
        // (react-native-screens extracts backgroundColor to RNSModalScreen on iOS formSheet).
        contentStyle: { backgroundColor: T.bg, flex: 1, height: '100%' as const },
      }
      : {
        headerShown: false,
        animation: 'default' as const,
        presentation: 'containedTransparentModal' as const,
        gestureEnabled: false,
        freezeOnBlur: false,
        contentStyle: { backgroundColor: T.bg },
      }
  ), [T.bg]);

  // Memoize screen options for the Brokers directory route: native UIKit push slide + swipe-back
  // on iOS and Android built-in ScreenStackFragment transition preserving `(tabs)` underneath.
  const brokersScreenOptions = useMemo(() => ({
    headerShown: false,
    animation: isIosNativeStack ? ('ios_from_right' as const) : ('default' as const),
    presentation: isIosNativeStack ? ('card' as const) : ('containedTransparentModal' as const),
    gestureEnabled: isIosNativeStack,
    fullScreenGestureEnabled: false,
    freezeOnBlur: false,
    contentStyle: { backgroundColor: T.bg },
  } as const), [T.bg, isIosNativeStack]);

  // Route-aware screen options for sidebar detail routes that render their own full custom headers.
  // - Opened from Sidebar (`params.source === 'sidebar'`): MT5-matched instant underlying swap
  //   (`animation: 'none'`) with an opaque theme surface on both Android and iOS so ONLY the
  //   drawer glides out left (eliminating Android's translucent cross-fade double-exposure
  //   ghosting and iOS's competing right-to-left push slide).
  // - Opened from Settings (`source !== 'sidebar'`): platform-native transitions (`ios_from_right`
  //   on iOS, `default` ScreenStackFragment on Android) keeping `(tabs)` and Chart WebView warm.
  const sidebarDetailScreenOptions = useCallback(
    ({ route }: { route?: { params?: Readonly<object> } }) => {
      const fromSidebar = (route?.params as { source?: string } | undefined)?.source === 'sidebar';
      if (isIosNativeStack) {
        return {
          headerShown: false,
          animation: fromSidebar ? ('none' as const) : ('ios_from_right' as const),
          presentation: 'card' as const,
          gestureEnabled: true,
          fullScreenGestureEnabled: false,
          contentStyle: { backgroundColor: T.bg },
        } as const;
      }
      return {
        headerShown: false,
        animation: fromSidebar ? ('none' as const) : ('default' as const),
        presentation: 'containedTransparentModal' as const,
        gestureEnabled: false,
        freezeOnBlur: false,
        contentStyle: { backgroundColor: T.bg },
      } as const;
    },
    [T.bg, isIosNativeStack],
  );

  // Route-aware screen options for sidebar routes (like Accounts) that can open from Sidebar
  // (`source: 'sidebar'` -> MT5-matched `animation: 'none'` underneath the closing drawer) or
  // from Settings (`ios_from_right` on iOS / `default` on Android).
  const sidebarHeaderScreenOptions = useCallback(
    ({ route }: { route?: { params?: Readonly<object> } }) => {
      const fromSidebar = (route?.params as { source?: string } | undefined)?.source === 'sidebar';
      if (isIosNativeStack) {
        return {
          animation: fromSidebar ? ('none' as const) : ('ios_from_right' as const),
          presentation: 'card' as const,
          gestureEnabled: true,
          fullScreenGestureEnabled: false,
          contentStyle: { backgroundColor: T.bg },
        } as const;
      }
      return {
        animation: fromSidebar ? ('none' as const) : ('default' as const),
        presentation: 'containedTransparentModal' as const,
        gestureEnabled: false,
        freezeOnBlur: false,
        contentStyle: { backgroundColor: T.bg },
      } as const;
    },
    [T.bg, isIosNativeStack],
  );

  // Store the current theme background color used by broker and login/registration flows.
  const brokerFlowBackground = T.bg;

  // Memoized screen options for Login, Brokers list, and Broker Detail routes.
  const memoizedBrokerFlowScreenOptions = useMemo(() => {
    const brokerFlowScreenOptions = {
      // Hide the default header because Login and Broker screens render custom headers.
      headerShown: false,

      // Disable transition animations so retained launch covers hand off cleanly.
      animation: 'none',

      // Keep previous screens attached underneath during modal-style presentation.
      presentation: 'containedTransparentModal',

      // Prevent freezing while navigating within the broker authentication flow.
      freezeOnBlur: false,

      // Match the active light/dark background color so no flash appears during transitions.
      contentStyle: { backgroundColor: brokerFlowBackground },
    } as const;
    return brokerFlowScreenOptions;
  }, [brokerFlowBackground]);
  const brokerFlowScreenOptions = memoizedBrokerFlowScreenOptions;

  // Memoized screen options for Demo Account registration routes ("/register-entry" and "/register").
  const memoizedRegisterScreenOptions = useMemo(() => {
    const registerScreenOptions = {
      // Hide the default header bar because the registration screen draws its own "Demo Account" header.
      headerShown: false,

      // Disable animations so our custom RegisterHandoffPreview cover controls the visual transition.
      animation: 'none',

      // Keep underlying screens mounted underneath this route.
      presentation: 'containedTransparentModal',

      // Disable iOS/Android swipe-back gestures so our custom Back handler coordinates launch covers cleanly.
      gestureEnabled: false,

      // Keep underlying routes unfrozen for instant return to Broker Detail or Login.
      freezeOnBlur: false,

      // Use the active theme background color on the route container.
      contentStyle: { backgroundColor: brokerFlowBackground },
    } as const;
    return registerScreenOptions;
  }, [brokerFlowBackground]);
  const registerScreenOptions = memoizedRegisterScreenOptions;

  // Memoized title option for the One Click Trading terms & conditions screen.
  const oneClickTermsScreenOptions = useMemo(
    () => (Platform.OS === 'android' ? { title: t('One Click Trading'), freezeOnBlur: false } : { title: t('One Click Trading') }),
    [t],
  );

  // Memoized title option for the Chart Colors customization screen.
  const colorsScreenOptions = useMemo(
    () => (Platform.OS === 'android' ? { title: t('Colors'), freezeOnBlur: false } : { title: t('Colors') }),
    [t],
  );

  // Route-aware options for the Accounts management screen (headerShown: false upfront so native
  // Stack never creates-then-destroys a duplicate header before AccountsScreen's custom bar mounts).
  const accountsScreenOptions = useCallback(
    (props: { route?: { params?: Readonly<object> } }) => ({
      title: t('Accounts'),
      headerShown: false,
      ...sidebarHeaderScreenOptions(props),
    }),
    [sidebarHeaderScreenOptions, t],
  );

  // Memoized options for the Chart Schema & Colors settings screen (headerShown: false upfront so
  // native Stack never creates-then-destroys a duplicate header before ChartPropertiesScreen mounts).
  const chartsScreenOptions = useMemo(
    () => (
      Platform.OS === 'android'
        ? { title: t('Chart Schema & Colors'), headerShown: false, freezeOnBlur: false }
        : { title: t('Chart Schema & Colors'), headerShown: false }
    ),
    [t],
  );

  // Memoized renderer for the custom left Back arrow shown on Stack screens that keep their header visible.
  const renderStackHeaderLeft = useCallback(() => {
    // Define the Back tap action: pop one screen back if possible, otherwise go safely to "/".
    const action = () => safeRouterBack(router, '/');

    // Return the touchable Back arrow container positioned on the left side of the header bar.
    return (
      <View style={{ width: 58, height: 40, alignItems: 'center', justifyContent: 'center', marginLeft: 12 }}>
        {/* Use FastPressable with activateOnPressIn so the Back action triggers immediately on finger down. */}
        <FastPressable
          onPress={action}
          activateOnPressIn
          latencyLabel="stack.back"
          hitSlop={15}
          style={{ padding: 4 }}
        >
          {/* Draw a 24px left-pointing arrow colored with the current theme's primary text color. */}
          <Ionicons name="arrow-back" size={24} color={T.text} />
        </FastPressable>
      </View>
    );
  }, [T.text, router]);

  // Memoized default screenOptions applied to every <Stack.Screen> unless overridden individually below.
  const stackScreenOptions = useMemo(() => ({
    // Native iOS UIKit horizontal push slide + interactive swipe-back on iOS;
    // native Android ScreenStackFragment transition (`default`) on Android.
    animation: isIosNativeStack ? ('ios_from_right' as const) : ('default' as const),

    // Native card presentation on iOS; keep underlying screens (and warm Chart WebView) attached on Android.
    presentation: isIosNativeStack ? ('card' as const) : ('containedTransparentModal' as const),

    // Enable interactive left-edge swipe-back natively on iOS; disable full-screen pan
    // to prevent react-native-screens RNSPanGestureRecognizer cancel leaks from freezing UIKit.
    gestureEnabled: isIosNativeStack,
    fullScreenGestureEnabled: false,

    // Use standard left-to-right horizontal direction when swipe gestures are enabled.
    gestureDirection: 'horizontal' as const,

    // Keep background routes unfrozen at the root stack level for instant back transitions.
    freezeOnBlur: false,

    // Paint visible stack headers with the current theme's background color.
    headerStyle: { backgroundColor: T.bg },

    // Tint header text and icons with the current theme's primary text color.
    headerTintColor: T.text,

    // Paint every screen's root background container with the current theme's background color.
    contentStyle: { backgroundColor: T.bg },

    // Style stack header titles with our global platform-calibrated navigation title typography.
    headerTitleStyle: {
      fontSize: TYPE.screenTitle.fontSize,
      fontWeight: TYPE.screenTitle.fontWeight,
    },

    // Center stack header titles horizontally on both iOS and Android.
    headerTitleAlign: 'center' as const,

    // Use our custom low-latency Back button on the left side of visible stack headers.
    headerLeft: renderStackHeaderLeft,
  }), [T.bg, T.text, isIosNativeStack, renderStackHeaderLeft]);

  // Render the navigation ThemeProvider wrapping the root Expo Router Stack and all registered app screens.
  return (
    <ThemeProvider value={navigationTheme}>
      {/* Root Stack navigator holding the main tab bar plus all full-screen modal/detail routes. */}
      <Stack screenOptions={stackScreenOptions}>
        {/* Root "/" entry route (redirects immediately to "/quotes"). */}
        <Stack.Screen name='index' options={NO_HEADER_SCREEN_OPTIONS} />

        {/* Main bottom-tab navigator group (Quotes, Chart, Trade, History, Settings). */}
        <Stack.Screen name='(tabs)' options={TABS_SCREEN_OPTIONS} />

        {/* Symbol Properties / Contract Specification screen opened from Quotes. */}
        <Stack.Screen name='quotes/properties' options={NO_HEADER_NONE_ANIM_SCREEN_OPTIONS} />

        {/* Market Statistics screen (session OHLC, volume, high/low) opened from Quotes. */}
        <Stack.Screen name='quotes/market-statistics' options={NO_HEADER_NONE_ANIM_SCREEN_OPTIONS} />

        {/* Full Order Ticket screen for placing market or pending trades. */}
        <Stack.Screen name='trade/order-ticket' options={orderTicketSheetOptions} />

        {/* Dedicated Pending Order entry screen. */}
        <Stack.Screen name='trade/pending-order' options={NO_HEADER_NONE_ANIM_SCREEN_OPTIONS} />

        {/* One Click Trading legal disclaimer & acceptance screen. */}
        <Stack.Screen name='trade/one-click-terms' options={oneClickTermsScreenOptions} />

        {/* Close Position confirmation/partial-close screen. */}
        <Stack.Screen name='trade/close-position' options={NO_HEADER_NONE_ANIM_SCREEN_OPTIONS} />

        {/* Close By (hedged opposite position closing) screen. */}
        <Stack.Screen name='trade/close-by' options={NO_HEADER_NONE_ANIM_SCREEN_OPTIONS} />

        {/* Modify Stop Loss / Take Profit screen for open positions or pending orders. */}
        <Stack.Screen name='trade/modify-position' options={NO_HEADER_NONE_ANIM_SCREEN_OPTIONS} />

        {/* Bulk Position Operations screen (Close All, Close Profitable, Close Losing, etc.). */}
        <Stack.Screen name='trade/bulk' options={historyFilterScreenOptions} />

        {/* Bulk Pending Order Operations screen (Delete All Pending Orders, etc.). */}
        <Stack.Screen name='trade/pending-bulk' options={historyFilterScreenOptions} />

        {/* Account Login screen for signing into an existing trading account. */}
        <Stack.Screen name='login' options={brokerFlowScreenOptions} />

        {/* Redirect alias for contest login links (redirects immediately to "/login"). */}
        <Stack.Screen name='contest-login' options={NO_HEADER_SCREEN_OPTIONS} />

        {/* Fast handoff entry route for opening a new Demo trading account. */}
        <Stack.Screen name='register-entry' options={registerScreenOptions} />

        {/* Direct Demo Account registration form route. */}
        <Stack.Screen name='register' options={registerScreenOptions} />

        {/* Drawing Objects manager screen for the Chart tab. */}
        <Stack.Screen name='chart/objects' options={chartPageScreenOptions} />

        {/* Main Chart Settings menu screen. */}
        <Stack.Screen name='chart/settings' options={chartPageScreenOptions} />

        {/* Detailed Chart Preferences toggle screen. */}
        <Stack.Screen name='chart/preferences' options={chartPageScreenOptions} />

        {/* Chart color preset schema selector (Green/Red, Black/White, Custom, etc.). */}
        <Stack.Screen name='chart/schema-colors' options={chartPageScreenOptions} />

        {/* Individual candlestick/grid element color picker screen. */}
        <Stack.Screen name='chart/colors' options={colorsScreenOptions} />

        {/* Chart Price Source selector (Bid vs. Last price). */}
        <Stack.Screen name='chart/price-source' options={chartPageScreenOptions} />

        {/* Chart Open Order Mode configuration screen. */}
        <Stack.Screen name='chart/open-order-mode' options={chartPageScreenOptions} />

        {/* Built-in trading Margin / Pip / Risk Calculator screen accessible from Chart. */}
        <Stack.Screen name='chart/calculator' options={chartPageScreenOptions} />

        {/* Chart Analytics summary screen. */}
        <Stack.Screen name='chart/analytics' options={chartPageScreenOptions} />

        {/* Level 2 Depth of Market (DOM) order book screen. */}
        <Stack.Screen name='chart/dom' options={chartPageScreenOptions} />

        {/* Technical Indicators list & picker screen for Chart. */}
        <Stack.Screen name='chart/indicators' options={chartPageScreenOptions} />

        {/* Parameter configuration screen for adding or editing a specific technical indicator. */}
        <Stack.Screen name='chart/indicator-config' options={NO_HEADER_SCREEN_OPTIONS} />

        {/* Line thickness/style picker for an indicator plot. */}
        <Stack.Screen name='chart/indicator-line-style' options={NO_HEADER_SCREEN_OPTIONS} />

        {/* Horizontal overbought/oversold level editor for oscillator indicators. */}
        <Stack.Screen name='chart/indicator-level' options={NO_HEADER_SCREEN_OPTIONS} />

        {/* Price Alerts creation and management screen launched from Chart. */}
        <Stack.Screen name='chart/alerts' options={chartPageScreenOptions} />

        {/* Radial / Chart toolbar menu-order customization screen. */}
        <Stack.Screen name='chart/menu-order' options={chartPageScreenOptions} />

        {/* History date-range filter route (native iOS formSheet / Android ScreenStackFragment). */}
        <Stack.Screen name='history/filter' options={historyFilterSheetOptions} />

        {/* Saved Trading Accounts list and switcher screen. */}
        <Stack.Screen name='settings/accounts' options={accountsScreenOptions} />

        {/* Broker Directory search & selection screen ("Find Broker"). */}
        <Stack.Screen name='settings/brokers' options={brokersScreenOptions} />

        {/* Selected Broker Detail screen (Login to Existing Account / Open Demo Account). */}
        <Stack.Screen name='settings/broker-detail' options={brokerFlowScreenOptions} />

        {/* Chart Schema & Colors settings route opened from Settings. */}
        <Stack.Screen name='settings/charts' options={chartsScreenOptions} />

        {/* Economic Calendar screen showing upcoming macroeconomic news events. */}
        <Stack.Screen name='settings/economic-calendar' options={sidebarDetailScreenOptions} />

        {/* Interface Settings screen (Theme, Language, Haptics, Navigation layout). */}
        <Stack.Screen name='settings/interface' options={sidebarDetailScreenOptions} />

        {/* Mobile Security & Biometric Lock settings screen. */}
        <Stack.Screen name='settings/security' options={sidebarDetailScreenOptions} />

        {/* Active trader subscriptions viewer screen. */}
        <Stack.Screen name='settings/subscriptions' options={sidebarDetailScreenOptions} />

        {/* Broker Mailbox screen. */}
        <Stack.Screen name='mail' options={sidebarDetailScreenOptions} />

        {/* Broker Market News screen. */}
        <Stack.Screen name='news' options={sidebarDetailScreenOptions} />

        {/* Modular Trading & Economic Calendar screen. */}
        <Stack.Screen name='calendar' options={sidebarDetailScreenOptions} />

        {/* Terminal Journal log viewer screen showing account, trade, and connection events. */}
        <Stack.Screen name='settings/journal' options={sidebarDetailScreenOptions} />

        {/* Built-in User Guide tutorial screen. */}
        <Stack.Screen name='settings/user-guide' options={sidebarDetailScreenOptions} />

        {/* Help & FAQ support screen. */}
        <Stack.Screen name='settings/help' options={sidebarDetailScreenOptions} />

        {/* Legal documents screen (Terms & Conditions, Privacy Policy, Disclaimers). */}
        <Stack.Screen name='settings/legal' options={sidebarDetailScreenOptions} />

        {/* Account Deletion instructions & request screen (required for App Store / Play Store compliance). */}
        <Stack.Screen name='settings/account-deletion' options={sidebarDetailScreenOptions} />

        {/* Contact Developer support screen. */}
        <Stack.Screen name='settings/contact-developer' options={sidebarDetailScreenOptions} />

        {/* Memory & Performance diagnostics screen showing real-time device RAM, Hermes metrics, and optimization controls. */}
        <Stack.Screen name='settings/memory-performance' options={sidebarDetailScreenOptions} />

        {/* About RTX5 screen (app version, build info, legal links). */}
        <Stack.Screen name='settings/about' options={sidebarDetailScreenOptions} />
      </Stack>
    </ThemeProvider>
  );
}

// Wrapper that gives the SidebarDrawer immediate theme updates when open, or deferred ('retained') updates when closed.
function SidebarDrawerThemeScope({ children }: { children: ReactNode }) {
  // Subscribe only to whether the sidebar drawer is currently open on screen.
  const sidebarOpen = useUIState((s) => s.sidebarOpen);

  // Provide 'immediate' theme priority while visible so toggling light/dark inside the drawer updates right away.
  return (
    <ThemeModeRenderPriorityContext.Provider value={sidebarOpen ? 'immediate' : 'retained'}>
      {children}
    </ThemeModeRenderPriorityContext.Provider>
  );
}

// The root index route only redirects to Quotes. If that hop is somehow the
// final route, lift the boot logo anyway instead of stranding the user on it.
const STARTUP_FIRST_SCREEN_FALLBACK_MS = 1200;

// Helper that notifies the outer boot-logo overlay (installed by the entry file) that the real app UI is ready.
const notifyBootLogoReady = () => {
  // Look up the global callback registered by the app's startup entry wrapper.
  const notifyReady = (globalThis as Record<string, unknown>).__rtx5NotifyAppReady;

  // Call it safely if it exists so the outer boot logo fades/lifts away.
  if (typeof notifyReady === 'function') {
    notifyReady();
  }
};

/**
 * Lifts the boot logo once a real first screen is on screen.
 *
 * Lifting it as soon as the navigator shell had committed could expose the
 * empty redirect hop while the tab screens were still mounting. Waiting for
 * the route to leave that hop means the logo is replaced by the app itself.
 */
// Invisible helper component that watches the active route and lifts the boot logo once "/" redirects to a real screen.
function StartupFirstScreenReveal() {
  // Read the current URL pathname from Expo Router and check whether it has moved past the initial '/' redirect hop.
  const pathname = usePathname();
  const firstScreenCommitted = pathname !== '/';

  // Keep the OTA safety gate aware of the active route so order tickets, auth screens, and
  // sensitive forms are never interrupted by an update popup.
  useEffect(() => {
    setOtaActiveRoutePathname(pathname);
  }, [pathname]);

  // Ref ensuring we only trigger the boot-logo reveal once per app launch.
  const revealedRef = useRef(false);

  // Effect that reveals the app after the first real screen paints (or after 1.2s as a safety fallback).
  useEffect(() => {
    // Do nothing if we already lifted the boot logo earlier.
    if (revealedRef.current) {
      return undefined;
    }

    // Inner callback that marks reveal complete, logs startup timing, and hides the boot logo overlay.
    const reveal = () => {
      // Guard against running twice if both frame callback and fallback timer fire close together.
      if (revealedRef.current) {
        return;
      }

      // Remember that the first screen has now been revealed.
      revealedRef.current = true;

      // Record a diagnostic timestamp showing whether we revealed on a real route or via the fallback timer.
      logStartupDiagnostic('app.firstScreen.revealed', { firstScreenCommitted });

      // Tell the outer startup boot logo overlay to lift away.
      notifyBootLogoReady();
    };

    // Once we have arrived on a real screen (not '/'), wait one visual frame so it paints, then lift the logo.
    if (firstScreenCommitted) {
      return scheduleAfterVisualFrame(reveal);
    }

    // If still on '/', set a 1.2-second fallback timer (and clear it on route change/unmount) so the user never gets stuck.
    const fallback = setTimeout(reveal, STARTUP_FIRST_SCREEN_FALLBACK_MS);

    return () => clearTimeout(fallback);
  }, [firstScreenCommitted]);

  // Render no visible UI — this component only coordinates startup timing.
  return null;
}

// Bridges OS push notification taps to the corresponding in-app route once NavigationContainer is ready.
function NotificationResponseBridge() {
  const router = useRouter();

  useEffect(() => {
    try {
      installExpoBiometricAdapter();
    } catch {
      // Optional native module may be absent in older Store binaries.
    }
    try {
      installExpoPushTokenAdapter();
    } catch {
      // Optional native module may be absent in older Store binaries.
    }
    let unsubscribe: (() => void) | undefined;
    try {
      unsubscribe = subscribeExpoNotificationResponses((pathname, params) => {
        try {
          router.push({ pathname: pathname as never, params });
        } catch {
          // Ignore stale deep-links before route tree readiness.
        }
      });
    } catch {
      unsubscribe = undefined;
    }
    return () => {
      try {
        unsubscribe?.();
      } catch {
        // Ignore cleanup errors during OTA reload or unmount.
      }
    };
  }, [router]);

  return null;
}

// Memoized inner app layout containing the navigator stack, retained instant hosts, and slide-out sidebar drawer.
const InnerLayout = memo(function InnerLayout() {
  // No theme subscription here — retained hosts must not re-render on every
  // light/dark press just because the navigator shell did.
  return (
    <>
      {/* Coordinates lifting the startup boot logo as soon as the first real screen paints. */}
      <StartupFirstScreenReveal />

      {/* Keeps the phone's top status bar icons synced with dark/light mode. */}
      <AppStatusBar />

      {/* Renders the theme-aware Expo Router Stack with all screens. */}
      <ThemedNavigatorShell />

      {/* Non-visible retained overlay hosts, guest auth modal host, notification/journal bridges & sidebar drawer defer until the first real screen paints, keeping Frame 0 100% dedicated to Quotes. */}
      <DeferredRootRetainedHosts />

      {/* Biometric access gate overlays protected sessions on launch and foreground return when enabled (returns null in 0ms when disabled). */}
      <BiometricLockGate />
    </>
  );
});

// Tiny unmounted-once-ready gate so DeferredRootRetainedHosts never stays subscribed to route changes after cold launch.
function DeferredHostsMountGate({ onReady }: { onReady: () => void }) {
  const pathname = usePathname();
  const firstScreenCommitted = pathname !== '/';

  useEffect(() => {
    if (firstScreenCommitted) {
      return scheduleAfterVisualFrame(onReady);
    }

    const fallback = setTimeout(onReady, STARTUP_FIRST_SCREEN_FALLBACK_MS);
    return () => clearTimeout(fallback);
  }, [firstScreenCommitted, onReady]);

  return null;
}

// Mounts the 12 invisible root overlay hosts and slide-out drawer across 3 idle stages
// right after the first real screen paints so they never block a single frame post-reveal.
// Combined with Metro `inlineRequires`, none of these host module trees evaluate or mount before Quotes reveals.
const DeferredRootRetainedHosts = memo(function DeferredRootRetainedHosts() {
  const [mounted, setMounted] = useState(false);
  const [mountStage, setMountStage] = useState(1);
  const conserveMemory = useSyncExternalStore(
    subscribeDeviceMemoryConservation,
    shouldConserveDeviceMemory,
    shouldConserveDeviceMemory,
  );
  const handleReady = useCallback(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!mounted || mountStage >= 3) {
      return undefined;
    }

    return scheduleIdleWork(
      () => {
        setMountStage((current) => (current < 3 ? current + 1 : current));
      },
      {
        delayMs: conserveMemory ? 350 : (mountStage === 1 ? 80 : 180),
        timeoutMs: 800,
      },
    );
  }, [conserveMemory, mountStage, mounted]);

  if (!mounted) {
    return <DeferredHostsMountGate onReady={handleReady} />;
  }

  return (
    <>
      {/* Stage 1: Critical navigation/auth hosts needed right after first paint. */}
      {/* Listens for blown-account journal navigation triggers at the root level. */}
      <BlownAccountJournalNavigator />

      {/* Installs native biometric/push adapters and handles notification tap deep links. */}
      <NotificationResponseBridge />

      {/* Put all pre-mounted background hosts on 'retained' theme priority so toggling theme stays butter-smooth. */}
      <ThemeModeRenderPriorityContext.Provider value="retained">
        {/* Manages guest-mode public market connection and broker picker prompts when logged out. */}
        <GuestFlowHost />

        {/* Centered popup shown when an investor (read-only) login tries to place or manage a trade. */}
        <InvestorPasswordRequiredHost />

        {/* Coordinates idle background pre-warming of retained screen hosts. */}
        <RetainedRoutePrewarmProvider>
          {/* Root-level retained handoffs cover every native broker-flow route. */}
          <SidebarDestinationHost />

          {/* About row details (Privacy / Contact / Deletion) — above About host.
              Both iOS and Android push native Stack routes directly from AboutScreen, so skip mounting this unused host on mobile. */}
          {Platform.OS === 'web' ? <AboutDetailDestinationHost /> : null}

          {/* Pre-mounted Brokers list host for zero-lag opening from Sidebar, Login, or Accounts. */}
          <BrokersLaunchHost />

          {/* Stage 2: Quotes, History, Trade, and Chart retained overlay hosts (mounted one idle turn later). */}
          {mountStage >= 2 ? (
            <>
              {/* Quotes '+' Add Symbol — retained host for instant zero-lag open/back. */}
              <QuotesAddSymbolHost />

              {/* History clock filter — retained host like Chart options.
                  Both iOS and Android push `/history/filter` onto the native Stack directly, so skip mounting this unused host on mobile. */}
              {Platform.OS === 'web' ? <HistoryFilterHost /> : null}

              {/* Close / Close By / Modify — retained host (no stack push on open/back). */}
              <TradePositionActionHost />

              {/* Chart toolbar/radial action host (Indicators, Objects, Calculator, Analytics). */}
              <ChartActionLaunchHost />

              {/* Chart Preferences + nested config rows (sidebar-style instant open/back). */}
              <ChartSettingsHost />

              {/* Nested Chart configuration sub-pages host (Colors, Calculator, Price Source, etc.). */}
              <ChartConfigDestinationHost />
            </>
          ) : null}
        </RetainedRoutePrewarmProvider>

        {/* Stage 3: Low-priority utility hosts (accelerometer skipped on memory-conserving devices). */}
        {mountStage >= 3 && !conserveMemory ? <ShakeToReportBugHost /> : null}
      </ThemeModeRenderPriorityContext.Provider>

      {/* Unified Modify Position modal host (modify / partial close / pending orders) opened from Trade and Chart. */}
      {mountStage >= 2 ? <ModifyPositionModalHost /> : null}

      {/* Slide-out left navigation drawer wrapped in its own open-aware theme priority scope. */}
      <SidebarDrawerThemeScope>
        <SidebarDrawer />
      </SidebarDrawerThemeScope>

      {/* Opt-in draggable floating live running RAM monitor (zero overhead when disabled). */}
      {mountStage >= 3 ? <LiveRamOverlay /> : null}

      {/* Deferred zero-visual native WebView audio host for Android & iOS Buy/Sell/Close trade sounds. */}
      {mountStage >= 3 ? <TradeSoundHost /> : null}
    </>
  );
});

// Import the central real-time WebSocket coordinator for broker trade/account feeds.
import { brokerRealtimeService } from '../src/api/ws/BrokerRealtimeService';

// Import the broker HTTP API client (used here to validate/refresh the access token when resuming from background).
import { brokerApi } from '../src/api/brokerApi';

// Import Binary TCP Order Fast-Lane socket lifecycle helpers so iOS background/resume never leaves a half-open order socket.
import { prewarmBinaryOrderFastLane, resetBinaryOrderFastLaneSocket } from '../src/api/binaryTcpOrderClient';

// Import the account-updates WebSocket service so we can pause/resume it with app foreground state.
import { accountWsService } from '../src/api/ws/accountSocket';

// Import the live market quotes WebSocket service so we can pause/resume quote streams when backgrounded.
import { wsService } from '../src/api/ws/socket';

// Import the high-frequency Bid/Ask quotes WebSocket service + symbol normalizer so cold-start
// authenticated sessions can begin the `/ws/feed` handshake in parallel with Frame 0 paint.
import { quotesWsService } from '../src/api/ws/quotesSocket';
import { normalizeQuoteSymbolKey } from '../src/domain/symbols';

// Import the real-time candlestick chart WebSocket service so we can pause/resume candle streams when backgrounded.
import { candlesWsService } from '../src/domain/candles/ws/candlesSocket';

// Import the live account metrics store (balance, equity, margin, active MT5 login number).
import { useLiveAccountState } from '../src/state/liveAccountState';

// Import helper that flushes buffered Terminal Journal log entries to disk before the app goes to sleep.
import { flushTerminalJournalStorage } from '../src/state/terminalJournalState';

// Import hook that checks for over-the-air (OTA) app updates on launch and prepares update modal props.
import { useOtaUpdateOnLaunch } from '../src/utils/otaUpdates';
import { setOtaActiveRoutePathname } from '../src/utils/otaSafetyGate';

// Import helper that loads saved candlestick chart history from disk into memory so the first Chart tab open is fast.
import { hydratePersistedCandleCache } from '../src/domain/candles/state/persistedCandleCache';

// Import background data-analyzer hook used by Chart analytics features.
import { useDataAnalyzer } from '../src/features/chart/DataAnalyzer';

// Import the modal popup UI that lets the user download/apply an available OTA update.
import { OtaUpdateModal } from '../src/ui/components/OtaUpdateModal';

// Import the self-contained Safe Recovery screen and boot-health watchdog hooks.
import { OtaSafeRecoveryScreen } from '../src/ui/components/OtaSafeRecoveryScreen';
import {
  getOtaRecoverySnapshot,
  markOtaBootHealthy,
  markOtaInnerLayoutMounted,
  OTA_BOOT_HEALTHY_SETTLE_MS,
  setOtaRecoveryHostMounted,
  subscribeOtaRecovery,
} from '../src/utils/otaCrashRecovery';

// Import startup scheduling helpers that defer non-urgent work until after the first UI frame has painted.
import { scheduleAfterFirstFrame, scheduleIdleWork } from '../src/utils/startupScheduler';

// Import helper that runs a callback strictly after a visual frame has been painted on screen.
import { scheduleAfterVisualFrame } from '../src/utils/afterVisualFrame';

// Import the main authenticated bootstrap routine that fetches initial account details, positions, and orders.
import { bootstrapApp } from '../src/services/bootstrapApp';

// Import helper that starts fetching the public list of broker servers early during app boot.
import { prefetchBrokerServers } from '../src/query/broker';

// Import the map of icon fonts (Ionicons, etc.) pre-warmed at app boot.
import { STARTUP_ICON_FONTS } from '../src/services/startupWarmup';

// Import global error handler installer and structured startup timing logger.
import { installGlobalStartupErrorHandlers, logStartupDiagnostic } from '../src/utils/startupDiagnostics';

// Import atomic session restore & read-only SecureStore prewarm helpers for cold launch.
import { prewarmBrokerSessionRestoreReads, restoreBrokerSession } from '../src/services/brokerSessionCoordinator';

// Import factory that builds a state machine to safely re-validate tokens and reconnect sockets on app resume.
import { createForegroundSessionRecovery } from '../src/services/foregroundSessionRecovery';

// Import active-session helpers that track which broker/account session is currently signed in and prevent stale writes.
import {
  // Captures an immutable snapshot of the currently active broker session (if signed in).
  captureActiveBrokerSession,

  // Extracts the unique identity (brokerId + accountLogin + epoch) for a captured session.
  getActiveBrokerSessionIdentity,

  // Builds a provenance token used by bootstrap requests to ensure responses still belong to the current session.
  getActiveBrokerSessionProvenance,

  // Checks whether a previously captured session identity is still the active session right now.
  isActiveBrokerSessionCurrent,

  // Subscribes to session switches/logouts so sockets can suspend cleanly during account transitions.
  subscribeActiveBrokerSession,
} from '../src/state/activeBrokerSession';

// Import redaction helper that strips tokens/passwords from error objects before logging them to the console.
import { redactDiagnosticValue } from '../src/utils/securityRedaction';
import {
  abortInFlightLoopbackBridgeReadyProbe,
  waitForLoopbackBridgeReady,
} from '../src/utils/loopbackBridgeReady';

// Register global unhandled-exception and unhandled-promise-rejection diagnostic listeners once when module loads.
installGlobalStartupErrorHandlers();

// Module-level flag remembering whether the initial SecureStore session restore already finished in this JS runtime.
let initialSessionRestoreDone = false;

// Module-level flags ensuring startup total-RAM tier probing runs cleanly without being
// stranded by `startupReadyForTelemetry` cleanup before the idle probe fires.
let deviceRamProbeScheduled = false;
let deviceRamProbeCompleted = false;

// Waits briefly on foreground resume when using the embedded loopback bridge (`127.0.0.1:18404`)
// so native `EnsureMobileBridgeActive()` finishes rebinding before `/auth/refresh` & WS reconnect.
async function waitForLoopbackBridgeReadyOnResume(): Promise<void> {
  const capture = captureActiveBrokerSession();
  const apiBase = capture?.session.apiBase ?? '';
  if (!apiBase) {
    return;
  }

  await waitForLoopbackBridgeReady(apiBase, {
    shouldContinue: () =>
      AppState.currentState === 'active' && !isTimedFetchOtaReloadQuiesced(),
  });
}

// Isolated memoized sibling leaf outside ErrorBoundary so `Updates.useUpdates()`
// download-progress ticks never re-render `<ErrorBoundary><AppProviders><InnerLayout />`.
const OtaUpdateHost = memo(function OtaUpdateHost() {
  const otaUpdatePrompt = useOtaUpdateOnLaunch();
  return <OtaUpdateModal {...otaUpdatePrompt} />;
});

// Top-level Expo Router layout component wrapping providers, startup splash gating, lifecycle hooks, and OTA modal.
function RootLayout() {
  // Subscribe to Safe OTA Recovery state (also protects direct RootLayout mounts outside entry-classic.js).
  const otaRecoveryState = useSyncExternalStore(
    subscribeOtaRecovery,
    getOtaRecoverySnapshot,
    getOtaRecoverySnapshot,
  );

  // Activate background chart data analysis subscriptions.
  useDataAnalyzer();

  // The boot entry already started loading this exact map (startStartupWarmup),
  // so a normal launch finds the fonts registered on the first render.
  const [fontsLoaded, fontError] = useFonts(STARTUP_ICON_FONTS);

  // Treat a font-load *failure* as "ready" so we proceed with system-fallback
  // glyphs instead of hanging on the splash forever. useFonts leaves
  // fontsLoaded=false permanently if loadAsync rejects, and SplashScreen.hideAsync
  // is gated on it below — without this the native splash would never hide.
  const fontsReady = fontsLoaded || !!fontError;

  // True once saved user preferences (theme, language, login state) have finished loading from storage.
  const hasHydrated = useUserPreferences((s) => s.hasHydrated);

  // True when the user currently has an authenticated trading session.
  const isLoggedIn = useUserPreferences((s) => s.isLoggedIn);

  // Read the active trading account login ID (e.g. "100234"), or undefined when logged out.
  const accountLogin = useUserPreferences((s) => s.accountDetails?.id);

  // Track whether the startup SecureStore broker session restore has completed (initialized from module flag).
  const [sessionRestoreComplete, setSessionRestoreComplete] = useState(() => initialSessionRestoreDone);

  // Ref guard ensuring we only kick off restoreBrokerSession() once per startup.
  const sessionRestoreStartedRef = useRef(initialSessionRestoreDone);

  // Immediately dismiss the static OS / Expo Go launch screen once React Native
  // mounts so the animated X5StartupSplash screen is shown instead of a white screen.
  useEffect(() => {
    void SplashScreen.hideAsync().catch(() => undefined);
  }, []);

  // Pre-warm the two read-only SecureStore reads (session manifest + credential bundle)
  // in parallel with userPreferences AsyncStorage hydration so restoreBrokerSession hits warm cache.
  useEffect(() => {
    prewarmBrokerSessionRestoreReads();
  }, []);

  // Kick off prefetching the public broker directory in parallel while fonts and SecureStore finish loading.
  useEffect(() => {
    // This anonymous directory is needed by both restore validation and the
    // first broker picker. Share its request while secure storage/fonts load.
    void prefetchBrokerServers().catch(() => undefined);
  }, []);

  // Prewarm the persisted non-English translation dictionary on an idle turn as
  // soon as preferences hydrate (often while SecureStore restore is still
  // completing under the splash). Strictly a no-op for English sessions.
  useEffect(() => {
    if (!hasHydrated) {
      return;
    }
    const persistedLanguage = normalizeLanguageCode(useUserPreferences.getState().language);
    if (persistedLanguage === 'en') {
      return;
    }
    return scheduleIdleWork(
      () => {
        prewarmTranslationDictionary(persistedLanguage);
      },
      { delayMs: 0, timeoutMs: 250 },
    );
  }, [hasHydrated]);

  // Save buffered Terminal Journal logs to storage whenever the app leaves the foreground or unmounts.
  useEffect(() => {
    let androidBackgroundFlushTimer: ReturnType<typeof setTimeout> | null = null;
    const clearAndroidBackgroundFlushTimer = () => {
      if (androidBackgroundFlushTimer !== null) {
        clearTimeout(androidBackgroundFlushTimer);
        androidBackgroundFlushTimer = null;
      }
    };

    // Listen for OS app-state changes ('active', 'background', 'inactive').
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') {
        clearAndroidBackgroundFlushTimer();
        return;
      }
      // Flush pending journal logs only on true backgrounding (skip transient iOS
      // 'inactive' banners/Control Center to avoid SQLite WAL lock contention).
      // On Android, defer by 300ms so synchronous JSON.stringify + AsyncStorage JNI
      // never stalls MainActivity.onPause on low-RAM devices.
      if (state === 'background') {
        if (Platform.OS === 'android') {
          clearAndroidBackgroundFlushTimer();
          androidBackgroundFlushTimer = setTimeout(() => {
            androidBackgroundFlushTimer = null;
            if (AppState.currentState === 'background') {
              void flushTerminalJournalStorage();
            }
          }, 300);
        } else {
          void flushTerminalJournalStorage();
        }
      }
    });

    // On unmount, remove the AppState listener and perform one final journal flush.
    return () => {
      clearAndroidBackgroundFlushTimer();
      subscription.remove();
      void flushTerminalJournalStorage();
    };
  }, []);

  // On iOS, safely blur any active native UITextInput and dismiss the keyboard when entering
  // OS background (skipping transient 'inactive' overlays like Face ID or Control Center) so
  // no stale first-responder caret remains attached across suspension and wake layout passes.
  useEffect(() => {
    if (Platform.OS !== 'ios') {
      return undefined;
    }

    const subscription = AppState.addEventListener('change', (nextAppState) => {
      if (nextAppState !== 'background') {
        return;
      }
      try {
        const focusedInput = TextInput.State?.currentlyFocusedInput?.();
        if (focusedInput) {
          (focusedInput as { blur?: () => void }).blur?.();
          TextInput.State?.blurTextInput?.(focusedInput);
        }
      } catch {
        // Ignore native TextInput blur failures during teardown or backgrounding.
      }
      try {
        Keyboard.dismiss();
      } catch {
        // Ignore Keyboard.dismiss failures during teardown.
      }
    });

    return () => subscription.remove();
  }, []);

  // On Android, blur ONLY an actively focused `TextInput` when entering OS background
  // (never issuing an unconditional `Keyboard.dismiss()` Binder call when nothing is focused)
  // so `DecorView` holds no stale focused `EditText` that would trigger synchronous
  // `IInputMethodManager.startInputOrWindowGainedFocus` Binder IPC in `ImeFocusController`
  // during background window-focus transitions (`RTX5-MOBILE-38`).
  useEffect(() => {
    if (Platform.OS !== 'android') {
      return undefined;
    }

    const subscription = AppState.addEventListener('change', (nextAppState) => {
      if (nextAppState !== 'background') {
        return;
      }
      try {
        const focusedInput = TextInput.State?.currentlyFocusedInput?.();
        if (focusedInput) {
          (focusedInput as { blur?: () => void }).blur?.();
          TextInput.State?.blurTextInput?.(focusedInput);
        }
      } catch {
        // Ignore native TextInput blur failures during backgrounding.
      }
    });

    return () => subscription.remove();
  }, []);

  const pauseIosColdLaunchAppHangRef = useRef<(() => void) | null>(null);
  const iosColdLaunchAppHangPausedOnceRef = useRef(false);

  // On iOS, pause Sentry AppHang tracking the moment the app backgrounds (or
  // goes inactive: Face ID / Control Center / app switcher) so the suspended
  // wall-clock span never counts toward the 5s hang watchdog
  // (Sentry #7903032228 false positives), and resume tracking 1500ms after
  // returning to active — nested 900ms + 600ms timers totalling 1500ms, strictly
  // after TradeSoundHost's 1000ms deferred WKWebView recovery window — so resume
  // layout bursts that have already settled do not trip it either.
  useEffect(() => {
    if (Platform.OS !== 'ios') {
      return undefined;
    }

    let resumeTimer: ReturnType<typeof setTimeout> | null = null;
    const clearResumeTimer = () => {
      if (resumeTimer !== null) {
        clearTimeout(resumeTimer);
        resumeTimer = null;
      }
    };

    // Close the cold-launch backgrounding window (`RTX5-MOBILE-H`): if the app
    // already entered `inactive` or `background` before RootLayout mounted,
    // pause AppHang tracking immediately instead of waiting for the next event.
    if (AppState.currentState !== 'active') {
      pauseSentryAppHangTracking();
    }

    const subscription = AppState.addEventListener('change', (nextAppState) => {
      if (nextAppState === 'background') {
        clearResumeTimer();
        pauseSentryAppHangTracking();
        return;
      }
      if (nextAppState === 'inactive') {
        clearResumeTimer();
        pauseSentryAppHangTracking();
        return;
      }
      if (nextAppState === 'active') {
        clearResumeTimer();
        resumeTimer = setTimeout(() => {
          resumeTimer = setTimeout(() => {
            resumeTimer = null;
            if (AppState.currentState === 'active') {
              resumeSentryAppHangTracking();
            }
          }, 600);
        }, 900);
      }
    });

    const scheduleTransientResume = (delayMs: number) => {
      if (AppState.currentState !== 'active') {
        return;
      }
      clearResumeTimer();
      pauseSentryAppHangTracking();
      resumeTimer = setTimeout(() => {
        resumeTimer = null;
        if (AppState.currentState === 'active') {
          resumeSentryAppHangTracking();
        }
      }, delayMs);
    };

    // Pause AppHang tracking once across the initial iOS cold-launch UIKit layout,
    // Low Power Mode CPU throttling, session restore, and OTA settle window (`4000ms`),
    // cancelling cleanly if the user backgrounds before settle (`RTX5-MOBILE-3` / `H`).
    pauseIosColdLaunchAppHangRef.current = () => {
      if (iosColdLaunchAppHangPausedOnceRef.current) {
        return;
      }
      iosColdLaunchAppHangPausedOnceRef.current = true;
      scheduleTransientResume(4000);
    };

    // Pause AppHang tracking briefly across OS memoryWarning reclamation bursts
    // (`Free Memory < 50 MiB` / critical thermal throttling: `RTX5-MOBILE-3C` / `RTX5-MOBILE-R`)
    // and across UIKit landscape <-> portrait rotation layout settles (`RTX5-MOBILE-R`).
    const unsubscribeMemoryPressure = registerMemoryPressureListener((reason) => {
      if (reason === 'memoryWarning') {
        scheduleTransientResume(2500);
      }
    });
    const dimensionsSub = Dimensions.addEventListener('change', () => {
      scheduleTransientResume(900);
    });

    return () => {
      pauseIosColdLaunchAppHangRef.current = null;
      subscription.remove();
      unsubscribeMemoryPressure();
      dimensionsSub?.remove?.();
      clearResumeTimer();
    };
  }, []);

  // Restore the user's encrypted broker session from SecureStore IMMEDIATELY on mount
  // in parallel with `useUserPreferences` AsyncStorage hydration (`restoreBrokerSession`
  // awaits preference hydration internally right before Step 4 commit), cutting the
  // serial wait between AsyncStorage and SecureStore/bridge verification completely.
  useEffect(() => {
    // Never run this startup restore twice.
    if (sessionRestoreStartedRef.current) {
      return;
    }

    // Mark session restore started so re-renders cannot trigger a second concurrent restore.
    sessionRestoreStartedRef.current = true;

    // Local cancellation flag in case RootLayout unmounts while async restore is still running.
    let cancelled = false;

    // Log diagnostic event marking the start of atomic session restore.
    logStartupDiagnostic('auth.atomicRestore.started', {});

    // Read and validate stored credentials/endpoints from SecureStore and commit them to runtime session state.
    void restoreBrokerSession()
      .then((result) => {
        // Log diagnostic outcome ('restored', 'logged-out', etc.) when restore succeeds cleanly.
        logStartupDiagnostic('auth.atomicRestore.completed', { status: result.status });
      })
      .catch((error) => {
        // The coordinator advances the epoch and clears runtime state before a
        // restore can fail. Keep startup fail-closed and show the login shell.
        useUserPreferences.getState().logout();

        // Log the redacted error safely without leaking tokens or credentials.
        console.error(
          '[Session] Secure broker session restore failed',
          redactDiagnosticValue(error),
        );
      })
      .finally(() => {
        // No minimum logo time. The boot logo is already on screen from the
        // entry overlay, so holding back a finished restore only delays the app;
        // mark restore done and reveal the main app layout if still mounted.
        initialSessionRestoreDone = true;
        if (!cancelled) {
          setSessionRestoreComplete(true);
        }
      });

    // Mark cancelled if RootLayout unmounts before restore finishes.
    return () => {
      cancelled = true;
    };
  }, []);

  // Dedicated mount-only lifecycle ownership for startup total-RAM probing so flipping
  // `startupReadyForTelemetry` from false -> true never cancels a pending idle probe and
  // strands `deviceRamProbeScheduled = true` for the entire session. On iOS, chains the
  // follow-up probe onto `ensureSentryInitialized()` settling instead of a blind timer.
  const ramProbeCleanupRef = useRef<(() => void) | null>(null);
  const ramProbeMountedRef = useRef(true);

  const scheduleStartupDeviceRamProbe = useCallback(() => {
    if (deviceRamProbeCompleted || deviceRamProbeScheduled) {
      return;
    }
    deviceRamProbeScheduled = true;

    let cancelIdle: (() => void) | undefined;
    let cancelFollowUpFrame: (() => void) | undefined;
    let delayedFollowUpTimer: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;

    const clearPending = () => {
      disposed = true;
      cancelIdle?.();
      cancelIdle = undefined;
      cancelFollowUpFrame?.();
      cancelFollowUpFrame = undefined;
      if (delayedFollowUpTimer !== null) {
        clearTimeout(delayedFollowUpTimer);
        delayedFollowUpTimer = null;
      }
      if (!deviceRamProbeCompleted) {
        deviceRamProbeScheduled = false;
      }
    };
    ramProbeCleanupRef.current = clearPending;

    const runProbe = async (allowPostSentryFollowUp: boolean) => {
      if (disposed || !ramProbeMountedRef.current || deviceRamProbeCompleted) {
        return;
      }
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const tierMod = require('../src/utils/devicePerformanceTier') as {
          getObservedTotalDeviceRamBytes?: () => number | null;
        };
        const alreadyObserved = tierMod?.getObservedTotalDeviceRamBytes?.();
        if (typeof alreadyObserved === 'number' && alreadyObserved > 0) {
          deviceRamProbeCompleted = true;
          return;
        }
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const mod = require('../src/services/memoryDiagnostics') as {
          probeDeviceTotalRamOnce?: (options?: {
            bypassCooldown?: boolean;
          }) => Promise<number | null> | number | null;
        };
        const ramBytes = await mod?.probeDeviceTotalRamOnce?.({
          bypassCooldown: !allowPostSentryFollowUp,
        });
        if (typeof ramBytes === 'number' && ramBytes > 0) {
          deviceRamProbeCompleted = true;
          return;
        }
        if (
          allowPostSentryFollowUp &&
          (Platform.OS === 'ios' || Platform.OS === 'android') &&
          !disposed &&
          ramProbeMountedRef.current &&
          !deviceRamProbeCompleted
        ) {
          void Promise.resolve(ensureSentryInitialized()).finally(() => {
            if (disposed || !ramProbeMountedRef.current || deviceRamProbeCompleted) {
              return;
            }
            cancelFollowUpFrame = scheduleAfterVisualFrame(() => {
              cancelFollowUpFrame = undefined;
              if (!disposed && ramProbeMountedRef.current && !deviceRamProbeCompleted) {
                void runProbe(false).finally(() => {
                  // On App Store #43 iOS builds (without synchronous native RAM constant),
                  // `RNSentry.initNativeSdk()` initializes asynchronously on the native queue;
                  // run one calm 900ms follow-up if the 1-frame probe ran before it finished
                  // so high-RAM iPhones promote out of conserved mode before the 2s OTA check.
                  if (
                    Platform.OS === 'ios' &&
                    !disposed &&
                    ramProbeMountedRef.current &&
                    !deviceRamProbeCompleted &&
                    delayedFollowUpTimer === null
                  ) {
                    delayedFollowUpTimer = setTimeout(() => {
                      delayedFollowUpTimer = null;
                      if (!disposed && ramProbeMountedRef.current && !deviceRamProbeCompleted) {
                        void runProbe(false);
                      }
                    }, 900);
                  }
                });
              }
            });
          });
        }
      } catch {
        // Optional memory diagnostics module may be unavailable in pure test runtimes.
      }
    };

    // Run immediately on the next microtask once the native bridge is ready so
    // `observedTotalDeviceRamBytes` resolves before speculative startup prewarms.
    let microtaskCancelled = false;
    cancelIdle = () => {
      microtaskCancelled = true;
    };
    void Promise.resolve().then(() => {
      if (microtaskCancelled || disposed) return;
      cancelIdle = undefined;
      void runProbe(true);
    });
  }, []);

  useEffect(() => {
    ramProbeMountedRef.current = true;
    scheduleStartupDeviceRamProbe();
    return () => {
      ramProbeMountedRef.current = false;
      ramProbeCleanupRef.current?.();
      ramProbeCleanupRef.current = null;
    };
  }, [scheduleStartupDeviceRamProbe]);

  const retryStartupDeviceRamProbeAfterSentry = useCallback(() => {
    if (
      deviceRamProbeCompleted ||
      !ramProbeMountedRef.current ||
      (Platform.OS !== 'ios' && Platform.OS !== 'android')
    ) {
      return;
    }
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const tierMod = require('../src/utils/devicePerformanceTier') as {
        getObservedTotalDeviceRamBytes?: () => number | null;
      };
      const alreadyObserved = tierMod?.getObservedTotalDeviceRamBytes?.();
      if (typeof alreadyObserved === 'number' && alreadyObserved > 0) {
        deviceRamProbeCompleted = true;
        return;
      }
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const mod = require('../src/services/memoryDiagnostics') as {
        probeDeviceTotalRamOnce?: (options?: {
          bypassCooldown?: boolean;
        }) => Promise<number | null> | number | null;
      };
      void Promise.resolve(mod?.probeDeviceTotalRamOnce?.({ bypassCooldown: true }))
        .then((ramBytes) => {
          if (typeof ramBytes === 'number' && ramBytes > 0) {
            deviceRamProbeCompleted = true;
          }
        })
        .catch(() => undefined);
    } catch {
      // Optional memory diagnostics module may be unavailable in pure test runtimes.
    }
  }, []);

  // Initialize Sentry native/JS SDK right after the first visual frame paints (with a
  // bounded fallback timer) so `RNSentry.initNativeSdk()` never blocks cold launch while
  // crash telemetry stays active immediately after first paint (and synchronously on any crash).
  // Also schedule a single lightweight idle RAM probe so <= 4 GB phones activate
  // `shouldConserveDeviceMemory()` during startup without visiting Memory & Performance.
  const startupReadyForTelemetry = hasHydrated && sessionRestoreComplete && fontsReady;
  useEffect(() => {
    const initTelemetryAndRamTier = () => {
      ensureSentryInitialized();
      if (Platform.OS === 'ios') {
        pauseIosColdLaunchAppHangRef.current?.();
      }
      scheduleStartupDeviceRamProbe();
      retryStartupDeviceRamProbeAfterSentry();
    };

    const fallbackTimer = setTimeout(() => {
      initTelemetryAndRamTier();
    }, 1500);
    if (!startupReadyForTelemetry) {
      return () => {
        clearTimeout(fallbackTimer);
      };
    }
    const cancelFrame = scheduleAfterVisualFrame(() => {
      clearTimeout(fallbackTimer);
      initTelemetryAndRamTier();
    });
    return () => {
      clearTimeout(fallbackTimer);
      cancelFrame();
    };
  }, [retryStartupDeviceRamProbeAfterSentry, scheduleStartupDeviceRamProbe, startupReadyForTelemetry]);

  // Log a one-time diagnostic snapshot when RootLayout first mounts.
  useEffect(() => {
    logStartupDiagnostic('root.mounted', {
      hasHydrated,
      fontsReady,
      isLoggedIn,
      hasAccountDetails: Boolean(accountLogin),
      route: 'RootLayout',
    });
  }, []);

  // Once both preferences and session restore are done, warm up the saved candlestick cache right after first frame.
  useEffect(() => {
    // If either preferences or session restore is still pending, log waiting status and wait.
    if (!hasHydrated || !sessionRestoreComplete) {
      logStartupDiagnostic('storage.restore.waiting', { store: 'userPreferences' });
      return;
    }

    // Read the user's last-viewed chart symbol (e.g. "EURUSD") and timeframe (e.g. "M15") from preferences.
    const { chartSymbol, chartTimeframe } = useUserPreferences.getState();

    // Log that storage restore is complete along with initial chart settings.
    logStartupDiagnostic('storage.restore.completed', {
      store: 'userPreferences',
      isLoggedIn,
      hasAccountDetails: Boolean(accountLogin),
      chartSymbol,
      chartTimeframe,
    });

    // Track whether this effect was cleaned up before the scheduled frame callback ran.
    let cancelled = false;

    // Restore cached chart history immediately after session restore so the
    // first Chart visit can paint without waiting for idle (was 1.5s+).
    const cancelCacheHydration = scheduleAfterFirstFrame(() => {
      // Only hydrate the candle cache if the effect has not been cleaned up.
      if (!cancelled) {
        logStartupDiagnostic('trading.candleCache.restore.started', {
          chartSymbol,
          chartTimeframe,
        });

        // Load persisted candles for the active symbol and timeframe into memory.
        void hydratePersistedCandleCache(chartSymbol, chartTimeframe);
      }
    });

    // Cancel scheduled cache hydration if dependencies change or component unmounts.
    return () => {
      cancelled = true;
      cancelCacheHydration();
    };
  }, [hasHydrated, sessionRestoreComplete]);

  // Manage background socket suspension and foreground/network session recovery while logged in.
  useEffect(() => {
    // Only run foreground recovery when startup restore is finished and the user is signed in.
    if (!sessionRestoreComplete || !isLoggedIn) return;

    // Claim authoritative ownership of the logged-in AppState suspend/abort pass so
    // `AppProviders` skips redundant duplicate abort calls per transition.
    setRootLayoutLifecycleOwnerActive(true);

    // Android foreground-resume de-bursting: secondary socket resumes are
    // staggered (120ms / 240ms) so five TLS/WS handshakes + state bursts never
    // collide on Frame 0. Timers are cancelled on suspend/session transition
    // and re-check active + session currency before firing. Non-Android runs
    // immediately (iOS keeps its existing resume behaviour).
    const deferredResumeTimers: ReturnType<typeof setTimeout>[] = [];
    const clearDeferredResumeTimers = () => {
      for (const timer of deferredResumeTimers) {
        clearTimeout(timer);
      }
      deferredResumeTimers.length = 0;
    };
    const scheduleSecondaryResume = (resumeSocket: () => void, delayMs: number) => {
      if (Platform.OS !== 'android') {
        resumeSocket();
        return;
      }
      const capture = captureActiveBrokerSession();
      const identity = capture ? getActiveBrokerSessionIdentity(capture.session) : undefined;
      // On memory-constrained Android devices (<= 4.25 GiB / 128 MiB ART heap), spread
      // secondary socket handshakes slightly wider so TLS + initial snapshots never
      // overlap into a single GC burst (`RTX5-MOBILE-29`).
      const effectiveDelayMs = shouldConserveDeviceMemory() ? delayMs * 2 : delayMs;
      const timer = setTimeout(() => {
        const index = deferredResumeTimers.indexOf(timer);
        if (index >= 0) {
          deferredResumeTimers.splice(index, 1);
        }
        if (AppState.currentState !== 'active' || isTimedFetchOtaReloadQuiesced() || isLinkDownNetwork()) {
          return;
        }
        if (identity && !isActiveBrokerSessionCurrent(identity)) {
          return;
        }
        resumeSocket();
      }, effectiveDelayMs);
      deferredResumeTimers.push(timer);
    };

    // Create a coordinator that validates tokens, resumes WebSockets, and refreshes account data on wake-up.
    const recovery = createForegroundSessionRecovery({
      // Capture the identity of whichever broker account session is currently active.
      captureIdentity: () => {
        const capture = captureActiveBrokerSession();
        return capture ? getActiveBrokerSessionIdentity(capture.session) : undefined;
      },

      // Verify that the session being recovered hasn't been logged out or switched mid-flight.
      isCurrent: (identity) => isActiveBrokerSessionCurrent(identity),

      // Check whether the app is currently visible in the foreground and not tearing down for an OTA reload (`RTX5-MOBILE-4`).
      isForeground: () => AppState.currentState === 'active' && !isTimedFetchOtaReloadQuiesced(),

      // On conserved Android devices, stagger the 6-endpoint bootstrap fan-out past
      // AppProviders' 350ms query recovery so 128 MiB ART heaps never thrash (`RTX5-MOBILE-29`).
      refreshDelayMs: () => (Platform.OS === 'android' && shouldConserveDeviceMemory() ? 550 : 120),

      // Wait briefly for loopback `127.0.0.1:18404` rebind when resuming an embedded bridge session.
      waitForBridgeReady: waitForLoopbackBridgeReadyOnResume,

      // Ensure we have a valid (non-expired) access token, refreshing it if needed before reconnecting sockets.
      validate: () => brokerApi.getValidAccessToken(false),

      // Resume all real-time WebSocket services and prewarm the binary order fast-lane once the session token is confirmed valid.
      resume: () => {
        if (isTimedFetchOtaReloadQuiesced()) {
          return;
        }
        prewarmBinaryOrderFastLane();
        brokerRealtimeService.resume();
        scheduleSecondaryResume(() => wsService.resume(), 120);
        scheduleSecondaryResume(() => accountWsService.resume(), 240);
        scheduleSecondaryResume(() => candlesWsService.resume(), 240);
      },

      // Re-fetch fresh account balances, open positions, and orders for the recovered account.
      refresh: (identity) => bootstrapApp({ accountLogin: identity.accountLogin }),

      // In development builds, log transient recovery errors (the coordinator retries automatically).
      onError: (error) => {
        if (typeof __DEV__ !== 'undefined' && __DEV__) {
          console.log('[Lifecycle] Broker session recovery will retry:', redactDiagnosticValue(error));
        }
      },
    });

    // Helper that pauses recovery work, aborts in-flight HTTP calls, and suspends all live WebSockets while backgrounded or switching accounts.
    const suspendSocketDemand = () => {
      clearDeferredResumeTimers();
      recovery.suspend();
      abortInFlightGatewayLatencyProbe();
      abortInFlightLoopbackBridgeReadyProbe();
      brokerApi.abortInFlightRequests();
      void appQueryClient.cancelQueries().catch(() => undefined);
      resetBinaryOrderFastLaneSocket();
      brokerRealtimeService.suspend();
      accountWsService.suspend();
      candlesWsService.suspend();
      wsService.suspend();
    };

    // Apply the right initial state immediately based on whether the app is currently backgrounded or active.
    if (AppState.currentState !== 'active') {
      if (AppState.currentState === 'background') {
        setTimedFetchBackgroundSuspended(true);
      }
      suspendSocketDemand();
      if (AppState.currentState === 'background') {
        abortAllInFlightTimedFetches();
      }
    } else {
      setTimedFetchBackgroundSuspended(false);
      recovery.request();
    }

    // Listen for OS foreground/background transitions to pause or recover live connections automatically.
    const subscription = AppState.addEventListener('change', (nextState) => {
      // On iOS, brief 'inactive' transitions (alerts, Face ID, notification banners,
      // Control Center) keep the app visible on screen so live WebSockets stay attached
      // without thrashing, BUT we immediately gate brand-new GET/HEAD REST reads
      // (`RTX5-MOBILE-3` / `RTX5-MOBILE-6`) so multi-page deals/orders/positions loops
      // stop launching fresh loopback HTTP reads during the ~300ms swipe-home window
      // right before `background`. Returning to `'active'` lifts the gate immediately.
      if (Platform.OS === 'ios' && nextState === 'inactive') {
        setTimedFetchBackgroundSuspended(true);
        abortInFlightGatewayLatencyProbe();
        abortStartupIoPrewarmFetch();
        abortInFlightSuspendableTimedFetches();
        abortInFlightLoopbackBridgeReadyProbe();
        return;
      }

      // When moving to background (or non-active on Android), gate new read fetches and suspend sockets
      // immediately so no loopback `127.0.0.1:18404` HTTP request stays half-open across iOS suspension (`RTX5-MOBILE-6`).
      if (nextState !== 'active') {
        if (nextState === 'background') {
          setTimedFetchBackgroundSuspended(true);
        }
        suspendSocketDemand();
        if (nextState === 'background') {
          abortAllInFlightTimedFetches();
        }
        return;
      }

      // Lift background network gate before triggering token check + socket resume + data refresh.
      // When the OS explicitly reports NETWORK_LOST (`isLinkDownNetwork() === true`), wait for
      // the NetInfo `isConnected === true` listener below instead of firing concurrent offline
      // OkHttp/Okio handshakes + aborts on Android resume (`RTX5-MOBILE-4C`).
      setTimedFetchBackgroundSuspended(false);
      if (!isLinkDownNetwork()) {
        recovery.request();
      }
    });

    // Listen for network connectivity changes so reconnecting to Wi-Fi/cellular triggers session recovery
    // only while the app is actively foregrounded and not quiesced for an OTA reload.
    const unsubscribeNetwork = NetInfo.addEventListener((state) => {
      if (
        state.isConnected === true &&
        AppState.currentState === 'active' &&
        !isTimedFetchOtaReloadQuiesced()
      ) {
        recovery.request();
      }
    });

    // Listen for account transitions (switching accounts) so old sockets suspend before the new session recovers.
    const unsubscribeSession = subscribeActiveBrokerSession((event) => {
      if (event.type === 'transition') suspendSocketDemand();
      else recovery.request();
    });

    // Clean up timers and event listeners when logging out or unmounting.
    return () => {
      setRootLayoutLifecycleOwnerActive(false);
      clearDeferredResumeTimers();
      recovery.dispose();
      subscription.remove();
      unsubscribeNetwork();
      unsubscribeSession();
    };
  }, [sessionRestoreComplete, isLoggedIn]);

  // Connect real-time trading services and bootstrap initial account dashboard data after login/restore.
  useEffect(() => {
    // Wait until the initial startup session restore has finished.
    if (!sessionRestoreComplete) {
      return;
    }

    // When logged in, connect WebSockets and load positions + account summary after the first visual frame paints.
    if (isLoggedIn) {
      logStartupDiagnostic('auth.restore.started', {
        hasAccountDetails: Boolean(accountLogin),
        accountLoginPresent: Boolean(accountLogin),
      });

      // Cancellation flag so stale async work stops if the user logs out or switches accounts quickly.
      let cancelled = false;

      // Capture the active broker session snapshot right now.
      const capture = captureActiveBrokerSession();

      // Bail out if there is no active session snapshot available.
      if (!capture) return;

      // Extract the session identity so we can verify it is still current when the frame callback runs.
      const identity = getActiveBrokerSessionIdentity(capture.session);

      // Start the lightweight `/ws/feed` quote subscription immediately in parallel with Frame 0
      // paint (Contract v3: `/ws/feed` needs no auth token and reads `feedWsBase` straight from
      // the restored session), eliminating the visual-frame + bootstrapApp delay before first ticks.
      if (isActiveBrokerSessionCurrent(identity)) {
        const warmSymbols = Array.from(
          new Set(
            (useUserPreferences.getState().quoteSymbols ?? [])
              .map((symbol) => normalizeQuoteSymbolKey(String(symbol ?? '')))
              .filter(Boolean),
          ),
        );
        if (warmSymbols.length > 0) {
          quotesWsService.setSubscriptions(warmSymbols);
        }
      }

      // Async helper that aborts if accountLogin is missing or stale, otherwise connects sockets and runs bootstrapApp.
      const bootAccountData = async () => {
        if (!accountLogin || !isActiveBrokerSessionCurrent(identity)) return;

        // Read the string and numeric forms of the trading account login ID.
        const mt5Login = capture.session.accountLogin;
        const mt5LoginNumber = Number(mt5Login);

        // Stop if this effect was cleaned up before execution reached here.
        if (cancelled) return;

        // Verify that the login ID is a positive finite number before seeding live account metrics.
        if (mt5Login && Number.isFinite(mt5LoginNumber) && mt5LoginNumber > 0) {
          logStartupDiagnostic('trading.bootstrap.started', {
            accountLoginPresent: true,
          });

          // Seed the live account store with the numeric login ID right away.
          useLiveAccountState.getState().updateMetrics({ login: mt5LoginNumber });

          // Open real-time broker WebSocket streams for quotes, positions, and account updates.
          brokerRealtimeService.connect();

          // Fetch initial account details, open positions, and orders (deduplicated if login screen already started it).
          void bootstrapApp({
            accountLogin: mt5Login,
            expectedProvenance: getActiveBrokerSessionProvenance(capture.session),
          }).catch((error) => {
            // Log redacted bootstrap failure if we haven't already unmounted or switched sessions.
            if (!cancelled) {
              console.error(
                '[Bootstrap] Initial dashboard load failed:',
                redactDiagnosticValue(error),
              );
            }

            return null;
          });

          // Bootstrap seeds positions and both account caches, applies profile
          // metadata, and retries transient reads without duplicating startup.
        }
      };

      // The authenticated dashboard must paint before its optional account
      // reads/socket setup compete with the Login handoff. Intent hydration
      // remains owned by the auth flow and joins the same bootstrap request.
      const cancelBootstrap = scheduleAfterVisualFrame(() => { void bootAccountData(); });

      // Cancel scheduled bootstrap work if dependencies change or the user logs out.
      return () => {
        cancelled = true;
        cancelBootstrap();
      };
    } else {
      // When logged out, cleanly disconnect authenticated broker real-time WebSockets.
      brokerRealtimeService.disconnect();
    }
  }, [sessionRestoreComplete, isLoggedIn, accountLogin]);

  // Hide the native OS splash screen as soon as preferences, session restore, and icon fonts are all ready.
  useEffect(() => {
    if (hasHydrated && sessionRestoreComplete && fontsReady) {
      // SafeAreaProvider already has initialWindowMetrics. Drop the native
      // splash after paint, without an additional fixed 100 ms wait. The boot
      // logo overlay is lifted separately by StartupFirstScreenReveal, once
      // the first real screen has painted underneath it.
      return scheduleAfterVisualFrame(() => {
        void SplashScreen.hideAsync().catch(() => undefined);
      });
    }
  }, [hasHydrated, sessionRestoreComplete, fontsReady]);

  // Hard safety net: never let the native splash stay up indefinitely, even if
  // hydration or font loading wedges on some unexpected path. Reveals the
  // branded StartupLogoScreen rather than a frozen splash that looks like a crash.
  useEffect(() => {
    // Force-hide both the native OS splash and the boot logo overlay if startup somehow takes longer than 8 seconds.
    const fallback = setTimeout(() => {
      markStartupSplashFallbackLifted();
      void SplashScreen.hideAsync().catch(() => undefined);
      const notifyReady = (globalThis as Record<string, unknown>).__rtx5NotifyAppReady;
      if (typeof notifyReady === 'function') {
        notifyReady();
      }
    }, 8000);

    // Clear the 8-second emergency timer when RootLayout unmounts.
    return () => clearTimeout(fallback);
  }, []);

  // Register this layout as capable of displaying `<OtaSafeRecoveryScreen />` if entry-classic.js wasn't used.
  useEffect(() => {
    setOtaRecoveryHostMounted(true);
  }, []);

  // Once the real app UI (`InnerLayout`) has rendered and survived cleanly for
  // `OTA_BOOT_HEALTHY_SETTLE_MS` (1.5s), mark this OTA launch healthy so boot crash-loop
  // counters reset to 0 before normal quick close/reopen flows can false-trigger recovery.
  useEffect(() => {
    if (!hasHydrated || !sessionRestoreComplete || !fontsReady || otaRecoveryState.active) {
      return;
    }
    markOtaInnerLayoutMounted();
    const healthyTimer = setTimeout(() => {
      markOtaBootHealthy();
    }, OTA_BOOT_HEALTHY_SETTLE_MS);
    return () => clearTimeout(healthyTimer);
  }, [hasHydrated, sessionRestoreComplete, fontsReady, otaRecoveryState.active]);

  // If Safe OTA Recovery Mode is active (startup crash loop or fatal JS error), render the
  // isolated recovery bunker so the user receives the fixed OTA without mounting broken UI.
  if (otaRecoveryState.active) {
    return <OtaSafeRecoveryScreen />;
  }

  // OtaUpdateModal MUST sit outside ErrorBoundary. When the trading UI crashes
  // (e.g. 1.1.28 quote-destructure bug), ErrorBoundary replaces its children —
  // which used to unmount the install modal so users could never recover.
  return (
    <>
      {/* Catch UI crashes inside ErrorBoundary while keeping OtaUpdateHost mounted right outside it for recovery updates. */}
      <ErrorBoundary>
        {/* Provide React Query, SafeArea, GestureHandler, and global state contexts to the app tree. */}
        <AppProviders>
          {/* Once preferences, session restore, and fonts are ready, render InnerLayout; until then show StartupLogoScreen. */}
          {hasHydrated && sessionRestoreComplete && fontsReady ? <InnerLayout /> : <StartupLogoScreen />}
        </AppProviders>
      </ErrorBoundary>
      <OtaUpdateHost />
    </>
  );
}

// Wrap RootLayout with Sentry crash/performance monitoring and export it as Expo Router's root component.
export default wrapWithSentry(RootLayout);

