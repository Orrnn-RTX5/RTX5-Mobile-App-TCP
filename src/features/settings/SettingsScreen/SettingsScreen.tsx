// ============================================================================
// FILE: SettingsScreen.tsx (folder: src/features/settings/SettingsScreen)
//
// WHAT THIS SCREEN IS (in simple words):
// This file builds the main "Settings" tab of the mobile trading app.
// From top to bottom, here is what the user sees and can do on this screen:
//   1. Top Header & Search Bar: shows the "Settings" title and a magnifying
//      glass button that opens a live search bar to filter settings instantly.
//   2. Active Account Hero Card (only when logged in): shows the Demo/Real
//      badge, email/login label, account holder name, live balance, currency,
//      broker company name, login ID, server name, and security chip. Tapping
//      the card opens the Accounts management screen.
//   3. Quick Account Dashboard (only when logged in): three small summary
//      cards showing how many Quotes symbols are watched, how many Chart
//      Drawings are saved, and a switch to turn One-Click Trading on or off.
//   4. Trading & Account: a "New Account" row (shown when the broker allows
//      demo registration) that opens the demo sign-up dialog.
//   5. Market Updates: a row that opens the Economic Calendar.
//   6. Preferences & Tools: rows to toggle Light/Dark Theme, pick the app's
//      Language Preference, and open the activity Journal.
//   7. Support & Help: rows to email customer Support, Report a Bug, and read
//      the Help / FAQ page.
//   8. Logout Button & Confirmation Popup (only when logged in): asks the user
//      to confirm before signing out of the active trading account.
//
// HOW THE FILE IS ORGANISED (from top to bottom):
//   A. Imports - libraries, UI components, state stores, API queries & helpers
//   B. Constants, pre-built visual elements & TypeScript types
//   C. SettingsScreenInner - the memoised main screen component:
//      C1. User preferences, theme mode, sign-up gate & live balance state
//      C2. First-paint scheduling & deferred account/broker API queries
//      C3. Theme colours, app version info & instant theme switching
//      C4. Search state & safe account logout workflow
//      C5. Focus cleanup, background route warmup & navigation handlers
//      C6. Searchable rows list, search filter & search-tap handler
//      C7. Screen UI (JSX) - header, search results, cards, rows & dialogs
//   D. SettingsScreen - outer wrapper that defers focus by one frame
//
// SPEED & PERFORMANCE NOTES:
//   - The Settings tab stays mounted in memory so switching tabs feels instant.
//   - While the user is looking at another tab ("isScreenFocused" is false),
//     API queries pause and open popups dismiss automatically.
//   - Tapping Theme updates an immediate visual clock first and briefly pauses
//     live quote notifications so the colour change paints with zero stutter.
//   - Most sub-screens open inside pre-mounted host layers instead of pushing
//     heavy navigation screens, keeping tap response times around ~50ms.
//
// NOTE FOR EDITORS:
//   Several automated test files read this file as plain text and check exact
//   code patterns (such as settingsSearchNavigationSource.test.ts,
//   settingsThemeToggleSource.test.ts, hiddenScreenWorkContract.test.ts, and
//   appActionLatencyContract.test.ts). Run those tests after editing code here.
// ============================================================================

/**
 * Core User Preferences & Account Settings Screen (aka 'Settings' tab).
 *
 * Manages local user configurations (Theme, Trading defaults, API connection states)
 * and handles secure authentication workflows (Login/Logout/Disconnect).
 */

// ---- A. IMPORTS ------------------------------------------------------------

// Ionicons provides vector icons (magnifying glass, arrows, calendar, bug, etc.).
import { Ionicons } from '@expo/vector-icons';

// useIsFocused tells us whether the Settings screen is currently visible to the user.
import { useIsFocused } from '@react-navigation/native';

// Application reads native binary metadata such as installed app version and build number.
import * as Application from 'expo-application';

// Constants reads Expo configuration values (like the app name and fallback version).
import Constants from 'expo-constants';

// router navigates between screens in Expo Router (pushing pages or replacing with login).
import { router } from 'expo-router';

