// ============================================================================
// FILE: AccountsScreen.tsx (folder: src/features/settings)
//
// WHAT THIS SCREEN IS:
// The "Accounts" page of the app (side menu -> Manage accounts). It shows:
// 1. a big card for the ACTIVE account (the account you are logged in to
// now): broker logo, name, balance, equity, free margin, leverage,
// floating profit/loss, login id, server, number of open trades and the
// gateway status;
// 2. a list of OTHER ACCOUNTS that were used on this phone before. Tap a
// row to open it, press "Switch" to log in to it with one tap, or hold
// (long-press) it to delete it;
// 3. header buttons: Back, Certification, "+" (add an account) and the
// three-dot menu (change password, clear saved password, delete).
//
// HOW THE FILE IS ORGANISED (from top to bottom):
// A. imports - the tools this screen uses
// B. constants and small helpers - timings, logo lookup, error checks
// C. the screen itself (AccountsScreen and AccountsScreenInner):
// C1. state and data loading
// C2. live numbers for the active card
// C3. leaving the screen and the Back button
// C4. switching to a saved account
// C5. deleting accounts and passwords, the menus
// C6. what is drawn on screen (JSX)
// D. BrokerLogoAvatar - the broker logo (or letters)
// E. styles - colours, sizes and spacing
//
// SPEED NOTE: the app keeps this screen built in the background (hidden), so
// it opens instantly from the side menu. That is why many parts check
// "isScreenFocused": while the screen is hidden it stops loading data and
// closes its popups.
//
// NOTE FOR EDITORS: several test files read this file as text and search for
// exact lines of code (for example accountsSwitchSource.test.ts,
// hiddenScreenWorkContract.test.ts and appActionLatencyContract.test.ts).
// If you rename or move code here, run those tests.
// ============================================================================
//
// ---- A. IMPORTS --------------------------------------------------------------
// In this file the name "Pressable" means FastPressable: the app's faster
// button that can react as soon as the finger touches the screen.
import { FastPressable as Pressable } from '../../ui/components/FastPressable';

/**
 * Settings Feature UI: AccountsScreen
 * 
 * Central hub for managing multiple trading accounts. Displays the active 
 * connection status (live ping/health), balances across connected accounts,
 * and handles credential management (passwords).
 */

// React itself (the library used to build the screen).
import React from 'react';

// Ionicons = the icon set (arrows, plus and so on).
import Ionicons from '@expo/vector-icons/Ionicons';

// useIsFocused = tells if this screen is the one the user is looking at now.
import { useIsFocused } from '@react-navigation/native';

// usePathname = the current page address. useRouter = moves between pages.
import { usePathname, useRouter } from 'expo-router';

