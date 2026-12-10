// ============================================================================
// FILE: SettingsScreen.tsx (folder: src/features/settings/SettingsScreen)
//
// WHAT THIS SCREEN IS (in simple words):
// This file builds the main "Settings" tab of the mobile trading app using a
// clean iOS inset-grouped card design with only the features actually present
// in this application:
//   1. Top Header & Search Bar: borderless "Settings" title bar with hamburger
//      menu access and a magnifying glass button for instant live filtering.
//   2. Card 1 — Active Account & Primary Actions:
//      - Centered Account Profile Header (only when logged in): displays the
//        top-right diagonal Demo/Real/Contest ribbon, account holder name,
//        broker company name, login - server line, live balance, and right
//        chevron. Tapping opens the Accounts management screen.
//      - "New Account" row (shown when the broker enables demo registration).
//      - "Economic Calendar" row opening macroeconomic market events.
//   3. Card 2 — Interface, Charts, Journal & Preferences:
//      - "Interface" row showing the active language and opening language setup.
//      - "Charts" row opening Chart Preferences immediately via ChartSettingsHost.
//      - "Journal" row opening the terminal and account activity log.
//      - "Theme" row toggling Light/Dark mode with the native slide switch.
//      - "One Click Trading" row (only when logged in) guarded by the
//        One-Click confirmation modal.
//   4. Card 3 — Support, Help & About:
//      - "Support" (email), "Report a Bug", "Help" (FAQ), and "About" (RTX5).
//   5. Card 4 — Logout (only when logged in): asks the user to confirm before
//      signing out of the active trading account.
//
// NOTE FOR EDITORS:
//   Several automated test files inspect this file as source text (such as
//   settingsSearchNavigationSource.test.ts, settingsThemeToggleSource.test.ts,
//   accountConnectionStatus.test.ts, hiddenScreenWorkContract.test.ts, and
//   appActionLatencyContract.test.ts). Run those tests after editing here.
// ============================================================================

/**
 * Core User Preferences & Account Settings Screen (aka 'Settings' tab).
 *
 * Manages local user configurations (Theme, Trading defaults, API connection states)
 * and handles secure authentication workflows (Login/Logout/Disconnect).
 */

// ---- A. IMPORTS ------------------------------------------------------------

// Ionicons provides vector glyphs; CandlestickChartIcon renders the Charts icon as SVG without loading MaterialIcons.ttf.
import Ionicons from '@expo/vector-icons/Ionicons';
import { CandlestickChartIcon } from '../../../ui/components/CandlestickChartIcon';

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
  Alert,
  Keyboard,
  Linking,
  Platform,
  ScrollView,
  Switch,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { resolveBottomTabBarHeight } from '../../../ui/layout/bottomTabBar';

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

// AppLogo draws the bundled RTX5 icon inside the About row's rounded square tile.
import { AppLogo } from '../../../ui/components/AppLogo';

// FastPressable is the app's low-latency touch button with built-in latency tracking.
import { FastPressable } from '../../../ui/components/FastPressable';

// useUserPreferences reads and updates saved user settings (account, broker, one-click, theme).
import { useUserPreferences } from '../../../state/userPreferences';

// recordAccountJournalEvent writes important account actions (like logging out) into the Journal.
import { recordAccountJournalEvent } from '../../../state/terminalJournalState';

// Theme helpers that power instant, stutter-free switching between Light Mode and Dark Mode:
import {
  ThemeModeRenderPriorityContext,
  scheduleAfterImmediateThemePaint,
  setImmediateThemeMode,
  useActiveOrDeferredThemeMode,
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

// Instantly reveals the pre-mounted Chart Preferences screen from the Charts row.
import { showChartSettingsHost } from '../../chart/chartSettingsHostController';

// Verifies that the user is truly logged in with valid account details before showing connected UI.
import { hasAuthenticatedAccountSession } from '../accountConnectionStatus';

// Reusable settings list item component (rounded icon badge, title/subtitle, chevron or toggle).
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
  resolveSettingsAccountEnvironment,
  SETTINGS_ACCOUNT_ENVIRONMENT_BADGES,
} from './accountEnvironmentBadge';

// Hook that turns a boolean flag on only after a chosen delay once all preconditions are true.
import { useDeferredActiveFlag } from '../../../hooks/useDeferredActiveFlag';

// Preloads the registration screen module in the background so opening "New Account" is fast.
import { preloadRegisterScreen } from '../registerScreenPreload';

// Warms up JavaScript modules for Settings sub-pages before the user taps them.
import { warmSettingsRouteModules } from '../../../utils/settingsRouteWarmup';

// Controller that reveals pre-mounted Settings destinations (Accounts, Journal, Help, About, etc.) instantly:
import {
  showSidebarDestination,
  type SidebarHostDestination,
} from '../../../ui/components/sidebarDestinationHostController';

// Invalidates the current broker session in memory and cleans up stored credentials asynchronously.
import { logoutBrokerSession } from '../../../services/brokerSessionCoordinator';

// Reads and opens the root authentication overlay flow (Login screen or Demo Registration dialog).
import { getAuthFlowState, openAuthFlow } from '../../trade/authFlowState';