// Standard React Native UI building blocks and device APIs:
import {
  // Alert opens native system popup dialogs (used for confirmations and fallback messages).
  Alert,

  // Keyboard lets us close the on-screen keyboard when closing the search bar.
  Keyboard,

  // Linking opens external links such as "mailto:" email addresses in the mail app.
  Linking,

  // Platform tells us whether the app is running on iOS, Android, or Web.
  Platform,

  // ScrollView provides a vertically scrollable container for all settings sections.
  ScrollView,

  // StyleSheet provides layout helpers such as absoluteFillObject.
  StyleSheet,

  // Switch is the native on/off toggle control (used here for One-Click Trading).
  Switch,

  // Text renders all readable labels, titles, and numbers on screen.
  Text,

  // TextInput renders the editable text box inside the Settings search bar.
  TextInput,

  // View is the basic rectangular layout container (similar to a div on the web).
  View,

  // useWindowDimensions tracks live viewport width/height/fontScale across iOS devices and orientations.
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { resolveBottomTabBarHeight } from '../../../ui/layout/bottomTabBar';

// LinearGradient paints smooth multi-colour backgrounds on cards and dark-mode highlights.
import { LinearGradient } from 'expo-linear-gradient';

// React hooks for memoising components/values, state, side effects, refs, and external stores.
import { memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

// useShallow prevents extra re-renders when selecting multiple fields from a Zustand store.
import { useShallow } from 'zustand/shallow';

// useNextFrameValue delays a changing value by one animation frame so tab switches paint first.
import { useNextFrameValue } from '../../../hooks/useNextFrameValue';

// Screen is the app's safe-area page container.
import { Screen } from '../../../ui/components/Screen';

// AppHeader draws the top title bar ("Settings") and right-side action buttons.
import { AppHeader } from '../../../ui/components/AppHeader';

// FastPressable is the app's low-latency touch button with built-in latency tracking.
import { FastPressable } from '../../../ui/components/FastPressable';

// AnimatedSlideToggle is the smooth native-driver slide switch used on the Theme rows.
import { AnimatedSlideToggle } from '../../../ui/components/AnimatedSlideToggle';

// useUserPreferences reads and updates saved user settings (account, broker, symbols, one-click).
import { useUserPreferences } from '../../../state/userPreferences';

// recordAccountJournalEvent writes important account actions (like logging out) into the Journal.
import { recordAccountJournalEvent } from '../../../state/terminalJournalState';

// Theme helpers that power instant, stutter-free switching between Light Mode and Dark Mode:
import {
  // Context that tells child components whether to repaint immediately or wait for the background pass.
  ThemeModeRenderPriorityContext,

  // Runs a callback right after the immediate theme frame has been painted on screen.
  scheduleAfterImmediateThemePaint,

  // Flips the lightweight visual theme clock immediately on the current press turn.
  setImmediateThemeMode,

  // Hook that returns the current theme mode ('light' or 'dark') according to render priority.
  useThemeMode,

  // Direct store handle used to inspect the live immediate theme state synchronously.
  useThemeModeState,
} from '../../../state/themeMode';

// useUIState manages shared UI flags such as whether the Settings search bar is active.
import { useUIState } from '../../../state/uiState';

// fmt contains number-formatting helpers (fmt.price formats numbers like "10,250.00").
import { fmt } from '../../../utils/format';

// GDark and GLight hold the complete colour token palettes for dark mode and light mode.
import { GDark, GLight } from '../../../ui/theme/glass';

// useTranslation provides the translation helper t() and the active language code.
import { useTranslation } from '../../../i18n/useTranslation';

// SUPPORTED_LANGUAGES lists all app languages; translateAccountCardName translates default account names.
import { SUPPORTED_LANGUAGES, translateAccountCardName } from '../../../i18n/translations';

// useLiveAccountState reads real-time account numbers (like live balance) arriving via WebSocket.
import { useLiveAccountState } from '../../../state/liveAccountState';

// React Query hooks that fetch the active broker's config and the public broker server directory.
import { useBrokerConfig, useBrokerServers } from '../../../query/broker';

// Demo broker ID constant and helper to resolve the server URL used for demo sign-up.
import { ORRNN_DEMO_BROKER_ID, resolveOrrnnDemoBrokerAuthRoute } from '../../../api/publicDemo';

// Picks a clean human-readable company name for the active broker card.
import { resolveAccountCompanyName } from '../accountCompanyName';

// Checks the broker's public sign-up configuration to see if demo account creation is enabled.
import { useBrokerSignUpGate } from '../BrokerDetailScreenRegistrationGate';

// Fetches detailed account information (name, balance, currency, group) from the backend API.
import { useAccountDetails } from '../../../query/accounts';

// Normalises the raw native version string into a clean display version.
import { resolveAppDisplayVersion } from '../../../config/appDisplayVersion';

// Returns the configured customer support email address.
import { getConfiguredSupportEmail } from '../../../config/legalLinks';

// Builds a pre-filled "mailto:" URL containing app version and device platform details.
import { buildHelpMailto } from '../helpViewModel';

// Records which screen ("/settings") opened the bug report form before showing it.
import { primeBugReportContext } from '../bugReportRuntime';

// Instantly reveals pre-mounted About/Support detail overlays (such as the Bug Report screen).
import { showAboutDetailDestination } from '../aboutDetailDestinationController';

// Verifies that the user is truly logged in with valid account details before showing connected UI.
import { hasAuthenticatedAccountSession } from '../accountConnectionStatus';

// Reusable settings list item component (icon on the left, title/subtitle, chevron or toggle on the right).
import { SettingRow } from './SettingRow';

// Modal popup component that asks "Are you sure you want to log out?".
import { LogoutConfirmation } from './LogoutConfirmation';

// Creates the small state controller that coordinates opening, cancelling, and confirming logout safely.
import { createLogoutConfirmationController } from './logoutConfirmationController';

// Helpers to read and subscribe to the currently active broker session namespace.
import { captureActiveBrokerSession, subscribeActiveBrokerSession } from '../../../state/activeBrokerSession';

// Pre-built light/dark stylesheets and style generator for the Settings screen.
import { makeSettingsStyles, SETTINGS_STYLES_BY_MODE } from './styles';

// Helpers and badge definitions that decide whether an account is Demo, Real, Contest, or Undefined:
import {
  // Applies light or dark theme colours to a badge definition for a card or hero header.
  resolveAccountEnvironmentBadgeTheme,

  // Determines the account's environment (demo/real/contest/unknown) from backend data.
  resolveSettingsAccountEnvironment,

  // Lookup table of raw badge labels and colours for each account environment.
  SETTINGS_ACCOUNT_ENVIRONMENT_BADGES,
} from './accountEnvironmentBadge';

// Hook that turns a boolean flag on only after a chosen delay once all preconditions are true.
import { useDeferredActiveFlag } from '../../../hooks/useDeferredActiveFlag';

// Preloads the registration screen module in the background so opening "New Account" is fast.
import { preloadRegisterScreen } from '../registerScreenPreload';

// Warms up JavaScript modules for Settings sub-pages before the user taps them.
import { warmSettingsRouteModules } from '../../../utils/settingsRouteWarmup';

// Controller that reveals pre-mounted Settings destinations (Accounts, Journal, Help, etc.) instantly:
import {
  // Shows a hosted destination screen immediately without waiting on stack navigation.
  showSidebarDestination,

  // TypeScript union of destination names supported by the sidebar host.
  type SidebarHostDestination,
} from '../../../ui/components/sidebarDestinationHostController';

// Invalidates the current broker session in memory and cleans up stored credentials asynchronously.
import { logoutBrokerSession } from '../../../services/brokerSessionCoordinator';

// Reads and opens the root authentication overlay flow (Login screen or Demo Registration dialog).
import { getAuthFlowState, openAuthFlow } from '../../trade/authFlowState';

// Controls the lightweight visual preview cover shown on the exact frame "New Account" is tapped:
import {
  // Hides the instant demo-registration preview cover if opening the dialog is cancelled.
  hideDemoAccountLaunchCover,

  // Reveals the pre-built demo-registration cover immediately while the native dialog mounts.
  showDemoAccountLaunchCover,
} from '../../auth/demoAccountLaunchCoverController';

// Handles enabling or disabling One-Click Trading with the required confirmation dialog.
import { requestOneClickPreferenceChange } from '../../trade/oneClickDisableConfirmation';

// Professional themed modal dialog shown when disabling One-Click Trading.
import {
  createOneClickDisablePromptState,
  OneClickDisableModal,
  type OneClickDisablePromptState,
} from '../../trade/OneClickDisableModal';

// Temporarily pauses live watchlist quote snapshot notifications during a theme switch.
import { pauseLiveQuoteSnapshotNotifications } from '../../quotes/useLiveQuotes';

// Temporarily pauses per-symbol WebSocket quote notifications during a theme switch.
import { pauseLiveSymbolQuoteNotifications } from '../../../query/websocket';

// WebSocket service handle used to defer reconnect work while an animation/interaction runs.
import { quotesWsService } from '../../../api/ws/quotesSocket';
import { useIosScrollPauseHandlers } from '../../../utils/iosScrollPauseState';
import { FONT_SIZE, FONT_WEIGHT } from '../../../ui/theme/typography';

// ---- B. CONSTANTS, PRE-BUILT VISUALS & TYPES -------------------------------

// How long (1800 ms = 1.8 seconds) to lock navigation after pushing a stack route to prevent double opens.
const SETTINGS_ROUTE_LOCK_MS = 1800;

// How long (180 ms) to pause incoming live price UI updates while flipping between Light and Dark theme.
const SETTINGS_THEME_LIVE_PAUSE_MS = 180;

// How long (600 ms) to postpone WebSocket reconnection attempts during a theme toggle.
const SETTINGS_THEME_RECONNECT_DEFER_MS = 600;

// Helper called right before changing themes so live market ticks do not slow down the repaint.
const pauseLiveWorkForThemeToggle = () => {
  // Pause batch quote snapshot updates for 180 ms.
  pauseLiveQuoteSnapshotNotifications(SETTINGS_THEME_LIVE_PAUSE_MS);

  // Pause individual symbol quote updates for 180 ms.
  pauseLiveSymbolQuoteNotifications(SETTINGS_THEME_LIVE_PAUSE_MS);

  // Tell the quotes WebSocket not to run reconnect logic for the next 600 ms.
  quotesWsService.deferReconnectForInteraction(SETTINGS_THEME_RECONNECT_DEFER_MS);
};

// Extra wait time (0 ms) after the first animation frame before warming up Settings route modules.
const SETTINGS_ROUTE_PREFETCH_DELAY_MS = 0;

// Extra wait time (0 ms) after the first animation frame before preloading the registration screen.
const SETTINGS_REGISTER_SCREEN_PRELOAD_DELAY_MS = 0;

// Extra wait time (0 ms) after first paint before starting account and broker API requests.
const SETTINGS_SCREEN_DATA_DELAY_MS = 0;

// Target tap-to-response latency budget (50 ms) recorded for opening Accounts or New Account.
const SETTINGS_REGISTER_ROUTE_LATENCY_BUDGET_MS = 50;

// Extra touch margin (in pixels) around scrollable buttons before a slight finger slide cancels a tap.
const SETTINGS_SCROLL_PRESS_RETENTION_OFFSET = { top: 8, bottom: 8, left: 18, right: 18 } as const;

// Subtle top-left white sheen fading to transparent for cards in Dark Mode.
const DARK_CARD_HIGHLIGHT_COLORS = ['rgba(255,255,255,0.035)', 'rgba(255,255,255,0)'] as const;

// Top-left starting corner (0, 0) for card linear gradients.
const CARD_GRADIENT_START = { x: 0, y: 0 } as const;

// Bottom-right ending corner (1, 1) for card linear gradients.
const CARD_GRADIENT_END = { x: 1, y: 1 } as const;

// Rich indigo gradient colours used behind the active account hero card in Light Mode.
const ACCOUNT_CARD_GRADIENT_LIGHT = ['#4F46E5', '#3730A3'] as const;

// Solid dark surface colours used behind the active account hero card in Dark Mode.
const ACCOUNT_CARD_GRADIENT_DARK = ['#1E1E1E', '#1E1E1E'] as const;

// Full-card overlay style when the dark-mode sheen should be visible (opacity = 1).
const DARK_CARD_HIGHLIGHT_STYLE_VISIBLE = [StyleSheet.absoluteFillObject, { opacity: 1 }];

// Pre-created visible LinearGradient element reused across cards in Dark Mode to avoid extra allocations.
// Skipped on iOS so 9 CAGradientLayer shimmer overlays never compete with 120Hz Settings scrolling.
const DARK_CARD_HIGHLIGHT_VISIBLE = Platform.OS === 'ios' ? null : (
  <LinearGradient

    // Ignore touch events so this decorative layer never blocks taps on the card underneath.
    pointerEvents="none"

    // Use the subtle white-to-transparent dark-mode highlight colours.
    colors={DARK_CARD_HIGHLIGHT_COLORS}

    // Start the sheen at the top-left corner.
    start={CARD_GRADIENT_START}

    // End the sheen at the bottom-right corner.
    end={CARD_GRADIENT_END}

    // Stretch across the entire card at full opacity.
    style={DARK_CARD_HIGHLIGHT_STYLE_VISIBLE}
  />
);

// Fixed list of all Settings destination routes that can be pre-warmed and navigated to from this screen.
const SETTINGS_READY_ROUTE_PATHS = [
  // Trading accounts management page.
  '/settings/accounts',

  // Handoff entry route for opening a new demo account.
  '/register-entry',

  // Direct registration form route.
  '/register',

  // Economic Calendar market events page.
  '/settings/economic-calendar',

  // Interface & Language Preference page.
  '/settings/interface',

  // Activity & server Journal log page.
  '/settings/journal',

  // Help & Frequently Asked Questions (FAQ) page.
  '/settings/help',
] as const;

// Runs a non-urgent function AFTER the current visual frame finishes painting on screen.
const scheduleSettingsRouteAfterVisualFrame = (action: () => void) => {
  // Wrap the action in a 0ms timer so it runs after layout and paint work complete.
  const runAfterFrame = () => setTimeout(action, 0);

  // If the runtime supports requestAnimationFrame, wait for the next animation frame first.
  if (typeof globalThis.requestAnimationFrame === 'function') {
    // Schedule runAfterFrame right on the next frame boundary.
    globalThis.requestAnimationFrame(runAfterFrame);

    // Exit early so we do not also schedule the fallback timer below.
    return;
  }

  // Fallback for environments (like Node tests) without requestAnimationFrame.
  setTimeout(action, 0);
};

// Union type representing any one of the route strings in SETTINGS_READY_ROUTE_PATHS.
type SettingsReadyRoute = (typeof SETTINGS_READY_ROUTE_PATHS)[number];

// Maps Settings route paths to pre-mounted SidebarDestinationHost keys so they open instantaneously.
const SETTINGS_HOSTED_ROUTE_DESTINATIONS: Partial<Record<SettingsReadyRoute, SidebarHostDestination>> = {
  // Opens the pre-mounted Accounts destination.
  '/settings/accounts': 'accounts',

  // Opens the pre-mounted Economic Calendar destination.
  '/settings/economic-calendar': 'economic-calendar',

  // Opens the pre-mounted Journal destination.
  '/settings/journal': 'journal',

  // Opens the pre-mounted Help destination.
  '/settings/help': 'help',

  // Opens the pre-mounted Interface / Language destination.
  '/settings/interface': 'interface',
};

// Helper type describing an Expo Router object that may optionally provide a prefetch() method.
type PrefetchRouter = {
  // Optional function to preload a route by its URL path.
  prefetch?: (href: string) => void;
};

// Shape of each searchable entry shown when the user types into the Settings search bar.
type SearchableSettingsItem = {
  // Main row label (for example "Accounts" or "Theme").
  title: string;

  // Secondary subtitle text shown under the title (for example "Activity log" or the support email).
  sub: string;

  // Ionicons icon name shown on the left side of the row.
  icon: string;

  // Optional route path to navigate to when this search result is tapped.
  routePath?: SettingsReadyRoute;

  // Optional special action when tapping does something other than opening a route.
  action?: 'support-email' | 'report-bug';
};

// ---- C. MAIN SETTINGS SCREEN COMPONENT (MEMOISED) --------------------------

/**
 * Main screen for the Settings tab, providing access to user profile, account management, app preferences, and support links.
 */
// Memoised inner component so Settings only re-renders when "isScreenFocused" or subscribed stores change.
const SettingsScreenInner = memo(function SettingsScreenInner({ isScreenFocused }: { isScreenFocused: boolean }) {
  // ---- C1. User Preferences, Theme Mode, Sign-up Gate & Live Balance -------

  // Read multiple user preference fields at once using useShallow so unrelated store updates don't re-render Settings.
  const { quoteSymbolCount, chartDrawingCount, oneClickAccepted, setOneClickAccepted, accountType, accountEnvironmentSource, setThemeMode, accountDetails } = useUserPreferences(
    useShallow((state) => ({
      // How many trading symbols are currently in the user's Quotes watchlist (0 if none).
      quoteSymbolCount: state.quoteSymbols?.length ?? 0,

      // How many technical analysis drawings are saved across charts (0 if none).
      chartDrawingCount: state.chartDrawings?.length ?? 0,

      // Whether the user has accepted and enabled One-Click Trading.
      oneClickAccepted: state.oneClickAccepted,

      // Store setter to turn One-Click Trading on or off.
      setOneClickAccepted: state.setOneClickAccepted,

      // Stored account environment kind ('demo', 'real', 'contest', or 'unknown').
      accountType: state.accountType,

      // Where that accountType answer came from (so we know whether it came from verified backend data).
      accountEnvironmentSource: state.accountEnvironmentSource,

      // Store setter that saves the chosen theme ('light' or 'dark') to persistent storage.
      setThemeMode: state.setThemeMode,

      // Basic details of the signed-in account (id, name/email, server).
      accountDetails: state.accountDetails,
    })),
  );

  // Dynamic bottom tab bar clearance on iOS so the floating Liquid Glass pill never obscures the bottom Logout card.
  const insets = useSafeAreaInsets();
  const { width: windowWidth, height: windowHeight, fontScale } = useWindowDimensions();
  const iosTabBarBottomClearance = Platform.OS === 'ios'
    ? resolveBottomTabBarHeight({
        safeAreaBottom: insets.bottom,
        isLandscape: windowWidth > windowHeight,
        viewportHeight: windowHeight,
        fontScale,
        platform: 'ios',
      }) + 20
    : 0;

  // Navigation focus (not deferred isScreenFocused) so the first Settings paint
  // after a sidebar theme tap already reads the live immediate theme store.
  const appliedThemeMode = useThemeMode();

  // Optimistic local mode: Theme switch/label flip on the press turn before
  // the rest of the app finishes adopting the new palette.
  const [pendingThemeMode, setPendingThemeMode] = useState<'light' | 'dark' | null>(null);

  // Effective theme mode for this screen: prefer the optimistic tap state if present, otherwise the global mode.
  const themeMode = pendingThemeMode ?? appliedThemeMode;

  // ID of the currently selected broker (used to fetch broker name/config).
  const brokerId = useUserPreferences((s) => s.brokerId);

  // Boolean flag from preferences indicating whether a user session is marked as signed in.
  const isLoggedIn = useUserPreferences((s) => s.isLoggedIn);

  // True only when both isLoggedIn is true AND valid accountDetails exist (gates all connected-account UI).
  const isAccountConnected = hasAuthenticatedAccountSession(isLoggedIn, accountDetails);

  // Contract v3: "New Account" opens Orrnn demo registration, so it follows
  // that broker's public /broker/config demo_registration_enabled flag.
  // Fetch the directory of broker servers while the Settings screen is focused.
  const { data: signUpBrokerServers } = useBrokerServers(isScreenFocused);

  // Compute and memoise the exact server URL used by the Orrnn demo broker for registration checks.
  const demoSignUpServerUrl = useMemo(
    () => resolveOrrnnDemoBrokerAuthRoute(ORRNN_DEMO_BROKER_ID, signUpBrokerServers ?? []).serverUrl,
    [signUpBrokerServers],
  );

  // Check the broker's sign-up gate: true if demo account registration is allowed right now.
  const showNewAccountEntry = useBrokerSignUpGate(demoSignUpServerUrl).demo;

  // Callback that preloads the registration screen code in the background and ignores any load errors.
  const warmRegisterScreen = useCallback(() => {
    void preloadRegisterScreen().catch(() => undefined);
  }, []);

  // Schedules registration screen preloading right after the touch visual frame paints.
  const scheduleRegisterScreenWarmupAfterTouch = useCallback(() => {
    scheduleSettingsRouteAfterVisualFrame(warmRegisterScreen);
  }, [warmRegisterScreen]);

  // Gate live account metrics on focus so hidden SettingsScreen never commits shadow-tree updates
  // while the user is scrolling Quotes/Trade/History; reads live store immediately upon focus.
  const retainedLiveAccountRef = useRef<{ login: number; balance: number; hasBalance: boolean } | null>(null);
  if (retainedLiveAccountRef.current === null) {
    const initialLiveAccount = useLiveAccountState.getState();
    retainedLiveAccountRef.current = {
      login: initialLiveAccount.login,
      balance: initialLiveAccount.balance,
      hasBalance: initialLiveAccount.metricFlags.balance,
    };
  }
  const liveAccountSnapshot = useLiveAccountState(
    useShallow((s) => (
      isScreenFocused
        ? { login: s.login, balance: s.balance, hasBalance: s.metricFlags.balance }
        : retainedLiveAccountRef.current as { login: number; balance: number; hasBalance: boolean }
    )),
  );
  if (isScreenFocused) {
    retainedLiveAccountRef.current = liveAccountSnapshot;
  }

  // Login ID of the account currently pushing real-time numbers over the WebSocket.
  const liveLogin = liveAccountSnapshot.login;

  // Real-time balance value from the live WebSocket stream.
  const liveBalance = liveAccountSnapshot.balance;

  // True once the WebSocket stream has delivered at least one valid balance update.
  const liveHasBalance = liveAccountSnapshot.hasBalance;

  // Pause background live-quote commits while dragging/flinging Settings on iOS.
  const iosScrollPauseHandlers = useIosScrollPauseHandlers();

  // Tracks whether Settings has finished painting its first visual frame on screen.
  const [firstPaintReady, setFirstPaintReady] = useState(false);

  // Synchronise local optimistic theme state back to null when the global applied theme updates.
  useEffect(() => {
    // If an optimistic mode is active and does not match the applied mode, clear the local override.
    if (pendingThemeMode !== null && pendingThemeMode !== appliedThemeMode) {
      setPendingThemeMode(null);
    }
  }, [appliedThemeMode, pendingThemeMode]);

  // Mark "firstPaintReady" as true right after the initial mount frame is drawn.
  useEffect(() => {
    // Guard flag so we never call setFirstPaintReady on an unmounted component.
    let cancelled = false;

    // Holds the requestAnimationFrame handle so we can cancel it on unmount.
    let frameId: number | null = null;

    // Marks the screen ready for background API queries if still mounted.
    const markReady = () => {
      if (!cancelled) {
        setFirstPaintReady(true);
      }
    };

    // Prefer scheduling on the browser/native animation frame when available.
    if (typeof globalThis.requestAnimationFrame === 'function') {
      frameId = globalThis.requestAnimationFrame(markReady);
    } else {
      // Fallback: wait ~1 frame (16 ms) using a standard timer.
      const timerId = setTimeout(markReady, 16);

      // Cleanup function if the component unmounts before the 16 ms timer fires.
      return () => {
        cancelled = true;
        clearTimeout(timerId);
      };
    }

    // Cleanup function if the component unmounts before the animation frame fires.
    return () => {
      cancelled = true;
      if (frameId !== null) {
        globalThis.cancelAnimationFrame?.(frameId);
      }
    };
  }, []);

  // ---- C2. Account Data Queries & Display Formatting -----------------------

  // Let the Settings route paint before starting account-card queries.
  // Only activate network queries when connected, focused on Settings, and first paint has completed.
  const settingsDataActive = useDeferredActiveFlag(
    isAccountConnected && isScreenFocused && firstPaintReady,
    SETTINGS_SCREEN_DATA_DELAY_MS,
  );

  // Fetch broker configuration (such as broker company name) when settingsDataActive is true.
  const { data: brokerConfig } = useBrokerConfig(brokerId, settingsDataActive);

  // Convert the stored account ID string into a numeric login ID (or undefined if empty).
  const currentLogin = accountDetails?.id ? Number(accountDetails.id) : undefined;

  // Alias for the active numeric login ID used in account queries.
  const activeLogin = currentLogin;

  // Fetch full account details (name, balance, currency, group) when active and a login number exists.
  const { data: activeAccountDetails } = useAccountDetails(activeLogin, settingsDataActive && !!activeLogin);

  // Convenient short name for the fetched account details object.
  const activeAccount = activeAccountDetails;

  // Determine whether this account is Demo, Real, Contest, or Undefined from backend/stored evidence.
  const accountEnvironment = resolveSettingsAccountEnvironment(activeAccount, {
    // Pass the stored account type preference as fallback context.
    accountType,

    // Pass where that stored account type came from so unverified guesses are ignored.
    source: accountEnvironmentSource,
  });

  // Pick the exact label, text colour, background colour, and border for the top-right corner ribbon.
  const accountEnvironmentBadge = resolveAccountEnvironmentBadgeTheme(
    // Look up the base badge definition for Demo / Real / Contest / Undefined.
    SETTINGS_ACCOUNT_ENVIRONMENT_BADGES[accountEnvironment],

    // Adapt badge colours to Light Mode or Dark Mode.
    themeMode,

    // Use the 'hero' styling variant designed for the coloured account header card.
    'hero',
  );

  // Seed the prominent account name from the login-available name so it shows
  // immediately instead of flashing the generic "Account" until the query lands.
  const rawAccountName = activeAccount?.name ?? accountDetails?.name ?? 'Account';

  // Top-line identifier/email text on the card ('---' if no name is stored).
  const displayEmail = accountDetails?.name ?? '---';

  // Balance returned by the REST API (used until live WebSocket balance updates arrive).
  const fallbackBalance = activeAccount?.balance;

  // Check that the live WebSocket stream is active (login !== 0) and belongs to this same account.
  const liveMatchesActiveAccount = liveLogin !== 0 && (!activeAccount || liveLogin === activeAccount.login);

  // Prefer the real-time WebSocket balance when valid and matching; otherwise use the REST balance.
  const balanceToDisplay = liveHasBalance && liveMatchesActiveAccount ? liveBalance : fallbackBalance;

  // Format the balance as a 2-decimal price string (e.g. "10,000.00"), or "---" while unknown.
  const displayBalance = balanceToDisplay !== undefined ? fmt.price(balanceToDisplay) : '---';

  // Currency code shown next to the balance (defaults to "USD" until loaded).
  const displayCurrency = activeAccount?.currency ?? 'USD';

  // Clean broker company name shown in the lower section of the account card.
  const displayBrokerName = resolveAccountCompanyName(brokerConfig?.broker_name, brokerId);

  // Store setter that notifies global UI components when the Settings search bar opens or closes.
  const setSearchActive = useUIState((s) => s.setSearchActive);

  // ---- C3. Theme Colours, App Version Info & Theme Switching ---------------

  // Drive Settings chrome from optimistic themeMode so the screen flips in the
  // same press turn as the switch.
  const T = useMemo(
    () => (themeMode === 'light' ? GLight : GDark),
    [themeMode],
  );

  // Get the translation lookup function t() and the active language code (such as 'en').
  const { t, language } = useTranslation();

  // State holding the active One-Click disable confirmation modal payload (null when closed).
  const [oneClickDisablePrompt, setOneClickDisablePrompt] = useState<OneClickDisablePromptState | null>(null);

  // Handler called when the user flips the One-Click Trading switch on the dashboard tile.
  const handleOneClickPreferenceChange = useCallback((nextEnabled: boolean) => {
    // Run the guarded preference change helper (shows a confirmation popup when required).
    requestOneClickPreferenceChange({
      // Whether the user is turning One-Click Trading on (true) or off (false).
      nextEnabled,

      // Translation function for alert titles, messages, and button labels.
      translate: t,

      // Store setter called once the user confirms the change.
      commit: setOneClickAccepted,

      // Present the institutional themed confirmation modal instead of a raw OS alert.
      showAlert: (title, message, buttons) => {
        setOneClickDisablePrompt(createOneClickDisablePromptState(title, message, buttons));
      },
    });
  }, [setOneClickAccepted, t]);

  // Translate built-in default account titles while keeping custom user names unchanged.
  const displayAccountName = translateAccountCardName(rawAccountName, t);

  // Find the native display name of the current language (e.g. "English"), defaulting to 'English'.
  const currentLanguageNative = SUPPORTED_LANGUAGES.find((l) => l.code === language)?.nativeName ?? 'English';

  // Read the customer support email address from app configuration.
  const supportEmail = getConfiguredSupportEmail();

  // Read the application display name from Expo config, falling back to 'RTX5'.
  const appName = Constants.expoConfig?.name ?? 'RTX5';

  // Read the native installed app version, falling back to Expo config version or 'Local'.
  const nativeAppVersion = Application.nativeApplicationVersion ?? Constants.expoConfig?.version ?? 'Local';

  // Read the native build number string (or empty string if unavailable).
  const appBuildVersion = Application.nativeBuildVersion ?? Constants.nativeBuildVersion ?? '';

  // Format the clean version string included when composing a support email.
  const appVersion = resolveAppDisplayVersion(nativeAppVersion);

  // Select pre-computed stylesheets for standard themes, or generate custom styles only if needed.
  const styles = useMemo(
    () =>
      (themeMode === 'dark' && T === GDark) || (themeMode === 'light' && T === GLight)
        ? SETTINGS_STYLES_BY_MODE[themeMode]
        : makeSettingsStyles(T, themeMode),
    [T, themeMode],
  );

  // Monotonic counter tracking theme-switch taps so stale post-paint callbacks are skipped.
  const themeCommitGenerationRef = useRef(0);

  // Primary blue accent colour for row icons in Dark Mode vs Light Mode.
  const settingsAccent = themeMode === 'dark' ? '#347DFF' : '#1D4ED8';

  // Brighter blue accent colour used when an interactive state (like One-Click) is active.
  const settingsAccentActive = themeMode === 'dark' ? '#347DFF' : '#3B82F6';

  // Subtle tinted background behind standalone row icons (such as "New Account").
  const settingsAccentBg = themeMode === 'dark' ? '#1E1E1E' : 'rgba(29, 78, 216, 0.1)';

  // Track colour behind switches when they are in the ON position.
  const settingsSwitchTrack = themeMode === 'dark' ? 'rgba(52, 125, 255, 0.46)' : 'rgba(59, 130, 246, 0.5)';

  // Track colour behind switches when they are in the OFF position (visible against dark cards).
  const settingsSwitchOffTrack = themeMode === 'dark' ? 'rgba(255, 255, 255, 0.18)' : T.borderMedium;

  // Circular knob colour of switches when they are in the OFF position.
  const settingsSwitchThumbInactive = themeMode === 'dark' ? '#FFFFFF' : '#f4f3f4';

  // Red danger colour used for the Logout icon and label.
  const settingsDanger = themeMode === 'dark' ? '#FF5A5F' : '#EF4444';

  // Returns the subtle glass sheen in Dark Mode, or null in Light Mode so no invisible gradients mount.
  const renderDarkCardHighlight = () =>
    themeMode === 'dark' ? DARK_CARD_HIGHLIGHT_VISIBLE : null;

  // Applies a specific theme ('light' or 'dark') immediately on screen and defers storage persistence.
  const applyThemeMode = useCallback((nextMode: 'light' | 'dark') => {
    // Read the live immediate theme mode directly from the synchronous store.
    const currentImmediateMode = useThemeModeState.getState().themeMode;

    // Do nothing if local, applied, and immediate stores are already set to nextMode.
    if (themeMode === nextMode && appliedThemeMode === nextMode && currentImmediateMode === nextMode) {
      return;
    }

    // Bump the generation counter so any older queued commit knows it was superseded.
    const commitGeneration = ++themeCommitGenerationRef.current;

    // Briefly pause live WebSocket quote updates so the theme repaint gets full frame budget.
    pauseLiveWorkForThemeToggle();

    // Flip the immediate theme clock right now so visible chrome repaints on this press turn.
    setImmediateThemeMode(nextMode);

    // If the store snapshot hasn't updated yet, hold nextMode in local optimistic state.
    if (useThemeModeState.getState().themeMode !== nextMode) {
      setPendingThemeMode(nextMode);
    }

    // After the immediate visual frame paints, save the new theme into persistent preferences.
    scheduleAfterImmediateThemePaint(() => {
      // Skip saving if the user tapped the toggle again before this callback ran.
      if (themeCommitGenerationRef.current !== commitGeneration) {
        return;
      }

      // Persist the chosen theme mode in userPreferences.
      setThemeMode(nextMode);
    });
  }, [appliedThemeMode, setThemeMode, themeMode]);

  // Flips between 'light' and 'dark' whenever the user taps a Theme row.
  const toggleThemeMode = useCallback(() => {
    applyThemeMode(themeMode === 'light' ? 'dark' : 'light');
  }, [applyThemeMode, themeMode]);

  // Explicitly mark activeAccount as intentionally referenced.
  void activeAccount;

  // ---- C4. Search State & Safe Logout Workflow -----------------------------

  // True while the top search bar and search results overlay are open.
  const [isSearching, setIsSearching] = useState(false);

  // Current text typed by the user inside the Settings search box.
  const [searchQuery, setSearchQuery] = useState('');

  // Ref flag preventing double-taps from pushing two copies of a route onto the stack.
  const routeLockRef = useRef(false);

  // Timer handle used to automatically clear routeLockRef after SETTINGS_ROUTE_LOCK_MS.
  const routeUnlockTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Create the session-safe Logout confirmation controller once for this screen instance.
  const [logoutConfirmation] = useState(createLogoutConfirmationController);

  // Subscribe to the controller so React re-renders whenever the Logout dialog opens or closes.
  const logoutConfirmationSession = useSyncExternalStore(
    logoutConfirmation.subscribe,
    logoutConfirmation.getSnapshot,
    logoutConfirmation.getSnapshot,
  );

  // Handler passed to the Cancel button of the Logout confirmation dialog.
  const cancelLogout = logoutConfirmation.dismiss;

  // Automatically close the Logout and One-Click popups if the user switches away from Settings or disconnects.
  useEffect(() => {
    if (!isScreenFocused || !isAccountConnected) {
      logoutConfirmation.dismiss();
      setOneClickDisablePrompt(null);
    }
  }, [isScreenFocused, isAccountConnected, logoutConfirmation]);

  // Keep the Logout popup tied to the active broker session; dismiss it if the session changes underneath.
  useEffect(() => subscribeActiveBrokerSession(event => {
    logoutConfirmation.reconcileSession(event.activeSession?.cacheNamespace);
  }), [logoutConfirmation]);

  /**
   * Callback triggered when the user requests to sign out of their current active account.
   */
  // Opens the Logout confirmation modal when the user taps the red "Logout" row.
  const handleLogout = () => {
    // Ignore taps if Settings is no longer focused or no account is signed in.
    if (!isScreenFocused || !isAccountConnected) return;

    // Open the confirmation dialog bound to the current broker session's cache namespace.
    logoutConfirmation.open(captureActiveBrokerSession()?.session.cacheNamespace);
  };

  // Executes the actual sign-out when the user confirms inside the Logout modal.
  const confirmLogout = () => {
    // Consume the pending confirmation token for this session; stop if already handled or mismatched.
    if (!logoutConfirmation.consume(captureActiveBrokerSession()?.session.cacheNamespace)) return;

    // Capture the account login ID now before session state is cleared, for the Journal log entry.
    const accountLoginForJournal = accountDetails?.id;

    // Invalidate synchronously. Login must not block on background secure-storage cleanup.
    const cleanup = logoutBrokerSession();

    // The root Login UI is already mounted; reveal it in this tap rather than
    // delaying until the entry route's focus effect opens authentication.
    openAuthFlow(undefined, 'login', '/login');

    // Replace the navigation route with '/login' so Back does not return to the signed-out screen.
    router.replace('/login');

    // Once background credential cleanup completes, record the logout in the Journal.
    void cleanup
      .then(() => {
        // Write a success entry into the account activity Journal.
        recordAccountJournalEvent('logged out from current account', {
          level: 'success',
          accountLogin: accountLoginForJournal,
        });
      })
      .catch((error) => {
        // Log an error if encrypted storage cleanup failed in the background.
        console.error('[Settings] Secure logout cleanup failed', error);
      });
  };

  // Ref pointing to the search TextInput so we can focus it programmatically when search opens.
  const searchInputRef = useRef<TextInput>(null);

  // ---- C5. Focus Cleanup, Route Warmup & Navigation Handlers ---------------

  // Clean up search state and any pending route-lock timer if SettingsScreenInner ever unmounts.
  useEffect(() => {
    return () => {
      // Ensure global UI knows the Settings search bar is no longer active.
      setSearchActive(false);

      // Clear any active route unlock timeout so no timer fires after unmount.
      if (routeUnlockTimerRef.current) {
        clearTimeout(routeUnlockTimerRef.current);
        routeUnlockTimerRef.current = null;
      }
    };
  }, [setSearchActive]);

  // Whenever the user returns focus to Settings, clear the navigation lock immediately.
  useEffect(() => {
    // Do nothing when Settings loses focus.
    if (!isScreenFocused) {
      return;
    }

    // Unlock Settings rows so the user can tap another row right away.
    routeLockRef.current = false;

    // Cancel any leftover unlock timer from a previous navigation.
    if (routeUnlockTimerRef.current) {
      clearTimeout(routeUnlockTimerRef.current);
      routeUnlockTimerRef.current = null;
    }
  }, [isScreenFocused]);

  // Pre-warm Settings sub-route modules on the next frame when Settings becomes focused.
  useEffect(() => {
    // Skip warmup while Settings is hidden behind another tab.
    if (!isScreenFocused) {
      return undefined;
    }

    // Check whether the router instance exposes a prefetch function.
    const prefetch = (router as PrefetchRouter).prefetch;
    if (typeof prefetch !== 'function') {
      return undefined;
    }

    // Cancellation flag and handles so we can abort cleanly if the user leaves Settings quickly.
    let cancelled = false;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    let frameId: number | null = null;

    // Schedules module warmup after SETTINGS_ROUTE_PREFETCH_DELAY_MS.
    const warmRoutes = () => {
      timerId = setTimeout(() => {
        timerId = null;
        if (cancelled) {
          return;
        }

        // Load Settings sub-page modules into memory ahead of user taps.
        warmSettingsRouteModules();
      }, SETTINGS_ROUTE_PREFETCH_DELAY_MS);
    };

    // Wait one animation frame before queuing warmRoutes (or 16 ms if RAF is unavailable).
    if (typeof globalThis.requestAnimationFrame === 'function') {
      frameId = globalThis.requestAnimationFrame(() => {
        frameId = null;
        warmRoutes();
      });
    } else {
      timerId = setTimeout(warmRoutes, 16);
    }

    // Cancel any pending frame or timer if Settings blurs or unmounts.
    return () => {
      cancelled = true;
      if (timerId) {
        clearTimeout(timerId);
      }

      if (frameId !== null) {
        globalThis.cancelAnimationFrame?.(frameId);
      }
    };
  }, [isScreenFocused]);

  // Also trigger Settings route module warmup directly whenever Settings gains focus.
  useEffect(() => {
    if (!isScreenFocused) {
      return;
    }

    warmSettingsRouteModules();
  }, [isScreenFocused]);

  // Preload the demo registration screen bundle right after Settings paints on focus.
  useEffect(() => {
    // Do nothing while Settings is unfocused.
    if (!isScreenFocused) {
      return undefined;
    }

    // Cancellation state and handles for clean teardown.
    let cancelled = false;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    let frameId: number | null = null;

    // Runs warmRegisterScreen after SETTINGS_REGISTER_SCREEN_PRELOAD_DELAY_MS if still focused.
    const scheduleRegisterScreenWarmup = () => {
      timerId = setTimeout(() => {
        timerId = null;
        if (!cancelled) {
          warmRegisterScreen();
        }
      }, SETTINGS_REGISTER_SCREEN_PRELOAD_DELAY_MS);
    };

    // Defer until after the current animation frame (or 16 ms fallback).
    if (typeof globalThis.requestAnimationFrame === 'function') {
      frameId = globalThis.requestAnimationFrame(() => {
        frameId = null;
        scheduleRegisterScreenWarmup();
      });
    } else {
      timerId = setTimeout(scheduleRegisterScreenWarmup, 16);
    }

    // Clean up pending timer or animation frame if focus changes early.
    return () => {
      cancelled = true;
      if (timerId) {
        clearTimeout(timerId);
      }

      if (frameId !== null) {
        globalThis.cancelAnimationFrame?.(frameId);
      }
    };
  }, [isScreenFocused, warmRegisterScreen]);

  // Releases routeLockRef automatically after SETTINGS_ROUTE_LOCK_MS (1.8 seconds) as a safety net.
  const unlockSettingsRoute = useCallback(() => {
    // Reset any earlier timer before starting a fresh countdown.
    if (routeUnlockTimerRef.current) {
      clearTimeout(routeUnlockTimerRef.current);
    }

    // Clear the route lock once the lock window expires.
    routeUnlockTimerRef.current = setTimeout(() => {
      routeLockRef.current = false;
      routeUnlockTimerRef.current = null;
    }, SETTINGS_ROUTE_LOCK_MS);
  }, []);

  // Called on finger press-in so target screen code starts warming up before the finger lifts.
  const prepareReadySettingsRoute = useCallback((routePath: SettingsReadyRoute) => {
    // For registration routes, preload the registration form bundle after the touch frame paints.
    if (routePath === '/register-entry' || routePath === '/register') {
      scheduleRegisterScreenWarmupAfterTouch();
      return;
    }

    // For all other Settings routes, warm up the Settings destination modules.
    warmSettingsRouteModules();
  }, [scheduleRegisterScreenWarmupAfterTouch]);

  // Navigates to a Settings destination using the fastest available presentation layer.
  const openReadySettingsRoute = useCallback((routePath: SettingsReadyRoute) => {
    // Ignore duplicate taps if a route transition is already in progress.
    if (routeLockRef.current) {
      return;
    }

    // Engage the tap lock while we start opening the destination.
    routeLockRef.current = true;

    // Check if this route is pre-mounted inside SidebarDestinationHost (Accounts, Help, Journal, etc.).
    const hostedDestination = SETTINGS_HOSTED_ROUTE_DESTINATIONS[routePath];
    if (hostedDestination && showSidebarDestination(hostedDestination, 'settings')) {
      // A hosted page does not blur Settings, so release this local guard now.
      routeLockRef.current = false;
      return;
    }

    // Check whether the user tapped "New Account" (demo registration).
    const isRegisterRoute = routePath === '/register-entry' || routePath === '/register';

    // Ensure the target route's code is warmed up.
    prepareReadySettingsRoute(routePath);
    if (isRegisterRoute) {
      // The sign-up form lives in a native dialog that takes roughly a quarter
      // of a second to build, and nothing for this tap reached the screen
      // until it was done (measured: ~220ms of no response). Reveal the
      // pre-built copy of the form first, so the row responds like the
      // retained destinations (~50ms); the dialog then appears on top of the
      // identical frame and releases the copy.
      showDemoAccountLaunchCover();
      openAuthFlow(undefined, 'demo');
      if (getAuthFlowState().screen !== 'demo') {
        // The flow did not open (no verified broker yet): never strand the copy.
        hideDemoAccountLaunchCover();
      }

      // Keep the registration screen bundle warm in memory.
      warmRegisterScreen();

      // The sign-up dialog covers Settings without blurring it, so nothing
      // else releases this guard. Holding it for the route-lock window left
      // every row ignoring taps for 1.8s after the dialog was opened, even if
      // it had already been closed. The auth flow itself ignores a repeated
      // open while its dialog is showing.
      routeLockRef.current = false;

      return;
    }

    // Push (never replace): keep the (tabs) navigator — and the pre-warmed chart
    // WebView — mounted underneath, so BACK is an instant pop instead of a full
    // tab re-mount (which froze the screen ~1.8s).
    router.push(routePath as any);

    // Warm registration code if needed.
    if (isRegisterRoute) {
      warmRegisterScreen();
    }

    // Start the fallback timer to release routeLockRef after the transition settles.
    unlockSettingsRoute();
  }, [prepareReadySettingsRoute, unlockSettingsRoute, warmRegisterScreen]);

  // Opens the top Settings search bar and focuses the keyboard into the search input.
  const enableSearch = useCallback(() => {
    // Show the search bar and search results card.
    setIsSearching(true);

    // Notify global UI state that search mode is active.
    setSearchActive(true);

    // Focus the TextInput on the next tick once React has mounted it.
    setTimeout(() => searchInputRef.current?.focus(), 0);
  }, [setSearchActive]);

  // Closes the Settings search bar, clears typed text, and dismisses the keyboard.
  const disableSearch = useCallback(() => {
    // Hide the search bar and return to the normal Settings sections.
    setIsSearching(false);

    // Notify global UI state that search mode has ended.
    setSearchActive(false);

    // Reset the search text box back to empty.
    setSearchQuery('');

    // Close the on-screen keyboard if it is open.
    Keyboard.dismiss();
  }, [setSearchActive]);

  // Opens the Accounts screen.
  const handleOpenAccounts = useCallback(() => {
    openReadySettingsRoute('/settings/accounts');
  }, [openReadySettingsRoute]);

  // Warms up the Accounts screen on touch-down.
  const handlePrepareAccounts = useCallback(() => {
    prepareReadySettingsRoute('/settings/accounts');
  }, [prepareReadySettingsRoute]);

  // Opens the New Account demo registration flow.
  const handleOpenRegisterEntry = useCallback(() => {
    openReadySettingsRoute('/register-entry');
  }, [openReadySettingsRoute]);

  // Warms up the New Account registration flow on touch-down.
  const handlePrepareRegisterEntry = useCallback(() => {
    prepareReadySettingsRoute('/register-entry');
  }, [prepareReadySettingsRoute]);

  // Opens the Economic Calendar screen.
  const handleOpenEconomicCalendar = useCallback(() => {
    openReadySettingsRoute('/settings/economic-calendar');
  }, [openReadySettingsRoute]);

  // Warms up the Economic Calendar screen on touch-down.
  const handlePrepareEconomicCalendar = useCallback(() => {
    prepareReadySettingsRoute('/settings/economic-calendar');
  }, [prepareReadySettingsRoute]);

  // Opens the Interface / Language Preference screen.
  const handleOpenInterface = useCallback(() => {
    openReadySettingsRoute('/settings/interface');
  }, [openReadySettingsRoute]);

  // Warms up the Interface / Language Preference screen on touch-down.
  const handlePrepareInterface = useCallback(() => {
    prepareReadySettingsRoute('/settings/interface');
  }, [prepareReadySettingsRoute]);

  // Opens the Journal activity log screen.
  const handleOpenJournal = useCallback(() => {
    openReadySettingsRoute('/settings/journal');
  }, [openReadySettingsRoute]);

  // Warms up the Journal screen on touch-down.
  const handlePrepareJournal = useCallback(() => {
    prepareReadySettingsRoute('/settings/journal');
  }, [prepareReadySettingsRoute]);

  // Opens the "Report a Bug" form immediately using the pre-mounted root destination layer.
  const handleReportBug = useCallback(() => {
    primeBugReportContext('/settings');

    // Same retained root layer the About page uses: the form is revealed in
    // this press turn. Pushing the stack route instead waited on a navigation
    // commit and made this the slowest row on the page.
    showAboutDetailDestination('contact-developer');
  }, []);

  // Opens the Help / FAQ screen.
  const handleOpenHelp = useCallback(() => {
    openReadySettingsRoute('/settings/help');
  }, [openReadySettingsRoute]);

  // Warms up the Help / FAQ screen on touch-down.
  const handlePrepareHelp = useCallback(() => {
    prepareReadySettingsRoute('/settings/help');
  }, [prepareReadySettingsRoute]);

  /**
   * Callback triggered to open the native email client pre-filled with the customer support address.
   */
  // Builds a support "mailto:" link with app diagnostics and opens the phone's email app.
  const handleEmailSupport = useCallback(async () => {
    // Construct the mailto URL with subject/body pre-filled with app name, version, build, and OS.
    const mailtoUrl = buildHelpMailto({
      appName,
      appVersion,
      appBuildVersion,
      platform: Platform.OS,
      supportEmail,
    });

    try {
      // Ask the operating system to open the user's default mail app.
      await Linking.openURL(mailtoUrl);
    } catch {
      // If no mail app is configured on the device, show the support address in an alert instead.
      Alert.alert('Email support', `Please email ${supportEmail} from your mail app.`);
    }
  }, [appBuildVersion, appName, appVersion, supportEmail]);

  // ---- C6. Searchable Items List, Filter Logic & Search Tap Handler --------

  // Build the list of searchable Settings rows only while search mode is open.
  const SEARCHABLE_ITEMS = useMemo<SearchableSettingsItem[]>(() => {
    // Skip building the array completely when the search bar is closed.
    if (!isSearching) return [];

    // Define every searchable Settings entry and hide "New Account" if demo sign-up is disabled.
    return ([
      // Row to manage connected and saved trading accounts.
      { title: 'Accounts', sub: 'Manage trading accounts', icon: 'server-outline', routePath: '/settings/accounts' },

      // Row to open a new demo account (filtered out below when showNewAccountEntry is false).
      { title: 'New Account', sub: '', icon: 'person-outline', routePath: '/register-entry' },

      // Row to view upcoming macroeconomic events.
      { title: 'Economic Calender', sub: '', icon: 'calendar-outline', routePath: '/settings/economic-calendar' },

      // Row to toggle Light Mode / Dark Mode directly inside search results.
      { title: 'Theme', sub: themeMode === 'light' ? 'Light Mode' : 'Dark Mode', icon: 'contrast-outline' },

      // Row to change the display language of the app.
      { title: 'Language Preference', sub: currentLanguageNative, icon: 'language-outline', routePath: '/settings/interface' },

      // Row to inspect account and terminal activity logs.
      { title: 'Journal', sub: 'Activity log', icon: 'reader-outline', routePath: '/settings/journal' },

      // Row to compose an email to customer support.
      { title: 'Support', sub: supportEmail, icon: 'headset-outline', action: 'support-email' },

      // Row to open the bug report form.
      { title: 'Report a Bug', sub: 'Tell us what went wrong', icon: 'bug-outline', action: 'report-bug' },

      // Row to open Help & FAQ articles.
      { title: 'Help', sub: 'FAQ', icon: 'information-circle-outline', routePath: '/settings/help' },
    ] satisfies SearchableSettingsItem[]).filter((item) => showNewAccountEntry || item.routePath !== '/register-entry');
  }, [currentLanguageNative, isSearching, showNewAccountEntry, supportEmail, themeMode]);

  // Filter SEARCHABLE_ITEMS whenever the user types in the search box (matches English and translated text).
  const searchResults = useMemo(() => {
    // When nothing is typed yet, show every available item.
    if (!searchQuery) return SEARCHABLE_ITEMS;

    // Lowercase the query once so matching is case-insensitive.
    const q = searchQuery.toLowerCase();

    // Keep rows whose raw or translated title or subtitle contains the typed text.
    return SEARCHABLE_ITEMS.filter((it) => (
      // Match raw English title.
      it.title.toLowerCase().includes(q) ||
      // Match raw English subtitle (or email/language).
      it.sub.toLowerCase().includes(q) ||
      // Match translated title in the user's current language.
      t(it.title).toLowerCase().includes(q) ||
      // Match translated subtitle in the user's current language.
      t(it.sub).toLowerCase().includes(q)
    ));
  }, [searchQuery, SEARCHABLE_ITEMS, t]);

  /**
   * Callback triggered when a user taps a result from the in-app settings search bar, navigating them to the relevant screen.
   */
  // Handles tapping any non-Theme item inside the search results card.
  const handleSearchResultPress = useCallback((item: SearchableSettingsItem) => {
    // Ignore items that have neither a target route nor a custom action.
    if (!item.routePath && !item.action) {
      return;
    }

    // Close the search overlay, update global UI state, clear the text box, and hide the keyboard.
    setIsSearching(false);
    setSearchActive(false);
    setSearchQuery('');
    Keyboard.dismiss();

    // If the user tapped "Support", launch the customer support email composer.
    if (item.action === 'support-email') {
      void handleEmailSupport();
      return;
    }

    // If the user tapped "Report a Bug", reveal the bug report screen immediately.
    if (item.action === 'report-bug') {
      handleReportBug();
      return;
    }

    // Otherwise open the item's Settings destination route.
    if (item.routePath) {
      openReadySettingsRoute(item.routePath);
    }
  }, [handleEmailSupport, handleReportBug, openReadySettingsRoute, setSearchActive]);

  // Dynamic pill styling for the search input bar in Dark Mode vs Light Mode.
  const searchBarStyle: any = themeMode === 'dark' ? {
    // Dark charcoal pill background.
    backgroundColor: '#1E1E1E',

    // Subtle translucent white border in Dark Mode.
    borderColor: 'rgba(255,255,255,0.12)',

    // Thin 1px border with fully rounded pill corners.
    borderWidth: 1, borderRadius: 24,

    // Soft drop shadow underneath the search bar on iOS and Android.
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.24, shadowRadius: 12, elevation: 4,
  } : {
    // Frosted white pill background in Light Mode.
    backgroundColor: 'rgba(255, 255, 255, 0.8)',

    // Soft dark hairline border in Light Mode.
    borderColor: 'rgba(0, 0, 0, 0.08)',

    // Thin 1px border with pill-shaped corners.
    borderWidth: 1, borderRadius: 24,
  };

  // ---- C7. SCREEN UI (JSX) -------------------------------------------------

  // Render the Settings screen wrapped in the theme render-priority provider:
  // 'immediate' when visible or mid-toggle so colours flip right away, 'retained' when hidden.
  return (
    <ThemeModeRenderPriorityContext.Provider
      value={isScreenFocused || pendingThemeMode !== null ? 'immediate' : 'retained'}
    >
    {/* Safe-area screen wrapper without extra bottom padding (the tab bar sits below). */}
    <Screen noBottomInset style={styles.screen}>
      {/* Top container holding the "Settings" title bar and optional search box. */}
      <View style={styles.headerWrap}>
        {/* Standard app header with "Settings" title and magnifying glass search button on the right. */}
        <AppHeader

          // Translated screen title.
          title={t('Settings')}

          // Hide the bottom hairline border for a cleaner card layout.
          noBorder

          // Tighten bottom spacing slightly while the search bar is expanded underneath.
          paddingBottom={isSearching ? 8 : 12}

          // Show the magnifying glass icon on the right only when search is currently closed.
          rightActions={
            !isSearching ? (
              <FastPressable onPress={enableSearch} latencyLabel="settings.search.open" hitSlop={12}>
                <Ionicons name="search" size={22} color={T.textMuted} />
              </FastPressable>
            ) : null
          }
        />

        {/* Expandable search input bar rendered right under the header when isSearching is true. */}
        {isSearching && (
          <View style={styles.searchBarWrap}>
            {/* Pill-shaped row containing search icon, text input, and clear/close button. */}
            <View style={[styles.searchBar, searchBarStyle]}>
              {/* Leading magnifying glass icon inside the pill. */}
              <Ionicons name="search" size={20} color={T.textMuted} />

              {/* Editable search text input where the user types keywords. */}
              <TextInput

                // Attach ref so enableSearch() can focus the input automatically.
                ref={searchInputRef}

                // Controlled text value.
                value={searchQuery}

                // Update searchQuery on every keystroke.
                onChangeText={setSearchQuery}

                // Translated placeholder prompt when empty.
                placeholder={t('Search settings')}

                // Muted placeholder text colour adapted to Dark or Light theme.
                placeholderTextColor={themeMode === 'dark' ? 'rgba(235,235,245,0.46)' : T.textMuted}

                // Stretch input across available width and remove browser focus outline on web.
                style={[{ flex: 1, color: T.text, fontSize: FONT_SIZE.lg, fontWeight: FONT_WEIGHT.medium }, { outlineStyle: 'none' } as any]}

                // Do not auto-capitalise search terms.
                autoCapitalize="none"

                // Show a "Search" action key on the mobile keyboard.
                returnKeyType="search"
              />

              {/* "X" button on the right side of the search bar to exit search mode. */}
              <FastPressable onPress={disableSearch} latencyLabel="settings.search.close" hitSlop={10}>
                <Ionicons name="close-circle" size={18} color={T.textMuted} />
              </FastPressable>
            </View>
          </View>
        )}
      </View>

      {/* Main scrollable body holding both the search results overlay and normal Settings cards. */}
      <ScrollView

        // Allow tapping search results right away even while the keyboard is open.
        keyboardShouldPersistTaps="always"

        // Let iOS cancel button touches cleanly if the user starts dragging to scroll.
        canCancelContentTouches={Platform.OS === 'ios'}

        // Improve Android scroll performance by detaching off-screen child views.
        removeClippedSubviews={Platform.OS === 'android'}

        // Outer ScrollView layout style.
        style={styles.container}

        // Inner content padding and spacing style.
        contentContainerStyle={styles.content}

        // Hide the vertical scrollbar thumb for a cleaner look.
        showsVerticalScrollIndicator={false}
        {...iosScrollPauseHandlers}
      >
        {/* Search results overlay — kept mounted alongside the main settings
            tree so the Pressables in the main tree don't lose their refs (and
            their guard state) every time the user opens/closes search. */}
        {isSearching ? (
          <View style={{ paddingHorizontal: 16 }} pointerEvents="auto">
            {/* Rounded group card holding all matching search result rows. */}
            <View style={[styles.groupCard, styles.cardShadow, { marginTop: 8, marginHorizontal: 0 }]}>
              {/* Subtle glass sheen in Dark Mode (hidden in Light Mode). */}
              {renderDarkCardHighlight()}

              {/* Render matching rows if any exist; otherwise show an empty "No settings found" message. */}
              {searchResults.length > 0 ? searchResults.map((item, index) => {
                // Special-case the "Theme" row so tapping flips the theme switch inline instead of navigating.
                const isThemeItem = item.title === 'Theme';

                // Target route path if this search item navigates to a sub-screen.
                const routePath = item.routePath;

                // Render one search result row plus a divider line underneath (except after the last row).
                return (
                <View key={item.title}>
                  <SettingRow

                    // Current theme colour palette.
                    T={T}

                    // Settings screen stylesheet.
                    styles={styles}

                    // Left-side row icon.
                    icon={item.icon as any}

                    // Blue icon accent colour.
                    color={settingsAccent}

                    // Translated main row title.
                    title={t(item.title)}

                    // Translated subtitle if non-empty.
                    sub={item.sub ? t(item.sub) : item.sub}

                    // On the Theme row, show the animated slide switch on the right instead of a chevron arrow.
                    rightElement={
                      isThemeItem ? (
                        <View pointerEvents="none">
                          <AnimatedSlideToggle
                            testID="settings-search-theme-toggle"
                            value={themeMode === 'light'}
                            onTrackColor={settingsSwitchTrack}
                            offTrackColor={settingsSwitchOffTrack}
                            onThumbColor="#3b82f6"
                            offThumbColor={settingsSwitchThumbInactive}
                          />
                        </View>
                      ) : undefined
                    }

                    // Tapping Theme toggles Light/Dark mode; tapping other rows runs handleSearchResultPress.
                    onPress={isThemeItem ? toggleThemeMode : routePath || item.action ? () => handleSearchResultPress(item) : undefined}

                    // Start pre-warming the target route as soon as the finger touches down.
                    onPressIn={routePath ? () => prepareReadySettingsRoute(routePath) : undefined}

                    // Trigger Theme toggle immediately on press-in / touch-start on Android; wait for confirmed tap on iOS so scrolling never toggles theme.
                    activateOnPressIn={isThemeItem}
                    activateOnTouchStart={Platform.OS !== 'ios' && isThemeItem}
                    {...(Platform.OS === 'ios' ? { activateOnPressIn: false } : undefined)}
                  />

                  {/* Draw a thin separator line between search rows, omitting it after the final item. */}
                  {index < searchResults.length - 1 && <View style={styles.dividerInner} />}
                </View>
                );
              }) : (
                /* Empty state shown when no setting matches the user's typed search query. */
                <View style={{ paddingTop: 60, paddingBottom: 60, alignItems: 'center' }}>
                  {/* Large muted search icon. */}
                  <Ionicons name="search-outline" size={48} color={T.borderMedium} />

                  {/* Message telling the user no settings matched their search text. */}
                  <Text style={{ color: T.textMuted, marginTop: 16, fontSize: FONT_SIZE.xl }}>{t('No settings found matching')} "{searchQuery}"</Text>
                </View>
              )}
            </View>
          </View>
        ) : null}

        {/* Wrapper around normal Settings content: hidden with display:'none' during search so component state stays mounted. */}
        <View
          style={{ display: isSearching ? 'none' : 'flex' }}
          pointerEvents={isSearching ? 'none' : 'auto'}
        >
            {/* Active trading account hero card — rendered only when an authenticated account session exists. */}
            {isAccountConnected ? (
              <FastPressable

                // Open the Accounts management screen when the user taps the card.
                onPress={() => openReadySettingsRoute('/settings/accounts')}

                // Pre-warm the Accounts route as soon as the user's finger touches the card.
                onPressIn={() => prepareReadySettingsRoute('/settings/accounts')}

                // Forgiving press retention area inside the ScrollView.
                pressRetentionOffset={SETTINGS_SCROLL_PRESS_RETENTION_OFFSET}

                // Respond immediately without artificial press delay.
                unstable_pressDelay={0}

                // Subtle white ripple effect on Android when tapped.
                android_ripple={{ color: 'rgba(255,255,255,0.14)' }}

                // Telemetry label and 50ms latency target for opening Accounts.
                latencyLabel="settings.accounts.open"
                latencyBudgetMs={SETTINGS_REGISTER_ROUTE_LATENCY_BUDGET_MS}
              >
                {/* Rounded hero card container with drop shadow. */}
                <View style={[styles.accountCard, styles.cardShadow]}>
                  {/* Full-bleed background gradient (indigo in Light Mode, dark charcoal in Dark Mode). */}
                  <LinearGradient
                    pointerEvents="none"
                    colors={themeMode === 'light' ? ACCOUNT_CARD_GRADIENT_LIGHT : ACCOUNT_CARD_GRADIENT_DARK}
                    start={CARD_GRADIENT_START} end={CARD_GRADIENT_END}
                    style={StyleSheet.absoluteFillObject}
                  />

                  {/* Decorative soft glowing circle on the left side of the card background. */}
                  <View style={[styles.cardBubbleLeft, { backgroundColor: themeMode === 'light' ? '#6366F1' : '#0F162A' }]} />

                  {/* Decorative soft glowing circle on the right side of the card background. */}
                  <View style={[styles.cardBubbleRight, { backgroundColor: themeMode === 'light' ? '#818CF8' : '#060B18' }]} />

                  {/* Corner badge ribbon showing Demo / Real / Contest / Undefined. */}
                  <View
                    style={[
                      styles.ribbonContainer,
                      {
                        backgroundColor: accountEnvironmentBadge.backgroundColor,
                        borderBottomWidth: accountEnvironmentBadge.borderColor ? 1 : 0,
                        borderBottomColor: accountEnvironmentBadge.borderColor ?? 'transparent',
                      },
                    ]}
                  >
                    {/* Translated badge label (for example "Demo" or "Real"). */}
                    <Text style={[styles.ribbonText, { color: accountEnvironmentBadge.color }]}>
                      {t(accountEnvironmentBadge.label)}
                    </Text>
                  </View>

                  {/* Top row displaying the user's saved account identifier / email on a single line. */}
                  <View style={styles.accTopRow}>
                    <Text style={[styles.accEmail, themeMode === 'light' && { color: 'rgba(255,255,255,0.9)' }]} ellipsizeMode="tail" numberOfLines={1}>
                      {displayEmail}
                    </Text>
                  </View>

                  {/* Prominent account name, shrinking slightly if needed to fit on one line. */}
                  <Text
                    style={[styles.accName, themeMode === 'light' && { color: '#FFFFFF' }]}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.82}
                  >
                    {displayAccountName}
                  </Text>

                  {/* Large formatted account balance followed by the smaller currency code (e.g. "USD"). */}
                  <Text
                    style={[styles.accBalance, themeMode === 'light' && { color: '#FFFFFF' }]}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.78}
                  >
                    {displayBalance} <Text style={[styles.accCurrency, themeMode === 'light' && { color: 'rgba(255,255,255,0.8)' }]}>{displayCurrency}</Text>
                  </Text>

                  {/* Thin horizontal line separating balance info from broker/server details below. */}
                  <View style={styles.accDivider} />

                  {/* Broker company name, numeric login ID (#...), and server name. */}
                  <View style={styles.accDetailsWrap}>
                    {/* Show the broker company name only when available. */}
                    {displayBrokerName ? (
                      <Text style={styles.accCompany} numberOfLines={1} ellipsizeMode="tail">
                        {displayBrokerName}
                      </Text>
                    ) : null}

                    {/* Row with "#loginId" on the left and the trading server name on the right. */}
                    <View style={styles.accServerRow}>
                      <Text style={[styles.accServer, themeMode === 'light' && { color: 'rgba(255,255,255,0.8)' }]} numberOfLines={1}>
                        #{accountDetails?.id || '---'}
                      </Text>
                      <Text style={[styles.accServer, themeMode === 'light' && { color: 'rgba(255,255,255,0.8)' }]} numberOfLines={1}>
                        {accountDetails?.server || t('Server')}
                      </Text>
                    </View>
                  </View>

                  {/* Bottom pill chips displaying the server name and a "Secure" shield badge. */}
                  <View style={styles.chipRow}>
                    {/* Server pill chip. */}
                    <View style={styles.chip}>
                      <Ionicons name="server-outline" size={12} color="#FFFFFF" />
                      <Text style={[styles.chipText, { color: '#FFFFFF' }]} numberOfLines={1}>
                        {accountDetails?.server || t('Server')}
                      </Text>
                    </View>

                    {/* Security indicator pill chip. */}
                    <View style={styles.chip}>
                      <Ionicons name="shield-checkmark-outline" size={12} color="#FFFFFF" />
                      <Text style={[styles.chipText, { color: '#FFFFFF' }]} numberOfLines={1}>
                        {t('Secure')}
                      </Text>
                    </View>
                  </View>
                </View>
              </FastPressable>
            ) : null}

            {/* Quotes / Drawings / One-Click dashboard — part of the connected
                account section, so it only renders once a real login session is
                active (matches the account card gate above). Hidden when logged
                out so it doesn't float at the top without account context. */}
            {isAccountConnected ? (
            <View style={styles.metricsRow}>
              {/* Tile 1: Number of symbols currently in the user's Quotes watchlist. */}
              <View style={styles.metricBlock}>
                {renderDarkCardHighlight()}
                <View style={styles.metricTopRow}>
                  <View style={styles.metricIconCircle}>
                    <Ionicons name="list" size={18} color={settingsAccent} />
                  </View>
                  <Text style={styles.metricLabel} numberOfLines={1}>{t('Quotes')}</Text>
                </View>
                <Text style={styles.metricValue}>{quoteSymbolCount}</Text>
              </View>

              {/* Tile 2: Number of saved technical drawings across charts. */}
              <View style={styles.metricBlock}>
                {renderDarkCardHighlight()}
                <View style={styles.metricTopRow}>
                  <View style={styles.metricIconCircle}>
                    <Ionicons name="analytics" size={18} color={settingsAccent} />
                  </View>
                  <Text style={styles.metricLabel} numberOfLines={1}>{t('Drawings')}</Text>
                </View>
                <Text style={styles.metricValue}>{chartDrawingCount}</Text>
              </View>

              {/* Tile 3: Quick toggle switch to enable or disable One-Click Trading. */}
              <View style={styles.metricBlock}>
                {renderDarkCardHighlight()}
                <View style={styles.metricTopRow}>
                  <View style={[styles.metricIconCircle, oneClickAccepted && styles.metricIconCircleActive]}>
                    <Ionicons name="flash" size={18} color={oneClickAccepted ? settingsAccentActive : settingsAccent} />
                  </View>
                  <Text style={styles.metricLabel} numberOfLines={1}>{t('One-Click')}</Text>
                </View>

                {/* Row showing "On" / "Off" label beside the native Switch control. */}
                <View style={styles.toggleRow}>
                  <Text style={[styles.toggleText, oneClickAccepted && { color: settingsAccentActive }]}>{oneClickAccepted ? t('On') : t('Off')}</Text>
                  <Switch

                    // Current One-Click Trading state (true = On, false = Off).
                    value={oneClickAccepted}

                    // Run the confirmation-guarded handler whenever toggled.
                    onValueChange={handleOneClickPreferenceChange}

                    // Track colours for Off and On states.
                    trackColor={{ false: settingsSwitchOffTrack, true: settingsSwitchTrack }}

                    // Circular thumb colour for On vs Off state.
                    thumbColor={oneClickAccepted ? settingsAccentActive : settingsSwitchThumbInactive}

                    // Slightly scale down the native switch so it fits neatly inside the compact tile.
                    style={{ transform: [{ scaleX: 0.85 }, { scaleY: 0.85 }] }}

                    // Extra cross-platform props for React Native Web / iOS thumb and track tinting.
                    {...({ activeThumbColor: settingsAccentActive, activeTrackColor: settingsSwitchTrack, thumbTintColor: oneClickAccepted ? settingsAccentActive : settingsSwitchThumbInactive } as any)}
                  />
                </View>
              </View>
            </View>
            ) : null}

            {/* Section heading "TRADING & ACCOUNT" — only shown when demo sign-up is enabled on the broker. */}
            {showNewAccountEntry ? (
            <Text style={styles.sectionTitle}>{t('TRADING & ACCOUNT')}</Text>
            ) : null}

            {/* Standalone "New Account" card button that opens demo account registration. */}
            {showNewAccountEntry ? (
            <FastPressable

              // Card style with subtle pressed feedback.
              style={({ pressed }) => [
                styles.singleRowCard,
                styles.cardShadow,
                pressed && styles.singleRowCardPressed,
              ]}

              // Open the demo account registration flow on tap.
              onPress={() => openReadySettingsRoute('/register-entry')}

              // Start warming the registration screen as soon as the finger presses down.
              onPressIn={() => prepareReadySettingsRoute('/register-entry')}

              // Allow slight finger movement before cancelling the press.
              pressRetentionOffset={SETTINGS_SCROLL_PRESS_RETENTION_OFFSET}

              // Tinted Android ripple feedback.
              android_ripple={{ color: settingsAccentBg }}

              // Zero artificial press delay.
              unstable_pressDelay={0}

              // Telemetry label and 50ms latency budget.
              latencyLabel="settings.register.open"
              latencyBudgetMs={SETTINGS_REGISTER_ROUTE_LATENCY_BUDGET_MS}
            >
              {renderDarkCardHighlight()}

              {/* Person icon inside a rounded tinted square. */}
              <View style={[styles.iconBox, { backgroundColor: settingsAccentBg }]}>
                <Ionicons name="person-outline" size={20} color={settingsAccent} />
              </View>

              {/* Translated "New Account" label. */}
              <Text style={styles.rowTitleSingle}>{t('New Account')}</Text>

              {/* Right-pointing chevron indicating navigation. */}
              <Ionicons name="chevron-forward" size={16} color={T.textMuted} />
            </FastPressable>
            ) : null}

            {/* Section: MARKET UPDATES (Economic Calendar). */}
            <Text style={styles.sectionTitle}>{t('MARKET UPDATES')}</Text>
            <View style={[styles.groupCard, styles.cardShadow]}>
              {renderDarkCardHighlight()}

              {/* Row that opens the Economic Calendar page. */}
              <SettingRow
                T={T}
                styles={styles}
                icon="calendar-outline"
                color={settingsAccent}
                title={t('Economic Calender')}
                sub=""
                onPress={() => openReadySettingsRoute('/settings/economic-calendar')}
                onPressIn={handlePrepareEconomicCalendar}
              />
            </View>

            {/* Section: PREFERENCES & TOOLS (Theme, Language Preference, Journal). */}
            <Text style={styles.sectionTitle}>{t('PREFERENCES & TOOLS')}</Text>
            <View style={[styles.groupCard, styles.cardShadow]}>
              {renderDarkCardHighlight()}

              {/* Row 1: Theme switcher with instant press-in activation and animated slide toggle. */}
              <SettingRow
                T={T}
                styles={styles}
                icon="contrast-outline"
                color={settingsAccent}
                title={t('Theme')}
                sub={themeMode === 'light' ? t('Light Mode') : t('Dark Mode')}
                onPress={toggleThemeMode}
                activateOnPressIn={Platform.OS !== 'ios'}
                activateOnTouchStart={Platform.OS !== 'ios'}
                rightElement={
                  <View pointerEvents="none">
                    <AnimatedSlideToggle
                      testID="settings-theme-toggle"
                      value={themeMode === 'light'}
                      onTrackColor={settingsSwitchTrack}
                      offTrackColor={settingsSwitchOffTrack}
                      onThumbColor="#3b82f6"
                      offThumbColor={settingsSwitchThumbInactive}
                    />
                  </View>
                }
              />

              {/* Thin divider line between Theme and Language Preference. */}
              <View style={styles.dividerInner} />

              {/* Row 2: Language Preference — shows the active language's native name underneath. */}
              <SettingRow
                T={T}
                styles={styles}
                icon="language-outline"
                color={settingsAccent}
                title={t('Language Preference')}
                sub={currentLanguageNative}
                onPress={handleOpenInterface}
                onPressIn={handlePrepareInterface}
              />

              {/* Thin divider line between Language Preference and Journal. */}
              <View style={styles.dividerInner} />

              {/* Row 3: Journal — opens the terminal and account activity log. */}
              <SettingRow
                T={T}
                styles={styles}
                icon="reader-outline"
                color={settingsAccent}
                title={t('Journal')}
                sub={t('Activity log')}
                onPress={handleOpenJournal}
                onPressIn={handlePrepareJournal}
              />
            </View>

            {/* Section: SUPPORT & HELP (Support email, Report a Bug, Help/FAQ). */}
            <Text style={styles.sectionTitle}>{t('SUPPORT & HELP')}</Text>
            <View style={[styles.groupCard, styles.cardShadow]}>
              {renderDarkCardHighlight()}

              {/* Row 1: Opens the device's mail app addressed to customer support. */}
              <SettingRow T={T} styles={styles} icon="headset-outline" color={settingsAccent} title={t('Support')} sub={supportEmail} onPress={handleEmailSupport} />

              {/* Thin divider line between Support and Report a Bug. */}
              <View style={styles.dividerInner} />

              {/* Row 2: Reveals the instant Report a Bug screen. */}
              <SettingRow T={T} styles={styles} icon="bug-outline" color={settingsAccent} title={t('Report a Bug')} sub={t('Tell us what went wrong')} onPress={handleReportBug} />

              {/* Thin divider line between Report a Bug and Help. */}
              <View style={styles.dividerInner} />

              {/* Row 3: Opens the Help & FAQ destination. */}
              <SettingRow
                T={T}
                styles={styles}
                icon="information-circle-outline"
                color={settingsAccent}
                title={t('Help')}
                sub={t('FAQ')}
                onPress={() => openReadySettingsRoute('/settings/help')}
                onPressIn={handlePrepareHelp}
              />
            </View>

            {/* Red "Logout" card button at the bottom — rendered only while an account is connected. */}
            {isAccountConnected ? <View style={styles.logoutContainer}>
              <FastPressable

                // Red-bordered logout button card with pressed highlight state.
                style={({ pressed }) => [
                  styles.singleRowCardLogout,
                  pressed && styles.singleRowCardLogoutPressed,
                ]}

                // Open the Logout confirmation modal on tap.
                onPress={handleLogout}

                // Telemetry label for opening the logout confirmation prompt.
                latencyLabel="settings.logout.prompt"

                // Soft red Android ripple effect.
                android_ripple={{ color: 'rgba(239, 68, 68, 0.16)' }}
              >
                {renderDarkCardHighlight()}

                {/* Red log-out icon inside a rounded square. */}
                <View style={[styles.iconBox, { backgroundColor: themeMode === 'dark' ? '#1E1E1E' : 'rgba(239, 68, 68, 0.1)' }]}>
                  <Ionicons name="log-out-outline" size={20} color={settingsDanger} />
                </View>

                {/* Translated red "Logout" label. */}
                <Text style={[styles.rowTitleSingle, { color: settingsDanger }]}>{t('Logout')}</Text>
              </FastPressable>
            </View> : null}
        </View>
        {iosTabBarBottomClearance > 0 ? <View style={{ height: iosTabBarBottomClearance }} /> : null}
      </ScrollView>

      {/* Confirmation dialog asking the user to confirm signing out of the active account. */}
      <LogoutConfirmation

        // Only show the modal when a confirmation session is open AND the screen is focused AND connected.
        visible={Boolean(logoutConfirmationSession) && isAccountConnected && isScreenFocused}

        // Pass current theme colours so the modal matches Light or Dark mode.
        T={T}
        isDark={themeMode === 'dark'}

        // Dismiss modal if the user taps Cancel or outside the dialog.
        onCancel={cancelLogout}

        // Sign out and navigate to Login if the user taps Confirm.
        onConfirm={confirmLogout}
      />

      {/* Institutional confirmation modal shown when disabling One-Click Trading. */}
      <OneClickDisableModal
        prompt={isAccountConnected && isScreenFocused ? oneClickDisablePrompt : null}
        isDark={themeMode === 'dark'}
        onClose={() => setOneClickDisablePrompt(null)}
      />
    </Screen>
    </ThemeModeRenderPriorityContext.Provider>
  );
});

// ---- D. OUTER EXPORTED SCREEN WRAPPER --------------------------------------
//
// How SettingsScreen works (line by line):
//   1. `const isScreenFocused = useIsFocused();`
//      Reads from React Navigation whether the Settings tab is currently active.
//   2. `const deferredScreenFocused = useNextFrameValue(isScreenFocused);`
//      Delays that focus boolean by one animation frame so switching to the
//      Settings tab paints the screen shell first before focus effects fire.
//   3. `return <SettingsScreenInner isScreenFocused={deferredScreenFocused} />;`
//      Renders the memoised SettingsScreenInner with the deferred focus flag.
// (Kept compact without comments inside the braces so hiddenScreenWorkContract.test.ts matches.)
export function SettingsScreen() {
  const isScreenFocused = useIsFocused();
  const deferredScreenFocused = useNextFrameValue(isScreenFocused);
  return <SettingsScreenInner isScreenFocused={deferredScreenFocused} />;
}