// Basic React Native building blocks: spinner, alert box, Android back button,
// scrolling list, image, platform check, styles, text and boxes (View).
import { ActivityIndicator, Alert, BackHandler, FlatList, Image, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';

// Screen = the app's standard page wrapper.
import { Screen } from '../../ui/components/Screen';

// FastPressable = the app's fast button (also imported above with the name "Pressable").
import { FastPressable } from '../../ui/components/FastPressable';

// GDark / GLight = the dark and the light colour sets. ThemeColors = their type.
import { GDark, GLight, ThemeColors } from '../../ui/theme/glass';

// useMemo = remembers a calculated value until its inputs change.
import { useMemo } from 'react';

// useShallow = lets a store selector return an object without causing extra redraws.
import { useShallow } from 'zustand/shallow';

// useActiveOrDeferredThemeMode = tells if the theme is dark or light.
import { useActiveOrDeferredThemeMode } from '../../state/themeMode';

// useUserPreferences = the store with the login state, the active account and the broker.
import { useUserPreferences } from '../../state/userPreferences';

// useUIState = the store that controls popups such as this screen's bottom menu.
import { useUIState } from '../../state/uiState';

// From the saved accounts store (accounts used on this phone before):
import {
  // read the saved password of an account (from secure storage),
  getSavedAccountPassword,

  // delete the saved password of an account,
  removeSavedAccountPassword,

  // save/self-heal the saved password of an account,
  setSavedAccountPassword,

  // the saved accounts store itself,
  useSavedAccounts,

  // type: the last known numbers of a saved account (balance, equity and so on),
  type SavedAccountSnapshot,

  // type: the kind of a saved account.
  type SavedAccountType,
} from '../../state/savedAccounts';

// Writes a line into the app's Journal (the log page).
import { recordAccountJournalEvent } from '../../state/terminalJournalState';
import { registerPendingPostAuthCredentialWork } from '../../state/postAuthCredentialFlush';

// Logs in with a login id and a password.
import { signInWithCredentials } from '../../api/authSession';

// Closes the login / registration popup if it is open.
import { dismissAuthFlow } from '../trade/authFlowState';
import { InvestorReadOnlyLoginModal, useInvestorReadOnlyLoginConfirm } from '../auth/InvestorReadOnlyLoginModal';

// After a login, fills in the account name and server name in the background.
import { enrichSignedInAccountProfile } from '../../api/authSessionProfile';

// Tells if a login error happened only because the request was cancelled.
import { isLoginRequestAbortedError } from '../../api/auth';

// Remove passwords and tokens from text before it is written to logs.
import { redactAuthPayload, redactSensitiveString } from '../../api/authRedaction';

// Read, delete and write values in the phone's secure (encrypted) storage.
import { getSecureItemAsync, removeSecureItemAsync, setSecureItemAsync } from '../../utils/secureStorage';

// Updates or removes the remembered password in the Login screen's auto-fill.
import {
  clearSavedLoginPassword,
  removeSavedLoginCredentialsIfMatching,
  saveSavedLoginCredentials,
} from '../../state/savedLoginCredentials';

// fmt = number formatting helpers (for example a price with 2 decimals).
import { fmt } from '../../utils/format';

// The bottom sheet used to change the master or the investor password.
import { ChangePasswordSheet } from './ChangePasswordSheet';

// The certification popup (ribbon button in the header).
import { CertificationDialog } from './CertificationDialog';

// The menu that slides up from the bottom (the "action sheet").
import { ActionSheet } from '../../ui/components/ActionSheet';


// Data hooks: they load data from the server and keep it in a cache.
// useAccountDetails = the details of one account.
// ── API Integration: fetches live account + broker data for active card ──
import { useAccountDetails } from '../../query/accounts';

// useBrokerConfig = the broker's settings (name, server name, logo).
// useBrokerServers = the list of all broker servers.
import { useBrokerConfig, useBrokerServers } from '../../query/broker';
import { isLocalBridgePlaceholderLogoUrl } from '../../api/superAdminBrokerLogos';

// useHealth = checks if the gateway (the app's backend) is healthy.
import { useHealth } from '../../query/health';

// useSafeAreaInsets = the size of the phone's notch / status bar, so the header is not hidden under
// it.
import { useSafeAreaInsets } from 'react-native-safe-area-context';

// Live account numbers that arrive over the WebSocket (a live connection to the server).
import { useLiveAccountState } from '../../state/liveAccountState';

// The list of open positions (open trades).
import { isRenderablePositionSymbol } from '../../state/positionsMapper';
import { usePositionsState } from '../../state/positionsState';
import { dedupePositionsById } from '../../state/positionsState.helpers';

// The trading store (it also holds account numbers).
import { useTradingState } from '../../state/tradingState';

// useMarketData = the latest prices of some symbols.
import { useMarketData } from '../../query/websocket';

// useWatchlistLiveQuotes = keeps the prices of some symbols fresh while it is active.
import { useWatchlistLiveQuotes } from '../quotes/useLiveQuotes';

// Helpers shared with the Trade screen to build the account summary numbers:
import {
  // builds the summary (balance, equity, margin and so on),
  buildTradeAccountSummary,

  // picks the floating profit/loss,
  resolveRenderableTradeAccountSummary,

  // picks equity-basis floating P/L (excludes already-debited entry commission),
  resolveTradeEquityFloatingPnl,

  // makes the final numbers ready to show.
  resolveTradeFloatingPnl,

  // returns account-level total_swap only when unhydrated floating excludes it.
  resolveUnhydratedTotalSwap,
} from '../trade/accountSummary';

// useTranslation gives t(), which translates a text into the user's language.
import { useTranslation } from '../../i18n/useTranslation';

// Translates standard account names like "Demo" or "Real".
import { translateAccountCardName } from '../../i18n/translations';

// useDeferredActiveFlag = a true/false flag that turns on after a short wait.
import { useDeferredActiveFlag } from '../../hooks/useDeferredActiveFlag';
import { useAppForeground } from '../../hooks/useAppForeground';
import { isActiveSessionInvestorReadOnly, useInvestorReadOnlySession } from '../../hooks/useInvestorReadOnlySession';

// runImmediateAction = runs a tap action at once and measures how fast it was.
import { runImmediateAction } from '../../utils/actionLatency';
import { resolveAccountCurrencyDigits } from '../../utils/accountCurrency';

// bootstrapApp = loads all data of an account after a login (positions, history and so on).
import { bootstrapApp } from '../../services/bootstrapApp';

// Account kind (demo / real / contest) helpers:
import {
  // builds the key "broker:login" under which the account kind is stored,
  buildAccountEnvironmentKey,

  // merges new account-kind information with the old one in a safe way,
  mergeAccountEnvironment,

  // type: the stored account kind of one account,
  type AccountEnvironmentState,

  // type: where that account kind came from.
  type AccountEnvironmentSource,
} from '../../domain/accountType';

// Type: one trading account as the app uses it.
import type { TradingAccount } from '../../api/accounts';

// checkBrokerServerHealth = asks a broker server if it is alive.
// getBrokerDirectory = fetches the approved broker server directory on cold-cache fallback.
// getBrokerDirectoryForBroker = warms the single-flight broker directory cache before session commit.
// switchTcpBroker = pre-warms the local Binary TCP bridge for cross-broker switches.
// BrokerServer = one row of the broker list (a type).
import { checkBrokerServerHealth, getBrokerDirectory, getBrokerDirectoryForBroker, switchTcpBroker, type BrokerServer } from '../../api/broker';
import { getPublicBrokerContext, type PublicBrokerContext } from '../../state/publicBrokerContext';

// Helpers that work with broker server addresses:
import {
  // tells if a server address belongs to an API address,
  isBrokerServerUrlForApiBase,

  // cleans a server address into one standard form,
  normalizeBrokerServerUrl,

  // reads a broker row and returns its checked addresses (endpoints),
  resolveBrokerEndpointSet,

  // turns an API address into the server's main (root) address.
  toBrokerServiceRoot,
} from '../../api/brokerRouting';

// The health-check memory (see savedAccountSwitchHealthCache.ts).
import { createSavedAccountSwitchHealthCache } from './savedAccountSwitchHealthCache';

// Navigation helpers:
import {
  // go back safely (with a fallback page when there is nothing to go back to),
  safeRouterBack,

  // go back only after the next frame was drawn (this feels faster).
  scheduleBackNavigationAfterVisualFrame,
} from '../../utils/navigation';

// The side-menu "destination host" is the layer that keeps this screen alive:
import {
  // hide that layer,
  hideSidebarDestination,

  // the controller of that layer.
  sidebarDestinationController,
} from '../../ui/components/sidebarDestinationHostController';

// Tells when a hidden screen may build its content in the background.
import { useRetainedRouteContentReady } from '../../ui/components/DeferredRouteMount';

// The Brokers page "launch cover" is a ready-made picture of the Brokers page,
// shown at once while the real page opens:
import {
  // hide the cover,
  hideBrokersLaunch,

  // open the real Brokers page after the cover was drawn,
  scheduleBrokersLaunchNavigation,

  // show the cover.
  showBrokersLaunch,
} from './brokersLaunchController';
import { preloadBrokersScreen } from './BrokersScreen/brokersScreenPreload';

// The session coordinator: the only code allowed to change the logged-in session.
import {
  // asks for permission before a new login may replace the session,
  authorizeBrokerSessionCommit,

  // gives that permission back (cancel),
  cancelBrokerSessionCommitAuthorization,

  // saves the new session (tokens and server addresses),
  commitBrokerSession,

  // tells if a save failed only because a newer login started,
  isStaleBrokerSessionCommitError,

  // logs out,
  logoutBrokerSession,

  // type: the permission object.
  type BrokerSessionCommitAuthorization,
} from '../../services/brokerSessionCoordinator';

// Reads the identity of a session (broker, login and version).
import { getActiveBrokerSessionProvenance } from '../../state/activeBrokerSession';

// Picks the broker name and the server name to show (see accountBrokerLabels.ts).
import { resolveAccountBrokerLabels } from './accountBrokerLabels';

// Account badge helpers (see SettingsScreen/accountEnvironmentBadge.ts):
import {
  // the colours for the current theme,
  resolveAccountEnvironmentBadgeTheme,

  // the badge kind of a saved account,
  resolveSavedAccountEnvironmentForDisplay,

  // the badge kind of the active account,
  resolveSettingsAccountEnvironment,

  // the table of all badges.
  SETTINGS_ACCOUNT_ENVIRONMENT_BADGES,
} from './SettingsScreen/accountEnvironmentBadge';
import { useIosScrollPauseHandlers } from '../../utils/iosScrollPauseState';
import { scheduleAfterVisualFrame } from '../../utils/afterVisualFrame';
import { FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/typography';

// ---- B. CONSTANTS AND SMALL HELPERS -------------------------------------------
// The message shown when the broker says that a saved account does not exist any more.
const ACCOUNT_SWITCH_ACCOUNT_MISSING_MESSAGE =
  'Account does not exist on this broker anymore. It was removed from this device.';

// How long (in ms) to wait for the Brokers page to close before forcing the way back.
const ACCOUNTS_BROKER_RETURN_FALLBACK_MS = 700;

// isBrokerFlowRoute: true when the page address is one of the "add account" pages
// (the Brokers list, the broker detail page or the registration pages).
const isBrokerFlowRoute = (pathname: string) => (
  pathname === '/settings/brokers'
  || pathname === '/settings/broker-detail'
  || pathname === '/register-entry'
  || pathname === '/register'
);

// ---- AccountsActionSheetHost --------------------------------------------------
// A very small component that only draws this screen's bottom menu (action sheet).
// It is separate so that opening or closing the menu redraws only this small part.
/**
 * Accounts can render outside the tabs stack, so its sheet stays local. Keep
 * the scoped-store subscription inside this tiny host: opening or closing the
 * menu must not reconcile the account cards and their FlatList.
 */
const AccountsActionSheetHost = React.memo(function AccountsActionSheetHost() {
  // The current menu settings from the UI store (null = the menu is closed).
  const actionSheet = useUIState((state) => state.scopedActionSheets.settingsAccounts);

  // The function that closes the menu.
  const hideAccountsActionSheet = useUIState((state) => state.hideAccountsActionSheet);

  // Defer mounting the heavy hidden <ActionSheet /> tree until after Accounts paints its
  // opening frame so pushing /settings/accounts never blocks on ActionSheet setup, while
  // still mounting synchronously on the exact tap frame if the user opens ⋮ immediately.
  const [hostReady, setHostReady] = React.useState(() => actionSheet !== null);

  React.useEffect(() => {
    if (actionSheet !== null) {
      setHostReady(true);
      return;
    }
    if (hostReady) {
      return;
    }
    return scheduleAfterVisualFrame(() => {
      setHostReady(true);
    });
  }, [actionSheet, hostReady]);

  if (!hostReady && actionSheet === null) {
    return null;
  }

  // Draw the menu. Every setting is passed on from the store.
  return (
    <ActionSheet

      // visible when there are menu settings,
      visible={actionSheet !== null}
      title={actionSheet?.title}
      titleAlign={actionSheet?.titleAlign}
      compactText={actionSheet?.compactText}
      presentation={actionSheet?.presentation}
      showActionIcons={actionSheet?.showActionIcons}

      // the buttons inside the menu (an empty list when it is closed),
      actions={actionSheet?.actions ?? []}

      // tell the store when the user closes the menu,
      onClose={hideAccountsActionSheet}
      searchable={actionSheet?.searchable}
      searchPlaceholder={actionSheet?.searchPlaceholder}
      detent={actionSheet?.detent}
      minimumTopInset={actionSheet?.minimumTopInset}
      instantOpen={actionSheet?.instantOpen}
      entryMotion={actionSheet?.entryMotion}
      visualKey={actionSheet?.visualKey}
      runActionAfterClose={actionSheet?.runActionAfterClose}
      androidKeyboardAvoidance={actionSheet?.androidKeyboardAvoidance}
      keepFullHeightOnKeyboard={actionSheet?.keepFullHeightOnKeyboard}
    />
  );
});

// How long (in ms) to wait after the screen is focused before loading its data. 0 = no wait.
const ACCOUNTS_SCREEN_DATA_DELAY_MS = 0;

// How long (in ms) to wait before building the hidden screen's body. 0 = at once.
// The sidebar host keeps this screen mounted from boot. Prewarm its visual
// body and run the account queries once while it is still hidden, so the
// first "Manage accounts" open shows real content instead of loading UI.
// Hosted sidebar destination: body mounts immediately; data still prewarms early.
const ACCOUNTS_BODY_PREWARM_DELAY_MS = 0;

// Data warm-up: start loading account data 800 ms after the app starts, even while hidden,
const ACCOUNTS_DATA_PREWARM_DELAY_MS = 800;

// and stop that warm-up 15 seconds later.
const ACCOUNTS_DATA_PREWARM_WINDOW_MS = 15000;

// A good broker health check is trusted for 30 seconds (see the health-check memory).
const ACCOUNT_SWITCH_BROKER_WARM_TTL_MS = 30_000;

// Type: the live account numbers this screen keeps a copy of while it is hidden.
type RetainedAccountsLiveMetrics = Pick<
  ReturnType<typeof useLiveAccountState.getState>,
  'login' | 'balance' | 'credit' | 'total_swap' | 'equity' | 'margin_free' | 'floating' | 'metricFlags' | 'staleMetricFlags' | 'margin' | 'margin_level' | 'currency' | 'currency_digits'
>;

// Type: the open positions (and the login they belong to) kept while hidden.
type RetainedAccountsPositions = Pick<
  ReturnType<typeof usePositionsState.getState>,
  'positions' | 'hydratedLogin'
>;

// schedulePostAccountSwitchWork: runs some work AFTER the next screen frame was drawn.
// Used after an account switch, so the user first sees the result and then the slow work runs.
const schedulePostAccountSwitchWork = (work: () => void) => {
  // The work runs in a timer that is started after the frame.
  const runAfterFrame = () => setTimeout(work, 0);

  // If the app can wait for the next frame,
  if (typeof globalThis.requestAnimationFrame === 'function') {
    // wait for the frame, then start the timer.
    globalThis.requestAnimationFrame(runAfterFrame);
    return;
  }

  // Otherwise just start the timer.
  setTimeout(work, 0);
};

// Cleans a login id for comparing: it only removes spaces (the id stays text).
const normalizeSwitchLogin = (login: string) => login.trim();

// formatBrokerInitials: makes 1 or 2 letters from a broker name, used when there is no logo.
// Example: "ORRNN Markets" gives "OM".
const formatBrokerInitials = (name: string) => {
  // Split the name into words:
  const words = name

    // change every sign that is not a letter, a digit or a space into a space,
    .replace(/[^a-zA-Z0-9\s]/g, ' ')

    // trim both ends,
    .trim()

    // split on spaces,
    .split(/\s+/)

    // and drop empty pieces.
    .filter(Boolean);

  // No words at all: show "BR" (short for broker).
  if (words.length === 0) return 'BR';

  // Otherwise:
  return words

    // take the first two words,
    .slice(0, 2)

    // take the first letter of each word, in capital,
    .map((word) => word[0]?.toUpperCase() ?? '')

    // join them,
    .join('')

    // and keep at most two letters ("BR" if nothing is left).
    .slice(0, 2) || 'BR';
};

// Type: four lookup tables used to find a broker logo address:
type BrokerLogoIndex = {
  // by broker id,
  byBrokerId: Map<string, string>;

  // by server address,
  byServerUrl: Map<string, string>;

  // by broker name,
  byBrokerName: Map<string, string>;

  // by server name.
  byServerName: Map<string, string>;
};

// Type: what we know about an account's broker, used to look up its logo. Every field may be
// missing.
type BrokerLogoIdentity = {
  brokerId?: string | null;
  serverUrl?: string | null;
  brokerName?: string | null;
  serverName?: string | null;
};

// Cleans a logo address: a missing value becomes empty text, spaces are trimmed.
// In Expo Go on iOS/LAN/tunnel, rewrites 127.0.0.1:18404 image URLs via the active dev proxy.
const normalizeBrokerLogoUrl = (logoUrl?: string | null) => {
  const trimmed = String(logoUrl ?? '').trim();
  if (!trimmed) return '';
  const rewriter = (
    globalThis as unknown as { __rtx5RewriteBridgeHttpUrl?: (value: string) => string }
  ).__rtx5RewriteBridgeHttpUrl;
  return typeof rewriter === 'function' ? rewriter(trimmed) : trimmed;
};

// Cleans a broker id: trimmed and lower-case.
const normalizeBrokerLogoBrokerId = (brokerId?: string | null) =>
  String(brokerId ?? '').trim().toLowerCase();

// Cleans a name for lookups: trimmed, lower-case, dashes and underscores become
// spaces, and many spaces become one.
const normalizeBrokerLogoLookupText = (value?: string | null) =>
  String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ');

// addBrokerLogoLookup: puts a logo into one lookup table, under a cleaned name.
const addBrokerLogoLookup = (
  map: Map<string, string>,
  candidate: string | null | undefined,
  logoUrl: string,
) => {
  // Clean the name; it is the key in the table.
  const key = normalizeBrokerLogoLookupText(candidate);

  // Only when the key is not empty and the table does not have it yet (the first logo wins),
  if (key && !map.has(key)) {
    // store the logo under that key.
    map.set(key, logoUrl);
  }
};

// findBrokerLogoLookup: tries several names one by one and returns the first logo found.
const findBrokerLogoLookup = (
  map: Map<string, string>,
  ...candidates: Array<string | null | undefined>
) => {
  // Try each name in order.
  for (const candidate of candidates) {
    // Clean it.
    const key = normalizeBrokerLogoLookupText(candidate);

    // Look it up (only when it is not empty).
    const logoUrl = key ? map.get(key) : undefined;

    // Found: return it.
    if (logoUrl) return logoUrl;
  }

  // Nothing found: return empty text.
  return '';
};

// Shared empty index and WeakMap cache so reopening Accounts reuses the parsed
// broker logo tables in O(1) instead of re-parsing URLs on every screen push.
const EMPTY_BROKER_LOGO_INDEX: BrokerLogoIndex = {
  byBrokerId: new Map(),
  byServerUrl: new Map(),
  byBrokerName: new Map(),
  byServerName: new Map(),
};
const brokerLogoIndexCache = new WeakMap<readonly BrokerServer[], BrokerLogoIndex>();

// Skip shared loopback bridge URLs (`127.0.0.1` / `localhost`) so multiple brokers
// routed through the local Binary TCP bridge never collide onto the first broker's logo.
const isLoopbackLogoUrl = (url: string): boolean => {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === '127.0.0.1' || host === 'localhost' || host === '::1';
  } catch {
    return /(^|\/\/)(127\.0\.0\.1|localhost)(:|\/|$)/i.test(url);
  }
};

// ---- buildBrokerLogoIndex -----------------------------------------------------
// Builds the four logo lookup tables from the broker list.
const buildBrokerLogoIndex = (brokerServers?: readonly BrokerServer[]): BrokerLogoIndex => {
  if (!brokerServers || brokerServers.length === 0) {
    return EMPTY_BROKER_LOGO_INDEX;
  }
  const cached = brokerLogoIndexCache.get(brokerServers);
  if (cached) {
    return cached;
  }

  // Create the four empty tables.
  const byBrokerId = new Map<string, string>();
  const byServerUrl = new Map<string, string>();
  const byBrokerName = new Map<string, string>();
  const byServerName = new Map<string, string>();

  // Go through every broker server row.
  for (const broker of brokerServers) {
    // Skip servers that are switched off.
    if (broker.enabled === false) continue;

    // Clean the logo address of this row.
    const logoUrl = normalizeBrokerLogoUrl(broker.logo_url);

    // Skip rows without a logo.
    if (!logoUrl) continue;

    // Store the logo under the broker id (the first logo of a broker wins).
    const brokerId = normalizeBrokerLogoBrokerId(broker.broker_id);
    if (brokerId && !byBrokerId.has(brokerId)) {
      byBrokerId.set(brokerId, logoUrl);
    }

    // In the "broker name" table: store it under the broker id and the broker name.
    addBrokerLogoLookup(byBrokerName, broker.broker_id, logoUrl);
    addBrokerLogoLookup(byBrokerName, broker.broker_name, logoUrl);

    // In the "server name" table: store it under the server name and the domain names.
    addBrokerLogoLookup(byServerName, broker.server, logoUrl);
    addBrokerLogoLookup(byServerName, broker.server_domain, logoUrl);
    addBrokerLogoLookup(byServerName, broker.services_domain, logoUrl);
    addBrokerLogoLookup(byServerName, broker.domain_name, logoUrl);

    // All the addresses this server may be known by:
    const serverCandidates = [
      // the checked API address (empty when the row is not valid),
      (() => {
        const resolution = resolveBrokerEndpointSet(broker);
        return resolution.ok ? resolution.endpoints.apiBase : '';
      })(),

      // then the server address, the market API address and the domain fields.
      broker.server_url,
      broker.market_api_url,
      broker.domains?.services,
      broker.services_domain,
      broker.domains?.server,
      broker.server_domain,
      broker.domains?.domain_name,
      broker.domain_name,
    ];

    // For each address:
    for (const candidate of serverCandidates) {
      // clean it,
      const normalizedServerUrl = normalizeBrokerServerUrl(candidate);

      // and store the logo under the cleaned address (the first one wins).
      if (normalizedServerUrl && !isLoopbackLogoUrl(normalizedServerUrl) && !byServerUrl.has(normalizedServerUrl)) {
        byServerUrl.set(normalizedServerUrl, logoUrl);
      }

      // Also store it under the server's main (root) address.
      // Index both service root and REST base so saved accounts match either form.
      const serviceRoot = toBrokerServiceRoot(normalizedServerUrl || candidate);
      if (serviceRoot && !isLoopbackLogoUrl(serviceRoot) && !byServerUrl.has(serviceRoot)) {
        byServerUrl.set(serviceRoot, logoUrl);
      }
    }
  }

  // Return and cache the four tables.
  const built: BrokerLogoIndex = { byBrokerId, byServerUrl, byBrokerName, byServerName };
  brokerLogoIndexCache.set(brokerServers, built);
  return built;
};

// ---- resolveAccountBrokerLogoUrl ----------------------------------------------
// Finds the best logo for an account.
const resolveAccountBrokerLogoUrl = (
  // logoIndex = the four tables. identity = what we know about the account's broker.
  logoIndex: BrokerLogoIndex,
  identity: BrokerLogoIdentity,

  // preferredLogoUrls = logos we already have (for example a saved one). Used as fallback
  // when the live Super Admin broker directory has not supplied a newer logo for this broker.
  ...preferredLogoUrls: Array<string | null | undefined>
) => {
  // 1. Prefer the live broker directory logo by broker id first so Super Admin logo
  // updates reflect immediately instead of staying stuck on an older saved logo.
  const brokerLogo = logoIndex.byBrokerId.get(normalizeBrokerLogoBrokerId(identity.brokerId));
  if (brokerLogo) return brokerLogo;

  // 2. Next use the first non-placeholder saved/config preferred logo.
  for (const preferredLogoUrl of preferredLogoUrls) {
    const logoUrl = normalizeBrokerLogoUrl(preferredLogoUrl);
    if (logoUrl && !isLocalBridgePlaceholderLogoUrl(logoUrl)) return logoUrl;
  }

  // 3. Look it up by server address.
  const normalizedServerUrl = normalizeBrokerServerUrl(identity.serverUrl);
  const serverLogo = normalizedServerUrl ? logoIndex.byServerUrl.get(normalizedServerUrl) : '';
  if (serverLogo) return serverLogo;

  // 4. Look it up by broker name (or the broker id written as a name).
  const brokerNameLogo = findBrokerLogoLookup(
    logoIndex.byBrokerName,
    identity.brokerName,
    identity.brokerId,
  );

  if (brokerNameLogo) return brokerNameLogo;

  // 5. Look it up by server name (or the server address). Empty text when nothing is found.
  return findBrokerLogoLookup(
    logoIndex.byServerName,
    identity.serverName,
    identity.serverUrl,
  );
};

// ---- isMissingSavedAccountSwitchError -----------------------------------------
// Tells if a login error means "this account does not exist on the broker any more".
const isMissingSavedAccountSwitchError = (error: unknown) => {
  // Read the HTTP status code from the error, when it has one (0 when not).
  const statusCode = typeof error === 'object' && error !== null && 'statusCode' in error
    ? Number((error as { statusCode?: unknown }).statusCode)
    : 0;

  // Read the error message as text.
  const message = error instanceof Error ? error.message : String(error ?? '');

  // Make it lower-case, so the compare ignores capital letters.
  const normalizedMessage = message.toLowerCase();

  // It is "missing" when the status is 404, or when the message says so in one of these ways.
  return (
    statusCode === 404 ||
    normalizedMessage.includes('account not found') ||
    normalizedMessage.includes('account does not exist') ||
    normalizedMessage.includes('account no longer exists') ||
    normalizedMessage.includes('login not found') ||
    normalizedMessage.includes('user not found')
  );
};

// Type: one row in the "Other Accounts" list.
type OtherAccountRow = {
  // key = "broker:login", a unique name for the row,
  key: string;

  // login = the account login id,
  login: string;

  // name = the account name,
  name: string;

  // brokerId = the id of the broker,
  brokerId: string;

  // server = the saved server name,
  server: string;

  // pre-resolved display server label (computed once inside `otherRows` memo so `SecondaryAccountCardRow` memo hits),
  serverLabel: string;

  // serverUrl = the saved server address,
  serverUrl: string;

  // logoUrl = the broker logo address,
  logoUrl: string;

  // accountType = the saved account kind (demo / real / contest / unknown),
  accountType: SavedAccountType;

  // accountEnvironmentSource = where that kind came from,
  accountEnvironmentSource: AccountEnvironmentSource;

  // rawGroup = the broker's group name, when it was saved,
  rawGroup?: string;

  // hasSavedCredentials = true when a password is saved, so the one-tap switch can work,
  hasSavedCredentials: boolean;

  // snapshot = the last known numbers of this account (or null),
  snapshot: SavedAccountSnapshot | null;

  // liveAccount = live numbers of this account. It is always null today (only saved data is shown).
  liveAccount: TradingAccount | null;
};

// Type: which account the delete popup is about: the current one, or a saved row.
type DeleteAccountTarget =
  | { type: 'current' }
  | { type: 'saved'; row: OtherAccountRow };

// ---- buildSavedAccountSnapshot ------------------------------------------------
// Copies the numbers of an account into a "snapshot" that is saved on the phone.
const buildSavedAccountSnapshot = (
  account: TradingAccount,

  // openPositionsCount = the number of open trades, when we know it.
  openPositionsCount?: number,
): SavedAccountSnapshot => ({
  balance: account.balance,
  equity: account.equity,
  freeMargin: account.freeMargin,
  leverage: account.leverage,
  floatingPnl: account.floatingPnl,

  // Use the given count of open trades, or the one from the account.
  openPositions: openPositionsCount ?? account.openPositions,
  currency: account.currency,
  updatedAt: account.updatedAt,
});

// ---- areSavedAccountSnapshotsEqual --------------------------------------------
// True when two snapshots have exactly the same numbers. Used to skip saving when nothing changed.
const areSavedAccountSnapshotsEqual = (
  left: SavedAccountSnapshot | undefined,
  right: SavedAccountSnapshot,
) => {
  // There is no old snapshot: they are not equal.
  if (!left) return false;

  // Compare every field.
  return left.balance === right.balance
    && left.equity === right.equity
    && left.freeMargin === right.freeMargin
    && left.leverage === right.leverage
    && left.floatingPnl === right.floatingPnl
    && left.openPositions === right.openPositions
    && left.currency === right.currency
    && left.updatedAt === right.updatedAt;
};

// ============================================================================
// C. THE SCREEN
// AccountsScreen = the version used when the screen is opened as a normal page.
// It asks the navigator if the page is focused and passes that to the real
// screen, AccountsScreenInner. There are no comments inside this small
// function because a test checks its exact text.
// ============================================================================
/**
 * Allows the user to manage their trading accounts, switch between them, and add new ones.
 * Route entry point — the body lives in AccountsScreenInner so the sidebar
 * destination host can retain the same view with an externally driven focus flag.
 */
export function AccountsScreen() {
  const isScreenFocused = useIsFocused();
  return <AccountsScreenInner isScreenFocused={isScreenFocused} />;
}

// ---- AccountsScreenInner ------------------------------------------------------
// The real screen. The side-menu layer also uses it directly and tells it if it is visible.
// React.memo = redraw only when isScreenFocused changes (or the screen's own state changes).
export const AccountsScreenInner = React.memo(function AccountsScreenInner({
  // isScreenFocused = true while the user is looking at this screen.
  isScreenFocused,
}: {
  isScreenFocused: boolean;
}) {
  // ---- C1. STATE AND DATA LOADING ------------------------------------------------
  // The router, used to move between pages.
  const router = useRouter();

  // The current page address.
  const pathname = usePathname();

  // A ref is a "box" that keeps a value between redraws without causing a redraw.
  // This one holds the newest page address.
  const pathnameRef = React.useRef(pathname);

  // True while a Back press waits for the Brokers page to close.
  const pendingBrokerReturnCloseRef = React.useRef(false);

  // The timer of that wait (null when there is none).
  const pendingBrokerReturnTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  // True while this screen is mounted (exists). Used to skip updates after it is gone.
  const accountsMountedRef = React.useRef(true);

  // True while an account switch is running, to block a second one.
  const accountSwitchInFlightRef = React.useRef(false);

  // The current switch attempt: its permission and its cancel controller.
  const activeAccountSwitchAttemptRef = React.useRef<{
    authorization: BrokerSessionCommitAuthorization;
    controller: AbortController;
  } | null>(null);

  // Keep the box up to date with the newest page address on every draw.
  pathnameRef.current = pathname;

  // Details of the logged-in account (id, name, server and tokens).
  const accountDetails = useUserPreferences((s) => s.accountDetails);

  // The function that opens this screen's bottom menu.
  const showAccountsActionSheet = useUIState((s) => s.showAccountsActionSheet);

  // The theme (dark or light). While the screen is hidden, a theme change may be
  // applied a little later (up to 960 ms), so hidden work stays small.
  const accountsThemeMode = useActiveOrDeferredThemeMode(isScreenFocused, 960);

  // True in dark theme.
  const isDark = accountsThemeMode === 'dark';

  // The kind of the active account (demo / real / contest / unknown).
  const activeAccountType = useUserPreferences((s) => s.accountType);

  // Where that kind came from.
  const activeAccountEnvironmentSource = useUserPreferences((s) => s.accountEnvironmentSource);

  // The list of saved accounts.
  const savedAccounts = useSavedAccounts((s) => s.accounts);
  const savedAccountsHydrated = useSavedAccounts((s) => s.hasHydrated);

  // The function that adds or updates a saved account.
  const upsertSavedAccount = useSavedAccounts((s) => s.upsertAccount);

  // The function that removes a saved account.
  const removeSavedAccount = useSavedAccounts((s) => s.removeAccount);

  // T = the colour set of the current theme.
  const T = isDark ? GDark : GLight;

  // t() = the translate function.
  const { t } = useTranslation();

  // The size of the phone's top area (notch, status bar).
  const insets = useSafeAreaInsets();

  // Build the styles again only when the theme or the top size changes.
  const styles = useMemo(() => makeStyles(T, isDark, insets.top), [T, isDark, insets.top]);

  // Becomes true after the first frame was drawn. Data loading waits for it.
  const [firstPaintReady, setFirstPaintReady] = React.useState(false);
  const investorLoginConfirm = useInvestorReadOnlyLoginConfirm();

  // hostBodyReady = true when the hidden screen may build its body in the background.
  // Match the mounted Trade tab: prepare the complete native body before the
  // drawer tap, then reveal an already-built layer. Queries, sockets, broker
  // warmups, and overlays remain gated by isScreenFocused below.
  const hostBodyReady = useRetainedRouteContentReady(
    isScreenFocused, ACCOUNTS_BODY_PREWARM_DELAY_MS,
  );

  // Draw the body when the screen is visible, or when it may be built in the background.
  const showAccountsBody = isScreenFocused || hostBodyReady;

  // After the first frame was drawn, set firstPaintReady to true.
  React.useEffect(() => {
    // Set to true when the screen is removed, so a late callback does nothing.
    let cancelled = false;

    // The id of the waiting frame (null when there is none).
    let frameId: number | null = null;

    // markReady: sets firstPaintReady to true, unless it was cancelled.
    const markReady = () => {
      if (!cancelled) {
        setFirstPaintReady(true);
      }
    };

    // If the app can wait for a frame,
    if (typeof globalThis.requestAnimationFrame === 'function') {
      // wait for the next frame, then mark ready.
      frameId = globalThis.requestAnimationFrame(markReady);
    } else {
      // Otherwise use a 16 ms timer (about one frame).
      const timerId = setTimeout(markReady, 16);

      // Clean-up for the timer case: cancel and stop the timer.
      return () => {
        cancelled = true;
        clearTimeout(timerId);
      };
    }

    // Clean-up for the frame case: cancel and stop the waiting frame.
    return () => {
      cancelled = true;
      if (frameId !== null) {
        globalThis.cancelAnimationFrame?.(frameId);
      }
    };

  // The empty list means: run this only once, when the screen is first built.
  }, []);

  // isLoggedIn = true when a user is logged in.
  // ── GET /account/{login} — the session's trading account ──
  // (`GET /accounts` returns 403 for traders under contract v3 and is not called.)
  const isLoggedIn = useUserPreferences((s) => s.isLoggedIn);

  // focusDataActive = load data only when logged in, visible, and after the first frame.
  const focusDataActive = useDeferredActiveFlag(
    isLoggedIn && isScreenFocused && firstPaintReady,
    ACCOUNTS_SCREEN_DATA_DELAY_MS,
  );

  // True during the short warm-up window after the app starts.
  // Bounded boot prewarm: fill the react-query caches once while hidden so
  // the first open paints real account data. After the window closes, focus
  // is the only thing that can activate these queries again.
  const [dataPrewarmWindowActive, setDataPrewarmWindowActive] = React.useState(false);

  // Open and close that window with two timers.
  React.useEffect(() => {
    // Timer 1: open the window after 800 ms.
    const startTimer = setTimeout(
      () => setDataPrewarmWindowActive(true),
      ACCOUNTS_DATA_PREWARM_DELAY_MS,
    );

    // Timer 2: close it 15 seconds later.
    const stopTimer = setTimeout(
      () => setDataPrewarmWindowActive(false),
      ACCOUNTS_DATA_PREWARM_DELAY_MS + ACCOUNTS_DATA_PREWARM_WINDOW_MS,
    );

    // Clean-up: stop both timers.
    return () => {
      clearTimeout(startTimer);
      clearTimeout(stopTimer);
    };
  }, []);

  // Data is loaded while the screen is in use, or during the warm-up window.
  const appForeground = useAppForeground();
  const screenDataActive = focusDataActive || (isLoggedIn && dataPrewarmWindowActive);

  // The id of the active broker.
  // ── GET /broker/config — broker name and server name ──
  const brokerId = useUserPreferences((s) => s.brokerId);

  // The address of the active broker server.
  const brokerServerUrl = useUserPreferences((s) => s.brokerServerUrl);

  // The saved logo of the active broker.
  const brokerLogoUrl = useUserPreferences((s) => s.brokerLogoUrl);

  // Load the broker settings (only while data is active).
  const { data: brokerConfig } = useBrokerConfig(brokerId, screenDataActive);

  // Load the list of all broker servers (only while data is active).
  const { data: brokerServers } = useBrokerServers(screenDataActive);

  // Build the logo lookup tables again only when the broker list changes.
  const brokerLogoIndex = useMemo(() => buildBrokerLogoIndex(brokerServers), [brokerServers]);

  // The best logo for the active account: the saved logo and the config logo are
  // tried first, then the lookup tables.
  const activeBrokerLogoUrl = resolveAccountBrokerLogoUrl(
    brokerLogoIndex,
    {
      brokerId,
      serverUrl: brokerServerUrl,
      brokerName: brokerConfig?.broker_name,
      serverName: brokerConfig?.server_name,
    },
    brokerLogoUrl,
    brokerConfig?.logo_url,
  );

  // The login id of the active account as a number (undefined when there is none).
  // Find the active account by matching the login from Zustand state
  const currentLogin = accountDetails?.id ? Number(accountDetails.id) : undefined;

  // The same value, named activeLogin.
  const activeLogin = currentLogin;

  // Load the details of the active account from the server.
  const { data: activeAccountDetails } = useAccountDetails(activeLogin, screenDataActive && !!activeLogin);

  // A short name for those details.
  const activeAccount = activeAccountDetails;

  // Decide the badge kind of the active account (see accountEnvironmentBadge.ts).
  const activeEnvironment = resolveSettingsAccountEnvironment(activeAccount, {
    accountType: activeAccountType,
    source: activeAccountEnvironmentSource,
  });

  // Get the badge colours for the current theme.
  const activeEnvironmentBadge = resolveAccountEnvironmentBadgeTheme(
    SETTINGS_ACCOUNT_ENVIRONMENT_BADGES[activeEnvironment],
    accountsThemeMode,
  );

  // The translated badge text.
  const activeRibbonLabel = t(activeEnvironmentBadge.label);

  // The broker id of the active account.
  // Build the "Other Connected Accounts" list from the persistent
  // saved-accounts directory — accounts the user logged into in prior
  // sessions, even on different brokers. Entries are deduped by
  // `${brokerId}:${login}`. (Contract v3 has no per-user account list:
  // `GET /accounts` is 403 for traders.)
  const activeBrokerId = brokerId;

  // The login id of the active account as text: from the server details, or from the session.
  const activeLoginStr = activeAccount
    ? String(activeAccount.login)
    : accountDetails?.id ?? '';

  // The key "broker:login" of the active account.
  const activeKey = buildAccountEnvironmentKey(activeBrokerId, activeLoginStr);

  // Find the active account inside the saved accounts list (when it is there).
  const savedActiveAccount = savedAccounts.find(
    (account) => buildAccountEnvironmentKey(account.brokerId, account.login) === activeKey,
  );

  // Work out the broker name and the server name to show for the active account.
  const activeBrokerLabels = resolveAccountBrokerLabels({
    brokerId: activeBrokerId,
    serverUrl: brokerServerUrl || savedActiveAccount?.serverUrl,
    config: brokerConfig,
    directory: brokerServers,
    sessionServerName: accountDetails?.server,
    savedServerName: savedActiveAccount?.server,
  });

  // When no name was found, show "Broker unavailable".
  const displayBrokerName = activeBrokerLabels.brokerName || t('Broker unavailable');

  // When no server was found, show "Server unavailable".
  const displayServerName = activeBrokerLabels.serverName || t('Server unavailable');

  // ---- otherRows: the list of the other saved accounts --------------------------
  // Built again only when one of the values in the list at the end changes.
  const otherRows: OtherAccountRow[] = useMemo(() => {
    // A map that stores the rows by key (this also removes duplicates).
    const map = new Map<string, OtherAccountRow>();

    // Go through every saved account.
    for (const sa of savedAccounts) {
      // Its key "broker:login".
      const key = buildAccountEnvironmentKey(sa.brokerId, sa.login);

      // Skip the active account: it has its own big card.
      if (key === activeKey) continue;

      // Find its logo. When it belongs to the same broker as the active account,
      // the active account's logo can also be used as a fallback.
      const savedLogoUrl = sa.brokerId === activeBrokerId
        ? resolveAccountBrokerLogoUrl(
            brokerLogoIndex,
            {
              brokerId: sa.brokerId,
              serverUrl: sa.serverUrl,
              brokerName: sa.server,
              serverName: sa.server,
            },
            sa.logoUrl,
            activeBrokerLogoUrl,
          )

        // Otherwise only its own saved logo or the lookup tables are used.
        : resolveAccountBrokerLogoUrl(
            brokerLogoIndex,
            {
              brokerId: sa.brokerId,
              serverUrl: sa.serverUrl,
              brokerName: sa.server,
              serverName: sa.server,
            },
            sa.logoUrl,
          );

      const resolvedServerLabel = resolveAccountBrokerLabels({
        brokerId: sa.brokerId,
        serverUrl: sa.serverUrl ?? '',
        directory: brokerServers,
        savedServerName: sa.server,
      }).serverName;

      // Build the row from the saved data.
      map.set(key, {
        key,
        login: sa.login,
        name: sa.name,
        brokerId: sa.brokerId,
        server: sa.server,
        serverLabel: resolvedServerLabel ?? '',

        // A missing server address becomes empty text.
        serverUrl: sa.serverUrl ?? '',
        logoUrl: savedLogoUrl,
        accountType: sa.accountType,
        accountEnvironmentSource: sa.accountEnvironmentSource,

        // Add rawGroup only when it exists.
        ...(sa.rawGroup ? { rawGroup: sa.rawGroup } : {}),
        hasSavedCredentials: sa.hasCredentials,

        // A missing snapshot becomes null.
        snapshot: sa.snapshot ?? null,

        // Other accounts have no live numbers.
        liveAccount: null,
      });
    }

    // Return the rows as a list, sorted.
    return Array.from(map.values()).sort((a, b) => {
      // (Today no row has live numbers, so in practice the rows are sorted by name.)
      // Live entries first (they have actionable balances), then saved-only.
      if (!!a.liveAccount !== !!b.liveAccount) return a.liveAccount ? -1 : 1;

      // Then by name, A to Z.
      return a.name.localeCompare(b.name);
    });
  }, [activeBrokerId, activeKey, activeBrokerLogoUrl, brokerLogoIndex, brokerServers, savedAccounts]);

  // ---- Remember the active account in the saved list ----------------------------
  // Runs when the active account's data changes. It adds or updates the active
  // account in the saved accounts list, so it shows up under "Other Accounts" later.
  // Backfill the active session into the directory so accounts that were
  // logged in before this feature shipped (or pre-existing sessions on first
  // open) show up once the user signs into another account. The entry has
  // hasCredentials=false until the user signs in via the form again.
  React.useEffect(() => {
    // Only while visible, logged in, hydrated from storage, and when the account details are loaded.
    if (!isScreenFocused || !isLoggedIn || !activeAccount || !savedAccountsHydrated) return;

    // Only when the broker id and the login id are known.
    if (!activeBrokerId || !activeLoginStr) return;

    // Find the saved entry of this account (case-insensitive broker match), when one exists.
    const existing = savedAccounts.find(
      (sa) => buildAccountEnvironmentKey(sa.brokerId, sa.login) === activeKey,
    );

    // Read the open positions store right now (without subscribing to it).
    // open_positions is not sent by `GET /account/{login}`: use the hydrated
    // positions list length for this login when available.
    const positionsSnapshot = usePositionsState.getState();

    // Build the snapshot. The number of open positions is used only when the list belongs to this
    // login.
    const snapshot = buildSavedAccountSnapshot(
      activeAccount,
      positionsSnapshot.hydratedLogin === activeLoginStr
        ? positionsSnapshot.positions.length
        : undefined,
    );

    // The name: from the server, or "Account <login>".
    const nextName = activeAccount.name || `Account ${activeLoginStr}`;

    // The server name: the shown one, or the old saved one, or empty.
    const nextServer = activeBrokerLabels.serverName || existing?.server || '';

    // The server address: the current one, or the old saved one, or empty.
    const nextServerUrl = brokerServerUrl || existing?.serverUrl || '';

    // The logo: the current one, or the old saved one, or empty.
    const nextLogoUrl = activeBrokerLogoUrl || existing?.logoUrl || '';

    // The raw group: the current one, or the old saved one, or empty (never `undefined`,
    // which previously caused `(existing.rawGroup ?? '') === undefined` to loop forever).
    const nextRawGroup = activeAccount.group || existing?.rawGroup || '';

    // The account kind to save. When it is unknown, build an "unknown" entry.
    // The polled list/detail query is display data, not a canonical session
    // refresh. Reuse the already provenance-guarded active environment so a
    // delayed list response cannot overwrite a newer singular-route result.
    const nextEnvironment: AccountEnvironmentState = activeAccountType === 'unknown'
      ? mergeAccountEnvironment(null, {
          accountKey: activeKey,
          resolved: 'unknown',
          source: 'unknown',
          allowInitialFallback: true,
        })!

      // Otherwise copy the already checked kind of the active session.
      : {
          accountKey: activeKey,
          accountType: activeAccountType,
          accountEnvironmentSource: activeAccountEnvironmentSource,
          isDemoAccount: activeAccountType === 'demo',
        };

    // Reconcile against any previously saved environment authority for this exact account
    // before comparing so a lower-priority source (e.g. 'initial-fallback' or 'unknown')
    // never triggers a spurious diff against higher-priority saved provenance.
    const previousSavedEnvironment: AccountEnvironmentState | null =
      existing && existing.accountType !== 'unknown'
        ? {
            accountKey: activeKey,
            accountType: existing.accountType,
            accountEnvironmentSource: existing.accountEnvironmentSource,
            isDemoAccount: existing.accountType === 'demo',
          }
        : null;
    const effectiveEnvironment =
      mergeAccountEnvironment(previousSavedEnvironment, {
        accountKey: activeKey,
        resolved: nextEnvironment.accountType,
        source: nextEnvironment.accountEnvironmentSource,
      }) ?? nextEnvironment;

    // When the saved entry already has exactly the same values,
    if (
      existing
      && existing.name === nextName
      && existing.server === nextServer
      && (existing.serverUrl ?? '') === nextServerUrl
      && (existing.logoUrl ?? '') === nextLogoUrl
      && existing.accountType === effectiveEnvironment.accountType
      && existing.accountEnvironmentSource === effectiveEnvironment.accountEnvironmentSource
      && (existing.rawGroup ?? '') === nextRawGroup
      && areSavedAccountSnapshotsEqual(existing.snapshot, snapshot)
    ) {
      // nothing changed: do not save (this also avoids an endless save loop).
      return;
    }

    // Save (add or update) the entry.
    upsertSavedAccount({
      login: activeLoginStr,
      name: nextName,
      brokerId: activeBrokerId,
      server: nextServer,

      // An empty address is saved as "undefined" (no value).
      serverUrl: nextServerUrl || undefined,
      logoUrl: nextLogoUrl || undefined,
      accountType: effectiveEnvironment.accountType,
      accountEnvironmentSource: effectiveEnvironment.accountEnvironmentSource,
      rawGroup: nextRawGroup || undefined,

      // Keep the old "last used" time, or use now for a new entry.
      lastUsedAt: existing?.lastUsedAt ?? Date.now(),

      // Keep the old "password saved" flag. A new entry has no saved password.
      hasCredentials: existing?.hasCredentials ?? false,
      snapshot,
    });

  // The effect runs again when any of these values change.
  }, [
    activeAccount,
    activeAccountEnvironmentSource,
    activeAccountType,
    activeBrokerId,
    activeKey,
    activeLoginStr,
    activeBrokerLabels.serverName,
    activeBrokerLogoUrl,
    brokerServerUrl,
    isScreenFocused,
    isLoggedIn,
    savedAccounts,
    savedAccountsHydrated,
    upsertSavedAccount,
  ]);

  // ---- C2. LIVE NUMBERS FOR THE ACTIVE CARD ---------------------------------------
  // ── Live WebSocket account metrics (isolated inside ActiveAccountLiveMetrics so live ticks
  //    never re-render AccountsScreenInner or its FlatList header/rows) ──
  // Extract the essential display values — prefer live WS data, fall back to REST API
  const displayLogin = activeAccount ? String(activeAccount.login) : (accountDetails?.id ?? '---');

  // The raw name: from the server, or "Account <login>", or "---".
  const rawDisplayName = activeAccount?.name?.trim() || (displayLogin !== '---' ? `Account ${displayLogin}` : '---');

  // The name, translated when it is a standard word like "Demo".
  const displayName = rawDisplayName === '---' ? rawDisplayName : translateAccountCardName(rawDisplayName, t);

  // The currency (USD when not known).
  const displayCurrency = activeAccount?.currency ?? 'USD';

  // The gateway health (the dot is green when healthy).
  const { data: health } = useHealth(screenDataActive);

  // ---- C3. LEAVING THE SCREEN AND THE BACK BUTTON ----------------------------------
  // clearPendingBrokerReturnTimer: stops the "wait for Brokers to close" timer, if there is one.
  /**
   * Leaves the screen: when hosted by the sidebar destination host, hiding the
   * host reveals the retained tab underneath instantly; as a pushed route it
   * pops back to the Settings tab.
   */
  const clearPendingBrokerReturnTimer = React.useCallback(() => {
    // No timer: nothing to do.
    if (!pendingBrokerReturnTimerRef.current) return;

    // Stop it.
    clearTimeout(pendingBrokerReturnTimerRef.current);

    // Forget it.
    pendingBrokerReturnTimerRef.current = null;
  }, []);

  // finishPendingBrokerReturnClose: finishes a Back press that had to wait for the
  // Brokers page to close. settledPathname = the page address after it closed.
  const finishPendingBrokerReturnClose = React.useCallback((settledPathname: string) => {
    // Not waiting: do nothing.
    if (!pendingBrokerReturnCloseRef.current) return;

    // Stop waiting.
    pendingBrokerReturnCloseRef.current = false;

    // Stop the fallback timer.
    clearPendingBrokerReturnTimer();

    // Hide this screen's layer; this shows the tab underneath.
    hideSidebarDestination();

    // When the page address is still the Accounts page,
    // A fallback/deep-link can land on a real Accounts route instead of the
    // retained tab underneath. Remove that route too so this Back still ends
    // at the original tab rather than revealing Accounts a second time.
    if (settledPathname === '/settings/accounts') {
      // after the next frame also go back one page (to Quotes when there is nothing to go back to).
      scheduleBackNavigationAfterVisualFrame(() => {
        safeRouterBack(router, '/(tabs)/quotes');
      });
    }
  }, [clearPendingBrokerReturnTimer, router]);

  // Whenever the page address changes: when we were waiting and the Brokers flow
  // has closed, finish the Back press now.
  React.useEffect(() => {
    if (
      pendingBrokerReturnCloseRef.current
      && !isBrokerFlowRoute(pathname)
    ) {
      finishPendingBrokerReturnClose(pathname);
    }
  }, [finishPendingBrokerReturnClose, pathname]);

  // When the screen is removed, stop the timer.
  React.useEffect(() => () => {
    clearPendingBrokerReturnTimer();
  }, [clearPendingBrokerReturnTimer]);

  // ---- closeAccountsScreen --------------------------------------------------------
  // Closes the Accounts screen (Back arrow or Android back button).
  const closeAccountsScreen = React.useCallback(() => {
    // Ask the side-menu layer what it is showing now.
    const hostedSnapshot = sidebarDestinationController.getSnapshot();

    // True when this screen was shown again because the user came back from the Brokers flow.
    const isBrokerReturnHost = hostedSnapshot.activeDestination === 'accounts'
      && hostedSnapshot.source === 'route-sync';

    // Case 1: we came back from Brokers, but the Brokers page is still closing.
    if (isBrokerReturnHost && isBrokerFlowRoute(pathnameRef.current)) {
      // Already waiting: ignore this second press.
      // Brokers Back has revealed this retained screen before its owned native
      // pop. A rapid Accounts Back must wait for that pop; hiding now exposes
      // the stale Brokers route and breaks the reverse chain.
      if (pendingBrokerReturnCloseRef.current) return;

      // Start waiting.
      pendingBrokerReturnCloseRef.current = true;

      // Fallback: when Brokers has not closed after 700 ms,
      pendingBrokerReturnTimerRef.current = setTimeout(() => {
        // stop if the wait was already finished,
        if (!pendingBrokerReturnCloseRef.current) return;

        // forget the timer,
        pendingBrokerReturnTimerRef.current = null;

        // go to the Quotes tab directly,
        router.replace('/(tabs)/quotes');

        // and finish the Back press.
        finishPendingBrokerReturnClose('/(tabs)/quotes');
      }, ACCOUNTS_BROKER_RETURN_FALLBACK_MS);

      return;
    }

    // Case 2: hide the side-menu layer. When that worked:
    if (hideSidebarDestination()) {
      // if we came from Brokers and the address is still the Accounts page,
      if (isBrokerReturnHost && pathnameRef.current === '/settings/accounts') {
        // also go back one page after the next frame.
        scheduleBackNavigationAfterVisualFrame(() => {
          safeRouterBack(router, '/(tabs)/quotes');
        });
      }

      return;
    }

    // Case 3: this is a normal page: go back (to the Settings tab when there is nothing to go back
    // to).
    safeRouterBack(router, '/(tabs)/settings');
  }, [finishPendingBrokerReturnClose, router]);

  // ---- handleConnectAccount (the "+" button) --------------------------------------
  // Opens the Brokers list so the user can add another account.
  /**
   * Navigates the user to the Brokers screen to search for and connect a new trading account.
   */
  const handleConnectAccount = React.useCallback(() => {
    // On iOS and Android, push `/settings/brokers` directly onto the native Stack
    // inside `runImmediateAction` (matching History Filter & Trade "+" New Order)
    // instead of revealing the JS BrokersLaunchHost cover.
    if (Platform.OS === 'ios' || Platform.OS === 'android') {
      runImmediateAction('accounts.connect.open', () => {
        router.push('/settings/brokers');
        if (sidebarDestinationController.getSnapshot().activeDestination !== null) {
          hideSidebarDestination();
        }
      });
      return;
    }

    // Show the ready-made Brokers cover at once. It returns a version number.
    // The root-level Brokers shell covers Accounts synchronously. Deactivate
    // Accounts only after the retained Brokers frame has had two paints. It
    // stays safely underneath the opaque cover, and its focus reconciliation
    // no longer competes with the accepted touch frame.
    const launchRevision = showBrokersLaunch();

    // After the cover was drawn, open the real Brokers page:
    scheduleBrokersLaunchNavigation(launchRevision, () => {
      // try
      try {
        // to open the Brokers page,
        router.push('/settings/brokers');

        // and then hide this screen's layer.
        hideSidebarDestination();

      // When opening failed,
      } catch (error) {
        // remove the cover again
        hideBrokersLaunch(launchRevision);

        // and report the error.
        throw error;
      }
    });
  }, [router]);

  // The key of the saved row that is switching now (it shows a spinner). null = none.
  const [connectingKey, setConnectingKey] = React.useState<string | null>(null);

  // A box for the health-check memory (created only once).
  const savedAccountSwitchHealthRef = React.useRef<
    ReturnType<typeof createSavedAccountSwitchHealthCache> | null
  >(null);

  // Create it on the first draw: it uses the real health check and a 30 second TTL.
  if (!savedAccountSwitchHealthRef.current) {
    savedAccountSwitchHealthRef.current = createSavedAccountSwitchHealthCache({
      checkHealth: checkBrokerServerHealth,
      ttlMs: ACCOUNT_SWITCH_BROKER_WARM_TTL_MS,
    });
  }

  // The key of the opened (expanded) row of the list. null = all rows are closed.
  const [expandedAccountKey, setExpandedAccountKey] = React.useState<string | null>(null);

  // True while the change-password sheet is open.
  const [passwordSheetVisible, setPasswordSheetVisible] = React.useState(false);

  // True while the certification popup is open.
  const [certificationVisible, setCertificationVisible] = React.useState(false);

  // Close the certification popup when the screen gets hidden.
  React.useEffect(() => {
    if (!isScreenFocused) setCertificationVisible(false);
  }, [isScreenFocused]);

  // Which password is being changed: master (full access) or investor (read-only).
  const [passwordType, setPasswordType] = React.useState<'master' | 'investor'>('master');

  // The text of the success popup. Empty = the popup is closed.
  const [successMessage, setSuccessMessage] = React.useState('');

  // Which account the delete popup is about. null = the popup is closed.
  const [deleteTarget, setDeleteTarget] = React.useState<DeleteAccountTarget | null>(null);

  // Logo addresses that failed to load (letters are shown instead).
  const [brokerLogoFailed, setBrokerLogoFailed] = React.useState<Record<string, boolean>>({});

  // True while "clear saved password" is running, to block a second run.
  const clearPasswordInFlightRef = React.useRef(false);

  // dismissAccountsPopup: closes the top-most open popup. Returns true when it closed one.
  const dismissAccountsPopup = React.useCallback(() => {
    // The password sheet is open: close it.
    if (passwordSheetVisible) { setPasswordSheetVisible(false); return true; }

    // The delete popup is open: close it.
    if (deleteTarget) { setDeleteTarget(null); return true; }

    // The bottom menu is open: close it.
    if (useUIState.getState().scopedActionSheets.settingsAccounts) {
      useUIState.getState().hideAccountsActionSheet();
      return true;
    }

    // Nothing was open.
    return false;
  }, [deleteTarget, passwordSheetVisible]);

  // Register this screen's Back handler with the side-menu layer:
  React.useEffect(
    () => sidebarDestinationController.registerBackHandler('accounts', () => {
      // when the layer is not showing Accounts, do not handle it,
      if (sidebarDestinationController.getSnapshot().activeDestination !== 'accounts') return false;

      // close a popup when one is open, otherwise close the screen,
      if (!dismissAccountsPopup()) closeAccountsScreen();

      // and tell the layer that Back was handled.
      return true;
    }),
    [closeAccountsScreen, dismissAccountsPopup],
  );

  // The Android back button, only while the screen is visible:
  React.useEffect(() => {
    if (!isScreenFocused) return;

    // listen for the back button.
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      // When the side-menu layer is showing, it handles Back itself.
      // The retained host owns its own Back dispatch. This handles routed Accounts.
      if (sidebarDestinationController.isVisible()) return false;

      // Otherwise close the top popup (when there is one).
      return dismissAccountsPopup();
    });

    // Stop listening when hidden or removed.
    return () => subscription.remove();
  }, [dismissAccountsPopup, isScreenFocused]);

  // Runs when the screen is created. The clean-up part runs when it is removed.
  React.useEffect(() => {
    // Mark the screen as mounted.
    accountsMountedRef.current = true;

    // When the screen is removed:
    return () => {
      // mark it as not mounted,
      accountsMountedRef.current = false;

      // take the running switch attempt (when there is one),
      const activeAttempt = activeAccountSwitchAttemptRef.current;

      // cancel its login request,
      activeAttempt?.controller.abort();

      // give its permission back,
      cancelBrokerSessionCommitAuthorization(activeAttempt?.authorization);

      // forget the attempt,
      activeAccountSwitchAttemptRef.current = null;

      // clear the "switch is running" flag,
      accountSwitchInFlightRef.current = false;

      // and forget all health-check results.
      savedAccountSwitchHealthRef.current?.clear();
    };
  }, []);

  // When the screen gets hidden: stop a running switch and close all popups.
  React.useEffect(() => {
    // Still visible: nothing to do.
    if (isScreenFocused) return;

    // Cancel a running switch (the same steps as above).
    const activeAttempt = activeAccountSwitchAttemptRef.current;
    activeAttempt?.controller.abort();
    cancelBrokerSessionCommitAuthorization(activeAttempt?.authorization);
    activeAccountSwitchAttemptRef.current = null;
    accountSwitchInFlightRef.current = false;

    // Remove the spinner.
    setConnectingKey(null);

    // Close the opened row.
    setExpandedAccountKey(null);

    // Close the password sheet,
    setPasswordSheetVisible(false);

    // the delete popup,
    setDeleteTarget(null);

    // the success popup,
    setSuccessMessage('');

    // and the bottom menu.
    useUIState.getState().hideAccountsActionSheet();
  }, [isScreenFocused]);

  // Remember that this logo address failed, so letters are shown instead.
  /**
   * Callback triggered when a remote broker logo URL fails to load, gracefully falling back to a placeholder icon.
   */
  const handleBrokerLogoError = React.useCallback((logoUri: string) => {
    // Keep the same object when it was already marked (this avoids a redraw).
    setBrokerLogoFailed((current) => (
      current[logoUri] ? current : { ...current, [logoUri]: true }
    ));
  }, []);

  // Self-heal saved accounts whose `hasCredentials` flag is false even though
  // SecureStore already holds their password (e.g. from prior versions, case-mismatched
  // broker IDs, or `rtx5_saved_login`). Copies the password to the per-account key
  // so one-tap switching continues working even after logging into other accounts.
  const checkedCredentialHealKeysRef = React.useRef<Set<string>>(new Set());
  React.useEffect(() => {
    if (!isScreenFocused || !savedAccountsHydrated) return;
    let cancelled = false;
    const candidates = savedAccounts.filter((sa) => {
      if (sa.hasCredentials) return false;
      const accountKey = buildAccountEnvironmentKey(sa.brokerId, sa.login);
      return !checkedCredentialHealKeysRef.current.has(accountKey);
    });
    if (!candidates.length) return;

    const cancelHeal = scheduleAfterVisualFrame(() => {
      if (cancelled) return;
      void (async () => {
        for (const candidate of candidates) {
          if (cancelled) return;
          const accountKey = buildAccountEnvironmentKey(candidate.brokerId, candidate.login);
          let existingPassword: string | null = null;
          try {
            existingPassword = await getSavedAccountPassword(candidate.brokerId, candidate.login);
          } catch {
            // Transient Keychain/Keystore error (e.g. right after OTA reload): do NOT mark this key
            // as checked so self-healing retries cleanly on the next focus.
            continue;
          }
          checkedCredentialHealKeysRef.current.add(accountKey);
          if (cancelled || !existingPassword) continue;
          await setSavedAccountPassword(candidate.brokerId, candidate.login, existingPassword).catch(() => undefined);
        }
      })();
    });

    return () => {
      cancelled = true;
      cancelHeal();
    };
  }, [isScreenFocused, savedAccounts, savedAccountsHydrated]);

  // ensureSavedAccountBrokerHealth: asks the health-check memory to check one server.
  const ensureSavedAccountBrokerHealth = React.useCallback((serverUrl: string) => (
    savedAccountSwitchHealthRef.current!.ensureHealthy(serverUrl)
  ), []);

  // ---- warmSavedAccountBroker ------------------------------------------------------
  // Starts the health check of a saved account's broker EARLY (when its row is
  // opened, or when the finger touches its Switch button), so the switch is faster.
  const warmSavedAccountBroker = React.useCallback((row: OtherAccountRow) => {
    // Only while visible, and only for rows with a saved password.
    if (!isScreenFocused || !row.hasSavedCredentials) {
      return;
    }

    // Clean the saved server address.
    const savedServerUrl = normalizeBrokerServerUrl(row.serverUrl);

    // No address: nothing to warm up.
    if (!savedServerUrl) {
      return;
    }

    // From the broker list,
    const endpointSet = (brokerServers ?? [])

      // keep only the servers of this row's broker,
      .filter((broker) => broker.broker_id.trim().toLowerCase() === row.brokerId.trim().toLowerCase())

      // turn each one into checked addresses,
      .map(resolveBrokerEndpointSet)

      // and pick the one whose API address matches the saved server address exactly.
      .find((resolution) => (
        resolution.ok
        && isBrokerServerUrlForApiBase(savedServerUrl, resolution.endpoints.apiBase)
      ));

    // No exact match: do not warm anything up.
    if (!endpointSet?.ok) {
      return;
    }

    // The health check is done on the server's main (root) address.
    // Handoff: health is {server_url}/health on the service root.
    const serverUrl = toBrokerServiceRoot(endpointSet.endpoints.apiBase) || savedServerUrl;

    // Only run a read-only server health check while expanding or pressing down.
    // Never call `switchTcpBroker` here — switching the local Binary TCP bridge
    // before the user explicitly commits Switch would hijack the active session's
    // live connection just by expanding a collapsed saved account row.
    void ensureSavedAccountBrokerHealth(serverUrl).catch(() => undefined);
  }, [brokerServers, ensureSavedAccountBrokerHealth, isScreenFocused]);

  // ---- C4. SWITCHING TO A SAVED ACCOUNT -------------------------------------------
  // handleConnectSavedAccount is called by the "Switch" button of a saved row.
  // The steps are:
  // 1. block a second switch and show the spinner,
  // 2. no saved password -> send the user to the Login page,
  // 3. find the exact approved server of this account in the broker list,
  // 4. read the saved password AND check the server health at the same time,
  // 5. log in, and make sure the server answered with the same account,
  // 6. save the new session (tokens and server addresses) through the coordinator,
  // 7. show "Account switched successfully",
  // 8. after the screen has painted: update the saved account and load the app data.
  // When a step fails, the user sees a clear message.
  /**
   * Logs the user into the selected saved account.
   */
  const handleConnectSavedAccount = async (row: OtherAccountRow) => {
    // A switch is already running: ignore this tap.
    if (accountSwitchInFlightRef.current) return;

    // Close the login popup when it is open.
    dismissAuthFlow();

    // Mark that a switch is running.
    accountSwitchInFlightRef.current = true;

    // Show the spinner on this row.
    setConnectingKey(row.key);

    // Ask the coordinator for permission to replace the session later.
    const commitAuthorization = authorizeBrokerSessionCommit();

    // A controller that can cancel the login request.
    const loginAbortController = new AbortController();

    // Remember this attempt, so it can be cancelled if the screen closes.
    activeAccountSwitchAttemptRef.current = {
      authorization: commitAuthorization,
      controller: loginAbortController,
    };

    // Write "switch requested" into the Journal.
    recordAccountJournalEvent(`account switch requested for broker ${row.brokerId}`, {
      accountLogin: row.login,
    });

    try {
      // STEP 2: when metadata says no password is saved, verify SecureStore once before
      // blocking (self-heals accounts saved via guest login, normalized key, or rtx5_saved_login).
      // Let transient native Keychain/Keystore read errors bubble to `catch` rather than
      // falsely claiming the password is not saved.
      let recoveredPassword: string | null = null;
      if (!row.hasSavedCredentials) {
        recoveredPassword = await getSavedAccountPassword(row.brokerId, row.login);
        if (!recoveredPassword) {
          // write the reason into the Journal,
          recordAccountJournalEvent('account switch blocked: password not saved', {
            level: 'error',
            accountLogin: row.login,
          });

          // tell the user,
          Alert.alert(
            t('Password not saved'),
            t('Sign in to this account once so it can be reconnected with one tap next time.'),
          );

          // hide this screen,
          hideSidebarDestination();

          // open the Login page,
          router.push('/login');

          // and stop.
          return;
        }
      }

      // handleMissingSavedPassword: used when the saved password is not available for one-tap switch.
      // Saved accounts and saved passwords are NEVER deleted here — only explicit user account
      // deletion removes them. Simply prompt the user to sign in again.
      const handleMissingSavedPassword = () => {
        // write it into the Journal,
        recordAccountJournalEvent('account switch failed: saved password missing', {
          level: 'error',
          accountLogin: row.login,
        });

        // tell the user,
        Alert.alert(
          t('Password not saved'),
          t('Sign in to this account once so it can be reconnected with one tap next time.'),
        );

        // then hide this screen and open the Login page.
        hideSidebarDestination();
        router.push('/login');
      };

      // STEP 4a: reuse recovered password if Step 2 already read SecureStore; otherwise read now without awaiting yet.
      const passwordPromise = recoveredPassword !== null
        ? Promise.resolve(recoveredPassword)
        : getSavedAccountPassword(row.brokerId, row.login);

      // STEP 3: find the approved servers of this broker:
      const approvedRoutes = (brokerServers ?? [])

        // keep only the rows of this broker (capital letters do not matter),
        .filter((broker) => broker.broker_id.trim().toLowerCase() === row.brokerId.trim().toLowerCase())

        // turn each row into checked addresses,
        .map((broker) => ({ broker, resolution: resolveBrokerEndpointSet(broker) }))

        // and keep only the rows whose addresses are valid.
        .filter((candidate) => candidate.resolution.ok);

      // Clean the saved server address of this account.
      const savedServerUrl = normalizeBrokerServerUrl(row.serverUrl);

      // Pick the server whose API address matches the saved address exactly.
      const exactSavedRoute = approvedRoutes.find((candidate) => (
        candidate.resolution.ok
        && isBrokerServerUrlForApiBase(savedServerUrl, candidate.resolution.endpoints.apiBase)
      ));

      // Use only that exact server (never "the only server of the broker" as a guess).
      const approvedRoute = exactSavedRoute;

      // If the broker directory query has not finished populating yet on cold open,
      // fetch the approved directory once before rejecting the saved server route.
      let resolvedRoute = approvedRoute;
      if (!resolvedRoute?.resolution.ok && !(brokerServers && brokerServers.length)) {
        const freshDirectory = await getBrokerDirectory().catch(() => null);
        const freshRoutes = (freshDirectory?.selectableServers ?? [])
          .filter((broker) => broker.broker_id.trim().toLowerCase() === row.brokerId.trim().toLowerCase())
          .map((broker) => ({ broker, resolution: resolveBrokerEndpointSet(broker) }))
          .filter((candidate) => candidate.resolution.ok);
        resolvedRoute = freshRoutes.find((candidate) => (
          candidate.resolution.ok
          && isBrokerServerUrlForApiBase(savedServerUrl, candidate.resolution.endpoints.apiBase)
        ));
      }

      // No exact server was found:
      if (!resolvedRoute?.resolution.ok) {
        // when the password is also missing, handle that first,
        if (!await passwordPromise) {
          handleMissingSavedPassword();
          return;
        }

        // otherwise stop with "the saved broker server no longer matches".
        throw new Error(t('The saved broker server no longer matches the broker directory. Select the broker again.'));
      }

      // The checked addresses of the approved server.
      const endpoints = resolvedRoute.resolution.endpoints;

      // The logo: from the broker list, or the saved one.
      const approvedLogoUrl = resolvedRoute.broker.logo_url?.trim() || row.logoUrl;

      // The main (root) address of the server, used for the health check and the login.
      const exactServerUrl = toBrokerServiceRoot(endpoints.apiBase) || savedServerUrl;

      // STEP 4b: start the health check (or reuse a running or fresh one). Its result is
      // turned into ok true, or ok false with the error, so it never throws here.
      // SecureStore and exact-host health are independent. Run them together,
      // reusing any expansion/touch-down preflight instead of issuing a second
      // health request. Login still waits for a successful exact-host check.
      const brokerHealthResultPromise = ensureSavedAccountBrokerHealth(exactServerUrl).then(
        () => ({ ok: true as const }),
        (error: unknown) => ({ ok: false as const, error }),
      );

      // Reuse the live verified PublicBrokerContext if it already matches this route;
      // otherwise warm the broker directory read cache concurrently with password + health
      // so `commitBrokerSession` does not block serially on a cold directory lookup.
      const currentPublicContext = getPublicBrokerContext();
      const matchingVerifiedContext: PublicBrokerContext | undefined =
        currentPublicContext
        && currentPublicContext.brokerId === endpoints.brokerId
        && currentPublicContext.configVersion === endpoints.configVersion
        && currentPublicContext.apiBase === endpoints.apiBase
        && currentPublicContext.feedWsBase === endpoints.feedWsBase
        && currentPublicContext.feedStatusUrl === endpoints.feedStatusUrl
        && (currentPublicContext.endpoints.tradeWsBase ?? '') === (endpoints.tradeWsBase ?? '')
        && currentPublicContext.endpoints.servicesDomain === endpoints.servicesDomain
          ? currentPublicContext
          : undefined;
      if (!matchingVerifiedContext) {
        void getBrokerDirectoryForBroker(endpoints.brokerId).catch(() => null);
      }

      // Now wait for the password.
      const password = await passwordPromise;

      // No password: handle it and stop.
      if (!password) {
        handleMissingSavedPassword();
        return;
      }

      // Then wait for the health result.
      const brokerHealthResult = await brokerHealthResultPromise;

      // The server is not healthy: stop with its error.
      if (!brokerHealthResult.ok) {
        throw brokerHealthResult.error;
      }

      // Switch the local Binary TCP bridge strictly after the user explicitly
      // tapped Switch and password + health checks succeeded.
      const switchBrokerId = endpoints.brokerId.trim();
      const switchTcpAddr = endpoints.tcpAddr;
      if (switchBrokerId || switchTcpAddr) {
        await switchTcpBroker(
          {
            brokerId: switchBrokerId,
            name: row.server || switchBrokerId,
            tcpAddr: switchTcpAddr,
          },
          loginAbortController.signal,
        );
      }

      // STEP 5: log in with the saved login id and password, on the exact server:
      const result = await signInWithCredentials({
        // the login id,
        username: row.login,

        // the password,
        password,

        // the broker id of the approved server,
        brokerId: endpoints.brokerId,

        // Directory broker_name: the server label until /broker/config answers.
        brokerName: resolvedRoute.broker.broker_name?.trim() || undefined,

        // the exact server address,
        serverUrl: exactServerUrl,

        // optional direct Binary TCP address for cross-broker TCP bridge switches,
        ...(endpoints.tcpAddr ? { tcpAddr: endpoints.tcpAddr } : {}),

        // the logo,
        logoUrl: approvedLogoUrl,

        // and the cancel signal (the login stops when the screen closes).
        signal: loginAbortController.signal,
      });

      // The server must answer with the SAME account that was asked for. If not, stop.
      if (normalizeSwitchLogin(result.accountLogin) !== normalizeSwitchLogin(row.login)) {
        throw new Error(ACCOUNT_SWITCH_ACCOUNT_MISSING_MESSAGE);
      }

      if (result.investor) {
        const decision = await investorLoginConfirm.confirm(
          {
            accountLogin: result.accountLogin,
            brokerName: resolvedRoute.broker.broker_name?.trim() || row.server || result.brokerId,
          },
          loginAbortController.signal,
        );
        if (
          loginAbortController.signal.aborted ||
          activeAccountSwitchAttemptRef.current?.authorization !== commitAuthorization
        ) {
          return;
        }
        if (decision !== 'confirm') {
          cancelBrokerSessionCommitAuthorization(commitAuthorization);
          if (decision === 'use-master') {
            hideSidebarDestination();
            router.push('/login');
          }
          return;
        }
      }

      // The key "broker:login" of the new account.
      const switchedAccountKey = buildAccountEnvironmentKey(
        endpoints.brokerId,
        result.accountLogin,
      );

      // What we knew before about the new account's kind (from the saved row), or null.
      const previousSwitchedEnvironment: AccountEnvironmentState | null =
        row.accountType !== 'unknown'
          ? {
              accountKey: switchedAccountKey,
              accountType: row.accountType,
              accountEnvironmentSource: row.accountEnvironmentSource,
              isDemoAccount: row.accountType === 'demo',
            }
          : null;

      // Merge it with what the login answer says about the account kind.
      const switchedAccountEnvironment = mergeAccountEnvironment(
        previousSwitchedEnvironment,
        {
          accountKey: switchedAccountKey,
          resolved: result.accountType,
          source: result.accountEnvironmentSource,
          allowInitialFallback: true,
        },
      )!;

      // STEP 6: save the new session through the coordinator (it replaces the old one safely).
      const committedSession = await commitBrokerSession({
        // Continue only while this attempt was not cancelled and is still the newest one.
        isCurrent: () => !loginAbortController.signal.aborted && activeAccountSwitchAttemptRef.current?.authorization === commitAuthorization,
        ...(matchingVerifiedContext ? { verifiedContext: matchingVerifiedContext } : {}),

        // The new session: the broker id, the login and all the server addresses.
        session: {
          brokerId: endpoints.brokerId,
          accountLogin: result.accountLogin,
          apiBase: endpoints.apiBase,
          feedWsBase: endpoints.feedWsBase,
          tradeWsBase: endpoints.tradeWsBase,
          feedStatusUrl: endpoints.feedStatusUrl,
          servicesDomain: endpoints.servicesDomain,
          investor: result.investor,
          configVersion: endpoints.configVersion,
        },

        // The new login tokens.
        credentials: {
          accessToken: result.accessToken,
          refreshToken: result.refreshToken,
          expiresAt: result.expiresAtIso,
        },

        // The account's display data and its kind.
        account: {
          name: result.accountName,
          serverName: result.serverName || row.server || result.brokerId,
          logoUrl: approvedLogoUrl,
          accountType: switchedAccountEnvironment.accountType,
          accountEnvironmentSource: switchedAccountEnvironment.accountEnvironmentSource,
        },
      }, commitAuthorization);

      // The identity of the new session. Data is loaded only for this exact session.
      const committedProvenance = getActiveBrokerSessionProvenance(committedSession.session);

      // STEP 7: show the success popup.
      setSuccessMessage(t('Account switched successfully'));

      // Write "switch successful" into the Journal.
      recordAccountJournalEvent(`account switched successfully on ${result.brokerId}`, {
        level: 'success',
        accountLogin: result.accountLogin,
      });

      // Register post-switch credential persistence so a rapid OTA reload flushes it
      // before `Updates.reloadAsync()` even if the deferred visual frame has not fired yet.
      const runPostSwitchCredentialPersistence = registerPendingPostAuthCredentialWork(
        persistSwitchedAccountCredentials,
      );

      // STEP 8: after the next frame (so the success shows first), do the slower work:
      // Let the new active-account state and success feedback paint before
      // persistence and dashboard hydration fan out in the background.
      schedulePostAccountSwitchWork(() => {
        runPostSwitchCredentialPersistence();

        // Load all data of the new account (positions, history and so on),
        const bootstrapPromise = bootstrapApp({
          accountLogin: result.accountLogin,
          expectedProvenance: committedProvenance,
        });

        // and log an error (without secrets) when that fails.
        bootstrapPromise.catch((err) => {
          console.error('[Accounts] Failed to bootstrap switched account', redactAuthPayload(err));
        });

        // Fill in the account name and server name in the background. Failures are ignored.
        // Name from /account/{login} (reusing bootstrap's fetch) and server
        // from /broker/config. Never blocks or fails the switch.
        void enrichSignedInAccountProfile({
          provenance: committedProvenance,
          brokerId: result.brokerId,
          accountLogin: result.accountLogin,
          accountDetail: bootstrapPromise.then((bootstrap) => bootstrap?.accounts ?? undefined),
        }).catch(() => undefined);
      });

      function persistSwitchedAccountCredentials() {
        if (!password) return;
        // update the saved account with the new data and mark "password saved",
        upsertSavedAccount({
          login: result.accountLogin,
          name: result.accountName || row.name,
          brokerId: result.brokerId,
          server: result.serverName || row.server,
          serverUrl: exactServerUrl,
          logoUrl: approvedLogoUrl,
          accountType: switchedAccountEnvironment.accountType,
          accountEnvironmentSource: switchedAccountEnvironment.accountEnvironmentSource,

          // add the group name only when the server sent one,
          ...(result.accountGroup ? { rawGroup: result.accountGroup } : {}),

          // "last used" = now.
          lastUsedAt: Date.now(),
          hasCredentials: true,
        });

        // Keep canonical per-account SecureStore keys (exact + normalized) and Login screen's
        // remembered credentials (`rtx5_saved_login`) synchronized with the switched account.
        void setSavedAccountPassword(result.brokerId, result.accountLogin, password).catch(() => undefined);
        void saveSavedLoginCredentials({
          broker: result.brokerId,
          server_url: exactServerUrl,
          logo_url: approvedLogoUrl,
          login: result.accountLogin,
          pass: password,
        }, {
          getItem: getSecureItemAsync,
          setItem: setSecureItemAsync,
        }).catch(() => undefined);
      }
    } catch (error: any) {
      // CATCH: a failure in any step above comes here.
      // Do nothing when the screen is gone, the login was cancelled, or a newer login started.
      if (
        !accountsMountedRef.current ||
        isLoginRequestAbortedError(error) ||
        isStaleBrokerSessionCommitError(error)
      ) {
        return;
      }

      // The broker says that the account does not exist any more:
      if (isMissingSavedAccountSwitchError(error)) {
        // remove it from the list,
        removeSavedAccount(row.login, row.brokerId);

        // remove its saved password,
        removeSavedAccountPassword(row.brokerId, row.login).catch(() => undefined);

        // write it into the Journal,
        recordAccountJournalEvent('account switch failed: account does not exist', {
          level: 'error',
          accountLogin: row.login,
        });

        // tell the user, and stop.
        Alert.alert(
          t('Account does not exist'),
          t(ACCOUNT_SWITCH_ACCOUNT_MISSING_MESSAGE),
        );

        return;
      }

      // Any other error: make a safe message (secrets removed). When the error has no
      // text, use "Unable to switch account".
      const safeErrorMessage = redactSensitiveString(
        typeof error?.message === 'string' && error.message.trim()
          ? error.message
          : t('Unable to switch account.'),
      );

      // Write the error into the Journal,
      recordAccountJournalEvent(`account switch failed: ${safeErrorMessage}`, {
        level: 'error',
        accountLogin: row.login,
      });

      // and show it to the user.
      Alert.alert(t('Switch failed'), safeErrorMessage);
    } finally {
      // FINALLY: this part always runs at the end, after success or failure.
      // Give the commit permission back.
      cancelBrokerSessionCommitAuthorization(commitAuthorization);

      // Forget this attempt when it is still the current one.
      if (activeAccountSwitchAttemptRef.current?.authorization === commitAuthorization) {
        activeAccountSwitchAttemptRef.current = null;
      }

      // The switch is no longer running.
      accountSwitchInFlightRef.current = false;

      // Remove the spinner (only when the screen still exists).
      if (accountsMountedRef.current) {
        setConnectingKey(null);
      }
    }
  };

  // ---- C5. DELETING ACCOUNTS AND PASSWORDS, THE MENUS ------------------------------
  // handleRemoveSavedAccount: opens the delete popup for a saved row.
  /**
   * Prompts the user with a confirmation dialog before deleting the saved credentials for an account.
   */
  const handleRemoveSavedAccount = (row: OtherAccountRow) => {
    setDeleteTarget({ type: 'saved', row });
  };

  // openOtherAccountOptions: the menu shown when a saved row is held (long-press).
  const openOtherAccountOptions = (row: OtherAccountRow) => {
    // The menu title: the translated account name, or "Account <login>".
    const title = translateAccountCardName(row.name || `Account ${row.login}`, t);

    // Open the menu at once (and measure how fast it opened).
    runImmediateAction('accounts.saved.optionsSheet.open', () =>
      showAccountsActionSheet({
        // the title,
        title,

        // the plain MT5 look,
        presentation: 'mt5Plain',

        // as tall as its content,
        detent: 'auto',

        // opens without waiting,
        instantOpen: true,

        // slides in like MT5,
        entryMotion: 'mt5Slide',

        // runs the chosen action at once (it does not wait for the closing animation),
        runActionAfterClose: false,

        // one red "Delete account" button.
        actions: [
          { label: t('Delete account'), danger: true, onPress: () => handleRemoveSavedAccount(row) },
        ],
      }),
    );
  };

  const isInvestorReadOnly = useInvestorReadOnlySession();

  // openPasswordSheet: opens the change-password sheet for the master or the investor password.
  const openPasswordSheet = React.useCallback((type: 'master' | 'investor') => {
    if (isActiveSessionInvestorReadOnly()) {
      return;
    }
    setPasswordType(type);
    setPasswordSheetVisible(true);
  }, []);

  // Closes the delete popup without deleting anything.
  /**
   * Cancels the account deletion process and closes the confirmation modal.
   */
  const handleDismissDeleteAccount = () => {
    setDeleteTarget(null);
  };

  // handleConfirmDeleteAccount: the user pressed "Delete account" in the popup.
  /**
   * Permanently removes the selected account from local device storage and state.
   */
  const handleConfirmDeleteAccount = () => {
    // Remember which account it was,
    const target = deleteTarget;

    // and close the popup.
    setDeleteTarget(null);

    // A saved row: remove it from the list and remove its password. Done.
    if (target?.type === 'saved') {
      removeSavedAccount(target.row.login, target.row.brokerId);
      removeSavedAccountPassword(target.row.brokerId, target.row.login).catch(() => undefined);
      clearSavedLoginPassword(target.row.brokerId, target.row.login, {
        getItem: (key) => getSecureItemAsync(key),
        setItem: setSecureItemAsync,
      }).catch(() => undefined);
      return;
    }

    // Not the current account either: nothing to do.
    if (target?.type !== 'current') return;

    // The current account: when its login and broker are known,
    if (displayLogin && displayLogin !== '---' && brokerId) {
      // remove it from the saved list,
      removeSavedAccount(displayLogin, brokerId);

      // and remove its saved password.
      removeSavedAccountPassword(brokerId, displayLogin).catch(() => undefined);

      // Remove the Login screen's remembered login ONLY if it belongs to this deleted account
      // so deleting one account never deletes another saved account's password.
      removeSavedLoginCredentialsIfMatching(brokerId, displayLogin, {
        getItem: (key) => getSecureItemAsync(key),
        removeItem: removeSecureItemAsync,
      }).catch(() => undefined);
    }

    // Write it into the Journal.
    recordAccountJournalEvent('current account deleted and local session logged out', {
      level: 'success',
      accountLogin: displayLogin,
    });

    // Log out (the session ends at once; the rest of the clean-up runs in the background),
    // Delete must NOT redirect to /login (that's the logout flow). Go back
    // to the settings tab so the user sees the app in a logged-out state
    // without their old credentials pre-filled anywhere.
    // logoutBrokerSession invalidates the session synchronously; close the
    // screen immediately while the secure cleanup finishes in the background.
    const cleanup = logoutBrokerSession();

    // close this screen,
    closeAccountsScreen();

    // and log an error when the background clean-up fails.
    void cleanup.catch((error) => {
      console.error('[Accounts] Secure logout cleanup failed', redactAuthPayload(error));
    });
  };

  // handleClearSavedPassword: "Clear saved password" in the three-dot menu.
  const handleClearSavedPassword = React.useCallback(async () => {
    // Stop when it is already running or when the account is not known.
    if (clearPasswordInFlightRef.current || !brokerId || !displayLogin || displayLogin === '---') return;

    // Mark it as running.
    clearPasswordInFlightRef.current = true;
    try {
      // Remove the one-tap switch password of this account,
      await removeSavedAccountPassword(brokerId, displayLogin);

      // remove the Login screen's remembered password (the login id is kept),
      await clearSavedLoginPassword(brokerId, displayLogin, {
        getItem: (key) => getSecureItemAsync(key, true), setItem: setSecureItemAsync,
      });

      // and show a success message when the screen still exists.
      if (accountsMountedRef.current) setSuccessMessage(t('Saved password cleared'));
    } catch (error) {
      // On failure: log it and show an error.
      console.error('[Accounts] Failed to clear saved password', redactAuthPayload(error));
      if (accountsMountedRef.current) Alert.alert(t('Error'), t('Unable to clear saved password. Please try again.'));
    } finally {
      // At the end: mark it as not running.
      clearPasswordInFlightRef.current = false;
    }
  }, [brokerId, displayLogin, t]);

  // The settings of the three-dot menu, prepared before the tap (built again only when needed):
  const accountsOptionsSheetConfig = React.useMemo<Parameters<typeof showAccountsActionSheet>[0]>(() => ({
    // the plain MT5 look,
    presentation: 'mt5Plain',

    // as tall as its content,
    detent: 'auto',

    // opens without waiting,
    instantOpen: true,

    // slides in like MT5,
    entryMotion: 'mt5Slide',

    // runs the chosen action at once,
    runActionAfterClose: false,

    // a key that tells when the look of the menu changed,
    visualKey: `accounts.options|${isInvestorReadOnly ? 'investor' : 'master'}|${t('Change master password')}|${t('Delete account')}`,

    // and the available menu actions (investor read-only sessions cannot rotate account passwords):
    actions: [
      ...(!isInvestorReadOnly
        ? [
            // change the master password,
            { label: t('Change master password'), onPress: () => openPasswordSheet('master') },

            // change the investor (read-only) password,
            { label: t('Change investor password'), onPress: () => openPasswordSheet('investor') },
          ]
        : []),

      // clear the saved password,
      { label: t('Clear saved password'), onPress: () => { void handleClearSavedPassword(); } },

      // delete the current account (red).
      { label: t('Delete account'), danger: true, onPress: () => setDeleteTarget({ type: 'current' }) },
    ],
  }), [handleClearSavedPassword, isInvestorReadOnly, openPasswordSheet, showAccountsActionSheet, t]);

  // A function that prepares a menu in the background.
  const preloadAccountsActionSheet = useUIState((s) => s.preloadScopedActionSheet);

  // While visible, prepare the three-dot menu and pre-seed BrokersScreen into
  // DeferredRouteModule's cache after first visual paint so tapping "+" mounts
  // BrokersScreen synchronously on Frame 0 (matching Settings -> Accounts and Trade "+").
  React.useEffect(() => {
    if (!isScreenFocused) {
      return;
    }

    return scheduleAfterVisualFrame(() => {
      preloadAccountsActionSheet('settingsAccounts', accountsOptionsSheetConfig);
      void preloadBrokersScreen().catch(() => undefined);
    });
  }, [accountsOptionsSheetConfig, isScreenFocused, preloadAccountsActionSheet]);

  // openOptions: opens the three-dot menu at once.
  const openOptions = React.useCallback(() => {
    runImmediateAction('accounts.optionsSheet.open', () =>
      showAccountsActionSheet(accountsOptionsSheetConfig),
    );
  }, [accountsOptionsSheetConfig, showAccountsActionSheet]);

  // Texts for the delete popup. For a saved row they come from the row,
  // for the current account they come from the active card.
  const deleteAccountName = deleteTarget?.type === 'saved'
    ? translateAccountCardName(deleteTarget.row.name || `Account ${deleteTarget.row.login}`, t)
    : displayName;

  // The login id to show.
  const deleteAccountLogin = deleteTarget?.type === 'saved'
    ? deleteTarget.row.login
    : displayLogin;

  // The server to show.
  const deleteAccountServer = deleteTarget?.type === 'saved'
    ? deleteTarget.row.server || deleteTarget.row.brokerId
    : displayServerName;

  // The logo to show.
  const deleteAccountLogoUri = deleteTarget?.type === 'saved'
    ? deleteTarget.row.logoUrl
    : activeBrokerLogoUrl;

  // True when the popup is about the current account.
  const deleteAccountIsCurrent = deleteTarget?.type === 'current';

  // Pause background live-quote commits while scrolling the Accounts list on iOS.
  const iosScrollPauseHandlers = useIosScrollPauseHandlers();

  // Stable refs + callbacks so memoized SecondaryAccountRow items never re-render when unrelated state updates.
  const handleConnectSavedAccountRef = React.useRef(handleConnectSavedAccount);
  handleConnectSavedAccountRef.current = handleConnectSavedAccount;
  const openOtherAccountOptionsRef = React.useRef(openOtherAccountOptions);
  openOtherAccountOptionsRef.current = openOtherAccountOptions;

  const onConnectSavedAccount = React.useCallback((row: OtherAccountRow) => {
    void handleConnectSavedAccountRef.current(row);
  }, []);

  const onOpenOtherAccountOptions = React.useCallback((row: OtherAccountRow) => {
    openOtherAccountOptionsRef.current(row);
  }, []);

  const onToggleSavedAccountExpand = React.useCallback((row: OtherAccountRow, isExpanded: boolean) => {
    if (!isExpanded) {
      warmSavedAccountBroker(row);
    }

    setExpandedAccountKey(isExpanded ? null : row.key);
  }, [warmSavedAccountBroker]);

  const keyOtherAccountRow = React.useCallback((row: OtherAccountRow) => row.key, []);

  const isGatewayHealthy = health?.status === 'healthy';
  void isGatewayHealthy;

  const accountsListHeader = React.useMemo(() => (
    <>
      {/* ACTIVE ACCOUNT CARD: the account the user is logged in to now. */}
      {/* ── Active Account Card ── */}
      <View style={styles.activeCard}>
        {/* The diagonal ribbon in the top-right corner shows the account kind */}
        {/* (Demo / Real / Contest / Undefined). */}
        {/* Corner ribbons */}
        <View
          style={[
            styles.ribbonRight,
            {
              backgroundColor: activeEnvironmentBadge.backgroundColor,
              borderBottomWidth: activeEnvironmentBadge.borderColor ? 1 : 0,
              borderBottomColor: activeEnvironmentBadge.borderColor ?? 'transparent',
            },
          ]}
        >
          <Text style={[styles.ribbonRightText, { color: activeEnvironmentBadge.color }]}>{activeRibbonLabel}</Text>
        </View>

        {/* Top: Avatar + Name */}
        <View style={styles.activeTopRow}>
          <View style={[styles.avatarWrap, activeBrokerLogoUrl && !brokerLogoFailed[activeBrokerLogoUrl] ? { backgroundColor: 'transparent', borderRadius: 12, borderWidth: 1, borderColor: isDark ? 'rgba(255,255,255,0.16)' : 'rgba(15,23,42,0.14)' } : null]}>
            <BrokerLogoAvatar
              logoUri={activeBrokerLogoUrl}
              label={displayBrokerName}
              failed={activeBrokerLogoUrl ? !!brokerLogoFailed[activeBrokerLogoUrl] : false}
              onError={handleBrokerLogoError}
              variant="active"
              styles={styles}
            />
          </View>

          <View style={styles.activeInfoCol}>
            <View style={styles.nameAndBadges}>
              <Text style={styles.activeName} numberOfLines={1}>{displayName}</Text>
            </View>

            <Text style={styles.activeCompany} numberOfLines={2}>{displayBrokerName}</Text>
          </View>
        </View>

        {/* Balance — hero section + live metrics isolated in ActiveAccountLiveMetrics */}
        <ActiveAccountLiveMetrics
          isScreenFocused={isScreenFocused && appForeground}
          screenDataActive={screenDataActive && appForeground}
          activeAccount={activeAccount}
          accountDetailsId={accountDetails?.id}
          displayLogin={displayLogin}
          displayServerName={displayServerName}
          displayCurrency={displayCurrency}
          T={T}
          styles={styles}
          t={t}
        />
      </View>

      {/* ── Other Accounts ── */}
      <View style={styles.sectionHeader}>
        <Text style={styles.sectionLabel}>{t('Other Accounts')}</Text>
        {otherRows.length > 0 && (
          <Text style={styles.sectionCount}>{otherRows.length}</Text>
        )}
      </View>
    </>
  ), [
    T,
    accountDetails?.id,
    activeAccount,
    activeBrokerLogoUrl,
    activeEnvironmentBadge.backgroundColor,
    activeEnvironmentBadge.borderColor,
    activeEnvironmentBadge.color,
    activeRibbonLabel,
    appForeground,
    brokerLogoFailed,
    displayBrokerName,
    displayCurrency,
    displayLogin,
    displayName,
    displayServerName,
    handleBrokerLogoError,
    isDark,
    isGatewayHealthy,
    isScreenFocused,
    otherRows.length,
    screenDataActive,
    styles,
    t,
  ]);

  const accountsListEmpty = React.useMemo(() => (
    <View style={styles.emptyOtherCard}>
      <Ionicons name="people-outline" size={20} color={T.textDimmed} />
      <Text style={styles.emptyOtherTitle}>{t('No other accounts yet')}</Text>
      <Text style={styles.emptyOtherText}>
        {t('Sign in to another real, demo or contest account to switch between them with one tap.')}
      </Text>
      <FastPressable
        style={styles.emptyOtherButton}
        onPress={handleConnectAccount}
        latencyLabel="accounts.empty.connect.open"
      >
        <Ionicons name="add-circle-outline" size={16} color="#FFFFFF" />
        <Text style={styles.emptyOtherButtonText}>{t('Add account')}</Text>
      </FastPressable>
    </View>
  ), [T.textDimmed, handleConnectAccount, styles, t]);

  const renderOtherAccountItem = React.useCallback(({ item: row }: { item: OtherAccountRow }) => (
    <SecondaryAccountCardRow
      row={row}
      accountsThemeMode={accountsThemeMode}
      isDark={isDark}
      isExpanded={expandedAccountKey === row.key}
      isSwitching={connectingKey === row.key}
      connectingKey={connectingKey}
      logoFailed={row.logoUrl ? !!brokerLogoFailed[row.logoUrl] : false}
      isGatewayHealthy={isGatewayHealthy}
      T={T}
      styles={styles}
      t={t}
      onBrokerLogoError={handleBrokerLogoError}
      warmSavedAccountBroker={warmSavedAccountBroker}
      onConnectSavedAccount={onConnectSavedAccount}
      onToggleExpand={onToggleSavedAccountExpand}
      onOpenOptions={onOpenOtherAccountOptions}
    />
  ), [
    T,
    accountsThemeMode,
    brokerLogoFailed,
    connectingKey,
    expandedAccountKey,
    handleBrokerLogoError,
    isDark,
    isGatewayHealthy,
    onConnectSavedAccount,
    onOpenOtherAccountOptions,
    onToggleSavedAccountExpand,
    styles,
    t,
    warmSavedAccountBroker,
  ]);

  // ---- C6. WHAT IS DRAWN ON SCREEN (JSX) -------------------------------------------
  // JSX looks like HTML. Each tag is a box, a text, a button or an image.
  return (
    // The app's standard page wrapper.
    <Screen>
      {/* The whole page. */}
      <View style={styles.page}>
        {/* HEADER: the back arrow, the title and three buttons. */}
        <View style={styles.header}>
          {/* The back arrow button. */}
          <FastPressable
            style={styles.iconBtn}
            hitSlop={15}

            // closes the screen,
            onPress={closeAccountsScreen}

            // reacts when the finger goes down,
            activateOnPressIn

            // even at the very first touch,
            activateOnTouchStart

            // a name used to measure tap speed,
            latencyLabel="accounts.back"

            // the action should start within 50 ms,
            latencyBudgetMs={50}

            // no press delay.
            unstable_pressDelay={0}
          >
            {/* The arrow icon. */}
            <Ionicons name="arrow-back" size={28} color={T.text} />
          </FastPressable>

          {/* The title "Accounts". */}
          <Text style={styles.headerTitle}>{t('Accounts')}</Text>

          {/* The buttons on the right. */}
          <View style={styles.headerRight}>
            {/* Certification button (ribbon icon): opens the certification popup. */}
            <FastPressable
              style={styles.iconBtn}
              hitSlop={10}
              onPress={() => setCertificationVisible(true)}
              accessibilityRole="button"
              accessibilityLabel={t('Certification')}
              activateOnPressIn
              latencyLabel="accounts.certification.open"
              unstable_pressDelay={0}
            >
              <Ionicons name="ribbon-outline" size={24} color={T.text} />
            </FastPressable>

            {/* "+" button: add another account (opens the Brokers list). */}
            <FastPressable
              style={styles.iconBtn}
              hitSlop={10}
              onPress={handleConnectAccount}
              activateOnPressIn
              activateOnTouchStart
              latencyLabel="accounts.connect.open"
              latencyBudgetMs={50}
              unstable_pressDelay={0}
            >
              <Ionicons name="add" size={30} color={T.text} />
            </FastPressable>

            {/* Three-dot button: opens the menu (change password, clear saved password, */}
            {/* delete). */}
            <FastPressable
              style={styles.iconBtn}
              hitSlop={10}
              onPress={openOptions}
              activateOnPressIn
              activateOnTouchStart
              latencyLabel="accounts.options.open"
              unstable_pressDelay={0}
            >
              <Ionicons name="ellipsis-vertical" size={24} color={T.text} />
            </FastPressable>
          </View>
        </View>

        {/* THE LIST. It is drawn only when allowed (see showAccountsBody above). */}
        {/* Nothing may be added between this line and the list: a test checks it. */}
        {showAccountsBody ? (
        <FlatList

          // keep taps working while the keyboard is open,
          keyboardShouldPersistTaps="always"

          // on iOS a scroll may cancel a touch,
          canCancelContentTouches={Platform.OS === 'ios'}
          contentInsetAdjustmentBehavior="never"
          automaticallyAdjustContentInsets={false}

          // the list style,
          style={styles.content}

          // no scroll bar,
          showsVerticalScrollIndicator={false}

          // the rows: all rows while visible, only the first 2 while hidden,
          data={isScreenFocused ? otherRows : otherRows.slice(0, 2)}

          // the unique key of each row,
          keyExtractor={keyOtherAccountRow}

          // rows drawn at first: 4 while visible, 2 while hidden,
          // Virtualize the other-accounts list: render only what fills the screen
          // plus a small buffer, then render the rest lazily as the user scrolls.
          initialNumToRender={isScreenFocused ? 4 : 2}

          // at most 6 more rows per step,
          maxToRenderPerBatch={6}

          updateCellsBatchingPeriod={Platform.OS === 'ios' ? 50 : 16}

          // how much of the list (counted in screen heights) stays drawn,
          windowSize={isScreenFocused ? 9 : 3}

          // keep rows that are off screen attached.
          removeClippedSubviews={false}

          {...iosScrollPauseHandlers}

          // ListHeaderComponent = what is drawn ABOVE the rows: the active card and the
          // "Other Accounts" title.
          ListHeaderComponent={accountsListHeader}

          // ListEmptyComponent = what is drawn when there are no other accounts.
          ListEmptyComponent={accountsListEmpty}

          // renderItem = draws ONE memoized row of the other accounts list.
          renderItem={renderOtherAccountItem}
        />
        ) : null}
      </View>

      {/* POPUPS. Each one is drawn only while the screen is visible. */}
      {/* Change-password sheet (master or investor), at the bottom of the screen. */}
      {isScreenFocused && passwordSheetVisible && (
        // A dark layer over the page. "box-none" lets taps reach the items inside it.
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.modalOverlay}
          pointerEvents="box-none"
        >
          {/* Tapping the dark area closes the sheet. */}
          {/* Background tap to close */}
          <Pressable style={StyleSheet.absoluteFillObject} onPress={() => setPasswordSheetVisible(false)} />

          {/* The sheet itself: */}
          <View style={styles.modalContent}>
            {/* the change-password form. */}
            <ChangePasswordSheet

              // the login id,
              loginId={displayLogin}

              // master or investor,
              type={passwordType}

              // close when the user cancels,
              onClose={() => setPasswordSheetVisible(false)}

              // on success: close the sheet and show "... password change successfully".
              onSuccess={() => {
                setPasswordSheetVisible(false);
                setSuccessMessage(`${t(passwordType === 'master' ? 'Master' : 'Investor')} ${t('password change successfully')}`);
              }}
            />
          </View>
        </KeyboardAvoidingView>
      )}

      {/* The certification popup (ribbon button). */}
      {isScreenFocused && certificationVisible ? (
        <CertificationDialog
          visible
          onClose={() => setCertificationVisible(false)}
        />
      ) : null}

      {/* Delete popup: asks the user to confirm deleting the current account or a saved one. */}
      {/* Delete Account Confirmation Modal */}
      {isScreenFocused && deleteTarget && (
        // A dark layer that centres the popup.
        <View
          style={[
            styles.modalOverlay,
            {
              justifyContent: 'center',
              alignItems: 'center',
              paddingTop: Math.max(24, insets.top + 12),
              paddingBottom: Math.max(24, insets.bottom + 12),
              paddingLeft: Math.max(24, insets.left + 16),
              paddingRight: Math.max(24, insets.right + 16),
            },
          ]}
          pointerEvents="box-none"
        >
          {/* Tapping the dark area cancels. */}
          <Pressable style={StyleSheet.absoluteFillObject} onPress={handleDismissDeleteAccount} />
          <View style={[styles.deleteModal, { maxHeight: '100%' }]}>
            <ScrollView
              bounces={false}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="always"
              canCancelContentTouches={Platform.OS === 'ios'}
              contentContainerStyle={styles.deleteModalBody}
            >
              {/* The header: a red bin icon, "Current account" or "Saved account", and a close */}
              {/* (X) button. */}
              <View style={styles.deleteHeaderRow}>
                <View style={styles.deleteHeaderLeft}>
                  <View style={styles.deleteIconWrap}>
                    <Ionicons name="trash-outline" size={20} color="#EF4444" />
                  </View>
                  <Text style={styles.deleteEyebrow}>
                    {deleteAccountIsCurrent ? t('Current account') : t('Saved account')}
                  </Text>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('Cancel')}
                  style={styles.deleteCloseButton}
                  onPress={handleDismissDeleteAccount}
                  hitSlop={8}
                >
                  <Ionicons name="close" size={20} color={T.textMuted} />
                </Pressable>
              </View>

              {/* The question. */}
              <Text style={styles.deleteTitle}>
                {deleteAccountIsCurrent ? t('Delete current account?') : t('Delete saved account?')}
              </Text>

              {/* What will happen. */}
              <Text style={styles.deleteMessage}>
                {deleteAccountIsCurrent
                  ? t('This signs out the active session and clears saved credentials from this device.')
                  : t('This removes the saved account and password from this device.')}
              </Text>

              {/* A small card with the logo, name, login id and server of that account. */}
              <View style={styles.deleteAccountCard}>
                <View style={[styles.deleteAccountAvatar, deleteAccountLogoUri && !brokerLogoFailed[deleteAccountLogoUri] ? { backgroundColor: 'transparent', borderRadius: 10, borderWidth: 1, borderColor: isDark ? 'rgba(255,255,255,0.16)' : 'rgba(15,23,42,0.14)' } : null]}>
                  <BrokerLogoAvatar
                    logoUri={deleteAccountLogoUri}
                    label={deleteAccountServer}
                    failed={deleteAccountLogoUri ? !!brokerLogoFailed[deleteAccountLogoUri] : false}
                    onError={handleBrokerLogoError}
                    variant="secondary"
                    styles={styles}
                  />
                </View>
                <View style={styles.deleteAccountInfo}>
                  <Text style={styles.deleteAccountName} numberOfLines={1}>{deleteAccountName}</Text>
                  <Text style={styles.deleteAccountMeta} numberOfLines={1}>
                    {deleteAccountLogin} · {deleteAccountServer}
                  </Text>
                </View>
              </View>

              {/* The two buttons: "Cancel" and the red "Delete account". */}
              <View style={styles.deleteActions}>
                <Pressable
                  style={[styles.deleteBtn, styles.deleteBtnSecondary]}
                  onPress={handleDismissDeleteAccount}
                >
                  <Text style={styles.deleteBtnSecondaryText}>{t('Cancel')}</Text>
                </Pressable>
                <Pressable
                  style={[styles.deleteBtn, styles.deleteBtnPrimary]}
                  onPress={handleConfirmDeleteAccount}
                >
                  <Text style={styles.deleteBtnPrimaryText}>{t('Delete account')}</Text>
                </Pressable>
              </View>
            </ScrollView>
          </View>
        </View>
      )}

      {/* Success popup: a green tick and the message (for example "Account switched */}
      {/* successfully"). */}
      {/* Success Modal */}
      {isScreenFocused && !!successMessage && (
        <View
          style={[
            styles.modalOverlay,
            {
              justifyContent: 'center',
              alignItems: 'center',
              paddingTop: Math.max(24, insets.top + 12),
              paddingBottom: Math.max(24, insets.bottom + 12),
              paddingLeft: Math.max(24, insets.left + 16),
              paddingRight: Math.max(24, insets.right + 16),
            },
          ]}
          pointerEvents="box-none"
        >
          <Pressable style={StyleSheet.absoluteFillObject} onPress={() => setSuccessMessage('')} />
          <View style={[styles.successModal, { maxHeight: '100%' }]}>
            <ScrollView
              bounces={false}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="always"
              canCancelContentTouches={Platform.OS === 'ios'}
              style={{ width: '100%' }}
              contentContainerStyle={{ alignItems: 'center' }}
            >
              <View style={styles.successIconBox}>
                <Ionicons name="checkmark" size={32} color="#fff" />
              </View>
              <Text style={styles.successTitle}>{t('Success')}</Text>
              <Text style={styles.successDesc}>{successMessage}</Text>
              <Pressable style={styles.successBtn} onPress={() => setSuccessMessage('')}>
                <Text style={styles.successBtnText}>{t('OK')}</Text>
              </Pressable>
            </ScrollView>
          </View>
        </View>
      )}

      {/* The bottom menu (action sheet) of this screen, only while visible. */}
      {isScreenFocused ? <AccountsActionSheetHost /> : null}

      <InvestorReadOnlyLoginModal
        visible={isScreenFocused && investorLoginConfirm.isOpen}
        accountLogin={investorLoginConfirm.prompt?.accountLogin ?? ''}
        brokerName={investorLoginConfirm.prompt?.brokerName ?? ''}
        onUseMasterPassword={investorLoginConfirm.handleUseMasterPassword}
        onConfirmReadOnly={investorLoginConfirm.handleConfirmReadOnly}
        onDismiss={investorLoginConfirm.handleDismiss}
      />
    </Screen>
  );
});