// Controls the lightweight visual preview cover shown on the exact frame "New Account" is tapped:
import {
  hideDemoAccountLaunchCover,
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
import {
  checkBiometricAvailability,
  type BiometricAvailability,
} from '../../../services/biometricAuth';

// ---- B. CONSTANTS, ICON BADGE COLORS & TYPES -------------------------------

// How long (1800 ms = 1.8 seconds) to lock navigation after pushing a stack route to prevent double opens.
const SETTINGS_ROUTE_LOCK_MS = 1800;
const IOS_SETTINGS_ROUTE_LOCK_MS = 450;

// Routes that also appear in the Sidebar drawer: when pushed from Settings on iOS, pass `from: 'settings'`
// so they render a native iOS Back button (`<`) instead of the Sidebar hamburger menu.
const IOS_SETTINGS_BACK_ORIGIN_ROUTES = new Set<string>([
  '/settings/economic-calendar',
  '/settings/journal',
  '/settings/help',
  '/settings/about',
]);

// Module-level cache for biometric hardware status so revisiting the Settings tab does not
// trigger a redundant full-screen re-render when biometric capability has not changed.
let cachedBiometricAvailability: BiometricAvailability | null = null;

const isSameBiometricAvailability = (
  left: BiometricAvailability | null,
  right: BiometricAvailability,
): boolean => (
  left !== null
  && left.available === right.available
  && left.enrolled === right.enrolled
  && left.reason === right.reason
  && left.supportedTypes.length === right.supportedTypes.length
  && left.supportedTypes.every((type, index) => type === right.supportedTypes[index])
);

// How long (180 ms) to pause incoming live price UI updates while flipping between Light and Dark theme.
const SETTINGS_THEME_LIVE_PAUSE_MS = 180;

// How long (600 ms) to postpone WebSocket reconnection attempts during a theme toggle.
const SETTINGS_THEME_RECONNECT_DEFER_MS = 600;

// Helper called right before changing themes so live market ticks do not slow down the repaint.
const pauseLiveWorkForThemeToggle = () => {
  pauseLiveQuoteSnapshotNotifications(SETTINGS_THEME_LIVE_PAUSE_MS);
  pauseLiveSymbolQuoteNotifications(SETTINGS_THEME_LIVE_PAUSE_MS);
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

// Cohesive institutional RTX5 icon token system (replaces bright multi-color MT5 tiles).
type SettingsIconTone = 'primary' | 'secondary' | 'danger' | 'brand';

type SettingsIconPalette = Readonly<{
  glyph: string;
  bg: string;
  border: string;
}>;

const SETTINGS_ICON_PALETTES: Readonly<Record<'dark' | 'light', Record<SettingsIconTone, SettingsIconPalette>>> = {
  dark: {
    primary: {
      glyph: '#5B9BFF',
      bg: 'rgba(52, 125, 255, 0.13)',
      border: 'rgba(91, 155, 255, 0.22)',
    },
    secondary: {
      glyph: '#CBD5E1',
      bg: 'rgba(148, 163, 184, 0.11)',
      border: 'rgba(148, 163, 184, 0.18)',
    },
    danger: {
      glyph: '#FF5A5F',
      bg: 'rgba(255, 90, 95, 0.13)',
      border: 'rgba(255, 90, 95, 0.24)',
    },
    brand: {
      glyph: '#FFFFFF',
      bg: '#161B26',
      border: 'rgba(255, 255, 255, 0.14)',
    },
  },
  light: {
    primary: {
      glyph: '#1D4ED8',
      bg: 'rgba(37, 99, 235, 0.08)',
      border: 'rgba(37, 99, 235, 0.15)',
    },
    secondary: {
      glyph: '#475569',
      bg: '#F1F5F9',
      border: '#E2E8F0',
    },
    danger: {
      glyph: '#DC2626',
      bg: 'rgba(220, 38, 38, 0.08)',
      border: 'rgba(220, 38, 38, 0.16)',
    },
    brand: {
      glyph: '#0F172A',
      bg: '#FFFFFF',
      border: 'rgba(15, 23, 42, 0.10)',
    },
  },
};

// Institutional corner-ribbon colors for the top-right account environment tag inside Card 1.
const SETTINGS_ACCOUNT_RIBBON_COLORS = {
  demo: { bg: '#16A34A', text: '#FFFFFF' },
  real: { bg: '#D97706', text: '#FFFFFF' },
  contest: { bg: '#1D4ED8', text: '#FFFFFF' },
  unknown: { bg: '#475569', text: '#FFFFFF' },
} as const;

// Fixed list of all Settings destination routes that can be pre-warmed and navigated to from this screen.
const SETTINGS_READY_ROUTE_PATHS = [
  '/settings/accounts',
  '/register-entry',
  '/register',
  '/settings/economic-calendar',
  '/settings/interface',
  '/settings/security',
  '/settings/subscriptions',
  '/settings/journal',
  '/mail',
  '/news',
  '/settings/memory-performance',
  '/settings/help',
  '/settings/about',
] as const;

// Runs a non-urgent function AFTER the current visual frame finishes painting on screen.
const scheduleSettingsRouteAfterVisualFrame = (action: () => void) => {
  const runAfterFrame = () => setTimeout(action, 0);

  if (typeof globalThis.requestAnimationFrame === 'function') {
    globalThis.requestAnimationFrame(runAfterFrame);
    return;
  }

  setTimeout(action, 0);
};

// Union type representing any one of the route strings in SETTINGS_READY_ROUTE_PATHS.
type SettingsReadyRoute = (typeof SETTINGS_READY_ROUTE_PATHS)[number];

// Maps Settings route paths to pre-mounted SidebarDestinationHost keys so they open instantaneously.
const SETTINGS_HOSTED_ROUTE_DESTINATIONS: Partial<Record<SettingsReadyRoute, SidebarHostDestination>> = {
  '/settings/accounts': 'accounts',
  '/settings/economic-calendar': 'economic-calendar',
  '/news': 'news',
  '/settings/journal': 'journal',
  '/settings/help': 'help',
  '/settings/interface': 'interface',
  '/settings/about': 'about',
};

// Helper type describing an Expo Router object that may optionally provide a prefetch() method.
type PrefetchRouter = {
  prefetch?: (href: string) => void;
};

// Custom rounded-square icon tile identifiers shared by main rows and search results.
type SettingsCustomIconKind = 'charts' | 'about';

// Shape of each searchable entry shown when the user types into the Settings search bar.
type SearchableSettingsItem = {
  title: string;
  sub: string;
  icon: string;
  tone: SettingsIconTone;
  iconKind?: SettingsCustomIconKind;
  keywords?: readonly string[];
  routePath?: SettingsReadyRoute;
  action?: 'support-email' | 'report-bug' | 'charts' | 'toggle-enable-news';
};

// ---- C. MAIN SETTINGS SCREEN COMPONENT (MEMOISED) --------------------------

/**
 * Main screen for the Settings tab, providing access to user profile, account
 * management, market calendar, interface/chart/journal tools, theme, one-click
 * trading, support links, and account logout.
 */
const SettingsScreenInner = memo(function SettingsScreenInner({ isScreenFocused }: { isScreenFocused: boolean }) {
  // ---- C1. User Preferences, Theme Mode, Sign-up Gate & Live Balance -------

  const {
    oneClickAccepted,
    setOneClickAccepted,
    enableNews,
    setEnableNews,
    accountType,
    accountEnvironmentSource,
    setThemeMode,
    accountDetails,
    biometricLockEnabled,
  } = useUserPreferences(
    useShallow((state) => ({
      oneClickAccepted: state.oneClickAccepted && state.oneClickDisclaimerAccepted,
      setOneClickAccepted: state.setOneClickAccepted,
      enableNews: state.enableNews,
      setEnableNews: state.setEnableNews,
      accountType: state.accountType,
      accountEnvironmentSource: state.accountEnvironmentSource,
      setThemeMode: state.setThemeMode,
      accountDetails: state.accountDetails,
      biometricLockEnabled: state.biometricLockEnabled,
    })),
  );

  const [biometricAvailability, setBiometricAvailability] = useState<BiometricAvailability | null>(
    () => cachedBiometricAvailability,
  );

  useEffect(() => {
    if (!isScreenFocused) {
      return undefined;
    }

    let cancelled = false;
    const applyAvailability = (availability: BiometricAvailability) => {
      cachedBiometricAvailability = availability;
      if (!cancelled) {
        setBiometricAvailability((current) => (
          isSameBiometricAvailability(current, availability) ? current : availability
        ));
      }
    };

    void checkBiometricAvailability()
      .then(applyAvailability)
      .catch(() => {
        applyAvailability({
          available: false,
          enrolled: false,
          supportedTypes: [],
          reason: 'unsupported',
        });
      });

    return () => {
      cancelled = true;
    };
  }, [isScreenFocused]);

  // Dynamic bottom tab bar clearance on iOS so the floating Liquid Glass pill never obscures the bottom card.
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

  // Immediate theme updates while Settings is focused; defer by 300ms when blurred
  // so toggling theme from another screen does not immediately re-render hidden Settings.
  const appliedThemeMode = useActiveOrDeferredThemeMode(isScreenFocused, 300);

  // Optimistic local mode: Theme switch/label flip on the press turn before
  // the rest of the app finishes adopting the new palette.
  const [pendingThemeMode, setPendingThemeMode] = useState<'light' | 'dark' | null>(null);

  // Effective theme mode for this screen: prefer the optimistic tap state if present, otherwise the global mode.
  const themeMode = pendingThemeMode ?? appliedThemeMode;

  const brokerId = useUserPreferences((s) => s.brokerId);
  const isLoggedIn = useUserPreferences((s) => s.isLoggedIn);

  // True only when both isLoggedIn is true AND valid accountDetails exist (gates all connected-account UI).
  const isAccountConnected = hasAuthenticatedAccountSession(isLoggedIn, accountDetails);

  // Contract v3: "New Account" opens Orrnn demo registration, so it follows
  // that broker's public /broker/config demo_registration_enabled flag.
  const { data: signUpBrokerServers } = useBrokerServers(isScreenFocused);

  const demoSignUpServerUrl = useMemo(
    () => resolveOrrnnDemoBrokerAuthRoute(ORRNN_DEMO_BROKER_ID, signUpBrokerServers ?? []).serverUrl,
    [signUpBrokerServers],
  );

  const showNewAccountEntry = useBrokerSignUpGate(demoSignUpServerUrl).demo;

  const warmRegisterScreen = useCallback(() => {
    void preloadRegisterScreen().catch(() => undefined);
  }, []);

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

  const liveLogin = liveAccountSnapshot.login;
  const liveBalance = liveAccountSnapshot.balance;
  const liveHasBalance = liveAccountSnapshot.hasBalance;

  // Pause background live-quote commits while dragging/flinging Settings on iOS.
  const iosScrollPauseHandlers = useIosScrollPauseHandlers();

  const [firstPaintReady, setFirstPaintReady] = useState(false);

  useEffect(() => {
    if (pendingThemeMode !== null && pendingThemeMode !== appliedThemeMode) {
      setPendingThemeMode(null);
    }
  }, [appliedThemeMode, pendingThemeMode]);

  useEffect(() => {
    let cancelled = false;
    let frameId: number | null = null;

    const markReady = () => {
      if (!cancelled) {
        setFirstPaintReady(true);
      }
    };

    if (typeof globalThis.requestAnimationFrame === 'function') {
      frameId = globalThis.requestAnimationFrame(markReady);
    } else {
      const timerId = setTimeout(markReady, 16);
      return () => {
        cancelled = true;
        clearTimeout(timerId);
      };
    }

    return () => {
      cancelled = true;
      if (frameId !== null) {
        globalThis.cancelAnimationFrame?.(frameId);
      }
    };
  }, []);

  // ---- C2. Account Data Queries & Display Formatting -----------------------

  // Let the Settings route paint before starting account-card queries.
  const settingsDataActive = useDeferredActiveFlag(
    isAccountConnected && isScreenFocused && firstPaintReady,
    SETTINGS_SCREEN_DATA_DELAY_MS,
  );

  const { data: brokerConfig } = useBrokerConfig(brokerId, settingsDataActive);

  const currentLogin = accountDetails?.id ? Number(accountDetails.id) : undefined;
  const activeLogin = currentLogin;

  const { data: activeAccountDetails } = useAccountDetails(activeLogin, settingsDataActive && !!activeLogin);
  const activeAccount = activeAccountDetails;

  const accountEnvironment = resolveSettingsAccountEnvironment(activeAccount, {
    accountType,
    source: accountEnvironmentSource,
  });

  const accountEnvironmentLabel = SETTINGS_ACCOUNT_ENVIRONMENT_BADGES[accountEnvironment].label;
  const accountRibbonColors = SETTINGS_ACCOUNT_RIBBON_COLORS[accountEnvironment];

  // Seed the prominent account name from the login-available name so it shows
  // immediately instead of flashing the generic "Account" until the query lands.
  const rawAccountName = activeAccount?.name ?? accountDetails?.name ?? 'Account';

  const fallbackBalance = activeAccount?.balance;
  const liveMatchesActiveAccount = liveLogin !== 0 && (!activeAccount || liveLogin === activeAccount.login);
  const balanceToDisplay = liveHasBalance && liveMatchesActiveAccount ? liveBalance : fallbackBalance;
  const displayBalance = balanceToDisplay !== undefined ? fmt.price(balanceToDisplay) : '---';
  const displayCurrency = activeAccount?.currency ?? 'USD';
  const displayBrokerName = resolveAccountCompanyName(brokerConfig?.broker_name, brokerId);

  const setSearchActive = useUIState((s) => s.setSearchActive);

  // ---- C3. Theme Colours, App Version Info & Theme Switching ---------------

  // Drive Settings chrome from optimistic themeMode so the screen flips in the
  // same press turn as the switch.
  const T = useMemo(
    () => (themeMode === 'light' ? GLight : GDark),
    [themeMode],
  );

  const { t, language } = useTranslation();

  const [oneClickDisablePrompt, setOneClickDisablePrompt] = useState<OneClickDisablePromptState | null>(null);

  const handleOneClickPreferenceChange = useCallback((nextEnabled: boolean) => {
    requestOneClickPreferenceChange({
      nextEnabled,
      translate: t,
      commit: setOneClickAccepted,
      showAlert: (title, message, buttons) => {
        setOneClickDisablePrompt(createOneClickDisablePromptState(title, message, buttons));
      },
    });
  }, [setOneClickAccepted, t]);

  const displayAccountName = translateAccountCardName(rawAccountName, t);
  const currentLanguageNative = SUPPORTED_LANGUAGES.find((l) => l.code === language)?.nativeName ?? 'English';
  const supportEmail = getConfiguredSupportEmail();
  const appName = Constants.expoConfig?.name ?? 'RTX5';
  const nativeAppVersion = Application.nativeApplicationVersion ?? Constants.expoConfig?.version ?? 'Local';
  const appBuildVersion = Application.nativeBuildVersion ?? Constants.nativeBuildVersion ?? '';
  const appVersion = resolveAppDisplayVersion(nativeAppVersion);

  const styles = useMemo(
    () =>
      (themeMode === 'dark' && T === GDark) || (themeMode === 'light' && T === GLight)
        ? SETTINGS_STYLES_BY_MODE[themeMode]
        : makeSettingsStyles(T, themeMode),
    [T, themeMode],
  );

  const themeCommitGenerationRef = useRef(0);

  const settingsAccentActive = themeMode === 'dark' ? '#347DFF' : '#3B82F6';
  const settingsSwitchTrack = themeMode === 'dark' ? 'rgba(52, 125, 255, 0.46)' : 'rgba(59, 130, 246, 0.5)';
  const settingsSwitchOffTrack = themeMode === 'dark' ? 'rgba(255, 255, 255, 0.18)' : T.borderMedium;
  const settingsSwitchThumbInactive = themeMode === 'dark' ? '#FFFFFF' : '#f4f3f4';
  const settingsDanger = themeMode === 'dark' ? '#FF5A5F' : '#EF4444';
  const rowChevronColor = themeMode === 'dark' ? 'rgba(235, 235, 245, 0.34)' : '#C7C7CC';
  const iconPalettes = SETTINGS_ICON_PALETTES[themeMode];

  // Memoised custom squircle icon tiles matching the cohesive institutional RTX5 palette.
  const customIconElements = useMemo<Record<SettingsCustomIconKind, React.ReactNode>>(
    () => ({
      charts: (
        <CandlestickChartIcon size={19} color={iconPalettes.primary.glyph} />
      ),
      about: <AppLogo style={styles.aboutLogoIcon} />,
    }),
    [iconPalettes.primary.glyph, styles.aboutLogoIcon],
  );

  const applyThemeMode = useCallback((nextMode: 'light' | 'dark') => {
    const currentImmediateMode = useThemeModeState.getState().themeMode;

    if (themeMode === nextMode && appliedThemeMode === nextMode && currentImmediateMode === nextMode) {
      return;
    }

    const commitGeneration = ++themeCommitGenerationRef.current;

    pauseLiveWorkForThemeToggle();
    setImmediateThemeMode(nextMode);

    if (useThemeModeState.getState().themeMode !== nextMode) {
      setPendingThemeMode(nextMode);
    }

    scheduleAfterImmediateThemePaint(() => {
      if (themeCommitGenerationRef.current !== commitGeneration) {
        return;
      }

      setThemeMode(nextMode);
    });
  }, [appliedThemeMode, setThemeMode, themeMode]);

  const toggleThemeMode = useCallback(() => {
    applyThemeMode(themeMode === 'light' ? 'dark' : 'light');
  }, [applyThemeMode, themeMode]);

  void activeAccount;

  // ---- C4. Search State & Safe Logout Workflow -----------------------------

  const [isSearching, setIsSearching] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  const routeLockRef = useRef(false);
  const routeUnlockTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [logoutConfirmation] = useState(createLogoutConfirmationController);
  const logoutConfirmationSession = useSyncExternalStore(
    logoutConfirmation.subscribe,
    logoutConfirmation.getSnapshot,
    logoutConfirmation.getSnapshot,
  );

  const cancelLogout = logoutConfirmation.dismiss;

  useEffect(() => {
    if (!isScreenFocused || !isAccountConnected) {
      logoutConfirmation.dismiss();
      setOneClickDisablePrompt(null);
    }
  }, [isScreenFocused, isAccountConnected, logoutConfirmation]);

  useEffect(() => subscribeActiveBrokerSession(event => {
    logoutConfirmation.reconcileSession(event.activeSession?.cacheNamespace);
  }), [logoutConfirmation]);

  /**
   * Callback triggered when the user requests to sign out of their current active account.
   */
  const handleLogout = () => {
    if (!isScreenFocused || !isAccountConnected) return;
    logoutConfirmation.open(captureActiveBrokerSession()?.session.cacheNamespace);
  };

  const confirmLogout = () => {
    if (!logoutConfirmation.consume(captureActiveBrokerSession()?.session.cacheNamespace)) return;

    const accountLoginForJournal = accountDetails?.id;

    // Invalidate synchronously. Login must not block on background secure-storage cleanup.
    const cleanup = logoutBrokerSession();

    // The root Login UI is already mounted; reveal it in this tap rather than
    // delaying until the entry route's focus effect opens authentication.
    openAuthFlow(undefined, 'login', '/login');
    router.replace('/login');

    void cleanup
      .then(() => {
        recordAccountJournalEvent('logged out from current account', {
          level: 'success',
          accountLogin: accountLoginForJournal,
        });
      })
      .catch((error) => {
        console.error('[Settings] Secure logout cleanup failed', error);
      });
  };

  const searchInputRef = useRef<TextInput>(null);

  // ---- C5. Focus Cleanup, Route Warmup & Navigation Handlers ---------------

  useEffect(() => {
    return () => {
      setSearchActive(false);

      if (routeUnlockTimerRef.current) {
        clearTimeout(routeUnlockTimerRef.current);
        routeUnlockTimerRef.current = null;
      }
    };
  }, [setSearchActive]);

  useEffect(() => {
    if (!isScreenFocused) {
      return;
    }

    routeLockRef.current = false;

    if (routeUnlockTimerRef.current) {
      clearTimeout(routeUnlockTimerRef.current);
      routeUnlockTimerRef.current = null;
    }
  }, [isScreenFocused]);

  useEffect(() => {
    if (!isScreenFocused) {
      return undefined;
    }

    const prefetch = (router as PrefetchRouter).prefetch;
    if (typeof prefetch !== 'function') {
      return undefined;
    }

    let cancelled = false;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    let frameId: number | null = null;

    const warmRoutes = () => {
      timerId = setTimeout(() => {
        timerId = null;
        if (cancelled) {
          return;
        }

        warmSettingsRouteModules();
      }, SETTINGS_ROUTE_PREFETCH_DELAY_MS);
    };

    if (typeof globalThis.requestAnimationFrame === 'function') {
      frameId = globalThis.requestAnimationFrame(() => {
        frameId = null;
        warmRoutes();
      });
    } else {
      timerId = setTimeout(warmRoutes, 16);
    }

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

  useEffect(() => {
    if (!isScreenFocused) {
      return undefined;
    }

    let cancelled = false;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    let frameId: number | null = null;

    const scheduleRegisterScreenWarmup = () => {
      timerId = setTimeout(() => {
        timerId = null;
        if (!cancelled) {
          warmRegisterScreen();
        }
      }, SETTINGS_REGISTER_SCREEN_PRELOAD_DELAY_MS);
    };

    if (typeof globalThis.requestAnimationFrame === 'function') {
      frameId = globalThis.requestAnimationFrame(() => {
        frameId = null;
        scheduleRegisterScreenWarmup();
      });
    } else {
      timerId = setTimeout(scheduleRegisterScreenWarmup, 16);
    }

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

  const unlockSettingsRoute = useCallback(() => {
    if (routeUnlockTimerRef.current) {
      clearTimeout(routeUnlockTimerRef.current);
    }

    routeUnlockTimerRef.current = setTimeout(() => {
      routeLockRef.current = false;
      routeUnlockTimerRef.current = null;
    }, Platform.OS === 'ios' || Platform.OS === 'android' ? IOS_SETTINGS_ROUTE_LOCK_MS : SETTINGS_ROUTE_LOCK_MS);
  }, []);

  const prepareReadySettingsRoute = useCallback((routePath: SettingsReadyRoute) => {
    if (routePath === '/register-entry' || routePath === '/register') {
      scheduleRegisterScreenWarmupAfterTouch();
      return;
    }

    warmSettingsRouteModules();
  }, [scheduleRegisterScreenWarmupAfterTouch]);

  const openReadySettingsRoute = useCallback((routePath: SettingsReadyRoute) => {
    if (routeLockRef.current) {
      return;
    }

    routeLockRef.current = true;

    // On iOS and Android, push every Settings destination onto the built-in native Stack
    // (UIKit UINavigationController on iOS; Android ScreenStackFragment on Android) instead of
    // the JS SidebarDestinationHost overlay so open and Back use each OS's built-in transitions.
    const isNativeMobileStack = Platform.OS === 'ios' || Platform.OS === 'android';
    const hostedDestination = isNativeMobileStack
      ? undefined
      : SETTINGS_HOSTED_ROUTE_DESTINATIONS[routePath];
    if (hostedDestination && showSidebarDestination(hostedDestination, 'settings')) {
      routeLockRef.current = false;
      return;
    }

    const isRegisterRoute = routePath === '/register-entry' || routePath === '/register';

    prepareReadySettingsRoute(routePath);
    if (isRegisterRoute) {
      showDemoAccountLaunchCover();
      openAuthFlow(undefined, 'demo');
      if (getAuthFlowState().screen !== 'demo') {
        hideDemoAccountLaunchCover();
      }

      warmRegisterScreen();
      routeLockRef.current = false;

      return;
    }

    // Push (never replace): keep the (tabs) navigator — and the pre-warmed chart
    // WebView — mounted underneath, so BACK is an instant pop instead of a full
    // tab re-mount (which froze the screen ~1.8s).
    if (isNativeMobileStack && IOS_SETTINGS_BACK_ORIGIN_ROUTES.has(routePath)) {
      router.push({ pathname: routePath as any, params: { from: 'settings' } });
    } else {
      router.push(routePath as any);
    }

    if (isRegisterRoute) {
      warmRegisterScreen();
    }

    unlockSettingsRoute();
  }, [prepareReadySettingsRoute, unlockSettingsRoute, warmRegisterScreen]);

  const enableSearch = useCallback(() => {
    setIsSearching(true);
    setSearchActive(true);
    setTimeout(() => searchInputRef.current?.focus(), 0);
  }, [setSearchActive]);

  const disableSearch = useCallback(() => {
    setIsSearching(false);
    setSearchActive(false);
    setSearchQuery('');
    Keyboard.dismiss();
  }, [setSearchActive]);

  const handlePrepareEconomicCalendar = useCallback(() => {
    prepareReadySettingsRoute('/settings/economic-calendar');
  }, [prepareReadySettingsRoute]);

  const handleOpenInterface = useCallback(() => {
    openReadySettingsRoute('/settings/interface');
  }, [openReadySettingsRoute]);

  const handlePrepareInterface = useCallback(() => {
    prepareReadySettingsRoute('/settings/interface');
  }, [prepareReadySettingsRoute]);

  // Opens Chart Preferences via native Stack push on iOS and Android, or pre-mounted ChartSettingsHost fallback.
  const handleOpenCharts = useCallback(() => {
    if (Platform.OS === 'ios' || Platform.OS === 'android') {
      router.push('/chart/settings');
      return;
    }
    showChartSettingsHost();
  }, []);

  const handleOpenJournal = useCallback(() => {
    openReadySettingsRoute('/settings/journal');
  }, [openReadySettingsRoute]);

  const handleOpenSecurity = useCallback(() => {
    openReadySettingsRoute('/settings/security');
  }, [openReadySettingsRoute]);

  const handleOpenMailbox = useCallback(() => {
    openReadySettingsRoute('/mail');
  }, [openReadySettingsRoute]);

  const handleOpenNews = useCallback(() => {
    openReadySettingsRoute('/news');
  }, [openReadySettingsRoute]);

  const handleToggleEnableNews = useCallback(() => {
    setEnableNews(!enableNews);
  }, [enableNews, setEnableNews]);

  const handlePrepareSecurity = useCallback(() => {
    prepareReadySettingsRoute('/settings/security');
  }, [prepareReadySettingsRoute]);

  const handleOpenSubscriptions = useCallback(() => {
    openReadySettingsRoute('/settings/subscriptions');
  }, [openReadySettingsRoute]);

  const handlePrepareSubscriptions = useCallback(() => {
    prepareReadySettingsRoute('/settings/subscriptions');
  }, [prepareReadySettingsRoute]);

  const securitySubtitle = useMemo(() => {
    if (!biometricAvailability) {
      return biometricLockEnabled ? t('Biometric Lock: On') : t('Biometric Lock');
    }

    if (biometricAvailability.available && biometricAvailability.enrolled) {
      return biometricLockEnabled ? t('Biometric Lock: On') : t('Biometric Lock: Off');
    }

    if (
      biometricAvailability.reason === 'not_enrolled'
      || (biometricAvailability.available && !biometricAvailability.enrolled)
    ) {
      return t('Biometrics not enrolled');
    }

    return t('Biometrics unavailable');
  }, [biometricAvailability, biometricLockEnabled, t]);

  const handlePrepareJournal = useCallback(() => {
    prepareReadySettingsRoute('/settings/journal');
  }, [prepareReadySettingsRoute]);

  // Opens the "Report a Bug" form via native Stack push on iOS and Android, or pre-mounted root layer fallback.
  const handleReportBug = useCallback(() => {
    primeBugReportContext('/settings');
    if (Platform.OS === 'ios' || Platform.OS === 'android') {
      router.push({ pathname: '/settings/contact-developer' });
      return;
    }
    showAboutDetailDestination('contact-developer');
  }, []);

  const handlePrepareHelp = useCallback(() => {
    prepareReadySettingsRoute('/settings/help');
  }, [prepareReadySettingsRoute]);

  const handleOpenMemoryPerformance = useCallback(() => {
    openReadySettingsRoute('/settings/memory-performance');
  }, [openReadySettingsRoute]);

  const handlePrepareMemoryPerformance = useCallback(() => {
    prepareReadySettingsRoute('/settings/memory-performance');
  }, [prepareReadySettingsRoute]);

  const handleOpenAbout = useCallback(() => {
    openReadySettingsRoute('/settings/about');
  }, [openReadySettingsRoute]);

  const handlePrepareAbout = useCallback(() => {
    prepareReadySettingsRoute('/settings/about');
  }, [prepareReadySettingsRoute]);

  /**
   * Callback triggered to open the native email client pre-filled with the customer support address.
   */
  const handleEmailSupport = useCallback(async () => {
    const mailtoUrl = buildHelpMailto({
      appName,
      appVersion,
      appBuildVersion,
      platform: Platform.OS,
      supportEmail,
    });

    try {
      await Linking.openURL(mailtoUrl);
    } catch {
      Alert.alert('Email support', `Please email ${supportEmail} from your mail app.`);
    }
  }, [appBuildVersion, appName, appVersion, supportEmail]);

  // ---- C6. Searchable Items List, Filter Logic & Search Tap Handler --------

  const SEARCHABLE_ITEMS = useMemo<SearchableSettingsItem[]>(() => {
    if (!isSearching) return [];

    return ([
      { title: 'Accounts', sub: 'Manage trading accounts', icon: 'person-circle-outline', tone: 'primary', routePath: '/settings/accounts' },
      { title: 'New Account', sub: '', icon: 'person-add-outline', tone: 'primary', routePath: '/register-entry' },
      { title: 'Economic Calender', sub: '', icon: 'calendar-outline', tone: 'primary', routePath: '/settings/economic-calendar' },
      { title: 'Interface', sub: currentLanguageNative, icon: 'globe-outline', tone: 'primary', keywords: ['Language Preference', 'Language'], routePath: '/settings/interface' },
      { title: 'Charts', sub: '', icon: 'stats-chart-outline', tone: 'primary', iconKind: 'charts', keywords: ['Chart Preferences', 'Chart Schema & Colors'], action: 'charts' },
      { title: 'Security', sub: securitySubtitle, icon: 'shield-checkmark-outline', tone: 'primary', keywords: ['Biometric', 'Biometric Lock', 'Face ID', 'Fingerprint', 'Two-Factor', '2FA', 'Authenticator'], routePath: '/settings/security' },
      { title: 'Subscriptions', sub: 'Active plans', icon: 'card-outline', tone: 'primary', keywords: ['Billing', 'Plans', 'Market Data'], routePath: '/settings/subscriptions' },
      { title: 'Mailbox', sub: 'Broker messages', icon: 'mail-outline', tone: 'primary', keywords: ['Mail', 'Inbox', 'Messages'], routePath: '/mail' },
      { title: 'News', sub: 'Market news', icon: 'newspaper-outline', tone: 'primary', keywords: ['Market News', 'Headlines', 'Feed'], routePath: '/news' },
      { title: 'Enable News', sub: enableNews ? 'On' : 'Off', icon: 'notifications-outline', tone: 'primary', keywords: ['Market News', 'News Feed', 'Disable News'], action: 'toggle-enable-news' },
      { title: 'Journal', sub: 'Activity log', icon: 'document-text-outline', tone: 'primary', routePath: '/settings/journal' },
      { title: 'Theme', sub: themeMode === 'light' ? 'Light Mode' : 'Dark Mode', icon: 'contrast-outline', tone: 'primary' },
      { title: 'Support', sub: supportEmail, icon: 'headset-outline', tone: 'secondary', action: 'support-email' },
      { title: 'Report a Bug', sub: 'Tell us what went wrong', icon: 'bug-outline', tone: 'secondary', action: 'report-bug' },
      { title: 'Memory & Performance', sub: 'RAM, Hermes & cache usage', icon: 'hardware-chip-outline', tone: 'secondary', keywords: ['RAM', 'Memory', 'Hermes', 'Heap', 'Cache', 'Storage', 'Performance', 'Diagnostics', 'GC'], routePath: '/settings/memory-performance' },
      { title: 'Help', sub: 'FAQ', icon: 'help-circle-outline', tone: 'secondary', routePath: '/settings/help' },
      { title: 'About', sub: `v${appVersion}`, icon: 'information-circle-outline', tone: 'brand', iconKind: 'about', routePath: '/settings/about' },
    ] satisfies SearchableSettingsItem[]).filter((item) => showNewAccountEntry || item.routePath !== '/register-entry');
  }, [appVersion, currentLanguageNative, enableNews, isSearching, securitySubtitle, showNewAccountEntry, supportEmail, themeMode]);

  const searchResults = useMemo(() => {
    if (!searchQuery) return SEARCHABLE_ITEMS;

    const q = searchQuery.toLowerCase();

    return SEARCHABLE_ITEMS.filter((it) => (
      it.title.toLowerCase().includes(q) ||
      it.sub.toLowerCase().includes(q) ||
      t(it.title).toLowerCase().includes(q) ||
      t(it.sub).toLowerCase().includes(q) ||
      Boolean(it.keywords?.some((kw) => kw.toLowerCase().includes(q) || t(kw).toLowerCase().includes(q)))
    ));
  }, [searchQuery, SEARCHABLE_ITEMS, t]);

  /**
   * Callback triggered when a user taps a result from the in-app settings search bar.
   */
  const handleSearchResultPress = useCallback((item: SearchableSettingsItem) => {
    if (!item.routePath && !item.action) {
      return;
    }

    if (item.action === 'toggle-enable-news') {
      handleToggleEnableNews();
      return;
    }

    setIsSearching(false);
    setSearchActive(false);
    setSearchQuery('');
    Keyboard.dismiss();

    if (item.action === 'support-email') {
      void handleEmailSupport();
      return;
    }

    if (item.action === 'report-bug') {
      handleReportBug();
      return;
    }

    if (item.action === 'charts') {
      handleOpenCharts();
      return;
    }

    if (item.routePath) {
      openReadySettingsRoute(item.routePath);
    }
  }, [handleEmailSupport, handleOpenCharts, handleReportBug, handleToggleEnableNews, openReadySettingsRoute, setSearchActive]);

  const searchBarStyle: any = themeMode === 'dark' ? {
    backgroundColor: '#1E1E1E',
    borderColor: 'rgba(255,255,255,0.12)',
    borderWidth: 1,
    borderRadius: 24,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.24,
    shadowRadius: 12,
    elevation: 4,
  } : {
    backgroundColor: 'rgba(255, 255, 255, 0.85)',
    borderColor: 'rgba(0, 0, 0, 0.08)',
    borderWidth: 1,
    borderRadius: 24,
  };

  // Formatted login-server subtitle matching the centered MT5-style profile header.
  const accountLoginServerLine = `${accountDetails?.id || '---'} - ${accountDetails?.server || t('Server')}`;

  // ---- C7. SCREEN UI (JSX) -------------------------------------------------

  return (
    <ThemeModeRenderPriorityContext.Provider
      value={isScreenFocused || pendingThemeMode !== null ? 'immediate' : 'retained'}
    >
      <Screen noBottomInset style={styles.screen}>
        {/* Borderless top header with centered "Settings" title and search toggle */}
        <View style={styles.headerWrap}>
          <AppHeader
            title={t('Settings')}
            noBorder
            paddingBottom={isSearching ? 8 : 10}
            rightActions={
              !isSearching ? (
                <FastPressable onPress={enableSearch} latencyLabel="settings.search.open" hitSlop={12}>
                  <Ionicons name="search" size={22} color={T.textMuted} />
                </FastPressable>
              ) : null
            }
          />

          {isSearching && (
            <View style={styles.searchBarWrap}>
              <View style={[styles.searchBar, searchBarStyle]}>
                <Ionicons name="search" size={20} color={T.textMuted} />

                <TextInput
                  ref={searchInputRef}
                  value={searchQuery}
                  onChangeText={setSearchQuery}
                  placeholder={t('Search settings')}
                  placeholderTextColor={themeMode === 'dark' ? 'rgba(235,235,245,0.46)' : T.textMuted}
                  style={[{ flex: 1, color: T.text, fontSize: FONT_SIZE.lg, fontWeight: FONT_WEIGHT.medium }, { outlineStyle: 'none' } as any]}
                  autoCapitalize="none"
                  returnKeyType="search"
                />

                <FastPressable onPress={disableSearch} latencyLabel="settings.search.close" hitSlop={10}>
                  <Ionicons name="close-circle" size={18} color={T.textMuted} />
                </FastPressable>
              </View>
            </View>
          )}
        </View>

        {/* Main scrollable body */}
        <ScrollView
          keyboardShouldPersistTaps="always"
          canCancelContentTouches={Platform.OS === 'ios'}
          removeClippedSubviews={Platform.OS === 'android'}
          style={styles.container}
          contentContainerStyle={styles.content}
          showsVerticalScrollIndicator={false}
          {...iosScrollPauseHandlers}
        >
          {/* Search results overlay — kept mounted alongside the main settings tree */}
          {isSearching ? (
            <View style={{ paddingHorizontal: 16 }} pointerEvents="auto">
              <View style={[styles.groupCard, styles.cardShadow, { marginTop: 8, marginHorizontal: 0 }]}>
                {searchResults.length > 0 ? searchResults.map((item, index) => {
                  const isThemeItem = item.title === 'Theme';
                  const isEnableNewsItem = item.title === 'Enable News';
                  const routePath = item.routePath;
                  const itemIconPalette = iconPalettes[item.tone];

                  return (
                    <View key={item.title}>
                      <SettingRow
                        T={T}
                        styles={styles}
                        icon={item.icon as any}
                        iconElement={item.iconKind ? customIconElements[item.iconKind] : undefined}
                        color={itemIconPalette.glyph}
                        iconBg={itemIconPalette.bg}
                        iconBorderColor={itemIconPalette.border}
                        chevronColor={rowChevronColor}
                        title={t(item.title)}
                        sub={item.sub ? t(item.sub) : item.sub}
                        rightElement={
                          isThemeItem ? (
                            <Switch
                              testID="settings-search-theme-toggle"
                              value={themeMode === 'light'}
                              onValueChange={(nextLight) => applyThemeMode(nextLight ? 'light' : 'dark')}
                              trackColor={{ false: settingsSwitchOffTrack, true: settingsSwitchTrack }}
                              thumbColor={themeMode === 'light' ? settingsAccentActive : settingsSwitchThumbInactive}
                              ios_backgroundColor={settingsSwitchOffTrack}
                              {...({
                                activeThumbColor: settingsAccentActive,
                                activeTrackColor: settingsSwitchTrack,
                                thumbTintColor: themeMode === 'light' ? settingsAccentActive : settingsSwitchThumbInactive,
                              } as any)}
                            />
                          ) : isEnableNewsItem ? (
                            <Switch
                              testID="settings-search-enable-news-toggle"
                              value={enableNews}
                              onValueChange={setEnableNews}
                              trackColor={{ false: settingsSwitchOffTrack, true: settingsSwitchTrack }}
                              thumbColor={enableNews ? settingsAccentActive : settingsSwitchThumbInactive}
                              ios_backgroundColor={settingsSwitchOffTrack}
                              {...({
                                activeThumbColor: settingsAccentActive,
                                activeTrackColor: settingsSwitchTrack,
                                thumbTintColor: enableNews ? settingsAccentActive : settingsSwitchThumbInactive,
                              } as any)}
                            />
                          ) : undefined
                        }
                        onPress={isThemeItem ? toggleThemeMode : routePath || item.action ? () => handleSearchResultPress(item) : undefined}
                        onPressIn={routePath ? () => prepareReadySettingsRoute(routePath) : undefined}
                      />

                      {index < searchResults.length - 1 && <View style={styles.dividerInner} />}
                    </View>
                  );
                }) : (
                  <View style={{ paddingTop: 60, paddingBottom: 60, alignItems: 'center' }}>
                    <Ionicons name="search-outline" size={48} color={T.borderMedium} />
                    <Text style={{ color: T.textMuted, marginTop: 16, fontSize: FONT_SIZE.xl }}>{t('No settings found matching')} "{searchQuery}"</Text>
                  </View>
                )}
              </View>
            </View>
          ) : null}

          {/* Main inset-grouped Settings content (unmounted while searching to avoid hidden card-tree RAM) */}
          {!isSearching ? (
          <View>
            {/* Card 1: Centered Active Account Header (when connected) + New Account + Economic Calendar */}
            <View style={[styles.groupCard, styles.cardShadow]}>
              {isAccountConnected ? (
                <FastPressable
                  onPress={() => openReadySettingsRoute('/settings/accounts')}
                  onPressIn={() => prepareReadySettingsRoute('/settings/accounts')}
                  pressRetentionOffset={SETTINGS_SCROLL_PRESS_RETENTION_OFFSET}
                  unstable_pressDelay={0}
                  android_ripple={{ color: themeMode === 'dark' ? 'rgba(255,255,255,0.10)' : 'rgba(15,23,42,0.06)' }}
                  latencyLabel="settings.accounts.open"
                  latencyBudgetMs={SETTINGS_REGISTER_ROUTE_LATENCY_BUDGET_MS}
                  style={({ pressed }) => [styles.accountCard, pressed && styles.accountCardPressed]}
                  accessibilityRole="button"
                >
                  {/* Top-right diagonal Demo / Real / Contest / Undefined ribbon */}
                  <View
                    style={[
                      styles.ribbonContainer,
                      { backgroundColor: accountRibbonColors.bg },
                    ]}
                  >
                    <Text
                      style={[styles.ribbonText, { color: accountRibbonColors.text }]}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.72}
                      allowFontScaling={false}
                    >
                      {t(accountEnvironmentLabel)}
                    </Text>
                  </View>

                  {/* Centered account identity stack */}
                  <View style={styles.accountProfileTextStack}>
                    <Text
                      style={styles.accName}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.82}
                    >
                      {displayAccountName}
                    </Text>

                    {displayBrokerName ? (
                      <Text style={styles.accCompany} numberOfLines={1} ellipsizeMode="tail">
                        {displayBrokerName}
                      </Text>
                    ) : null}

                    <Text
                      style={styles.accServer}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.82}
                    >
                      {accountLoginServerLine}
                    </Text>

                    <Text style={styles.accBalanceLine} numberOfLines={1}>
                      {`${displayBalance} ${displayCurrency}`}
                    </Text>
                  </View>

                  {/* Right-aligned disclosure chevron */}
                  <View style={styles.accountChevronWrap} pointerEvents="none">
                    <Ionicons name="chevron-forward" size={17} color={rowChevronColor} />
                  </View>
                </FastPressable>
              ) : null}

              {isAccountConnected ? <View style={styles.accountHeaderDivider} /> : null}

              {/* New Account row — shown when the demo broker enables registration */}
              {showNewAccountEntry ? (
                <FastPressable
                  style={({ pressed }) => [
                    styles.row,
                    pressed && styles.rowPressed,
                  ]}
                  onPress={() => openReadySettingsRoute('/register-entry')}
                  onPressIn={() => prepareReadySettingsRoute('/register-entry')}
                  pressRetentionOffset={SETTINGS_SCROLL_PRESS_RETENTION_OFFSET}
                  android_ripple={{ color: `${iconPalettes.primary.glyph}24` }}
                  unstable_pressDelay={0}
                  latencyLabel="settings.register.open"
                  latencyBudgetMs={SETTINGS_REGISTER_ROUTE_LATENCY_BUDGET_MS}
                  accessibilityRole="button"
                >
                  <View
                    style={[
                      styles.iconBox,
                      {
                        backgroundColor: iconPalettes.primary.bg,
                        borderColor: iconPalettes.primary.border,
                      },
                    ]}
                  >
                    <Ionicons name="person-add-outline" size={19} color={iconPalettes.primary.glyph} />
                  </View>

                  <View style={styles.rowTextWrap}>
                    <Text style={styles.rowTitle} numberOfLines={1}>{t('New Account')}</Text>
                  </View>

                  <View style={styles.rowRight}>
                    <Ionicons name="chevron-forward" size={16} color={rowChevronColor} />
                  </View>
                </FastPressable>
              ) : null}

              {showNewAccountEntry ? <View style={styles.dividerInner} /> : null}

              {/* Economic Calendar row */}
              <SettingRow
                T={T}
                styles={styles}
                icon="calendar-outline"
                color={iconPalettes.primary.glyph}
                iconBg={iconPalettes.primary.bg}
                iconBorderColor={iconPalettes.primary.border}
                chevronColor={rowChevronColor}
                title={t('Economic Calender')}
                sub=""
                onPress={() => openReadySettingsRoute('/settings/economic-calendar')}
                onPressIn={handlePrepareEconomicCalendar}
              />
            </View>

            {/* Card 2: Interface, Charts, Journal, Theme & One Click Trading */}
            <View style={[styles.groupCard, styles.groupCardSpaced, styles.cardShadow]}>
              <SettingRow
                T={T}
                styles={styles}
                icon="globe-outline"
                color={iconPalettes.primary.glyph}
                iconBg={iconPalettes.primary.bg}
                iconBorderColor={iconPalettes.primary.border}
                chevronColor={rowChevronColor}
                title={t('Interface')}
                sub={currentLanguageNative}
                onPress={handleOpenInterface}
                onPressIn={handlePrepareInterface}
              />

              <View style={styles.dividerInner} />

              <SettingRow
                T={T}
                styles={styles}
                iconElement={customIconElements.charts}
                color={iconPalettes.primary.glyph}
                iconBg={iconPalettes.primary.bg}
                iconBorderColor={iconPalettes.primary.border}
                chevronColor={rowChevronColor}
                title={t('Charts')}
                onPress={handleOpenCharts}
              />

              <View style={styles.dividerInner} />

              <SettingRow
                T={T}
                styles={styles}
                icon="shield-checkmark-outline"
                color={iconPalettes.primary.glyph}
                iconBg={iconPalettes.primary.bg}
                iconBorderColor={iconPalettes.primary.border}
                chevronColor={rowChevronColor}
                title={t('Security')}
                sub={securitySubtitle}
                onPress={handleOpenSecurity}
                onPressIn={handlePrepareSecurity}
              />

              <View style={styles.dividerInner} />

              <SettingRow
                T={T}
                styles={styles}
                icon="card-outline"
                color={iconPalettes.primary.glyph}
                iconBg={iconPalettes.primary.bg}
                iconBorderColor={iconPalettes.primary.border}
                chevronColor={rowChevronColor}
                title={t('Subscriptions')}
                sub={t('Active plans')}
                onPress={handleOpenSubscriptions}
                onPressIn={handlePrepareSubscriptions}
              />

              <View style={styles.dividerInner} />

              <SettingRow
                T={T}
                styles={styles}
                icon="mail-outline"
                color={iconPalettes.primary.glyph}
                iconBg={iconPalettes.primary.bg}
                iconBorderColor={iconPalettes.primary.border}
                chevronColor={rowChevronColor}
                title={t('Mailbox')}
                sub={t('Broker messages')}
                onPress={handleOpenMailbox}
              />

              <View style={styles.dividerInner} />

              <SettingRow
                T={T}
                styles={styles}
                icon="newspaper-outline"
                color={iconPalettes.primary.glyph}
                iconBg={iconPalettes.primary.bg}
                iconBorderColor={iconPalettes.primary.border}
                chevronColor={rowChevronColor}
                title={t('News')}
                sub={t('Market news')}
                onPress={handleOpenNews}
              />

              <View style={styles.dividerInner} />

              <SettingRow
                T={T}
                styles={styles}
                icon="notifications-outline"
                color={iconPalettes.primary.glyph}
                iconBg={iconPalettes.primary.bg}
                iconBorderColor={iconPalettes.primary.border}
                chevronColor={rowChevronColor}
                title={t('Enable News')}
                sub={enableNews ? t('On') : t('Off')}
                onPress={handleToggleEnableNews}
                rightElement={
                  <Switch
                    testID="settings-enable-news-toggle"
                    value={enableNews}
                    onValueChange={setEnableNews}
                    trackColor={{ false: settingsSwitchOffTrack, true: settingsSwitchTrack }}
                    thumbColor={enableNews ? settingsAccentActive : settingsSwitchThumbInactive}
                    ios_backgroundColor={settingsSwitchOffTrack}
                    {...({
                      activeThumbColor: settingsAccentActive,
                      activeTrackColor: settingsSwitchTrack,
                      thumbTintColor: enableNews ? settingsAccentActive : settingsSwitchThumbInactive,
                    } as any)}
                  />
                }
              />

              <View style={styles.dividerInner} />

              <SettingRow
                T={T}
                styles={styles}
                icon="document-text-outline"
                color={iconPalettes.primary.glyph}
                iconBg={iconPalettes.primary.bg}
                iconBorderColor={iconPalettes.primary.border}
                chevronColor={rowChevronColor}
                title={t('Journal')}
                onPress={handleOpenJournal}
                onPressIn={handlePrepareJournal}
              />

              <View style={styles.dividerInner} />

              <SettingRow
                T={T}
                styles={styles}
                icon={themeMode === 'light' ? 'sunny-outline' : 'moon-outline'}
                color={iconPalettes.primary.glyph}
                iconBg={iconPalettes.primary.bg}
                iconBorderColor={iconPalettes.primary.border}
                chevronColor={rowChevronColor}
                title={t('Theme')}
                sub={themeMode === 'light' ? t('Light Mode') : t('Dark Mode')}
                onPress={toggleThemeMode}
                rightElement={
                  <Switch
                    testID="settings-theme-toggle"
                    value={themeMode === 'light'}
                    onValueChange={(nextLight) => applyThemeMode(nextLight ? 'light' : 'dark')}
                    trackColor={{ false: settingsSwitchOffTrack, true: settingsSwitchTrack }}
                    thumbColor={themeMode === 'light' ? settingsAccentActive : settingsSwitchThumbInactive}
                    ios_backgroundColor={settingsSwitchOffTrack}
                    {...({
                      activeThumbColor: settingsAccentActive,
                      activeTrackColor: settingsSwitchTrack,
                      thumbTintColor: themeMode === 'light' ? settingsAccentActive : settingsSwitchThumbInactive,
                    } as any)}
                  />
                }
              />

              {isAccountConnected ? (
                <>
                  <View style={styles.dividerInner} />

                  <SettingRow
                    T={T}
                    styles={styles}
                    icon="flash-outline"
                    color={iconPalettes.primary.glyph}
                    iconBg={iconPalettes.primary.bg}
                    iconBorderColor={iconPalettes.primary.border}
                    chevronColor={rowChevronColor}
                    title={t('One Click Trading')}
                    sub={oneClickAccepted ? t('On') : t('Off')}
                    onPress={() => handleOneClickPreferenceChange(!oneClickAccepted)}
                    rightElement={
                      <Switch
                        value={oneClickAccepted}
                        onValueChange={handleOneClickPreferenceChange}
                        trackColor={{ false: settingsSwitchOffTrack, true: settingsSwitchTrack }}
                        thumbColor={oneClickAccepted ? settingsAccentActive : settingsSwitchThumbInactive}
                        ios_backgroundColor={settingsSwitchOffTrack}
                        {...({
                          activeThumbColor: settingsAccentActive,
                          activeTrackColor: settingsSwitchTrack,
                          thumbTintColor: oneClickAccepted ? settingsAccentActive : settingsSwitchThumbInactive,
                        } as any)}
                      />
                    }
                  />
                </>
              ) : null}
            </View>

            {/* Card 3: Support, Report a Bug, Help & About */}
            <View style={[styles.groupCard, styles.groupCardSpaced, styles.cardShadow]}>
              <SettingRow
                T={T}
                styles={styles}
                icon="headset-outline"
                color={iconPalettes.secondary.glyph}
                iconBg={iconPalettes.secondary.bg}
                iconBorderColor={iconPalettes.secondary.border}
                chevronColor={rowChevronColor}
                title={t('Support')}
                sub={supportEmail}
                onPress={handleEmailSupport}
              />

              <View style={styles.dividerInner} />

              <SettingRow
                T={T}
                styles={styles}
                icon="bug-outline"
                color={iconPalettes.secondary.glyph}
                iconBg={iconPalettes.secondary.bg}
                iconBorderColor={iconPalettes.secondary.border}
                chevronColor={rowChevronColor}
                title={t('Report a Bug')}
                sub={t('Tell us what went wrong')}
                onPress={handleReportBug}
              />

              <View style={styles.dividerInner} />

              <SettingRow
                T={T}
                styles={styles}
                icon="hardware-chip-outline"
                color={iconPalettes.secondary.glyph}
                iconBg={iconPalettes.secondary.bg}
                iconBorderColor={iconPalettes.secondary.border}
                chevronColor={rowChevronColor}
                title={t('Memory & Performance')}
                sub={t('RAM, Hermes & cache usage')}
                onPress={handleOpenMemoryPerformance}
                onPressIn={handlePrepareMemoryPerformance}
              />

              <View style={styles.dividerInner} />

              <SettingRow
                T={T}
                styles={styles}
                icon="help-circle-outline"
                color={iconPalettes.secondary.glyph}
                iconBg={iconPalettes.secondary.bg}
                iconBorderColor={iconPalettes.secondary.border}
                chevronColor={rowChevronColor}
                title={t('Help')}
                sub={t('FAQ')}
                onPress={() => openReadySettingsRoute('/settings/help')}
                onPressIn={handlePrepareHelp}
              />

              <View style={styles.dividerInner} />

              <SettingRow
                T={T}
                styles={styles}
                iconElement={customIconElements.about}
                color={iconPalettes.brand.glyph}
                iconBg={iconPalettes.brand.bg}
                iconBorderColor={iconPalettes.brand.border}
                chevronColor={rowChevronColor}
                title={t('About')}
                sub={`v${appVersion}`}
                onPress={handleOpenAbout}
                onPressIn={handlePrepareAbout}
              />
            </View>

            {/* Card 4: Logout — rendered only while an account is connected */}
            {isAccountConnected ? <View style={styles.logoutContainer}>
              <FastPressable
                style={({ pressed }) => [
                  styles.singleRowCardLogout,
                  styles.cardShadow,
                  pressed && styles.singleRowCardLogoutPressed,
                ]}
                onPress={handleLogout}
                latencyLabel="settings.logout.prompt"
                android_ripple={{ color: 'rgba(239, 68, 68, 0.16)' }}
                accessibilityRole="button"
              >
                <View
                  style={[
                    styles.iconBox,
                    {
                      backgroundColor: iconPalettes.danger.bg,
                      borderColor: iconPalettes.danger.border,
                    },
                  ]}
                >
                  <Ionicons name="log-out-outline" size={19} color={iconPalettes.danger.glyph} />
                </View>

                <Text style={[styles.rowTitleSingle, { color: settingsDanger }]}>{t('Logout')}</Text>
              </FastPressable>
            </View> : null}
          </View>
          ) : null}
          {iosTabBarBottomClearance > 0 ? <View style={{ height: iosTabBarBottomClearance }} /> : null}
        </ScrollView>

        {/* Confirmation dialog asking the user to confirm signing out of the active account. */}
        <LogoutConfirmation
          visible={Boolean(logoutConfirmationSession) && isAccountConnected && isScreenFocused}
          T={T}
          isDark={themeMode === 'dark'}
          onCancel={cancelLogout}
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
// (Kept compact without comments inside the braces so hiddenScreenWorkContract.test.ts matches.)
export function SettingsScreen() {
  const isScreenFocused = useIsFocused();
  const deferredScreenFocused = useNextFrameValue(isScreenFocused);
  return <SettingsScreenInner isScreenFocused={deferredScreenFocused} />;
}