// Dedicated memoized live-metrics island for the active account card so every WebSocket
// quote/account tick updates only this small subtree instead of re-rendering AccountsScreenInner.
const ActiveAccountLiveMetrics = React.memo(function ActiveAccountLiveMetrics({
  isScreenFocused,
  screenDataActive,
  activeAccount,
  accountDetailsId,
  displayLogin,
  displayServerName,
  displayCurrency,
  T,
  styles,
  t,
}: {
  isScreenFocused: boolean;
  screenDataActive: boolean;
  activeAccount: TradingAccount | undefined;
  accountDetailsId: string | undefined;
  displayLogin: string;
  displayServerName: string;
  displayCurrency: string;
  T: ThemeColors;
  styles: ReturnType<typeof makeStyles>;
  t: (key: string) => string;
}) {
  const retainedLiveMetricsRef = React.useRef<RetainedAccountsLiveMetrics | null>(null);
  if (retainedLiveMetricsRef.current === null) {
    const initialMetrics = useLiveAccountState.getState();
    retainedLiveMetricsRef.current = {
      login: initialMetrics.login,
      balance: initialMetrics.balance,
      credit: initialMetrics.credit,
      total_swap: initialMetrics.total_swap,
      equity: initialMetrics.equity,
      margin_free: initialMetrics.margin_free,
      floating: initialMetrics.floating,
      metricFlags: initialMetrics.metricFlags,
      staleMetricFlags: initialMetrics.staleMetricFlags,
      margin: initialMetrics.margin,
      margin_level: initialMetrics.margin_level,
      currency: initialMetrics.currency,
      currency_digits: initialMetrics.currency_digits,
    };
  }

  const liveMetrics = useLiveAccountState(
    useShallow((state): RetainedAccountsLiveMetrics => (
      isScreenFocused
        ? {
          login: state.login,
          balance: state.balance,
          credit: state.credit,
          total_swap: state.total_swap,
          equity: state.equity,
          margin_free: state.margin_free,
          floating: state.floating,
          metricFlags: state.metricFlags,
          staleMetricFlags: state.staleMetricFlags,
          margin: state.margin,
          margin_level: state.margin_level,
          currency: state.currency,
          currency_digits: state.currency_digits,
        }
        : retainedLiveMetricsRef.current as RetainedAccountsLiveMetrics
    )),
  );
  if (isScreenFocused) {
    retainedLiveMetricsRef.current = liveMetrics;
  }

  const {
    login: liveLogin,
    balance: liveBalance,
    credit: liveCredit,
    total_swap: liveTotalSwap,
    equity: liveEquity,
    margin_free: liveMarginFree,
    floating: liveFloating,
    metricFlags: liveMetricFlags,
    staleMetricFlags: liveStaleMetricFlags,
    margin: liveMargin,
    margin_level: liveMarginLevel,
    currency: liveCurrency,
    currency_digits: liveCurrencyDigits,
  } = liveMetrics;

  const retainedPositionsRef = React.useRef<RetainedAccountsPositions | null>(null);
  if (retainedPositionsRef.current === null) {
    const initialPositions = usePositionsState.getState();
    retainedPositionsRef.current = {
      positions: initialPositions.positions,
      hydratedLogin: initialPositions.hydratedLogin,
    };
  }

  const livePositionState = usePositionsState(
    useShallow((state): RetainedAccountsPositions => (
      isScreenFocused
        ? { positions: state.positions, hydratedLogin: state.hydratedLogin }
        : retainedPositionsRef.current as RetainedAccountsPositions
    )),
  );
  if (isScreenFocused) {
    retainedPositionsRef.current = livePositionState;
  }

  const { positions: rawLivePositions, hydratedLogin: liveHydratedLogin } = livePositionState;
  const livePositions = useMemo(
    () => (
      rawLivePositions.length === 0
        ? rawLivePositions
        : dedupePositionsById(rawLivePositions.filter((position) => isRenderablePositionSymbol(position.symbol)))
    ),
    [rawLivePositions],
  );

  const retainedTradingAccountRef = React.useRef(useTradingState.getState().account);
  const liveTradingAccount = useTradingState((state) => (
    isScreenFocused ? state.account : retainedTradingAccountRef.current
  ));
  if (isScreenFocused) {
    retainedTradingAccountRef.current = liveTradingAccount;
  }

  const liveMatchesActiveAccount = liveLogin !== 0 && (!activeAccount || liveLogin === activeAccount.login);
  const resolvedAccountLogin = activeAccount?.login ?? (accountDetailsId ? Number(accountDetailsId) : undefined);

  const livePositionSymbols = useMemo(
    () => Array.from(new Set(livePositions.map((p) => p.symbol))),
    [livePositions],
  );

  const appForeground = useAppForeground();
  const liveQuoteDataActive = isScreenFocused && screenDataActive && liveMatchesActiveAccount;
  const foregroundLiveQuoteDataActive = liveQuoteDataActive && appForeground;

  useWatchlistLiveQuotes(livePositionSymbols, foregroundLiveQuoteDataActive);
  const liveQuotes = useMarketData(livePositionSymbols, foregroundLiveQuoteDataActive);

  const liveAccountSummary = useMemo(() => {
    const summary = buildTradeAccountSummary(
      {
        login: liveLogin,
        balance: liveBalance,
        credit: liveCredit,
        total_swap: liveTotalSwap,
        equity: liveEquity,
        margin: liveMargin,
        margin_free: liveMarginFree,
        margin_level: liveMarginLevel,
        floating: liveFloating,
        currency: liveCurrency,
        currency_digits: liveCurrencyDigits,
        metricFlags: liveMetricFlags,
        staleMetricFlags: liveStaleMetricFlags,
      },
      liveTradingAccount,
    );

    const fallbackBalance =
      typeof activeAccount?.balance === 'number' && Number.isFinite(activeAccount.balance)
        ? activeAccount.balance
        : 0;
    const resolvedBalance =
      summary.balance !== 0
        ? summary.balance
        : (liveMetricFlags?.balance === true ? summary.balance : fallbackBalance);
    const normalizedSummary =
      resolvedBalance !== summary.balance
        ? { ...summary, balance: resolvedBalance }
        : summary;

    if (
      livePositions.length === 0 &&
      resolvedAccountLogin !== undefined &&
      (liveHydratedLogin === String(resolvedAccountLogin) ||
        (liveMetricFlags?.margin === true &&
          liveMargin === 0 &&
          liveMetricFlags?.floating === true &&
          liveFloating === 0))
    ) {
      const accountMoneyDigits =
        resolveAccountCurrencyDigits(
          {
            currency: normalizedSummary.currency || liveCurrency,
            currency_digits: liveCurrencyDigits,
          },
          liveCurrencyDigits,
        ) ?? 2;
      const moneyScale = Math.pow(10, accountMoneyDigits);
      const credit = Number.isFinite(normalizedSummary.credit) ? normalizedSummary.credit : 0;
      const settledEquity = Math.round((normalizedSummary.balance + credit) * moneyScale) / moneyScale;
      const finalEquity =
        settledEquity !== 0
          ? settledEquity
          : (Number.isFinite(normalizedSummary.equity) && normalizedSummary.equity !== 0 ? normalizedSummary.equity : 0);
      const finalFreeMargin =
        finalEquity !== 0
          ? finalEquity
          : (Number.isFinite(normalizedSummary.freeMargin) && normalizedSummary.freeMargin !== 0 ? normalizedSummary.freeMargin : 0);

      const flatResult = resolveRenderableTradeAccountSummary(
        {
          ...normalizedSummary,
          credit,
          floating: 0,
          margin: 0,
          marginLevel: 0,
          equity: finalEquity,
          freeMargin: finalFreeMargin,
        },
        0,
        0,
      );
      if (finalEquity !== 0 && flatResult.equity === 0) {
        return {
          ...flatResult,
          equity: finalEquity,
          freeMargin: finalFreeMargin,
        };
      }
      return flatResult;
    }

    const accountCurrency = normalizedSummary.currency || liveCurrency || activeAccount?.currency;
    const unhydratedTotalSwap = resolveUnhydratedTotalSwap(normalizedSummary);
    const floating = resolveTradeFloatingPnl(
      normalizedSummary.floating,
      livePositions,
      liveHydratedLogin,
      resolvedAccountLogin,
      liveQuotes,
      unhydratedTotalSwap,
      accountCurrency,
    );
    const equityFloating = resolveTradeEquityFloatingPnl(
      normalizedSummary.floating,
      livePositions,
      liveHydratedLogin,
      resolvedAccountLogin,
      liveQuotes,
      unhydratedTotalSwap,
      accountCurrency,
    );

    return resolveRenderableTradeAccountSummary(normalizedSummary, floating, normalizedSummary.margin, equityFloating);
  }, [liveLogin, liveBalance, liveCredit, liveTotalSwap, liveEquity, liveMargin, liveMarginFree, liveMarginLevel, liveFloating, liveCurrency, liveCurrencyDigits, liveMetricFlags, liveStaleMetricFlags, liveTradingAccount, activeAccount?.balance, activeAccount?.currency, livePositions, liveHydratedLogin, resolvedAccountLogin, liveQuotes]);

  const displayBalance = liveMatchesActiveAccount
    ? (liveMetricFlags?.balance === true || liveAccountSummary.balance !== 0 || !activeAccount
        ? fmt.price(liveAccountSummary.balance)
        : fmt.price(activeAccount.balance))
    : (activeAccount ? fmt.price(activeAccount.balance) : '---');
  const displayEquity = liveMatchesActiveAccount ? fmt.price(liveAccountSummary.equity) : activeAccount ? fmt.price(activeAccount.equity) : '---';
  const displayLeverage = activeAccount ? `1:${activeAccount.leverage}` : '---';
  const displayFreeMargin = liveMatchesActiveAccount ? fmt.price(liveAccountSummary.freeMargin) : activeAccount ? fmt.price(activeAccount.freeMargin) : '---';
  const displayFloatingPnl = liveMatchesActiveAccount ? liveAccountSummary.floating : (activeAccount?.floatingPnl ?? 0);

  const livePositionsMatchActive =
    liveHydratedLogin != null &&
    resolvedAccountLogin != null &&
    liveHydratedLogin === String(resolvedAccountLogin);

  const displayOpenPositions = livePositionsMatchActive
    ? livePositions.length
    : (activeAccount?.openPositions ?? 0);

  React.useEffect(() => {
    if (resolvedAccountLogin == null) return;
    return scheduleAfterVisualFrame(() => {
      void usePositionsState.getState().hydrateCachedPositions(String(resolvedAccountLogin));
    });
  }, [resolvedAccountLogin]);

  React.useEffect(() => {
    if (!screenDataActive || resolvedAccountLogin == null) return;
    return scheduleAfterVisualFrame(() => {
      void usePositionsState.getState().refreshPositions(String(resolvedAccountLogin));
    });
  }, [screenDataActive, resolvedAccountLogin]);

  return (
    <>
      <View style={styles.balanceSection}>
        <Text style={styles.balanceLabel}>{t('Balance')}</Text>
        <Text style={styles.balanceValue}>{displayBalance} <Text style={styles.balanceCurrency}>{displayCurrency}</Text></Text>
      </View>

      <View style={styles.metricsGrid}>
        <View style={styles.metricItem}>
          <Text style={styles.metricLabel}>{t('Equity')}</Text>
          <Text style={styles.metricValue}>{displayEquity}</Text>
        </View>

        <View style={styles.metricItem}>
          <Text style={styles.metricLabel}>{t('Free Margin')}</Text>
          <Text style={styles.metricValue}>{displayFreeMargin}</Text>
        </View>

        <View style={styles.metricItem}>
          <Text style={styles.metricLabel}>{t('Leverage')}</Text>
          <Text style={styles.metricValue}>{displayLeverage}</Text>
        </View>

        <View style={styles.metricItem}>
          <Text style={styles.metricLabel}>{t('Floating Profit/Loss')}</Text>
          <Text style={[styles.metricValue, { color: displayFloatingPnl >= 0 ? T.trading.profit : '#EF4444' }]} numberOfLines={1}>{displayFloatingPnl >= 0 ? '+' : ''}{fmt.price(displayFloatingPnl)}</Text>
        </View>
      </View>

      <View style={styles.detailChipsRow}>
        <View style={styles.detailChip}>
          <Ionicons name="key-outline" size={13} color={T.textMuted} />
          <Text style={styles.detailChipText}>{displayLogin}</Text>
        </View>

        <View style={styles.detailChip}>
          <Ionicons name="server-outline" size={13} color={T.textMuted} />
          <Text style={styles.detailChipText} numberOfLines={2}>{displayServerName}</Text>
        </View>

        <View style={styles.detailChip}>
          <Ionicons name="briefcase-outline" size={13} color={T.textMuted} />
          <Text style={styles.detailChipText}>{displayOpenPositions} {t('open')}</Text>
        </View>
      </View>
    </>
  );
});

// Memoized row for "Other Accounts" cards so expanding/switching one row never re-renders siblings.
const SecondaryAccountCardRow = React.memo(function SecondaryAccountCardRow({
  row,
  accountsThemeMode,
  isDark,
  isExpanded,
  isSwitching,
  connectingKey,
  logoFailed,
  T,
  styles,
  t,
  onBrokerLogoError,
  warmSavedAccountBroker,
  onConnectSavedAccount,
  onToggleExpand,
  onOpenOptions,
}: {
  row: OtherAccountRow;
  accountsThemeMode: 'light' | 'dark';
  isDark: boolean;
  isExpanded: boolean;
  isSwitching: boolean;
  connectingKey: string | null;
  logoFailed: boolean;
  isGatewayHealthy: boolean;
  T: ThemeColors;
  styles: ReturnType<typeof makeStyles>;
  t: (key: string) => string;
  onBrokerLogoError: (logoUri: string) => void;
  warmSavedAccountBroker: (row: OtherAccountRow) => void;
  onConnectSavedAccount: (row: OtherAccountRow) => void;
  onToggleExpand: (row: OtherAccountRow, isExpanded: boolean) => void;
  onOpenOptions: (row: OtherAccountRow) => void;
}) {
  const environment = resolveSavedAccountEnvironmentForDisplay(row);
  const environmentBadge = resolveAccountEnvironmentBadgeTheme(
    SETTINGS_ACCOUNT_ENVIRONMENT_BADGES[environment],
    accountsThemeMode,
  );
  const ribbonLabel = t(environmentBadge.label);
  const accountDisplayName = translateAccountCardName(row.name || `Account ${row.login}`, t);
  const live = row.liveAccount;
  const metrics = live ? buildSavedAccountSnapshot(live) : row.snapshot;

  const ribbonStyle = [
    styles.ribbonRight,
    {
      backgroundColor: environmentBadge.backgroundColor,
      borderBottomWidth: environmentBadge.borderColor ? 1 : 0,
      borderBottomColor: environmentBadge.borderColor ?? 'transparent',
    },
  ];

  const serverLabel = row.serverLabel || t('Server unavailable');

  const balanceText = metrics ? fmt.price(metrics.balance) : '---';
  const equityText = metrics ? fmt.price(metrics.equity) : '---';
  const freeMarginText = metrics ? fmt.price(metrics.freeMargin) : '---';
  const leverageText = metrics ? `1:${metrics.leverage}` : '---';
  const floatingPnl = metrics?.floatingPnl ?? 0;
  const floatingPnlText = metrics ? `${floatingPnl >= 0 ? '+' : ''}${fmt.price(floatingPnl)}` : '---';
  const openPositionsText = metrics ? String(metrics.openPositions) : '---';

  const switchButton = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('Switch to this account')}
      accessibilityState={{ disabled: isSwitching || !!connectingKey, busy: isSwitching }}
      style={[styles.connectButton, isSwitching && styles.connectButtonBusy]}
      onPressIn={() => warmSavedAccountBroker(row)}
      onPress={() => onConnectSavedAccount(row)}
      disabled={isSwitching || !!connectingKey}
      latencyLabel="accounts.saved.switch"
      unstable_pressDelay={0}
      hitSlop={6}
    >
      {isSwitching ? (
        <ActivityIndicator size="small" color="#FFFFFF" />
      ) : (
        <>
          <Ionicons name="swap-horizontal" size={14} color="#FFFFFF" />
          <Text style={styles.connectButtonText}>{t('Switch')}</Text>
        </>
      )}
    </Pressable>
  );

  return (
    <Pressable
      style={[
        styles.secondaryCard,
        !isExpanded && styles.secondaryCardCollapsed,
        isExpanded && styles.secondaryCardExpanded,
      ]}
      onPress={() => onToggleExpand(row, isExpanded)}
      onLongPress={() => onOpenOptions(row)}
      delayLongPress={400}
      unstable_pressDelay={Platform.OS === 'ios' ? 95 : 0}
    >
      {!!ribbonLabel && (
        <View style={ribbonStyle}>
          <Text style={[styles.ribbonRightText, { color: environmentBadge.color }]}>{ribbonLabel}</Text>
        </View>
      )}

      <View style={styles.secondaryTopRow}>
        <View style={styles.secondaryLeft}>
          <View style={[styles.secondaryAvatar, row.logoUrl && !logoFailed ? { backgroundColor: 'transparent', borderRadius: 10, borderWidth: 1, borderColor: isDark ? 'rgba(255,255,255,0.16)' : 'rgba(15,23,42,0.14)' } : null]}>
            <BrokerLogoAvatar
              logoUri={row.logoUrl}
              label={serverLabel || row.brokerId}
              failed={logoFailed}
              onError={onBrokerLogoError}
              variant="secondary"
              styles={styles}
            />
          </View>

          <View style={styles.secondaryInfo}>
            <View style={styles.nameAndBadges}>
              <Text style={styles.secondaryName} numberOfLines={1}>{accountDisplayName}</Text>
            </View>
            <Text style={styles.secondaryMeta} numberOfLines={1}>
              {row.login} · {serverLabel || row.brokerId}
            </Text>
          </View>
        </View>

        <View style={styles.secondaryActions}>
          <Ionicons
            name={isExpanded ? 'chevron-up' : 'chevron-down'}
            size={18}
            color={T.textDimmed}
          />
        </View>
      </View>

      {isExpanded && (
        <>
          <View style={styles.balanceSection}>
            <Text style={styles.balanceLabel}>{t('Balance')}</Text>
            <Text style={styles.balanceValue}>
              {balanceText}{' '}
              {metrics ? <Text style={styles.balanceCurrency}>{metrics.currency}</Text> : null}
            </Text>
          </View>

          <View style={styles.metricsGrid}>
            <View style={styles.metricItem}>
              <Text style={styles.metricLabel}>{t('Equity')}</Text>
              <Text style={styles.metricValue}>{equityText}</Text>
            </View>
            <View style={styles.metricItem}>
              <Text style={styles.metricLabel}>{t('Free Margin')}</Text>
              <Text style={styles.metricValue}>{freeMarginText}</Text>
            </View>
            <View style={styles.metricItem}>
              <Text style={styles.metricLabel}>{t('Leverage')}</Text>
              <Text style={styles.metricValue}>{leverageText}</Text>
            </View>
            <View style={styles.metricItem}>
              <Text style={styles.metricLabel}>{t('Floating Profit/Loss')}</Text>
              <Text
                style={[styles.metricValue, metrics && { color: floatingPnl >= 0 ? T.trading.profit : '#EF4444' }]}
                numberOfLines={1}
              >
                {floatingPnlText}
              </Text>
            </View>
          </View>

          <View style={styles.detailChipsRow}>
            <View style={styles.detailChip}>
              <Ionicons name="key-outline" size={13} color={T.textMuted} />
              <Text style={styles.detailChipText}>{row.login}</Text>
            </View>
            <View style={styles.detailChip}>
              <Ionicons name="server-outline" size={13} color={T.textMuted} />
              <Text style={styles.detailChipText}>{serverLabel || row.brokerId}</Text>
            </View>
            <View style={styles.detailChip}>
              <Ionicons name="briefcase-outline" size={13} color={T.textMuted} />
              <Text style={styles.detailChipText}>{openPositionsText} {t('open')}</Text>
            </View>
          </View>

          <View style={styles.activeDivider} />

          <View style={[styles.activeFooter, { justifyContent: 'flex-end' }]}>
            {switchButton}
          </View>
        </>
      )}
    </Pressable>
  );
});

// ============================================================================
// D. BrokerLogoAvatar: draws the broker logo, or 1-2 letters when there is no
// logo or the logo failed to load.
// ============================================================================
/**
 * Renders a circular avatar displaying the broker's logo, falling back to a generic icon if the image fails to load.
 */
function BrokerLogoAvatar({
  // logoUri = the logo address,
  logoUri,

  // label = the broker or server name (for the letters and for screen readers),
  label,

  // failed = true when this logo failed before,
  failed,

  // onError = called when the logo fails to load,
  onError,

  // variant = "active" (big, for the active card) or "secondary" (small, for rows),
  variant,

  // styles = the screen styles.
  styles,
}: {
  logoUri: string;
  label: string;
  failed: boolean;
  onError: (logoUri: string) => void;
  variant: 'active' | 'secondary';
  styles: ReturnType<typeof makeStyles>;
}) {
  // Pick the image style for the variant.
  const imageStyle = variant === 'active' ? styles.avatarImage : styles.secondaryAvatarImage;

  // Pick the letters style for the variant.
  const initialsStyle = variant === 'active' ? styles.avatarText : styles.secondaryAvatarText;

  // No logo, or it failed: show the letters.
  if (!logoUri || failed) {
    return (
      <Text style={initialsStyle}>{formatBrokerInitials(label)}</Text>
    );
  }

  // Otherwise show the logo image:
  return (
    <Image
      key={logoUri}

      // keep the real colours even when the phone inverts colours,
      accessibilityIgnoresInvertColors

      // the name read by screen readers,
      accessibilityLabel={`${label} broker logo`}

      // the logo address,
      source={{ uri: logoUri }}

      // the size,
      style={imageStyle}

      // fit the whole logo inside the box,
      resizeMode="contain"

      // downsample large remote PNGs in Fresco on Android instead of decoding full-res bitmaps,
      resizeMethod={Platform.OS === 'android' ? 'resize' : undefined}

      // when loading fails, report it (the letters are shown from then on).
      onError={() => onError(logoUri)}
    />
  );
}

// ============================================================================
// E. STYLES (colours, sizes and spacing)
// Building styles takes time, so they are kept in a cache, by theme and top size.
// ============================================================================
const ACCOUNTS_STYLES_CACHE = new Map<string, ReturnType<typeof buildAccountsStyles>>();
const MAX_ACCOUNTS_STYLES_CACHE = 4;

// makeStyles: returns the styles for a theme.
// T = the colours, isDark = dark theme, safeTop = the size of the notch area.
const makeStyles = (T: ThemeColors, isDark: boolean, safeTop: number) => {
  // The cache is used only for the two standard colour sets.
  if ((isDark && T === GDark) || (!isDark && T === GLight)) {
    // The cache key, for example "dark:24".
    const key = `${isDark ? 'dark' : 'light'}:${safeTop}`;

    // Already built: reuse it.
    const cached = ACCOUNTS_STYLES_CACHE.get(key);
    if (cached) {
      return cached;
    }

    // Not built yet: build it and keep it in the cache (bounded LRU).
    const created = buildAccountsStyles(T, isDark, safeTop);
    if (ACCOUNTS_STYLES_CACHE.size >= MAX_ACCOUNTS_STYLES_CACHE) {
      const oldestKey = ACCOUNTS_STYLES_CACHE.keys().next().value;
      if (oldestKey !== undefined) ACCOUNTS_STYLES_CACHE.delete(oldestKey);
    }
    ACCOUNTS_STYLES_CACHE.set(key, created);

    return created;
  }

  // Another colour set: build new styles without caching them.
  return buildAccountsStyles(T, isDark, safeTop);
};

// buildAccountsStyles: creates all the styles of this screen.
const buildAccountsStyles = (T: ThemeColors, isDark: boolean, safeTop: number) => {
  // Card background: a glass colour in dark theme, white in light theme.
  const cardBg = isDark ? T.glass2 : '#FFFFFF';

  // A slightly raised background for small boxes.
  const raisedBg = isDark ? T.glass1 : 'rgba(0,0,0,0.03)';

  // The card border colour.
  const cardBorder = isDark ? T.border : 'rgba(0,0,0,0.06)';

  // The divider line colour.
  const divider = isDark ? T.borderSubtle : 'rgba(0,0,0,0.05)';

  // StyleSheet.create checks the styles and makes them faster to use.
  return StyleSheet.create({
  // The page background.
  page: {
    flex: 1,
    backgroundColor: T.bgRoot,
  },

  // The dark layer behind the popups, covering the whole screen.
  modalOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
    justifyContent: 'flex-end',
    zIndex: 999,
    elevation: 999,
  },

  // The box that holds the password sheet (full width).
  modalContent: {
    width: '100%',
  },

  // SUCCESS POPUP: the box,
  successModal: {
    width: '85%',
    maxWidth: 340,
    backgroundColor: T.glass2,
    borderRadius: 24,
    padding: 24,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: T.borderMedium,
    shadowColor: '#000', shadowOffset: { width: 0, height: 8 }, shadowOpacity: 0.2, shadowRadius: 24, elevation: 12,
  },

  // the green round tick,
  successIconBox: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: '#34C759',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 16,
  },

  // the title,
  successTitle: {
    color: T.text,
    fontSize: FONT_SIZE.heading,
    fontWeight: FONT_WEIGHT.semibold,
    marginBottom: 8,
  },

  // the message,
  successDesc: {
    color: T.textSub,
    fontSize: FONT_SIZE.base,
    textAlign: 'center',
    marginBottom: 24,
    lineHeight: 20,
  },

  // the "OK" button,
  successBtn: {
    backgroundColor: T.accent,
    width: '100%',
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
  },

  // and its text.
  successBtnText: {
    color: '#fff',
    fontSize: FONT_SIZE.xl,
    fontWeight: FONT_WEIGHT.uiSemibold,
  },

  // DELETE POPUP: the box,
  deleteModal: {
    width: '88%',
    maxWidth: 360,
    backgroundColor: cardBg,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: isDark ? cardBorder : 'rgba(15,23,42,0.08)',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 14 },
    shadowOpacity: 0.2,
    shadowRadius: 28,
    elevation: 16,
    overflow: 'hidden',
  },

  // the inner padding,
  deleteModalBody: {
    padding: 18,
  },

  // the header row,
  deleteHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },

  // the left part of the header,
  deleteHeaderLeft: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
  },

  // the round red bin icon,
  deleteIconWrap: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: isDark ? 'rgba(239,68,68,0.18)' : 'rgba(239,68,68,0.12)',
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 10,
  },

  // the small "Current account / Saved account" text,
  deleteEyebrow: {
    flexShrink: 1,
    color: T.textMuted,
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.medium,
    letterSpacing: 0,
    textTransform: 'uppercase',
  },

  // the question,
  deleteTitle: {
    color: T.text,
    fontSize: FONT_SIZE.title,
    fontWeight: FONT_WEIGHT.medium,
    lineHeight: 24,
    marginBottom: 8,
  },

  // the round close (X) button,
  deleteCloseButton: {
    width: 34,
    height: 34,
    borderRadius: 17,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: isDark ? raisedBg : '#F1F5F9',
    marginLeft: 10,
  },

  // the message,
  deleteMessage: {
    color: T.textSub,
    fontSize: FONT_SIZE.md,
    lineHeight: 19,
    marginBottom: 14,
  },

  // the small account card,
  deleteAccountCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: isDark ? raisedBg : '#F8FAFC',
    borderRadius: 14,
    padding: 10,
    borderWidth: 1,
    borderColor: isDark ? cardBorder : 'rgba(15,23,42,0.08)',
    marginBottom: 10,
  },

  // its logo box,
  deleteAccountAvatar: {
    width: 40,
    height: 40,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: isDark ? cardBg : '#FFFFFF',
    overflow: 'hidden',
    marginRight: 12,
  },

  // its text column,
  deleteAccountInfo: {
    flex: 1,
    minWidth: 0,
  },

  // the account name,
  deleteAccountName: {
    color: T.text,
    fontSize: FONT_SIZE.lg,
    fontWeight: FONT_WEIGHT.medium,
    marginBottom: 3,
  },

  // the "login · server" line,
  deleteAccountMeta: {
    color: T.textMuted,
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.regular,
  },

  // the buttons row,
  deleteActions: {
    flexDirection: 'row',
    gap: 10,
  },

  // the shared button shape,
  deleteBtn: {
    flex: 1,
    minHeight: 46,
    paddingVertical: 11,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },

  // the "Cancel" button,
  deleteBtnSecondary: {
    borderWidth: 1,
    borderColor: isDark ? cardBorder : 'rgba(15,23,42,0.16)',
    backgroundColor: isDark ? raisedBg : '#FFFFFF',
  },

  // its text,
  deleteBtnSecondaryText: {
    color: T.text,
    fontSize: FONT_SIZE.base,
    fontWeight: FONT_WEIGHT.medium,
  },

  // the red "Delete account" button,
  deleteBtnPrimary: {
    backgroundColor: '#EF4444',
  },

  // and its text.
  deleteBtnPrimaryText: {
    color: '#fff',
    fontSize: FONT_SIZE.base,
    fontWeight: FONT_WEIGHT.medium,
  },

  // HEADER: the top bar (it starts below the notch),
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingLeft: 16,
    paddingRight: 16,
    paddingTop: safeTop + 8,
    paddingBottom: 16,
    backgroundColor: T.bgRoot,
  },

  // the "Accounts" title,
  headerTitle: {
    color: T.text,
    fontSize: FONT_SIZE.heading,
    fontWeight: FONT_WEIGHT.medium,
    flex: 1,
    marginLeft: 8,
  },

  // the group of buttons on the right,
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
  },

  // one icon button,
  iconBtn: {
    width: 40,
    height: 40,
    justifyContent: 'center',
    alignItems: 'center',
  },

  // the scrolling list area.
  content: {
    flex: 1,
    paddingHorizontal: 16,
  },

  // ACTIVE CARD: the card box with a border and rounded corners.
  // ── Active Card ──
  activeCard: {
    marginTop: 8,
    marginBottom: 4,
    backgroundColor: cardBg,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: T.border,
    padding: 10,
    shadowOpacity: 0,
    shadowRadius: 0,
    elevation: 0,
    overflow: 'hidden',
  },

  // The diagonal ribbon in the top-right corner (a rotated bar),
  ribbonRight: {
    position: 'absolute',
    top: -3,
    right: -55,
    width: 140,
    height: 38,
    justifyContent: 'center',
    alignItems: 'center',
    paddingTop: 6,
    transform: [{ rotate: '45deg' }],
    zIndex: 10,
  },

  // and its text.
  ribbonRightText: {
    fontSize: FONT_SIZE.micro,
    fontWeight: FONT_WEIGHT.medium,
    letterSpacing: 0.5,
  },

  // NOT USED right now (left from an older design): a left ribbon and its text.
  ribbonLeft: {
    position: 'absolute',
    top: 14,
    left: -30,
    backgroundColor: T.trading.profit,
    paddingVertical: 4,
    paddingHorizontal: 32,
    transform: [{ rotate: '-45deg' }],
    zIndex: 10,
  },

  ribbonLeftText: {
    color: '#fff',
    fontSize: FONT_SIZE.micro,
    fontWeight: FONT_WEIGHT.medium,
    letterSpacing: 0.5,
  },

  // The top row (logo and name),
  activeTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 10,
  },

  // the logo box,
  avatarWrap: {
    width: 46,
    height: 46,
    borderRadius: 14,
    backgroundColor: isDark ? raisedBg : T.accentGlow,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12,
    overflow: 'hidden',
  },

  // the letters when there is no logo,
  avatarText: {
    color: T.accent,
    fontSize: FONT_SIZE.titleSm,
    fontWeight: FONT_WEIGHT.uiSemibold,
  },

  // the logo image,
  avatarImage: {
    width: 36,
    height: 36,
  },

  // the name column,
  activeInfoCol: {
    flex: 1,
  },

  // the account name,
  activeName: {
    color: T.text,
    fontSize: FONT_SIZE.titleSm,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: 0,
  },

  // the broker (company) name,
  activeCompany: {
    color: T.textMuted,
    fontSize: FONT_SIZE.sm,
    marginTop: 2,
  },

  // the row with the name and the badges,
  nameAndBadges: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },

  // NOT USED right now: an old "demo" badge and its text.
  demoBadgeActive: {
    backgroundColor: T.upGlow,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },

  demoBadgeActiveText: {
    color: T.trading.profit,
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.medium,
    letterSpacing: 0,
  },

  // The balance block,
  // Balance hero
  balanceSection: {
    marginBottom: 8,
  },

  // the small label,
  balanceLabel: {
    color: T.textDimmed,
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.medium,
    textTransform: 'uppercase',
    letterSpacing: 0.8,
    marginBottom: 4,
  },

  // the big balance number (all digits have the same width),
  balanceValue: {
    color: T.text,
    fontSize: FONT_SIZE.hero,
    fontWeight: FONT_WEIGHT.bold,
    letterSpacing: 0,
    fontVariant: ['tabular-nums'] as any,
  },

  // the currency next to it.
  balanceCurrency: {
    color: T.textDimmed,
    fontSize: FONT_SIZE.title,
    fontWeight: FONT_WEIGHT.semibold,
  },

  // The grid of four clean borderless metrics directly on the card surface,
  // Metrics grid
  metricsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginBottom: 10,
  },

  // one metric column (about half of the width) with no shaded background box,
  metricItem: {
    width: '47%' as any,
    backgroundColor: 'transparent',
    paddingHorizontal: 0,
    paddingVertical: 6,
    minHeight: 44,
  },

  // its label,
  metricLabel: {
    color: T.textDimmed,
    fontSize: FONT_SIZE.micro,
    fontWeight: FONT_WEIGHT.medium,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 3,
  },

  // its value.
  metricValue: {
    color: T.text,
    fontSize: FONT_SIZE.lg,
    fontWeight: FONT_WEIGHT.uiSemibold,
    fontVariant: ['tabular-nums'] as any,
  },

  // The detail metadata row (ID, broker, open trades) directly on the card surface,
  // Detail chips
  detailChipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 14,
    marginBottom: 4,
  },

  // one detail item with no shaded background box,
  detailChip: {
    maxWidth: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'transparent',
    paddingHorizontal: 0,
    paddingVertical: 2,
    gap: 5,
  },

  // its text.
  detailChipText: {
    flexShrink: 1,
    color: T.textMuted,
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.medium,
  },

  // The thin divider line.
  activeDivider: {
    height: 1,
    backgroundColor: divider,
    marginBottom: 12,
  },

  // The bottom row of the card,
  // Footer
  activeFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },

  // the status group (dot and word),
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },

  // the status dot,
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },

  // the status text.
  statusText: {
    color: T.textDimmed,
    fontSize: FONT_SIZE.micro,
    fontWeight: FONT_WEIGHT.medium,
  },

  // NOT USED right now: a small separator line.
  statusSep: {
    width: 1,
    height: 10,
    backgroundColor: isDark ? divider : 'rgba(0,0,0,0.08)',
    marginHorizontal: 4,
  },

  // The "Other Accounts" title row,
  // ── Section header ──
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 20,
    marginBottom: 12,
  },

  // the title text,
  sectionLabel: {
    color: T.textMuted,
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.medium,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },

  // the count bubble.
  sectionCount: {
    color: T.textDimmed,
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.medium,
    backgroundColor: isDark ? raisedBg : 'rgba(0,0,0,0.05)',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 8,
    overflow: 'hidden',
  },

  // OTHER ACCOUNT ROWS: the row card (the base look),
  // ── Secondary cards ──
  secondaryCard: {
    backgroundColor: cardBg,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: cardBorder,
    padding: 10,
    overflow: 'hidden',
    marginBottom: 10,
    shadowOpacity: 0,
    shadowRadius: 0,
    elevation: 0,
  },

  // the look of a closed row,
  secondaryCardCollapsed: {
    borderRadius: 16,
    borderColor: T.border,
    shadowOpacity: 0,
    shadowRadius: 0,
    elevation: 0,
  },

  // the left part (logo and text),
  secondaryLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    marginRight: 12,
  },

  // the small logo box,
  secondaryAvatar: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: isDark ? raisedBg : 'rgba(0,0,0,0.04)',
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12,
    overflow: 'hidden',
  },

  // the letters when there is no logo,
  secondaryAvatarText: {
    color: T.textMuted,
    fontSize: FONT_SIZE.titleSm,
    fontWeight: FONT_WEIGHT.medium,
  },

  // the small logo image,
  secondaryAvatarImage: {
    width: 30,
    height: 30,
  },

  // the text column,
  secondaryInfo: {
    flex: 1,
  },

  // the arrow on the right.
  secondaryActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },

  // NOT USED right now: an old name row.
  secondaryNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },

  // The account name of a row.
  secondaryName: {
    color: T.text,
    fontSize: FONT_SIZE.base,
    fontWeight: FONT_WEIGHT.medium,
    flexShrink: 1,
  },

  // NOT USED right now: old small tags (demo, contest, read-only) and their texts.
  tagDemo: {
    backgroundColor: T.upGlow,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 6,
  },

  tagDemoText: {
    color: T.trading.profit,
    fontSize: FONT_SIZE.micro,
    fontWeight: FONT_WEIGHT.medium,
    letterSpacing: 0,
  },

  tagContest: {
    backgroundColor: T.accentGlow,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 6,
  },

  tagContestText: {
    color: T.accent,
    fontSize: FONT_SIZE.micro,
    fontWeight: FONT_WEIGHT.medium,
    letterSpacing: 0,
  },

  tagReadonly: {
    backgroundColor: isDark ? raisedBg : 'rgba(0,0,0,0.05)',
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 6,
  },

  tagReadonlyText: {
    color: T.textDimmed,
    fontSize: FONT_SIZE.micro,
    fontWeight: FONT_WEIGHT.medium,
  },

  // The "login · server" line of a row.
  secondaryMeta: {
    color: T.textDimmed,
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.regular,
    marginTop: 2,
  },

  // NOT USED right now: old balance styles of a closed row.
  secondaryBalanceRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 6,
    marginTop: 10,
    paddingLeft: 50,
  },

  secondaryRight: {
    alignItems: 'flex-end',
  },

  secondaryBalance: {
    color: T.text,
    fontSize: FONT_SIZE.lg,
    fontWeight: FONT_WEIGHT.uiSemibold,
    fontVariant: ['tabular-nums'] as any,
  },

  secondaryCurrency: {
    color: T.textDimmed,
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.regular,
    marginTop: 1,
  },

  // The look of an opened row (the same corners and border as the active card).
  secondaryCardExpanded: {
    borderRadius: 16,
    borderColor: T.border,
    shadowOpacity: 0,
    shadowRadius: 0,
    elevation: 0,
  },

  // The top row of a row card.
  secondaryTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 10,
  },

  // NOT USED right now: old styles of the opened part (grids, labels, values, chips).
  expandedSection: {
    marginTop: 0,
  },

  expandedDivider: {
    height: 1,
    backgroundColor: isDark ? divider : 'rgba(0,0,0,0.04)',
    marginVertical: 6,
  },

  expandedGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 6,
  },

  expandedItem: {
    width: '47%' as any,
    backgroundColor: isDark ? raisedBg : 'rgba(0,0,0,0.02)',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },

  expandedLabel: {
    color: T.textDimmed,
    fontSize: FONT_SIZE.micro,
    fontWeight: FONT_WEIGHT.medium,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
    marginBottom: 2,
  },

  expandedValue: {
    color: T.text,
    fontSize: FONT_SIZE.base,
    fontWeight: FONT_WEIGHT.medium,
    fontVariant: ['tabular-nums'] as any,
  },

  expandedChips: {
    flexDirection: 'row',
    gap: 8,
  },

  // NOT USED right now: an old corner badge and a small left ribbon.
  cornerBadge: {
    position: 'absolute',
    top: 0,
    right: 0,
    backgroundColor: T.accent,
    paddingVertical: 4,
    paddingHorizontal: 10,
    borderBottomLeftRadius: 10,
    borderTopRightRadius: 15,
    zIndex: 10,
  },

  cornerBadgeText: {
    color: '#fff',
    fontSize: FONT_SIZE.micro,
    fontWeight: FONT_WEIGHT.medium,
    letterSpacing: 0,
  },

  ribbonLeftSmall: {
    position: 'absolute',
    top: 10,
    left: -32,
    backgroundColor: T.trading.profit,
    paddingVertical: 3,
    paddingHorizontal: 32,
    transform: [{ rotate: '-45deg' }],
    zIndex: 10,
  },

  // NOT USED right now: more old styles of the opened part.
  secondaryRightCol: {
    alignItems: 'flex-end',
  },

  expandedBalanceSection: {
    marginBottom: 6,
  },

  expandedBalanceLabel: {
    color: T.textDimmed,
    fontSize: FONT_SIZE.micro,
    fontWeight: FONT_WEIGHT.medium,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    marginBottom: 2,
  },

  expandedBalanceValue: {
    color: T.text,
    fontSize: FONT_SIZE.heading,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: 0,
    fontVariant: ['tabular-nums'] as any,
  },

  expandedBalanceCurrency: {
    color: T.textDimmed,
    fontSize: FONT_SIZE.base,
    fontWeight: FONT_WEIGHT.medium,
  },

  expandedFooter: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 10,
  },

  secondaryConnectRow: {
    marginTop: 12,
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },

  // The "Switch" button,
  connectButton: {
    minHeight: 32,
    paddingHorizontal: 14,
    borderRadius: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: T.accent,
    shadowColor: T.accent,
    shadowOpacity: 0.25,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
    elevation: 3,
  },

  // its faded look while switching,
  connectButtonBusy: {
    opacity: 0.7,
  },

  // its text.
  connectButtonText: {
    color: '#FFFFFF',
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.uiSemibold,
    letterSpacing: 0.3,
  },

  // EMPTY LIST CARD: the box,
  emptyOtherCard: {
    marginTop: 4,
    padding: 16,
    borderRadius: 16,
    backgroundColor: cardBg,
    borderWidth: 1,
    borderColor: isDark ? cardBorder : 'rgba(0,0,0,0.04)',
    alignItems: 'center',
    gap: 8,
  },

  // the title,
  emptyOtherTitle: {
    color: T.text,
    fontSize: FONT_SIZE.base,
    fontWeight: FONT_WEIGHT.medium,
    marginTop: 4,
  },

  // the help text,
  emptyOtherText: {
    color: T.textDimmed,
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.regular,
    textAlign: 'center',
    lineHeight: 17,
  },

  // the "Add account" button,
  emptyOtherButton: {
    marginTop: 6,
    minHeight: 34,
    paddingHorizontal: 14,
    borderRadius: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: T.accent,
  },

  // its text.
  emptyOtherButtonText: {
    color: '#FFFFFF',
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.uiSemibold,
    letterSpacing: 0.3,
  },

  // NOT USED right now: two old styles.
  savedPlaceholderText: {
    color: T.textDimmed,
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.regular,
    lineHeight: 18,
    marginTop: 2,
  },

  savedFooter: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
  },
  });
};
