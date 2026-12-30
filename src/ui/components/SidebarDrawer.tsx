// =============================================================================
// FILE: src/ui/components/SidebarDrawer.tsx
// PURPOSE: Global slide-out navigation drawer (`SidebarDrawer`) mounted once at
//   the root of the application above the tab navigator and destination host.
// UI ROLE:
//   - Kept warm offscreen (`translateX = -312`) with `pointerEvents="none"` and
//     `opacity: 0` when closed so tapping the hamburger menu in `AppHeader`
//     slides the drawer into view on the native driver in the same touch turn.
//   - Pauses high-frequency live quote/symbol notifications while opening or
//     switching themes so drawer animations and navigation transitions never
//     compete with WebSocket tick re-renders.
//   - Displays the active broker avatar logo (or RTX5 `AppLogo` fallback),
//     authenticated account summary + "Manage accounts" action (or guest
//     "Login to an existing account / Get started" CTA), a segmented Light/Dark
//     `SidebarThemeSelector`, and the 8 global navigation rows (`Trade`,
//     `Journal`, `Settings`, `Economic Calendar`, `User Guide`, `Support`,
//     `Help`, `About`).
// =============================================================================

// Import low-latency `FastPressable` aliased as `Pressable` for instant drawer row and overlay taps.
import { FastPressable as Pressable } from './FastPressable';


// Import Ionicons vector icon set for menu row and theme selector icons.
import Ionicons from '@expo/vector-icons/Ionicons';

// Import Expo Constants to read the app display name and native build version for support mailto links.
import Constants from 'expo-constants';

// Import Expo Router hooks (`usePathname` for route sync and `useRouter` for stack/tab fallback navigation).
import { usePathname, useRouter } from 'expo-router';

// Import React memoization, state, ref, and effect hooks.
import { memo, useCallback, useEffect, useRef, useMemo, useState, useSyncExternalStore, Fragment, type MutableRefObject } from 'react';

// Import React Native core UI primitives, `BackHandler`, `Linking`, `Keyboard`, and window dimension hooks.
import {
  Alert, BackHandler, Image, Linking, Keyboard, ScrollView, StyleSheet, Text, View,
  Platform, useWindowDimensions, Animated as RNAnimated, Easing as RNEasing, PanResponder
} from 'react-native';

// Import UI-thread gesture handler and Reanimated primitives for zero-bridge-churn drawer dragging and animations.
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  Easing as ReanimatedEasing,
  cancelAnimation,
  runOnJS,
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

// Import safe-area inset hook so the drawer header clears the status bar / notch and bottom home indicator.
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FONT_SIZE, FONT_WEIGHT, LETTER_SPACING, LINE_HEIGHT, TEXT_METRICS, TYPE } from '../theme/typography';

// Import pre-built dark and light glass theme palettes (`GDark`, `GLight`).
import { GDark, GLight, ThemeColors } from '../theme/glass';

// Import persistent user preferences store (auth status, account details, broker branding, theme preference).
import { useUserPreferences } from '../../state/userPreferences';

// Import immediate theme-clock helpers so tapping Light/Dark updates visible surfaces on the first frame.
import {
  scheduleAfterImmediateThemePaint,
  setImmediateThemeMode,
  useThemeMode,
} from '../../state/themeMode';

// Import global UI state store (`sidebarOpen` flag and `setSidebarOpen` action).
import { useUIState } from '../../state/uiState';

// Import broker configuration and cached broker server directory hooks for resolving the active broker's logo and server name.
import { useBrokerConfig, useBrokerServers } from '../../query/broker';

// Import the public broker directory base URL for resolving relative broker logo paths.
import { PUBLIC_BROKER_DIRECTORY_BASE_URL } from '../../api/brokerRouting';

// Import pure helper that builds a prioritized, sanitized list of candidate broker logo URLs.
import { resolveSidebarBrokerLogoCandidates } from './sidebarBrokerLogo';
import {
  getCachedSuperAdminLogoUri,
  isDirectRenderableSuperAdminLogoUrl,
  resolveRenderableSuperAdminLogoUri,
} from '../../api/superAdminBrokerLogos';
import { resolveSettingsAccountLogoCandidates } from '../../features/settings/SettingsScreen/settingsAccountLogo';

// Import delayed activation hook so non-critical broker config queries wait until after the drawer has been open for 1.2s.
import { useDeferredActiveFlag } from '../../hooks/useDeferredActiveFlag';

// Import `ThemeMode` union type (`'light' | 'dark'`).
import type { ThemeMode } from '../../state/userPreferences/types';

// Import default RTX5 brand logo component shown for guests or when no custom broker logo is available.
import { AppLogo } from './AppLogo';
import {
  hasConfirmedHighRamDevice,
  shouldConserveDeviceMemory,
  subscribeDeviceMemoryConservation,
} from '../../utils/devicePerformanceTier';
import { scheduleAfterVisualFrames } from '../../utils/afterVisualFrame';
import { preloadDeferredRouteModule } from './DeferredRouteMount';
import {
  ACCOUNTS_ROUTE_MODULE_CACHE_KEY,
  loadAccountsScreenRoute,
} from '../../features/settings/accountsScreenPreload';
import {
  safeRouterDismissTo,
  safeRouterNavigate,
  safeRouterPush,
  safeRouterReplace,
} from '../../utils/navigation';

// Import helper that formats the human-readable app version string (including OTA metadata when present).
import { resolveAppDisplayVersion } from '../../config/appDisplayVersion';

// Import helper returning the configured support email address.
import { getConfiguredSupportEmail } from '../../config/legalLinks';

// Import helper that constructs a pre-filled `mailto:` URL with app/platform diagnostic headers.
import { buildHelpMailto } from '../../features/settings/helpViewModel';

// Import strict Company URL sanitizer & browser-redirect helper (`https://orrnn.com` default).
import { openCompanyInBrowser, type CompanyBrokerConfigLike } from '../../features/company/companyRuntime';

// Import i18n translation hook for localizing menu item labels.
import { useTranslation } from '../../i18n/useTranslation';

// Import the quotes WebSocket service to defer reconnect churn while the user is interacting with the drawer.
import { quotesWsService } from '../../api/ws/quotesSocket';

// Import imperative sidebar drawer controller hooks for zero-latency open/close coordination and mounted-tab switching.
import {
  getSidebarTabNavigationEpoch,
  invalidatePendingSidebarTabNavigation,
  invalidateSidebarOpenVisualWork,
  navigateMountedSidebarTab,
  preloadMountedSidebarTab,
  registerSidebarOpenHandler,
} from './sidebarDrawerController';

// Import sidebar destination resolution & cleanup helpers for routing sidebar detail items to native Stack screens.
import {
  hideSidebarDestination,
  resolveSidebarHostDestination,
  showSidebarDestination,
  sidebarDestinationController,
  type SidebarHostDestination,
} from './sidebarDestinationHostController';

// Import fast tab visual controller helpers so selecting a primary tab (`Trade`, `Settings`) reveals cached tab pixels on the first frame.
import {
  clearFastTabVisual,
  fastTabVisualController,
  hasFastTabVisualAppliers,
  isIosNativeTabsActive,
  scheduleFastTabNavigation,
  showFastTabVisualForSidebar,
  TAB_BAR_NAVIGATION_SETTLE_DELAY_MS,
} from '../navigation/fastTabVisualController';

// Import auth flow entry dispatcher so tapping "Get started" opens the root login/account form directly.
import { requestAccountEntry } from '../../features/trade/authFlowState';

// Import app background/resume lifecycle listener registration so interrupted drawer animations reset cleanly.
import { registerInteractionLifecycleHandler } from '../../utils/interactionLifecycle';
import { isAndroidWorkletsTeardownSafe } from '../../utils/workletsTeardownSafety';

// Coordinate short slide-duration React commit deferral (~200-300ms) so live WebSocket ticks
// never trigger Reanimated v4's Fabric `shouldReanimatedSkipCommit()` frozen-frame stall mid-slide,
// flushing every queued tick the instant the drawer settles.
import {
  clearAndroidKeyboardGlidePaused,
  markAndroidKeyboardGlidePaused,
} from './androidKeyboardGlideState';

// ─── Menu Items ──────────────────────────────────────────────────────────────
// Descriptor for a single row in the sidebar navigation list.
type MenuItem = {
  // Stable English identifier and default display text for the menu item.
  label: string;

  // Ionicons glyph name rendered on the left side of the row.
  icon: keyof typeof Ionicons.glyphMap;

  // Target route path when the item navigates to a screen.
  route?: string;

  // Special imperative action identifier when the item triggers an external action (e.g. `'support-email'`, `'company-website'`).
  action?: 'support-email' | 'company-website';
};

// Ordered list of the 10 global navigation items displayed inside `SidebarDrawer`.
const MENU_ITEMS: MenuItem[] = [
  { label: 'Trade', icon: 'stats-chart', route: '/trade' },
  { label: 'News', icon: 'newspaper-outline', route: '/news' },
  { label: 'Journal', icon: 'reader-outline', route: '/journal' },
  { label: 'Settings', icon: 'settings-outline', route: '/settings' },
  { label: 'Economic Calendar', icon: 'calendar-outline', route: '/economic-calendar' },
  { label: 'User Guide', icon: 'book-outline', route: '/user-guide' },
  { label: 'Company', icon: 'business-outline', action: 'company-website' },
  { label: 'Support', icon: 'headset-outline', action: 'support-email' },
  { label: 'Help', icon: 'chatbubble-ellipses-outline', route: '/help' },
  { label: 'About', icon: 'information-circle-outline', route: '/about' },
];

// ─── Props ───────────────────────────────────────────────────────────────────
// ─── Props ───────────────────────────────────────────────────────────────────
// DELETED Props so component handles its own state
// Maximum width (310px) of the slide-out drawer panel on standard phones.
const DRAWER_WIDTH = 310;

// Duration (240ms) of the snappy MT5-matched Material deceleration slide-in animation (smooth at 60/120/144Hz).
const DRAWER_OPEN_ANIMATION_MS = 240;

// Duration (220ms) of the smooth deceleration slide-out animation when closing the drawer via backdrop/back/swipe.
const DRAWER_CLOSE_ANIMATION_MS = 220;

// Crisp UI-thread slide-out duration (175ms) when a mobile sidebar item navigates to a tab or native Stack screen.
const IOS_DRAWER_NAV_CLOSE_ANIMATION_MS = 175;

// Smooth Material deceleration curve (`0.95% RMS` fit to native Android DrawerLayout / MT5 measured frames).
const DRAWER_MOTION_EASING = ReanimatedEasing.bezier(0.05, 0.0, 0.15, 1.0);

// Bounded failsafe buffer (120ms) past the slide duration in case a dropped native frame omits the Reanimated completion callback.
const DRAWER_OPEN_COMMIT_FALLBACK_BUFFER_MS = 120;
const DRAWER_NAV_CLOSE_FALLBACK_BUFFER_MS = 120;

// Wait until after the 300ms drawer open glide completes before silently pre-mounting Android's lazy Trade tab offscreen.
const ANDROID_SIDEBAR_TRADE_PRELOAD_DELAY_MS = DRAWER_OPEN_ANIMATION_MS + 40;

// Touch hit-slop expansion around each sidebar menu row.
const SIDEBAR_MENU_ITEM_HIT_SLOP = { top: 6, bottom: 6, left: 8, right: 8 } as const;

// Press retention offset so slight horizontal finger motion during a swipe-to-close cleanly cancels row taps.
const SIDEBAR_MENU_ROW_PRESS_RETENTION_OFFSET = { top: 8, bottom: 8, left: 14, right: 14 } as const;

// Touch hit-slop expansion around the "Manage accounts" and "Get started" profile header actions.
const SIDEBAR_PROFILE_ACTION_HIT_SLOP = { top: 8, bottom: 8, left: 8, right: 4 } as const;

// Single-flight debounce lock window (50ms) preventing duplicate route dispatches on rapid multi-finger taps.
const SIDEBAR_NAVIGATION_LOCK_MS = 50;

// Delay (1200ms) after opening the drawer before enabling non-critical background broker config network queries.
const SIDEBAR_PROFILE_DATA_DELAY_MS = 1200;

// Window (1000ms) during which WebSocket auto-reconnect churn is deferred while opening/closing the drawer.
const SIDEBAR_RECONNECT_DEFER_MS = 1_000;

// Native Expo Router <Stack.Screen> paths for the 8 sidebar detail destinations (matching SettingsScreen).
const SIDEBAR_NATIVE_STACK_ROUTES: Readonly<Record<SidebarHostDestination, string>> = {
  news: '/news',
  journal: '/settings/journal',
  'economic-calendar': '/settings/economic-calendar',
  'user-guide': '/settings/user-guide',
  help: '/settings/help',
  about: '/settings/about',
  accounts: '/settings/accounts',
  interface: '/settings/interface',
};

// Routes prefetched on the next frame when the user is logged out so the login screen opens without cold-load delay.
const LOGGED_OUT_PREFETCH_ROUTES = ['/login'] as const;

// Set of routes that live on the root Stack navigator rather than inside the bottom tabs.
const SIDEBAR_STACK_ROUTES = new Set<string>(LOGGED_OUT_PREFETCH_ROUTES);

// Route prefixes (such as `/settings/...`) that are pushed onto the navigation stack when not handled by `SidebarDestinationHost`.
const SIDEBAR_PUSH_ROUTE_PREFIXES = ['/settings/'] as const;

// Set of the 5 primary bottom-tab routes.
const SIDEBAR_PRIMARY_TAB_ROUTES = new Set<string>([
  '/quotes',
  '/chart',
  '/trade',
  '/history',
  '/settings',
]);

// Set of the 6 sidebar detail routes.
const SIDEBAR_DETAIL_TAB_ROUTES = new Set<string>([
  '/news',
  '/journal',
  '/economic-calendar',
  '/user-guide',
  '/help',
  '/about',
]);

// Combined set of all tab/detail routes known to the mounted tab navigator.
const SIDEBAR_MOUNTED_TAB_ROUTES = new Set<string>([
  ...SIDEBAR_PRIMARY_TAB_ROUTES,
  ...SIDEBAR_DETAIL_TAB_ROUTES,
]);

// Optional `prefetch` method signature on Expo Router's router object.
type PrefetchRouter = {
  prefetch?: (href: string) => void;
};

// Schedule `action` on the next animation frame (or `setTimeout(..., 0)` in headless test environments).
function scheduleNextFrame(action: () => void) {
  if (typeof globalThis.requestAnimationFrame === 'function') {
    globalThis.requestAnimationFrame(action);
    return;
  }

  setTimeout(action, 0);
}

// Strip Expo Router group segments (such as `/(tabs)`) from a pathname string.
function normalizeSidebarPath(path: string) {
  return path.replace(/\/\([^)]*\)/g, '') || '/';
}

/**
 * Feeds the current pathname into a ref without re-rendering the drawer during
 * open/close animations. While the drawer is completely closed offscreen, also
 * settles the highlighted menu row after route transitions (e.g. hardware Back
 * or bottom-tab switches) so Frame 0 of the next open glide already shows the
 * exact active row with zero mid-slide or post-slide blue-highlight jump.
 */
function SidebarPathnameSync({
  pathnameRef,
  animatedVisibleRef,
  isClosingRef,
  pendingActiveRoutePathRef,
  onPathnameCommitted,
  onClosedPathnameSettled,
}: {
  pathnameRef: MutableRefObject<string>;
  animatedVisibleRef: MutableRefObject<boolean>;
  isClosingRef: MutableRefObject<boolean>;
  pendingActiveRoutePathRef: MutableRefObject<string | null>;
  onPathnameCommitted: (normalizedPath: string) => void;
  onClosedPathnameSettled: (normalizedPath: string) => void;
}) {
  const pathname = usePathname();
  pathnameRef.current = pathname;

  useEffect(() => {
    const normalized = normalizeSidebarPath(pathname);
    onPathnameCommitted(normalized);
    if (
      pendingActiveRoutePathRef.current !== null &&
      pendingActiveRoutePathRef.current !== normalized
    ) {
      pendingActiveRoutePathRef.current = null;
    }

    if (animatedVisibleRef.current || isClosingRef.current) {
      return undefined;
    }

    const timerId = setTimeout(() => {
      if (!animatedVisibleRef.current && !isClosingRef.current) {
        onClosedPathnameSettled(normalized);
      }
    }, 140);

    return () => clearTimeout(timerId);
  }, [animatedVisibleRef, isClosingRef, onClosedPathnameSettled, onPathnameCommitted, pathname, pendingActiveRoutePathRef]);

  return null;
}

// Return `true` if `route` begins with a stack-pushed sub-route prefix (`/settings/`).
function shouldPushSidebarRoute(route: string) {
  return SIDEBAR_PUSH_ROUTE_PREFIXES.some((prefix) => route.startsWith(prefix));
}

const IOS_PUSHED_STACK_PREFIXES = ['/settings/', '/chart/', '/quotes/', '/trade/', '/history/'] as const;
const IOS_PUSHED_STACK_EXACT = new Set<string>(['/news', '/mail', '/login', '/register', '/register-entry']);

function isIosPushedStackPath(path: string): boolean {
  return (
    IOS_PUSHED_STACK_EXACT.has(path)
    || IOS_PUSHED_STACK_PREFIXES.some((prefix) => path.startsWith(prefix))
  );
}

// Return true when a menu item points at the screen that is open now.
// Tab items match their own tab path. Detail items also match the pushed
// settings path for the same screen, for example Journal and its settings
// journal path. The Settings tab itself only matches the exact settings tab
// path, so a pushed detail screen never lights the Settings row.
function isSidebarMenuItemActive(item: MenuItem, activePath: string): boolean {
  if (!item.route) {
    return false;
  }

  const route = normalizeSidebarPath(item.route);
  const active = normalizeSidebarPath(activePath || '/');

  if (active === route) {
    return true;
  }

  switch (route) {
    case '/journal':
      return active === '/settings/journal' || active.startsWith('/settings/journal/');
    case '/economic-calendar':
      return active === '/settings/economic-calendar' || active.startsWith('/settings/economic-calendar/');
    case '/user-guide':
      return active === '/settings/user-guide' || active.startsWith('/settings/user-guide/');
    case '/help':
      return active === '/settings/help' || active.startsWith('/settings/help/');
    case '/about':
      return active === '/settings/about' || active.startsWith('/settings/about/');
    default:
      return false;
  }
}

// Props for a single memoized navigation row inside `SidebarDrawer`.
type SidebarMenuRowProps = {
  // Menu item metadata (`label`, `icon`, `route`, `action`).
  item: MenuItem;

  /** Localized label for display; latency metrics keep the stable English item.label. */
  displayLabel: string;

  // Callback invoked when the user taps this row.
  onPressItem: (item: MenuItem) => void;

  // Active theme stylesheet for the sidebar.
  ds: ReturnType<typeof makeStyles>;

  // Tint color for the row's left Ionicons glyph.
  iconColor: string;

  // True when this row points at the currently open screen.
  isActive?: boolean;

  // Tint color for the row's left Ionicons glyph when the row is active.
  activeIconColor?: string;

  // Native RenderThread ripple configuration for Android so row press feedback never triggers
  // a React `setPressed` Fabric commit mid-swipe (which would stall Reanimated v4's UI-thread fling).
  androidRipple?: { readonly color: string; readonly borderless: boolean };
};

const ANDROID_SIDEBAR_ROW_RIPPLE_BY_MODE = {
  light: { color: 'rgba(15,23,42,0.06)', borderless: false },
  dark: { color: 'rgba(255,255,255,0.08)', borderless: false },
} as const;

// Memoized so drawer-level state flips (interactive, profile data) do not
// re-reconcile the eight Pressable rows mid-animation.
const SidebarMenuRow = memo(function SidebarMenuRow({
  item,
  displayLabel,
  onPressItem,
  ds,
  iconColor,
  isActive = false,
  activeIconColor = iconColor,
  androidRipple,
}: SidebarMenuRowProps) {
  return (
    <Pressable
      style={
        Platform.OS === 'android'
          ? [ds.menuItem, isActive && ds.menuItemActive]
          : ({ pressed }) => [
              ds.menuItem,
              isActive && ds.menuItemActive,
              !isActive && pressed && ds.menuItemPressed,
            ]
      }
      android_ripple={Platform.OS === 'android' && !isActive ? androidRipple : undefined}
      onPress={() => onPressItem(item)}
      hitSlop={SIDEBAR_MENU_ITEM_HIT_SLOP}
      pressRetentionOffset={SIDEBAR_MENU_ROW_PRESS_RETENTION_OFFSET}
      latencyLabel={`sidebar.menu.${item.label}`}
      unstable_pressDelay={Platform.OS === 'ios' ? 80 : 0}
    >
      <Ionicons
        name={item.icon}
        size={20}
        color={isActive ? activeIconColor : iconColor}
        style={ds.menuIcon}
      />
      <Text style={[ds.menuText, isActive && ds.menuTextActive]}>{displayLabel}</Text>
      {item.action === 'company-website' ? (
        <Ionicons
          name="open-outline"
          size={15}
          color={iconColor}
          style={ds.externalLinkIcon}
        />
      ) : null}
    </Pressable>
  );
});

type SidebarProfileHeaderProps = {
  interactive: boolean;
  themeMode: ThemeMode;
  ds: ReturnType<typeof makeStyles>;
  navigateSidebarRoute: (route: string) => void;
  brokerConfigRef: React.MutableRefObject<CompanyBrokerConfigLike | null | undefined>;
};

/**
 * Isolated memoized profile header owning account/broker user-preference selectors
 * and deferred broker-branding queries so account/broker updates never re-render
 * `SidebarDrawer`, rebuild `drawerSwipeGesture`, or reconcile the 10 menu rows.
 */
const SidebarProfileHeader = memo(function SidebarProfileHeader({
  interactive,
  themeMode,
  ds,
  navigateSidebarRoute,
  brokerConfigRef,
}: SidebarProfileHeaderProps) {
  // Read authentication state and active account/broker metadata from `useUserPreferences`.
  const isLoggedIn = useUserPreferences((s) => s.isLoggedIn);
  const accountDetails = useUserPreferences((s) => s.accountDetails);
  const brokerId = useUserPreferences((s) => s.brokerId);
  const brokerLogoUrl = useUserPreferences((s) => s.brokerLogoUrl);
  const brokerServerUrl = useUserPreferences((s) => s.brokerServerUrl);

  // Defer enabling the live `useBrokerConfig` query until the drawer has been open for 1200ms while logged in.
  const sidebarProfileDataActive = useDeferredActiveFlag(interactive && isLoggedIn, SIDEBAR_PROFILE_DATA_DELAY_MS);

  // Read (or lazily fetch after `SIDEBAR_PROFILE_DATA_DELAY_MS`) the active broker's branding config.
  const { data: brokerConfig } = useBrokerConfig(brokerId, sidebarProfileDataActive && !!brokerId);
  brokerConfigRef.current = brokerConfig as CompanyBrokerConfigLike | null | undefined;

  // Read branding already cached by the login/broker picker without starting
  // another directory request on the drawer's first frame.
  const { data: brokerServers } = useBrokerServers(false);

  // Resolve the display name for the active trading account ("Account <id>" fallback when `name` is blank).
  const displayAccountName = accountDetails?.name?.trim() || (accountDetails?.id ? `Account ${accountDetails.id}` : '---');

  // One stable server and broker label for the profile header. Keeping both
  // names on a single line stops the menu from jumping when the broker
  // config arrives after the drawer has opened.
  const serverName = brokerConfig?.server_name?.trim() || accountDetails?.server?.trim() || '';
  const brokerName = brokerConfig?.broker_name?.trim() || '';
  const accountServerLabel = brokerName && serverName && brokerName.toLowerCase() !== serverName.toLowerCase()
    ? `${serverName} · ${brokerName}`
    : (serverName || brokerName);

  // Compute the prioritized list of valid SuperAdmin & broker logo URLs for the profile avatar.
  const brokerLogoCandidates = useMemo(() => {
    const rewriter = (
      globalThis as unknown as { __rtx5RewriteBridgeHttpUrl?: (value: string) => string }
    ).__rtx5RewriteBridgeHttpUrl;
    const baseCandidates = resolveSidebarBrokerLogoCandidates({
      isLoggedIn, brokerId, persistedLogoUrl: brokerLogoUrl,
      brokerApiBase: brokerServerUrl, directoryApiBase: PUBLIC_BROKER_DIRECTORY_BASE_URL,
      brokerConfig, brokerServers,
    });
    const superAdminCandidates = resolveSettingsAccountLogoCandidates({
      isLoggedIn,
      brokerId,
      persistedLogoUrl: brokerLogoUrl,
      brokerApiBase: brokerServerUrl,
      directoryApiBase: PUBLIC_BROKER_DIRECTORY_BASE_URL,
      brokerConfig,
      brokerServers,
      accountServerName: accountDetails?.server,
      rewriteBridgeUrl: typeof rewriter === 'function' ? rewriter : null,
    });
    return [...new Set([...superAdminCandidates, ...baseCandidates])];
  }, [accountDetails?.server, brokerLogoUrl, brokerServerUrl, brokerId, isLoggedIn, brokerConfig, brokerServers]);

  // Track any broker logo URLs that failed to load so we automatically fall back to the next candidate or `AppLogo`.
  const [failedBrokerLogoUrls, setFailedBrokerLogoUrls] = useState<string[]>([]);

  // Pick the first candidate broker logo URL that has not failed to load.
  const activeBrokerLogoCandidate = brokerLogoCandidates.find((uri) => !failedBrokerLogoUrls.includes(uri)) || '';

  // Resolve extensionless / .ico SuperAdmin broker logo endpoints into a renderable PNG data URI
  // (sharing `superAdminBrokerLogos`'s in-memory cache with SettingsScreen & AccountsScreen for 0ms hits).
  const [resolvedBrokerLogo, setResolvedBrokerLogo] = useState<{ candidate: string; uri: string } | null>(null);

  useEffect(() => {
    if (!activeBrokerLogoCandidate) {
      setResolvedBrokerLogo((prev) => (prev === null ? prev : null));
      return;
    }

    const cached = getCachedSuperAdminLogoUri(activeBrokerLogoCandidate);
    if (cached !== null) {
      if (cached) {
        setResolvedBrokerLogo((prev) =>
          prev?.candidate === activeBrokerLogoCandidate && prev.uri === cached
            ? prev
            : { candidate: activeBrokerLogoCandidate, uri: cached },
        );
      } else {
        setFailedBrokerLogoUrls((failed) => (
          failed.includes(activeBrokerLogoCandidate) ? failed : [...failed, activeBrokerLogoCandidate]
        ));
      }
      return;
    }

    if (isDirectRenderableSuperAdminLogoUrl(activeBrokerLogoCandidate)) {
      setResolvedBrokerLogo((prev) =>
        prev?.candidate === activeBrokerLogoCandidate && prev.uri === activeBrokerLogoCandidate
          ? prev
          : { candidate: activeBrokerLogoCandidate, uri: activeBrokerLogoCandidate },
      );
      return;
    }

    let cancelled = false;
    void resolveRenderableSuperAdminLogoUri(activeBrokerLogoCandidate)
      .then((resolved) => {
        if (cancelled) return;
        if (resolved) {
          setResolvedBrokerLogo({ candidate: activeBrokerLogoCandidate, uri: resolved });
        } else {
          setFailedBrokerLogoUrls((failed) => (
            failed.includes(activeBrokerLogoCandidate) ? failed : [...failed, activeBrokerLogoCandidate]
          ));
        }
      })
      .catch(() => {
        if (cancelled) return;
        setFailedBrokerLogoUrls((failed) => (
          failed.includes(activeBrokerLogoCandidate) ? failed : [...failed, activeBrokerLogoCandidate]
        ));
      });

    return () => {
      cancelled = true;
    };
  }, [activeBrokerLogoCandidate]);

  const cachedSyncLogoUrl = activeBrokerLogoCandidate
    ? (getCachedSuperAdminLogoUri(activeBrokerLogoCandidate)
      || (isDirectRenderableSuperAdminLogoUrl(activeBrokerLogoCandidate) ? activeBrokerLogoCandidate : ''))
    : '';
  const activeBrokerLogoUrl = cachedSyncLogoUrl
    || (resolvedBrokerLogo?.candidate === activeBrokerLogoCandidate ? resolvedBrokerLogo.uri : '');

  // Reset failed broker logo URLs only when failures exist so opening the drawer never forces a redundant re-render.
  useEffect(() => {
    if (interactive) {
      setFailedBrokerLogoUrls((prev) => (prev.length === 0 ? prev : []));
    }
  }, [brokerId, accountDetails?.id, isLoggedIn, interactive]);

  return (
    <View style={ds.profileHeader}>
      <View style={ds.profileRow}>
        <View
          style={[
            ds.avatarWrap,
            activeBrokerLogoUrl
              ? {
                backgroundColor: themeMode === 'light' ? '#F1F5F9' : '#161B26',
                borderWidth: 1,
                borderColor: themeMode === 'light' ? '#E2E8F0' : 'rgba(255,255,255,0.16)',
              }
              : null,
          ]}
        >
          {activeBrokerLogoUrl ? (
            <Image
              key={activeBrokerLogoUrl}
              accessibilityLabel="Broker logo"
              resizeMode="contain"
              resizeMethod={Platform.OS === 'android' ? 'resize' : undefined}
              source={{ uri: activeBrokerLogoUrl }}
              style={ds.brokerAvatarImage}
              onError={() => setFailedBrokerLogoUrls((failed) => {
                const nextFailed = new Set(failed);
                if (activeBrokerLogoCandidate) nextFailed.add(activeBrokerLogoCandidate);
                nextFailed.add(activeBrokerLogoUrl);
                return nextFailed.size === failed.length ? failed : [...nextFailed];
              })}
            />
          ) : (
            <AppLogo style={ds.avatarImage} />
          )}
        </View>
        {isLoggedIn && accountDetails ? (
          <View style={ds.profileText}>
            <Text style={ds.userName} numberOfLines={1}>{displayAccountName}</Text>
            <Text style={ds.accountDetails} numberOfLines={1}>{accountDetails.id}{accountServerLabel ? ` — ${accountServerLabel}` : ''}</Text>
            <Pressable
              style={ds.manageBtn}
              onPress={() => navigateSidebarRoute('/settings/accounts')}
              activateOnPressIn={Platform.OS !== 'ios'}
              hitSlop={SIDEBAR_PROFILE_ACTION_HIT_SLOP}
              latencyLabel="sidebar.manageAccounts"
              unstable_pressDelay={0}
            >
              <Text style={ds.manageText}>Manage accounts</Text>
            </Pressable>
          </View>
        ) : (
          <Pressable
            style={ds.profileText}
            onPress={() => navigateSidebarRoute('/login')}
            activateOnPressIn={Platform.OS !== 'ios'}
            hitSlop={SIDEBAR_PROFILE_ACTION_HIT_SLOP}
            latencyLabel="sidebar.getStarted"
            unstable_pressDelay={0}
            accessibilityRole="button"
          >
            <Text style={ds.loginText}>Login to an existing account</Text>
            <View style={ds.getStartedBtn}>
              <Text style={ds.getStartedText}>Get started</Text>
            </View>
          </Pressable>
        )}
      </View>
    </View>
  );
});

// ─── Component ───────────────────────────────────────────────────────────────
/**
 * Main global navigation drawer component. It houses the user's active account context, global navigation links (Trade, Quotes, History, Settings), and the theme toggle.
 */
export const SidebarDrawer = memo(function SidebarDrawer() {
  // Legacy Android builds (`< 103`) run `react-native-worklets@0.13.0`, whose
  // `RetainingSerializableStore::~RetainingSerializableStore` can SIGSEGV/SIGBUS
  // during ART GC / teardown (`RTX5-MOBILE-B` / `RTX5-MOBILE-35`). Defer
  // mounting the 7-SharedValue Reanimated drawer until the user actually taps
  // the hamburger menu so Frame-0 cold-start / trading sessions allocate zero
  // worklets on unpatched binaries.
  if (Platform.OS === 'android' && !isAndroidWorkletsTeardownSafe()) {
    return <SidebarDrawerLazyLegacyAndroidGate />;
  }
  return <SidebarDrawerReanimated />;
});

function SidebarDrawerLazyLegacyAndroidGate() {
  const [mounted, setMounted] = useState(() => useUIState.getState().sidebarOpen);
  const autoOpenOnMountRef = useRef(false);

  useEffect(() => {
    if (mounted) {
      return undefined;
    }
    const unregisterOpen = registerSidebarOpenHandler(() => {
      autoOpenOnMountRef.current = true;
      setMounted(true);
    });
    const unsubscribeStore = useUIState.subscribe((state) => {
      if (state.sidebarOpen) {
        autoOpenOnMountRef.current = true;
        setMounted(true);
      }
    });
    return () => {
      unregisterOpen();
      unsubscribeStore();
    };
  }, [mounted]);

  if (!mounted) {
    return null;
  }

  return <SidebarDrawerLegacyAndroid autoOpenOnMount={autoOpenOnMountRef.current} />;
}

const SidebarDrawerReanimated = memo(function SidebarDrawerReanimated({
  autoOpenOnMount = false,
}: {
  autoOpenOnMount?: boolean;
}) {
  // Read current viewport width to clamp drawer width on very narrow screens.
  const { width } = useWindowDimensions();

  // Read hardware safe-area insets (top status bar, bottom home indicator, left/right cutouts).
  const insets = useSafeAreaInsets();

  // Compute drawer width: account for left safe-area inset in landscape while leaving at least 24px (or right inset) of backdrop visible on the right edge.
  const drawerWidth = Math.min(DRAWER_WIDTH + insets.left, Math.max(0, width - Math.max(24, insets.right)));
  const closedTranslateX = -(Math.max(drawerWidth, DRAWER_WIDTH) + 2);
  const closedTranslateXRef = useRef(closedTranslateX);
  closedTranslateXRef.current = closedTranslateX;

  // Select `setSidebarOpen` from global UI state.
  const setSidebarOpen = useUIState((s) => s.setSidebarOpen);

  // Memoized callback to mark `sidebarOpen = false` in global UI state.
  const onClose = useCallback(() => setSidebarOpen(false), [setSidebarOpen]);

  // Capture the initial `sidebarOpen` state at mount time without subscribing the whole drawer component to `useUIState`.
  const initialSidebarOpenRef = useRef(useUIState.getState().sidebarOpen);

  // Track whether the drawer container currently owns pointer events and accessibility focus.
  const [interactive, setInteractive] = useState(initialSidebarOpenRef.current);

  // Access the Expo Router instance for stack/tab fallback navigation.
  const router = useRouter();

  // Ref updated by `SidebarPathnameSync` holding the latest normalized route pathname without triggering drawer re-renders.
  const pathnameRef = useRef('/');

  // Path used only to light the active menu row. It is refreshed when the
  // drawer opens or finishes closing, so neither tap Frame 0 nor background
  // route changes force a drawer re-render during slide animations.
  const [activeRoutePath, setActiveRoutePath] = useState<string>(() => normalizeSidebarPath(pathnameRef.current));

  // Records the tapped route path synchronously without triggering a Frame-0 React commit on the sliding drawer.
  const pendingActiveRoutePathRef = useRef<string | null>(null);

  // Syncs the highlighted menu row offscreen while the drawer is closed (bailing out when unchanged).
  const handleClosedPathnameSettled = useCallback((normalizedPath: string) => {
    setActiveRoutePath((prev) => (prev === normalizedPath ? prev : normalizedPath));
  }, []);

  // Refresh the highlighted row at the moment the drawer becomes usable.
  useEffect(() => {
    if (interactive) {
      const nextActivePath = pendingActiveRoutePathRef.current ?? normalizeSidebarPath(pathnameRef.current);
      pendingActiveRoutePathRef.current = null;
      setActiveRoutePath((prev) => (prev === nextActivePath ? prev : nextActivePath));
    }
  }, [interactive]);

  // Subscribe to the active theme mode (`'light' | 'dark'`).
  const themeMode = useThemeMode();

  // Select the persistent theme preference setter from `useUserPreferences`.
  const setPreferenceThemeMode = useUserPreferences((s) => s.setThemeMode);

  // Generation counter used to discard superseded theme persistence callbacks on rapid theme toggles.
  const themeCommitGenerationRef = useRef(0);

  // Select the light or dark glass color palette matching `themeMode`.
  const T = themeMode === 'light' ? GLight : GDark;

  // Access the localization function `t`.
  const { t } = useTranslation();

  // Read login flag only for logged-out route prefetching (profile/broker metadata lives in `SidebarProfileHeader`).
  const isLoggedIn = useUserPreferences((s) => s.isLoggedIn);

  // Latest brokerConfig mirrored imperatively from `SidebarProfileHeader` for the
  // "Company" website button without subscribing `SidebarDrawer` to broker query updates.
  const brokerConfigRef = useRef<CompanyBrokerConfigLike | null | undefined>(null);

  // Read configured support email and app version metadata for the "Support" mailto action.
  const supportEmail = getConfiguredSupportEmail();
  const appName = Constants.expoConfig?.name ?? 'RTX5';
  const nativeAppVersion = Constants.expoConfig?.version ?? 'Local';
  const appVersion = resolveAppDisplayVersion(nativeAppVersion);

  // UI-thread Reanimated SharedValues driving horizontal drawer translation, backdrop opacity, and pan gestures.
  const translateX = useSharedValue(initialSidebarOpenRef.current ? 0 : closedTranslateX);
  const closedTranslateXShared = useSharedValue(closedTranslateX);
  const drawerWidthShared = useSharedValue(drawerWidth);
  const isDrawerOpenShared = useSharedValue(initialSidebarOpenRef.current);
  // Dedicated container visibility flag flipped ONLY on open start and close end (never driven
  // by per-frame `translateX` reads so 120Hz/144Hz slides skip outer-container worklet churn).
  const isContainerVisibleShared = useSharedValue(initialSidebarOpenRef.current);
  const isSwipeDraggingShared = useSharedValue(false);
  const drawerAnimGenShared = useSharedValue(0);

  // Ref tracking whether a close animation is currently in flight.
  const isClosingRef = useRef(false);

  // Ref tracking whether the drawer is currently open/revealed at the native animation level.
  const animatedVisibleRef = useRef(initialSidebarOpenRef.current);

  // Generation counter incremented on every open/close animation to ignore stale completion callbacks.
  const drawerAnimationGenerationRef = useRef(0);

  // Optional JS-thread completion callback held in a ref so only primitive generation IDs cross `runOnJS`.
  const pendingAfterCloseRef = useRef<(() => void) | null>(null);

  // Holds an interrupted Android visual-tab navigation commit if the drawer reopens mid-close so React Navigation catches up after reopen.
  const pendingInterruptedTabCommitRef = useRef<(() => void) | null>(null);

  // Bounded fallback timer ensuring `finalizeDrawerOpen` still runs if a native open callback is ever dropped.
  const openFallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearOpenFallbackTimer = useCallback(() => {
    if (openFallbackTimerRef.current !== null) {
      clearTimeout(openFallbackTimerRef.current);
      openFallbackTimerRef.current = null;
    }
  }, []);

  // Bounded fallback timer ensuring `finalizeDrawerClose` still runs if a native animation callback is ever dropped.
  const closeFallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearCloseFallbackTimer = useCallback(() => {
    if (closeFallbackTimerRef.current !== null) {
      clearTimeout(closeFallbackTimerRef.current);
      closeFallbackTimerRef.current = null;
    }
  }, []);

  // Generation counter incremented on every interactive visibility change.
  const interactiveGenerationRef = useRef(0);

  // Cleanup callback for any pending after-open visual commit scheduled via `scheduleAfterSidebarOpenVisual`.
  const cancelOpenCommitRef = useRef<(() => void) | null>(null);

  // Pathname-synchronized pre-slide route-paint handoff so both 60Hz and 120Hz/144Hz displays
  // let the opaque `animation: 'none'` native Stack screen commit & paint uncontested before
  // starting the UI-thread closing glide.
  const pendingNavSlideRef = useRef<{
    targetPath: string;
    generation: number;
    postCommitFrames: number;
    fallbackTimer: ReturnType<typeof setTimeout> | null;
    cancelFrame: (() => void) | null;
  } | null>(null);

  const clearPendingNavSlide = useCallback(() => {
    const pending = pendingNavSlideRef.current;
    if (!pending) return;
    pendingNavSlideRef.current = null;
    if (pending.fallbackTimer !== null) {
      clearTimeout(pending.fallbackTimer);
    }
    pending.cancelFrame?.();
  }, []);

  // Single-flight lock flag preventing double-navigation on rapid menu taps.
  const navigationLockedRef = useRef(false);

  // Timer handle for releasing `navigationLockedRef` after `SIDEBAR_NAVIGATION_LOCK_MS` (50ms).
  const navigationUnlockTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Ref to the outer full-screen container `Animated.View` used for imperative `setNativeProps` touch updates.
  const containerRef = useRef<View>(null);

  // Mirror whether the drawer body is already mounted so open handlers can avoid mid-slide React commits when warm.
  const renderDrawerBodyRef = useRef(false);

  // Keep UI-thread dimensions synced on rotation / safe-area updates and keep closed position flush offscreen.
  useEffect(() => {
    closedTranslateXShared.value = closedTranslateX;
    drawerWidthShared.value = drawerWidth;
    if (!animatedVisibleRef.current && !isClosingRef.current) {
      cancelAnimation(translateX);
      translateX.value = closedTranslateX;
    }
  }, [closedTranslateX, closedTranslateXShared, drawerWidth, drawerWidthShared, translateX]);

  // Cancel any pending open-commit callback, fallback timers, and invalidate pending theme commits on unmount.
  useEffect(() => () => {
    cancelOpenCommitRef.current?.();
    clearPendingNavSlide();
    clearOpenFallbackTimer();
    clearCloseFallbackTimer();
    pendingAfterCloseRef.current = null;
    pendingInterruptedTabCommitRef.current = null;
    pendingActiveRoutePathRef.current = null;
    themeCommitGenerationRef.current += 1;
  }, [clearCloseFallbackTimer, clearOpenFallbackTimer, clearPendingNavSlide]);

  // On Android, tabs mount lazily at cold start to save startup RAM. Once the user
  // opens the sidebar and its 300ms open animation finishes, silently pre-mount the
  // hidden Trade & Settings tabs offscreen (`isScreenFocused: false` -> zero live quotes/fetches)
  // and warm the Accounts module reference so even the very first tap flips cached native pixels
  // on Frame 0 with zero 2-step pop.
  useEffect(() => {
    if (Platform.OS !== 'android' || !interactive || !hasFastTabVisualAppliers()) {
      return undefined;
    }

    const tradeTimerId = setTimeout(() => {
      if (animatedVisibleRef.current && !isClosingRef.current) {
        preloadMountedSidebarTab('/trade');
      }
    }, ANDROID_SIDEBAR_TRADE_PRELOAD_DELAY_MS);

    let settingsTimerId: ReturnType<typeof setTimeout> | null = null;
    let accountsTimerId: ReturnType<typeof setTimeout> | null = null;
    if (!shouldConserveDeviceMemory()) {
      settingsTimerId = setTimeout(() => {
        if (animatedVisibleRef.current && !isClosingRef.current) {
          preloadMountedSidebarTab('/settings');
        }
      }, ANDROID_SIDEBAR_TRADE_PRELOAD_DELAY_MS + 100);
      accountsTimerId = setTimeout(() => {
        if (animatedVisibleRef.current && !isClosingRef.current) {
          void preloadDeferredRouteModule(
            ACCOUNTS_ROUTE_MODULE_CACHE_KEY,
            loadAccountsScreenRoute,
          ).catch(() => undefined);
        }
      }, ANDROID_SIDEBAR_TRADE_PRELOAD_DELAY_MS + 160);
    }

    return () => {
      clearTimeout(tradeTimerId);
      if (settingsTimerId !== null) clearTimeout(settingsTimerId);
      if (accountsTimerId !== null) clearTimeout(accountsTimerId);
    };
  }, [interactive]);

  const hideInteractiveNow = useCallback(() => {
    cancelOpenCommitRef.current?.();
    cancelOpenCommitRef.current = null;
    clearOpenFallbackTimer();
    interactiveGenerationRef.current += 1;
    try {
      containerRef.current?.setNativeProps({
        pointerEvents: 'none',
        importantForAccessibility: 'no-hide-descendants',
        ...(Platform.OS === 'ios' ? { accessibilityElementsHidden: true } : null),
      });
    } catch {
      // Ignore transient detached Fabric ShadowNode writes.
    }

    setInteractive(false);
  }, [clearOpenFallbackTimer]);

  const finalizeDrawerOpen = useCallback((animationGeneration: number) => {
    if (animationGeneration !== drawerAnimationGenerationRef.current || !animatedVisibleRef.current) {
      return;
    }
    clearOpenFallbackTimer();

    setInteractive(true);
    setSidebarOpen(true);
    if (pendingActiveRoutePathRef.current !== null) {
      const nextActivePath = pendingActiveRoutePathRef.current;
      pendingActiveRoutePathRef.current = null;
      setActiveRoutePath(nextActivePath);
    }
    const interruptedCommit = pendingInterruptedTabCommitRef.current;
    pendingInterruptedTabCommitRef.current = null;
    interruptedCommit?.();

    // Resume deferred live-tick / WebView commits on the next visual frame so the
    // catch-up burst never collides with `setInteractive(true)` on the settle frame.
    scheduleNextFrame(() => {
      if (drawerAnimationGenerationRef.current === animationGeneration) {
        clearAndroidKeyboardGlidePaused();
      }
    });
  }, [clearOpenFallbackTimer, setSidebarOpen]);

  const finalizeDrawerClose = useCallback((animationGeneration: number) => {
    const isCurrentGeneration = animationGeneration === drawerAnimationGenerationRef.current;
    const afterClose = isCurrentGeneration ? pendingAfterCloseRef.current : null;
    if (isCurrentGeneration) {
      pendingAfterCloseRef.current = null;
      clearCloseFallbackTimer();
    }

    if (
      animationGeneration !== drawerAnimationGenerationRef.current
      || animatedVisibleRef.current
    ) {
      if (animationGeneration === drawerAnimationGenerationRef.current) {
        isClosingRef.current = false;
        clearAndroidKeyboardGlidePaused();
      }

      // Route taps use this callback only to release their single-flight
      // lock. Never apply stale close state to a newly reopened drawer.
      afterClose?.();
      return;
    }

    isDrawerOpenShared.value = false;
    isContainerVisibleShared.value = false;
    cancelAnimation(translateX);
    translateX.value = closedTranslateXRef.current;
    onClose();
    hideInteractiveNow();
    isClosingRef.current = false;
    const settledActiveRoutePath = pendingActiveRoutePathRef.current ?? normalizeSidebarPath(pathnameRef.current);
    pendingActiveRoutePathRef.current = null;
    setActiveRoutePath((prev) => (prev === settledActiveRoutePath ? prev : settledActiveRoutePath));
    afterClose?.();
    scheduleNextFrame(() => {
      if (drawerAnimationGenerationRef.current === animationGeneration) {
        clearAndroidKeyboardGlidePaused();
      }
    });
  }, [clearCloseFallbackTimer, hideInteractiveNow, isContainerVisibleShared, isDrawerOpenShared, onClose, translateX]);

  // Handle taps on the Light/Dark theme segmented control inside the drawer.
  const handleThemeModePress = useCallback((nextMode: ThemeMode) => {
    const generation = themeCommitGenerationRef.current + 1;
    themeCommitGenerationRef.current = generation;
    if (themeMode === nextMode) {
      return;
    }

    quotesWsService.deferReconnectForInteraction?.(SIDEBAR_RECONNECT_DEFER_MS);

    // Ensure `SidebarDrawerThemeScope` is on the immediate clock if the user taps
    // Light/Dark before the 300ms open glide completes.
    if (animatedVisibleRef.current) {
      setSidebarOpen(true);
    }

    // Advance the lightweight app-wide clock in the touch turn. Hidden visual
    // surfaces then settle before the drawer can close and reveal them. Keep
    // durable preference work behind the selector's first themed frame.
    setImmediateThemeMode(nextMode);
    scheduleAfterImmediateThemePaint(() => {
      if (themeCommitGenerationRef.current === generation) {
        setPreferenceThemeMode(nextMode);
      }
    });
  }, [setPreferenceThemeMode, setSidebarOpen, themeMode]);

  // Prefetch `/login` on the next animation frame when in guest mode.
  useEffect(() => {
    if (isLoggedIn) {
      return;
    }

    scheduleNextFrame(() => {
      const prefetch = (router as PrefetchRouter).prefetch;
      if (typeof prefetch !== 'function') {
        return;
      }

      for (const route of LOGGED_OUT_PREFETCH_ROUTES) {
        try {
          prefetch(route);
        } catch {
          // Login warm-up must never affect first paint or drawer taps.
        }
      }
    });
  }, [isLoggedIn]);

  // Release navigation lock timer cleanly on unmount.
  useEffect(() => () => {
    if (navigationUnlockTimerRef.current) {
      clearTimeout(navigationUnlockTimerRef.current);
      navigationUnlockTimerRef.current = null;
    }
  }, []);

  /* Keep the drawer warm offscreen and reveal its final position on touch-down. */
  const revealDrawerImmediately = useCallback(() => {
    if (typeof Keyboard.isVisible !== 'function' || Keyboard.isVisible()) {
      Keyboard.dismiss();
    }
    clearOpenFallbackTimer();
    clearCloseFallbackTimer();
    clearPendingNavSlide();
    const interruptedAfterClose = pendingAfterCloseRef.current;
    pendingAfterCloseRef.current = null;
    if (interruptedAfterClose && hasFastTabVisualAppliers() && fastTabVisualController.getSnapshot().routeName !== null) {
      pendingInterruptedTabCommitRef.current = interruptedAfterClose;
    } else {
      pendingInterruptedTabCommitRef.current = null;
    }
    const animationGeneration = drawerAnimationGenerationRef.current + 1;
    drawerAnimationGenerationRef.current = animationGeneration;
    drawerAnimGenShared.value = animationGeneration;
    pendingAfterCloseRef.current = null;
    animatedVisibleRef.current = true;
    isClosingRef.current = false;
    isDrawerOpenShared.value = true;
    isContainerVisibleShared.value = true;
    markAndroidKeyboardGlidePaused(DRAWER_OPEN_ANIMATION_MS + 40);
    cancelAnimation(translateX);
    translateX.value = closedTranslateXRef.current;
    translateX.value = withTiming(
      0,
      {
        duration: DRAWER_OPEN_ANIMATION_MS,
        easing: DRAWER_MOTION_EASING,
      },
      () => {
        'worklet';
        runOnJS(finalizeDrawerOpen)(animationGeneration);
      },
    );
    quotesWsService.deferReconnectForInteraction?.(SIDEBAR_RECONNECT_DEFER_MS);
  }, [clearCloseFallbackTimer, clearOpenFallbackTimer, clearPendingNavSlide, drawerAnimGenShared, finalizeDrawerOpen, isContainerVisibleShared, isDrawerOpenShared, translateX]);

  const showInteractiveAfterVisualFrame = useCallback(() => {
    const generation = interactiveGenerationRef.current + 1;
    interactiveGenerationRef.current = generation;
    const animationGeneration = drawerAnimationGenerationRef.current;

    // Touch and accessibility ownership follow the native reveal immediately on Frame 0;
    // container visibility opacity is driven atomically on the UI thread by `containerAnimatedStyle`.
    containerRef.current?.setNativeProps({
      pointerEvents: 'auto',
      importantForAccessibility: 'auto',
      accessibilityElementsHidden: false,
    });

    cancelOpenCommitRef.current?.();
    cancelOpenCommitRef.current = null;

    // Arm a bounded failsafe past the 300ms UI-thread open glide so React state (`interactive`,
    // `sidebarOpen`) commits cleanly AFTER the slide finishes on Android (zero mid-slide
    // React/Fabric/Context jank!), while still committing if a native completion callback drops.
    clearOpenFallbackTimer();
    openFallbackTimerRef.current = setTimeout(() => {
      openFallbackTimerRef.current = null;
      if (drawerAnimationGenerationRef.current === animationGeneration && animatedVisibleRef.current) {
        finalizeDrawerOpen(animationGeneration);
      }
    }, DRAWER_OPEN_ANIMATION_MS + DRAWER_OPEN_COMMIT_FALLBACK_BUFFER_MS);

    if (Platform.OS === 'ios') {
      // On iOS Fabric, commit `interactive` and `sidebarOpen` synchronously in the reveal turn so
      // Fabric's React-prop `pointerEvents` immediately owns touches without waiting for the glide
      // completion callback, while `markAndroidKeyboardGlidePaused` still shields live ticks and
      // WebView paints for the full 300ms animation (cleared in `finalizeDrawerOpen`).
      setInteractive(true);
      setSidebarOpen(true);
      if (pendingActiveRoutePathRef.current !== null) {
        const nextActivePath = pendingActiveRoutePathRef.current;
        pendingActiveRoutePathRef.current = null;
        setActiveRoutePath(nextActivePath);
      }
      const interruptedCommit = pendingInterruptedTabCommitRef.current;
      pendingInterruptedTabCommitRef.current = null;
      interruptedCommit?.();
      return;
    }

    // On low-RAM Android devices where the drawer body was kept unmounted while closed, mount
    // the body immediately so the panel never slides in empty.
    if (!renderDrawerBodyRef.current) {
      setInteractive(true);
    }
  }, [clearOpenFallbackTimer, finalizeDrawerOpen, setSidebarOpen]);

  useEffect(() => registerSidebarOpenHandler(() => {
    // Every request advances the controller generation. Refresh the pending
    // commit even when already visible so a rapid second tap cannot cancel it.
    if (!animatedVisibleRef.current) revealDrawerImmediately();
    showInteractiveAfterVisualFrame();
  }), [showInteractiveAfterVisualFrame, revealDrawerImmediately]);

  const didAutoOpenOnMountRef = useRef(false);
  useEffect(() => {
    if (!autoOpenOnMount || didAutoOpenOnMountRef.current) {
      return;
    }
    didAutoOpenOnMountRef.current = true;
    if (!animatedVisibleRef.current) revealDrawerImmediately();
    showInteractiveAfterVisualFrame();
  }, [autoOpenOnMount, revealDrawerImmediately, showInteractiveAfterVisualFrame]);

  /**
   * Animates the sidebar drawer off-screen and updates the global visibility state to closed.
   */
  const handleClose = useCallback((afterClose?: () => void) => {
    if (isClosingRef.current) return;
    invalidateSidebarOpenVisualWork();
    clearOpenFallbackTimer();
    clearCloseFallbackTimer();
    clearPendingNavSlide();
    const animationGeneration = drawerAnimationGenerationRef.current + 1;
    drawerAnimationGenerationRef.current = animationGeneration;
    drawerAnimGenShared.value = animationGeneration;
    pendingAfterCloseRef.current = afterClose ?? null;
    animatedVisibleRef.current = false;
    isClosingRef.current = true;
    isDrawerOpenShared.value = false;
    markAndroidKeyboardGlidePaused(DRAWER_CLOSE_ANIMATION_MS + 40);
    quotesWsService.deferReconnectForInteraction?.(SIDEBAR_RECONNECT_DEFER_MS);

    // Stop intercepting the newly revealed screen in this touch turn without
    // adding a React state commit to the UI-thread close animation.
    interactiveGenerationRef.current += 1;
    cancelOpenCommitRef.current?.();
    cancelOpenCommitRef.current = null;
    containerRef.current?.setNativeProps({ pointerEvents: 'none' });
    cancelAnimation(translateX);
    closeFallbackTimerRef.current = setTimeout(() => {
      closeFallbackTimerRef.current = null;
      if (drawerAnimationGenerationRef.current === animationGeneration && isClosingRef.current) {
        finalizeDrawerClose(animationGeneration);
      }
    }, DRAWER_CLOSE_ANIMATION_MS + DRAWER_NAV_CLOSE_FALLBACK_BUFFER_MS);
    translateX.value = withTiming(
      closedTranslateXRef.current,
      {
        duration: DRAWER_CLOSE_ANIMATION_MS,
        easing: DRAWER_MOTION_EASING,
      },
      () => {
        'worklet';
        runOnJS(finalizeDrawerClose)(animationGeneration);
      },
    );
  }, [clearCloseFallbackTimer, clearOpenFallbackTimer, clearPendingNavSlide, drawerAnimGenShared, finalizeDrawerClose, isDrawerOpenShared, translateX]);

  // Synchronizes JS refs + fallback timer after a swipe-left release already launched `withTiming` directly on the UI thread.
  const markGestureCloseStarted = useCallback((animationGeneration: number, durationMs: number) => {
    if (animationGeneration !== drawerAnimationGenerationRef.current && animationGeneration < drawerAnimationGenerationRef.current) {
      return;
    }
    if (isClosingRef.current && animationGeneration <= drawerAnimationGenerationRef.current) {
      return;
    }
    invalidateSidebarOpenVisualWork();
    clearOpenFallbackTimer();
    clearCloseFallbackTimer();
    clearPendingNavSlide();
    drawerAnimationGenerationRef.current = animationGeneration;
    pendingAfterCloseRef.current = null;
    animatedVisibleRef.current = false;
    isClosingRef.current = true;
    markAndroidKeyboardGlidePaused(durationMs + 40);
    interactiveGenerationRef.current += 1;
    cancelOpenCommitRef.current?.();
    cancelOpenCommitRef.current = null;
    containerRef.current?.setNativeProps({ pointerEvents: 'none' });
    quotesWsService.deferReconnectForInteraction?.(SIDEBAR_RECONNECT_DEFER_MS);
    closeFallbackTimerRef.current = setTimeout(() => {
      closeFallbackTimerRef.current = null;
      if (drawerAnimationGenerationRef.current === animationGeneration && isClosingRef.current) {
        finalizeDrawerClose(animationGeneration);
      }
    }, durationMs + DRAWER_NAV_CLOSE_FALLBACK_BUFFER_MS);
  }, [clearCloseFallbackTimer, clearOpenFallbackTimer, clearPendingNavSlide, finalizeDrawerClose]);

  useEffect(() => {
    const unsubscribe = useUIState.subscribe((state, previousState) => {
      if (state.sidebarOpen === previousState.sidebarOpen) {
        return;
      }

      if (state.sidebarOpen) {
        if (!animatedVisibleRef.current) {
          revealDrawerImmediately();
          showInteractiveAfterVisualFrame();
        }

        return;
      }

      if (!isClosingRef.current && animatedVisibleRef.current) {
        handleClose();
      }
    });

    return unsubscribe;
  }, [handleClose, showInteractiveAfterVisualFrame, revealDrawerImmediately]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!animatedVisibleRef.current) return false;
      handleClose();
      return true;
    });

    return () => subscription.remove();
  }, [handleClose]);

  // Smooth, non-blocking UI-thread close for menu selections:
  // - Releases touches immediately (`pointerEvents: 'none'`) so Trade P/L and incoming native
  //   Stack transitions never block input.
  // - Defers `setInteractive(false)`, `setSidebarOpen(false)`, active-row highlight updates,
  //   and primary-tab focus commits (`afterClose`) until after the 150ms UI-thread slide
  //   finishes so React/Fabric/UIKit work never competes with the closing drawer glide.
  const slideOutForIosNavigation = useCallback((afterClose?: () => void) => {
    invalidateSidebarOpenVisualWork();
    clearOpenFallbackTimer();
    clearCloseFallbackTimer();
    clearPendingNavSlide();
    const animationGeneration = drawerAnimationGenerationRef.current + 1;
    drawerAnimationGenerationRef.current = animationGeneration;
    drawerAnimGenShared.value = animationGeneration;
    pendingAfterCloseRef.current = afterClose ?? null;
    pendingInterruptedTabCommitRef.current = null;
    animatedVisibleRef.current = false;
    isClosingRef.current = true;
    isDrawerOpenShared.value = false;
    markAndroidKeyboardGlidePaused(IOS_DRAWER_NAV_CLOSE_ANIMATION_MS + 40);
    quotesWsService.deferReconnectForInteraction?.(SIDEBAR_RECONNECT_DEFER_MS);
    interactiveGenerationRef.current += 1;
    cancelOpenCommitRef.current?.();
    cancelOpenCommitRef.current = null;
    containerRef.current?.setNativeProps({ pointerEvents: 'none' });
    cancelAnimation(translateX);
    closeFallbackTimerRef.current = setTimeout(() => {
      closeFallbackTimerRef.current = null;
      if (drawerAnimationGenerationRef.current === animationGeneration && isClosingRef.current) {
        finalizeDrawerClose(animationGeneration);
      }
    }, IOS_DRAWER_NAV_CLOSE_ANIMATION_MS + DRAWER_NAV_CLOSE_FALLBACK_BUFFER_MS);
    translateX.value = withTiming(
      closedTranslateXRef.current,
      {
        duration: IOS_DRAWER_NAV_CLOSE_ANIMATION_MS,
        easing: DRAWER_MOTION_EASING,
      },
      () => {
        'worklet';
        runOnJS(finalizeDrawerClose)(animationGeneration);
      },
    );
  }, [clearCloseFallbackTimer, clearOpenFallbackTimer, clearPendingNavSlide, drawerAnimGenShared, finalizeDrawerClose, isDrawerOpenShared, translateX]);

  // Decouples native Stack push/replace/dismiss commits from Reanimated's UI-thread
  // `withTiming` close glide across 60Hz, 120Hz, and 144Hz displays: waits until
  // `SidebarPathnameSync` observes the target route commit (plus 1 post-commit visual
  // paint frame, bounded by `fallbackMs`) while the drawer is stationary with zero
  // Reanimated commit-hook contention, then glides the drawer out at locked 120fps.
  const triggerPendingNavSlide = useCallback((expectedGeneration: number, postCommitFrames: number) => {
    const pending = pendingNavSlideRef.current;
    if (!pending || pending.generation !== expectedGeneration || pending.cancelFrame) {
      return;
    }
    if (pending.fallbackTimer !== null) {
      clearTimeout(pending.fallbackTimer);
      pending.fallbackTimer = null;
    }
    pending.cancelFrame = scheduleAfterVisualFrames(() => {
      if (pendingNavSlideRef.current?.generation !== expectedGeneration) {
        return;
      }
      pendingNavSlideRef.current = null;
      if (
        drawerAnimationGenerationRef.current !== expectedGeneration
        || !animatedVisibleRef.current
      ) {
        return;
      }
      slideOutForIosNavigation();
    }, postCommitFrames, 36);
  }, [slideOutForIosNavigation]);

  const handlePathnameCommitted = useCallback((normalizedPath: string) => {
    const pending = pendingNavSlideRef.current;
    if (!pending || pending.targetPath !== normalizedPath) {
      return;
    }
    triggerPendingNavSlide(pending.generation, pending.postCommitFrames);
  }, [triggerPendingNavSlide]);

  const scheduleSlideOutAfterRoutePaint = useCallback((
    targetPath: string,
    postCommitFrames: number,
    fallbackMs: number,
  ) => {
    clearPendingNavSlide();
    const expectedGeneration = drawerAnimationGenerationRef.current;
    containerRef.current?.setNativeProps({ pointerEvents: 'none' });
    const entry = {
      targetPath,
      generation: expectedGeneration,
      postCommitFrames,
      fallbackTimer: null as ReturnType<typeof setTimeout> | null,
      cancelFrame: null as (() => void) | null,
    };
    entry.fallbackTimer = setTimeout(() => {
      if (pendingNavSlideRef.current?.generation !== expectedGeneration) {
        return;
      }
      pendingNavSlideRef.current = null;
      if (
        drawerAnimationGenerationRef.current !== expectedGeneration
        || !animatedVisibleRef.current
      ) {
        return;
      }
      slideOutForIosNavigation();
    }, fallbackMs);
    pendingNavSlideRef.current = entry;
    if (normalizeSidebarPath(pathnameRef.current) === targetPath) {
      triggerPendingNavSlide(expectedGeneration, postCommitFrames);
    }
  }, [clearPendingNavSlide, slideOutForIosNavigation, triggerPendingNavSlide]);

  const pauseLiveCommitsForDrawerTouch = useCallback(() => {
    markAndroidKeyboardGlidePaused(450);
  }, []);

  const pauseLiveCommitsForDrawerSwipe = useCallback(() => {
    markAndroidKeyboardGlidePaused(1200);
  }, []);

  const resumeLiveCommitsAfterDrawerGlide = useCallback(() => {
    clearAndroidKeyboardGlidePaused();
  }, []);

  // UI-thread swipe-left-to-close gesture (`Gesture.Pan()` + Reanimated `translateX` worklet)
  // for both iOS and Android: kept stable across open/close (no `interactive` dependency!) so RNGH
  // never tears down or re-attaches mid-slide, and fling-closes directly on the UI thread with zero JS handoff hitch.
  const drawerSwipeGesture = useMemo(() => {
    return Gesture.Pan()
      .enabled(Platform.OS === 'ios' || Platform.OS === 'android')
      .activeOffsetX(Platform.OS === 'android' ? -16 : -10)
      .failOffsetY([-12, 12])
      .onBegin(() => {
        'worklet';
        if (!isDrawerOpenShared.value) return;
        runOnJS(pauseLiveCommitsForDrawerTouch)();
      })
      .onStart(() => {
        'worklet';
        if (!isDrawerOpenShared.value) return;
        isSwipeDraggingShared.value = true;
        runOnJS(pauseLiveCommitsForDrawerSwipe)();
      })
      .onUpdate((event) => {
        'worklet';
        if (!isDrawerOpenShared.value) return;
        const closedX = closedTranslateXShared.value;
        const clampedX = Math.max(closedX, Math.min(0, event.translationX));
        translateX.value = clampedX;
      })
      .onEnd((event) => {
        'worklet';
        if (!isDrawerOpenShared.value) return;
        isSwipeDraggingShared.value = false;
        const closedX = closedTranslateXShared.value;
        const panelWidth = Math.max(200, drawerWidthShared.value);
        if (event.translationX <= -panelWidth * 0.25 || event.velocityX <= -350) {
          isDrawerOpenShared.value = false;
          const remaining = Math.max(0, translateX.value - closedX);
          const ratio = Math.min(1, remaining / panelWidth);
          const velocityFactor = event.velocityX < -900 ? 0.65 : 1;
          const flingDuration = Math.max(
            110,
            Math.min(DRAWER_CLOSE_ANIMATION_MS, Math.round(DRAWER_CLOSE_ANIMATION_MS * ratio * velocityFactor)),
          );
          const nextGen = drawerAnimGenShared.value + 1;
          drawerAnimGenShared.value = nextGen;
          runOnJS(markGestureCloseStarted)(nextGen, flingDuration);
          translateX.value = withTiming(
            closedX,
            {
              duration: flingDuration,
              easing: DRAWER_MOTION_EASING,
            },
            () => {
              'worklet';
              runOnJS(finalizeDrawerClose)(nextGen);
            },
          );
          return;
        }
        translateX.value = withTiming(
          0,
          {
            duration: 180,
            easing: DRAWER_MOTION_EASING,
          },
          () => {
            'worklet';
            runOnJS(resumeLiveCommitsAfterDrawerGlide)();
          },
        );
      })
      .onFinalize((_event, success) => {
        'worklet';
        if (!isSwipeDraggingShared.value) {
          // User tapped without crossing the horizontal pan threshold while drawer stayed open.
          if (isDrawerOpenShared.value && translateX.value >= -0.5) {
            runOnJS(resumeLiveCommitsAfterDrawerGlide)();
          }
          return;
        }
        isSwipeDraggingShared.value = false;
        if (!success && isDrawerOpenShared.value) {
          translateX.value = withTiming(
            0,
            {
              duration: 180,
              easing: DRAWER_MOTION_EASING,
            },
            () => {
              'worklet';
              runOnJS(resumeLiveCommitsAfterDrawerGlide)();
            },
          );
        }
      });
  }, [closedTranslateXShared, drawerAnimGenShared, drawerWidthShared, finalizeDrawerClose, isDrawerOpenShared, isSwipeDraggingShared, markGestureCloseStarted, pauseLiveCommitsForDrawerSwipe, pauseLiveCommitsForDrawerTouch, resumeLiveCommitsAfterDrawerGlide, translateX]);

  const unlockSidebarNavigation = useCallback(() => {
    if (navigationUnlockTimerRef.current) {
      clearTimeout(navigationUnlockTimerRef.current);
    }

    navigationUnlockTimerRef.current = setTimeout(() => {
      navigationLockedRef.current = false;
      navigationUnlockTimerRef.current = null;
    }, SIDEBAR_NAVIGATION_LOCK_MS);
  }, []);

  const snapClosedForNavigation = useCallback(() => {
    // Route taps show the destination immediately. Snap the UI-thread
    // visuals before clearing the global state so no destination can inherit
    // an open drawer or wait for the close animation.
    animatedVisibleRef.current = false;
    invalidateSidebarOpenVisualWork();
    clearOpenFallbackTimer();
    clearCloseFallbackTimer();
    clearPendingNavSlide();
    clearAndroidKeyboardGlidePaused();
    isClosingRef.current = false;
    isDrawerOpenShared.value = false;
    isContainerVisibleShared.value = false;
    const nextGen = drawerAnimationGenerationRef.current + 1;
    drawerAnimationGenerationRef.current = nextGen;
    drawerAnimGenShared.value = nextGen;
    pendingAfterCloseRef.current = null;
    pendingInterruptedTabCommitRef.current = null;
    cancelAnimation(translateX);
    translateX.value = closedTranslateXRef.current;
    interactiveGenerationRef.current += 1;
    cancelOpenCommitRef.current?.();
    cancelOpenCommitRef.current = null;
  }, [clearCloseFallbackTimer, clearOpenFallbackTimer, clearPendingNavSlide, drawerAnimGenShared, isContainerVisibleShared, isDrawerOpenShared, translateX]);

  const closeForNavigation = useCallback(() => {
    snapClosedForNavigation();
    hideInteractiveNow();
    onClose();
  }, [hideInteractiveNow, onClose, snapClosedForNavigation]);

  const resetDrawerForLifecycle = useCallback((phase: 'suspend' | 'resume') => {
    if (phase !== 'suspend') return;
    // A native close animation can be suspended without its completion
    // callback. Settle its values/flags and input barrier synchronously.
    invalidatePendingSidebarTabNavigation();
    pendingActiveRoutePathRef.current = null;
    // Already logically closed and parked offscreen: skip the redundant
    // background setNativeProps / cancelAnimation commits entirely.
    const isAlreadyParkedClosed =
      !animatedVisibleRef.current &&
      !isClosingRef.current &&
      !isDrawerOpenShared.value &&
      translateX.value === closedTranslateXRef.current;
    if (!isAlreadyParkedClosed) {
      snapClosedForNavigation();
      hideInteractiveNow();
      onClose();
    }
    navigationLockedRef.current = false;
    if (navigationUnlockTimerRef.current !== null) clearTimeout(navigationUnlockTimerRef.current);
    navigationUnlockTimerRef.current = null;
  }, [hideInteractiveNow, onClose, snapClosedForNavigation]);

  useEffect(() => registerInteractionLifecycleHandler(resetDrawerForLifecycle), [resetDrawerForLifecycle]);

  const runSidebarNavigation = useCallback((route: string) => {
    const currentPath = normalizeSidebarPath(pathnameRef.current);

    if (SIDEBAR_MOUNTED_TAB_ROUTES.has(route) && shouldPushSidebarRoute(currentPath)) {
      // One atomic pop-to action reveals the already-mounted tab route. The
      // old back-then-next-frame navigate sequence exposed the underlying open
      // drawer and added a visible extra frame before Trade/Settings appeared.
      safeRouterDismissTo(router, route as any);
      return;
    }

    if (SIDEBAR_MOUNTED_TAB_ROUTES.has(route) && navigateMountedSidebarTab(route)) {
      // Skip Expo Router's root URL reconciliation for routes that already
      // exist in the mounted tab navigator. This is the same direct navigator
      // switch used by the bottom bar and keeps the tap frame synchronous.
      return;
    }

    if (SIDEBAR_STACK_ROUTES.has(route) || shouldPushSidebarRoute(route)) {
      // Detail → detail swaps the top screen instead of stacking another one.
      // Stacked details stay mounted (a covered live Journal kept re-rendering
      // 60-360ms slices under the new screen), the stack grew without bound,
      // and BACK had to walk every visited detail instead of returning to the
      // source tab.
      if (shouldPushSidebarRoute(currentPath)) {
        safeRouterReplace(router, route as any);
        return;
      }

      // Push detail routes over the (tabs) navigator so it, and the warm chart
      // WebView, stays mounted; BACK is then an instant pop, not a remount.
      safeRouterPush(router, route as any);
      return;
    }

    safeRouterNavigate(router, route as any);
  }, [router]);

  // Smooth unified mobile sidebar navigation (both iOS and Android):
  // 1. Sidebar detail destinations (News, Journal, Economic Calendar, User Guide, Help, About,
  //    Manage Accounts, Interface): push directly onto the native Expo Router `<Stack.Screen>`
  //    (matching SettingsScreen), completely bypassing `SidebarDestinationHost` (and thereby
  //    bypassing `AboutDetailDestinationHost` as well) while smoothly gliding the drawer closed.
  // 2. Primary tabs (Trade, Settings, etc.): keep the 150ms UI-thread drawer glide free of
  //    React/Fabric/UIKit/WebView contention on both iOS and Android. On Android FastTabs,
  //    flip cached native scene + tab chrome imperatively on Frame 0, then commit focus after
  //    the slide completes; on iOS NativeTabs and pushed-detail dismisses, glide the drawer out
  //    first and commit the tab switch / dismiss cleanly on completion.
  const navigateIosSidebarRoute = useCallback((route: string) => {
    navigationLockedRef.current = true;
    invalidatePendingSidebarTabNavigation();

    const currentPath = normalizeSidebarPath(pathnameRef.current);
    const hostedPath = sidebarDestinationController.getSnapshot().activePath;
    const targetPath = normalizeSidebarPath(route);
    // Record the tapped row synchronously without forcing a Frame-0 drawer
    // re-render; applied offscreen on close completion or immediately on fast reopen.
    pendingActiveRoutePathRef.current = targetPath;
    const destination = resolveSidebarHostDestination(route);

    if (destination) {
      const nativeStackRoute = SIDEBAR_NATIVE_STACK_ROUTES[destination];
      const pushTarget = { pathname: nativeStackRoute, params: { source: 'sidebar' } } as const;
      pendingActiveRoutePathRef.current = nativeStackRoute;

      hideSidebarDestination();

      if (currentPath === nativeStackRoute) {
        slideOutForIosNavigation();
        unlockSidebarNavigation();
        return;
      }

      // MT5-matched single-motion reveal: pause live ticks, swap the zero-animation
      // (`source: 'sidebar'` -> `animation: 'none'`) opaque destination screen underneath
      // first while the drawer is stationary over the viewport (zero Reanimated Fabric
      // commit contention), then glide the drawer smoothly out left at locked 60fps.
      markAndroidKeyboardGlidePaused(IOS_DRAWER_NAV_CLOSE_ANIMATION_MS + 180);
      if (isIosPushedStackPath(currentPath)) {
        safeRouterReplace(router, pushTarget as any);
      } else {
        safeRouterPush(router, pushTarget as any);
      }
      scheduleSlideOutAfterRoutePaint(nativeStackRoute, 1, 110);
      unlockSidebarNavigation();
      return;
    }

    if (SIDEBAR_PRIMARY_TAB_ROUTES.has(route)) {
      if (!hostedPath && currentPath === targetPath && !isIosPushedStackPath(currentPath)) {
        slideOutForIosNavigation();
        unlockSidebarNavigation();
        return;
      }

      if (isIosPushedStackPath(currentPath)) {
        hideSidebarDestination();
        markAndroidKeyboardGlidePaused(IOS_DRAWER_NAV_CLOSE_ANIMATION_MS + 140);
        // Show the target tab underneath first on Android FastTabs, then immediately dismiss
        // the zero-animation sidebar detail screen and wait 1 uncontested visual frame before
        // gliding the drawer out so Trade/Settings is already painted on Frame 0 (matching MT5).
        if (Platform.OS === 'android' && hasFastTabVisualAppliers()) {
          showFastTabVisualForSidebar(route);
        }
        safeRouterDismissTo(router, route as any);
        scheduleSlideOutAfterRoutePaint(targetPath, 1, 90);
        unlockSidebarNavigation();
        return;
      }

      if (isIosNativeTabsActive() || !hasFastTabVisualAppliers()) {
        // Let the 150ms UI-thread drawer glide finish cleanly before triggering UIKit's
        // UITabBarController switch + Trade focus/live-quote work so the close animation
        // never drops frames on the iOS Main Thread.
        const navEpoch = getSidebarTabNavigationEpoch();
        hideSidebarDestination();
        slideOutForIosNavigation(() => {
          if (getSidebarTabNavigationEpoch() !== navEpoch) {
            return;
          }
          if (normalizeSidebarPath(pathnameRef.current) !== targetPath) {
            runSidebarNavigation(route);
          }
        });
        unlockSidebarNavigation();
        return;
      }

      // Android & iOS 16-18 FastTabs: reveal cached tab scene + tab bar pill underneath FIRST
      // via imperative `setNativeProps` (0ms, zero React render), glide the drawer out cleanly
      // on the UI thread, and commit React Navigation focus work ONLY after the 150ms close
      // finishes so Trade mount/focus, live quotes, and Chart WebView trim never stutter the glide.
      const revision = showFastTabVisualForSidebar(route);
      const navEpoch = getSidebarTabNavigationEpoch();
      hideSidebarDestination();
      slideOutForIosNavigation(() => {
        if (getSidebarTabNavigationEpoch() !== navEpoch) {
          return;
        }
        if (revision !== null) {
          const currentSnapshot = fastTabVisualController.getSnapshot();
          if (currentSnapshot.revision !== revision) {
            return;
          }
        }
        runSidebarNavigation(route);
      });
      unlockSidebarNavigation();
      return;
    }

    hideSidebarDestination();
    slideOutForIosNavigation();
    unlockSidebarNavigation();
    runSidebarNavigation(route);
  }, [router, runSidebarNavigation, scheduleSlideOutAfterRoutePaint, slideOutForIosNavigation, unlockSidebarNavigation]);

  const navigateSidebarRoute = useCallback((route: string) => {
    if (navigationLockedRef.current) {
      return;
    }

    if (route === '/login') {
      // Open the root form directly. Pushing and immediately popping /login
      // can coalesce away its handoff or race native presentation on iOS.
      navigationLockedRef.current = true;
      clearFastTabVisual();
      hideSidebarDestination();
      closeForNavigation();
      unlockSidebarNavigation();
      requestAccountEntry('login');

      return;
    }

    if (Platform.OS === 'ios' || Platform.OS === 'android') {
      navigateIosSidebarRoute(route);
      return;
    }

    navigationLockedRef.current = true;

    const targetPath = normalizeSidebarPath(route);
    const hostedPath = sidebarDestinationController.getSnapshot().activePath;
    const currentPath = hostedPath ?? normalizeSidebarPath(pathnameRef.current);
    const shouldNavigate = currentPath !== targetPath;

    if (!shouldNavigate) {
      // The retained layer may already own this path while its deferred focus
      // publication was interrupted. Reissue the hosted request so the
      // controller can repair a header-only/blank destination.
      if (hostedPath === targetPath && resolveSidebarHostDestination(route)) {
        showSidebarDestination(route, 'sidebar');
      }

      closeForNavigation();
      unlockSidebarNavigation();

      return;
    }

    if (resolveSidebarHostDestination(route)) {
      showSidebarDestination(route, 'sidebar');
      closeForNavigation();
      unlockSidebarNavigation();

      return;
    }

    if (SIDEBAR_PRIMARY_TAB_ROUTES.has(route)) {
      const revision = showFastTabVisualForSidebar(route);
      hideSidebarDestination();
      closeForNavigation();
      unlockSidebarNavigation();

      // Match the bottom bar: reveal cached pixels first, then commit focus
      // work after that frame. A newer selection cancels this route commit.
      if (revision !== null) {
        scheduleFastTabNavigation(revision, () => runSidebarNavigation(route), TAB_BAR_NAVIGATION_SETTLE_DELAY_MS);
      } else runSidebarNavigation(route);

      return;
    }

    closeForNavigation();
    unlockSidebarNavigation();
    try {
      runSidebarNavigation(route);
    } catch (error) {
      unlockSidebarNavigation();
      throw error;
    }
  }, [
    closeForNavigation,
    navigateIosSidebarRoute,
    runSidebarNavigation,
    unlockSidebarNavigation,
  ]);

  // Construct and open a `mailto:` support link in the device's default mail app (with an Alert fallback).
  const openSupportEmail = useCallback(async () => {
    const mailtoUrl = buildHelpMailto({
      appName,
      appVersion,
      platform: Platform.OS,
      supportEmail,
    });

    try {
      await Linking.openURL(mailtoUrl);
    } catch {
      Alert.alert('Email support', `Please email ${supportEmail} from your mail app.`);
    }
  }, [appName, appVersion, supportEmail]);

  // Glide the drawer closed smoothly and launch the support email client when the "Support" row is tapped.
  const openSupportEmailFromSidebar = useCallback(() => {
    if (navigationLockedRef.current) {
      return;
    }

    navigationLockedRef.current = true;
    if (Platform.OS === 'ios' || Platform.OS === 'android') {
      slideOutForIosNavigation();
    } else {
      closeForNavigation();
    }
    void openSupportEmail().finally(() => {
      unlockSidebarNavigation();
    });
  }, [closeForNavigation, openSupportEmail, slideOutForIosNavigation, unlockSidebarNavigation]);

  // Open the sanitized broker/default Company website (`https://orrnn.com/`) in the device browser.
  const openCompanyWebsite = useCallback(async () => {
    const result = await openCompanyInBrowser({
      brokerConfig: brokerConfigRef.current,
      openUrl: (targetUrl) => Linking.openURL(targetUrl),
    });

    if (!result.ok) {
      Alert.alert('Company', result.message);
    }
  }, []);

  // Glide the drawer closed smoothly and redirect directly to the system browser when the "Company" row is tapped.
  const openCompanyWebsiteFromSidebar = useCallback(() => {
    if (navigationLockedRef.current) {
      return;
    }

    navigationLockedRef.current = true;
    if (Platform.OS === 'ios' || Platform.OS === 'android') {
      slideOutForIosNavigation();
    } else {
      closeForNavigation();
    }
    void openCompanyWebsite().finally(() => {
      unlockSidebarNavigation();
    });
  }, [closeForNavigation, openCompanyWebsite, slideOutForIosNavigation, unlockSidebarNavigation]);

  /**
   * Navigates to the selected route when a menu item is tapped, automatically closing the drawer.
   */
  const handleMenuItemPress = useCallback((item: MenuItem) => {
    if (item.action === 'support-email') {
      openSupportEmailFromSidebar();
      return;
    }

    if (item.action === 'company-website') {
      openCompanyWebsiteFromSidebar();
      return;
    }

    if (item.route) {
      navigateSidebarRoute(item.route);
    }
  }, [navigateSidebarRoute, openCompanyWebsiteFromSidebar, openSupportEmailFromSidebar]);

  // Select the pre-compiled stylesheet matching the current theme mode (`light` or `dark`).
  const ds = SIDEBAR_STYLES_BY_MODE[themeMode];

  // Until physical RAM is confirmed high (or the drawer is open), keep the heavy
  // inner ScrollView/profile/menu subtree unmounted while the drawer is closed
  // and mount it cleanly when opened, keeping the lightweight outer
  // gesture/animation shell intact for zero-regression slide transitions.
  const hasConfirmedHighRam = useSyncExternalStore(
    subscribeDeviceMemoryConservation,
    hasConfirmedHighRamDevice,
    hasConfirmedHighRamDevice,
  );
  const renderDrawerBody = hasConfirmedHighRam || interactive;
  renderDrawerBodyRef.current = renderDrawerBody;

  // Atomic UI-thread container visibility & pointerEvents synced to the exact same VSYNC tick as
  // `translateX` so Frame 1 of an open glide immediately owns touches on Fabric (preventing scrim
  // taps from falling through to Trade/History/Chart underneath before `interactive` commits) and
  // immediately releases touches on Frame 0 of close.
  const containerAnimatedProps = useAnimatedProps(() => ({
    pointerEvents: isDrawerOpenShared.value ? ('auto' as const) : ('none' as const),
  }));

  const containerAnimatedStyle = useAnimatedStyle(() => ({
    opacity: isContainerVisibleShared.value ? 1 : 0,
  }));

  // UI-thread Reanimated styles for the translucent backdrop and sliding drawer panel.
  const overlayAnimatedStyle = useAnimatedStyle(() => {
    const closedX = closedTranslateXShared.value;
    const progress = closedX < 0 ? 1 - translateX.value / closedX : 0;
    return {
      opacity: Math.max(0, Math.min(1, progress)),
    };
  });

  const drawerAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.value }],
  }));

  // Render the full-screen drawer host (backdrop overlay + sliding left panel).
  return (
    <Animated.View
      ref={containerRef as any}
      collapsable={false}
      animatedProps={containerAnimatedProps}
      pointerEvents={interactive ? 'auto' : 'none'}
      importantForAccessibility={interactive ? 'auto' : 'no-hide-descendants'}
      accessibilityElementsHidden={!interactive}
      style={[ds.container, containerAnimatedStyle]}
    >
      {/* Null-rendering child that keeps `pathnameRef.current` synced with Expo Router and settles the closed-drawer active row offscreen */}
      <SidebarPathnameSync
        pathnameRef={pathnameRef}
        animatedVisibleRef={animatedVisibleRef}
        isClosingRef={isClosingRef}
        pendingActiveRoutePathRef={pendingActiveRoutePathRef}
        onPathnameCommitted={handlePathnameCommitted}
        onClosedPathnameSettled={handleClosedPathnameSettled}
      />

      {/* Overlay: avoid renderToHardwareTextureAndroid and offscreen alpha compositing on an
            empty full-screen single-color backdrop so Android HWUI does not allocate a 10-18 MB offscreen FBO. */}
      <Animated.View
        pointerEvents="box-none"
        needsOffscreenAlphaCompositing={false}
        style={[
          ds.overlay,
          overlayAnimatedStyle,
        ]}
      >
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={() => handleClose()}
          activateOnTouchStart={Platform.OS !== 'ios'}
          latencyLabel="sidebar.closeOverlay"
          unstable_pressDelay={0}
        />
      </Animated.View>

      {/* Drawer */}
      <View
        pointerEvents="box-none"
        style={[
          StyleSheet.absoluteFillObject,
          { zIndex: 1, elevation: 1 },
        ]}
      >
        <GestureDetector gesture={drawerSwipeGesture}>
          <Animated.View
            style={[
              ds.drawer,
              { width: drawerWidth, paddingTop: insets.top + 12, paddingLeft: insets.left },
              drawerAnimatedStyle,
            ]}
          >
          <Animated.View pointerEvents="none" style={[ds.drawerEdgeShadow, overlayAnimatedStyle]}>
            <View style={ds.drawerEdgeShadowInner} />
            <View style={ds.drawerEdgeShadowMid} />
            <View style={ds.drawerEdgeShadowOuter} />
          </Animated.View>
          {renderDrawerBody ? (
            <>
              <ScrollView
                style={ds.menuScroll}
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="always"
                canCancelContentTouches={Platform.OS === 'ios'}
                removeClippedSubviews={false}
                contentInsetAdjustmentBehavior="never"
                automaticallyAdjustContentInsets={false}
                contentContainerStyle={{ paddingBottom: Math.max(16, insets.bottom) }}
              >
                {/* ── Profile Header (isolated memoized subtree) ── */}
                <SidebarProfileHeader
                  interactive={interactive}
                  themeMode={themeMode}
                  ds={ds}
                  navigateSidebarRoute={navigateSidebarRoute}
                  brokerConfigRef={brokerConfigRef}
                />

                {/* ── Theme Toggle ── */}
                <SidebarThemeSelector
                  appliedThemeMode={themeMode}
                  onSelectThemeMode={handleThemeModePress}
                />

                {/* ── Divider ── */}
                <View style={ds.divider} />

                {/* ── Menu Items ── */}
                <View style={ds.menuContent}>
                  {MENU_ITEMS.map((item) => (
                    <Fragment key={item.label}>
                      {item.label === 'Company' ? <View style={ds.menuGroupDivider} /> : null}
                      <SidebarMenuRow
                        item={item}
                        displayLabel={t(item.label)}
                        onPressItem={handleMenuItemPress}
                        ds={ds}
                        iconColor={T.textSub}
                        isActive={isSidebarMenuItemActive(item, activeRoutePath)}
                        activeIconColor={T.accent}
                        androidRipple={ANDROID_SIDEBAR_ROW_RIPPLE_BY_MODE[themeMode]}
                      />
                    </Fragment>
                  ))}
                </View>
              </ScrollView>

              <View style={[ds.drawerFooter, { paddingBottom: Math.max(12, insets.bottom) }]}>
                <Text style={ds.drawerFooterText} numberOfLines={1}>{appName} · v{appVersion}</Text>
              </View>
            </>
          ) : null}

          </Animated.View>
        </GestureDetector>
      </View>
    </Animated.View>
  );
});

// ─── Dynamic Styles ──────────────────────────────────────────────────────────
// Props for the segmented Light/Dark theme selector inside `SidebarDrawer`.
type SidebarThemeSelectorProps = {
  // Currently committed app-wide theme mode (`'light' | 'dark'`).
  appliedThemeMode: ThemeMode;

  // Callback invoked when the user taps either the Light or Dark pill option.
  onSelectThemeMode: (mode: ThemeMode) => void;
};

/**
 * A segmented control component allowing the user to select their app-wide color theme preference (System, Light, Dark).
 */
const SidebarThemeSelector = memo(function SidebarThemeSelector({
  appliedThemeMode,
  onSelectThemeMode,
}: SidebarThemeSelectorProps) {
  // Optimistic local state so the pill highlight flips on the exact touch-start frame before the full app theme commits.
  const [pendingThemeMode, setPendingThemeMode] = useState<ThemeMode | null>(null);

  // Display `pendingThemeMode` while a transition is in flight, or `appliedThemeMode` once settled.
  const selectedThemeMode = pendingThemeMode ?? appliedThemeMode;

  // True when the active/pending selection is `'dark'`.
  const selectedIsDark = selectedThemeMode === 'dark';

  // Pick the corresponding glass palette for icon tinting.
  const T = selectedIsDark ? GDark : GLight;

  // Pick the pre-built sidebar stylesheet for the selected theme mode.
  const ds = SIDEBAR_STYLES_BY_MODE[selectedThemeMode];

  const prevAppliedThemeModeRef = useRef(appliedThemeMode);

  // Clear `pendingThemeMode` once `appliedThemeMode` catches up or changes externally.
  useEffect(() => {
    const appliedChanged = prevAppliedThemeModeRef.current !== appliedThemeMode;
    prevAppliedThemeModeRef.current = appliedThemeMode;
    if (
      pendingThemeMode !== null &&
      (pendingThemeMode === appliedThemeMode || appliedChanged)
    ) {
      setPendingThemeMode(null);
    }
  }, [appliedThemeMode, pendingThemeMode]);

  // Optimistically flip the segmented pill highlight and notify the parent drawer handler.
  const handleThemeModePress = useCallback((nextMode: ThemeMode) => {
    if (selectedThemeMode === nextMode && appliedThemeMode === nextMode) {
      return;
    }

    setPendingThemeMode(nextMode);
    onSelectThemeMode(nextMode);
  }, [appliedThemeMode, onSelectThemeMode, selectedThemeMode]);

  // Render the "Theme" label and the two-segment `[Light | Dark]` pill control.
  return (
    <View style={ds.themeSection}>
      <Text style={ds.themeLabel}>Theme</Text>
      <View style={ds.themePill}>
        {/* Light theme option pill */}
        <Pressable
          style={!selectedIsDark ? ds.themeOptActive : ds.themeOptInactive}
          onPress={() => handleThemeModePress('light')}
          latencyLabel="sidebar.themeLight"
          unstable_pressDelay={0}
        >
          <Ionicons name="sunny-outline" size={13} color={!selectedIsDark ? T.text : T.textMuted} />
          <Text style={!selectedIsDark ? ds.themeOptTextActive : ds.themeOptTextInactive}>Light</Text>
        </Pressable>

        {/* Dark theme option pill */}
        <Pressable
          style={selectedIsDark ? ds.themeOptActive : ds.themeOptInactive}
          onPress={() => handleThemeModePress('dark')}
          latencyLabel="sidebar.themeDark"
          unstable_pressDelay={0}
        >
          <Ionicons name="moon-outline" size={13} color={selectedIsDark ? T.text : T.textMuted} />
          <Text style={selectedIsDark ? ds.themeOptTextActive : ds.themeOptTextInactive}>Dark</Text>
        </Pressable>
      </View>
    </View>
  );
});

/**
 * Zero-worklet SidebarDrawer for legacy Android binaries (< 103 running unpatched
 * `react-native-worklets@0.13.0`, `RTX5-MOBILE-4E` / `RTX5-MOBILE-B`). Uses RN Core
 * `Animated.Value` (`useNativeDriver: true`) + `PanResponder` swipe-to-close with zero
 * Reanimated hooks and zero RNGH `<GestureDetector>` (whose `useAnimatedGesture` would
 * still allocate `Reanimated.useSharedValue` + `Reanimated.useEvent` worklets).
 */
const LEGACY_DRAWER_EASING = RNEasing.bezier(0.05, 0.0, 0.15, 1.0);

const SidebarDrawerLegacyAndroid = memo(function SidebarDrawerLegacyAndroid({
  autoOpenOnMount = false,
}: {
  autoOpenOnMount?: boolean;
}) {
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const drawerWidth = Math.min(DRAWER_WIDTH + insets.left, Math.max(0, width - Math.max(24, insets.right)));
  const closedTranslateX = -(Math.max(drawerWidth, DRAWER_WIDTH) + 2);
  const closedTranslateXRef = useRef(closedTranslateX);
  closedTranslateXRef.current = closedTranslateX;
  const drawerWidthRef = useRef(drawerWidth);
  drawerWidthRef.current = drawerWidth;

  const setSidebarOpen = useUIState((s) => s.setSidebarOpen);
  const onClose = useCallback(() => setSidebarOpen(false), [setSidebarOpen]);
  const initialSidebarOpenRef = useRef(useUIState.getState().sidebarOpen);
  const [interactive, setInteractive] = useState(initialSidebarOpenRef.current);
  const [containerVisible, setContainerVisible] = useState(initialSidebarOpenRef.current);
  const router = useRouter();
  const pathnameRef = useRef('/');
  const [activeRoutePath, setActiveRoutePath] = useState<string>(() => normalizeSidebarPath(pathnameRef.current));
  const pendingActiveRoutePathRef = useRef<string | null>(null);

  const handleClosedPathnameSettled = useCallback((normalizedPath: string) => {
    setActiveRoutePath((prev) => (prev === normalizedPath ? prev : normalizedPath));
  }, []);

  useEffect(() => {
    if (interactive) {
      const nextActivePath = pendingActiveRoutePathRef.current ?? normalizeSidebarPath(pathnameRef.current);
      pendingActiveRoutePathRef.current = null;
      setActiveRoutePath((prev) => (prev === nextActivePath ? prev : nextActivePath));
    }
  }, [interactive]);

  const themeMode = useThemeMode();
  const setPreferenceThemeMode = useUserPreferences((s) => s.setThemeMode);
  const themeCommitGenerationRef = useRef(0);
  const T = themeMode === 'light' ? GLight : GDark;
  const { t } = useTranslation();
  const isLoggedIn = useUserPreferences((s) => s.isLoggedIn);
  const brokerConfigRef = useRef<CompanyBrokerConfigLike | null | undefined>(null);
  const supportEmail = getConfiguredSupportEmail();
  const appName = Constants.expoConfig?.name ?? 'RTX5';
  const nativeAppVersion = Constants.expoConfig?.version ?? 'Local';
  const appVersion = resolveAppDisplayVersion(nativeAppVersion);

  const translateXAnim = useRef(
    new RNAnimated.Value(initialSidebarOpenRef.current ? 0 : closedTranslateX),
  ).current;
  const translateXValueRef = useRef(initialSidebarOpenRef.current ? 0 : closedTranslateX);
  const isClosingRef = useRef(false);
  const animatedVisibleRef = useRef(initialSidebarOpenRef.current);
  const drawerAnimationGenerationRef = useRef(0);
  const pendingAfterCloseRef = useRef<(() => void) | null>(null);
  const pendingInterruptedTabCommitRef = useRef<(() => void) | null>(null);
  const openFallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeFallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const navigationLockedRef = useRef(false);
  const navigationUnlockTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const containerRef = useRef<View>(null);
  const pendingNavSlideRef = useRef<{
    targetPath: string;
    generation: number;
    postCommitFrames: number;
    fallbackTimer: ReturnType<typeof setTimeout> | null;
    cancelFrame: (() => void) | null;
  } | null>(null);

  const clearOpenFallbackTimer = useCallback(() => {
    if (openFallbackTimerRef.current !== null) {
      clearTimeout(openFallbackTimerRef.current);
      openFallbackTimerRef.current = null;
    }
  }, []);

  const clearCloseFallbackTimer = useCallback(() => {
    if (closeFallbackTimerRef.current !== null) {
      clearTimeout(closeFallbackTimerRef.current);
      closeFallbackTimerRef.current = null;
    }
  }, []);

  const clearPendingNavSlide = useCallback(() => {
    const pending = pendingNavSlideRef.current;
    if (!pending) return;
    pendingNavSlideRef.current = null;
    if (pending.fallbackTimer !== null) clearTimeout(pending.fallbackTimer);
    pending.cancelFrame?.();
  }, []);

  useEffect(() => {
    if (!animatedVisibleRef.current && !isClosingRef.current) {
      translateXAnim.stopAnimation();
      translateXValueRef.current = closedTranslateX;
      translateXAnim.setValue(closedTranslateX);
    }
  }, [closedTranslateX, translateXAnim]);

  useEffect(() => () => {
    clearPendingNavSlide();
    clearOpenFallbackTimer();
    clearCloseFallbackTimer();
    translateXAnim.stopAnimation();
    pendingAfterCloseRef.current = null;
    pendingInterruptedTabCommitRef.current = null;
    pendingActiveRoutePathRef.current = null;
    themeCommitGenerationRef.current += 1;
    if (navigationUnlockTimerRef.current) {
      clearTimeout(navigationUnlockTimerRef.current);
      navigationUnlockTimerRef.current = null;
    }
  }, [clearCloseFallbackTimer, clearOpenFallbackTimer, clearPendingNavSlide, translateXAnim]);

  const hideInteractiveNow = useCallback(() => {
    clearOpenFallbackTimer();
    try {
      containerRef.current?.setNativeProps({
        pointerEvents: 'none',
        importantForAccessibility: 'no-hide-descendants',
      });
    } catch {
      // Ignore transient detached Fabric ShadowNode writes.
    }
    setInteractive(false);
    setContainerVisible(false);
  }, [clearOpenFallbackTimer]);

  const finalizeDrawerOpen = useCallback((animationGeneration: number) => {
    if (animationGeneration !== drawerAnimationGenerationRef.current || !animatedVisibleRef.current) {
      return;
    }
    clearOpenFallbackTimer();
    translateXValueRef.current = 0;
    setInteractive(true);
    setContainerVisible(true);
    setSidebarOpen(true);
    if (pendingActiveRoutePathRef.current !== null) {
      const nextActivePath = pendingActiveRoutePathRef.current;
      pendingActiveRoutePathRef.current = null;
      setActiveRoutePath(nextActivePath);
    }
    const interruptedCommit = pendingInterruptedTabCommitRef.current;
    pendingInterruptedTabCommitRef.current = null;
    interruptedCommit?.();
    scheduleNextFrame(() => {
      if (drawerAnimationGenerationRef.current === animationGeneration) {
        clearAndroidKeyboardGlidePaused();
      }
    });
  }, [clearOpenFallbackTimer, setSidebarOpen]);

  const finalizeDrawerClose = useCallback((animationGeneration: number) => {
    const isCurrentGeneration = animationGeneration === drawerAnimationGenerationRef.current;
    const afterClose = isCurrentGeneration ? pendingAfterCloseRef.current : null;
    if (isCurrentGeneration) {
      pendingAfterCloseRef.current = null;
      clearCloseFallbackTimer();
    }
    if (animationGeneration !== drawerAnimationGenerationRef.current || animatedVisibleRef.current) {
      if (animationGeneration === drawerAnimationGenerationRef.current) {
        isClosingRef.current = false;
        clearAndroidKeyboardGlidePaused();
      }
      afterClose?.();
      return;
    }
    translateXAnim.stopAnimation();
    translateXValueRef.current = closedTranslateXRef.current;
    translateXAnim.setValue(closedTranslateXRef.current);
    onClose();
    hideInteractiveNow();
    isClosingRef.current = false;
    const settledActiveRoutePath = pendingActiveRoutePathRef.current ?? normalizeSidebarPath(pathnameRef.current);
    pendingActiveRoutePathRef.current = null;
    setActiveRoutePath((prev) => (prev === settledActiveRoutePath ? prev : settledActiveRoutePath));
    afterClose?.();
    scheduleNextFrame(() => {
      if (drawerAnimationGenerationRef.current === animationGeneration) {
        clearAndroidKeyboardGlidePaused();
      }
    });
  }, [clearCloseFallbackTimer, hideInteractiveNow, onClose, translateXAnim]);

  const handleThemeModePress = useCallback((nextMode: ThemeMode) => {
    const generation = themeCommitGenerationRef.current + 1;
    themeCommitGenerationRef.current = generation;
    if (themeMode === nextMode) return;
    quotesWsService.deferReconnectForInteraction?.(SIDEBAR_RECONNECT_DEFER_MS);
    if (animatedVisibleRef.current) {
      setSidebarOpen(true);
    }
    setImmediateThemeMode(nextMode);
    scheduleAfterImmediateThemePaint(() => {
      if (themeCommitGenerationRef.current === generation) {
        setPreferenceThemeMode(nextMode);
      }
    });
  }, [setPreferenceThemeMode, setSidebarOpen, themeMode]);

  const revealLegacyDrawerImmediately = useCallback(() => {
    if (typeof Keyboard.isVisible !== 'function' || Keyboard.isVisible()) {
      Keyboard.dismiss();
    }
    clearOpenFallbackTimer();
    clearCloseFallbackTimer();
    clearPendingNavSlide();
    const interruptedAfterClose = pendingAfterCloseRef.current;
    pendingAfterCloseRef.current = null;
    if (interruptedAfterClose && hasFastTabVisualAppliers() && fastTabVisualController.getSnapshot().routeName !== null) {
      pendingInterruptedTabCommitRef.current = interruptedAfterClose;
    } else {
      pendingInterruptedTabCommitRef.current = null;
    }
    const animationGeneration = drawerAnimationGenerationRef.current + 1;
    drawerAnimationGenerationRef.current = animationGeneration;
    animatedVisibleRef.current = true;
    isClosingRef.current = false;
    setContainerVisible(true);
    setInteractive(true);
    markAndroidKeyboardGlidePaused(DRAWER_OPEN_ANIMATION_MS + 40);
    try {
      containerRef.current?.setNativeProps({
        pointerEvents: 'auto',
        importantForAccessibility: 'auto',
      });
    } catch {
      // Ignore transient detached Fabric ShadowNode writes.
    }
    translateXAnim.stopAnimation();
    translateXValueRef.current = closedTranslateXRef.current;
    translateXAnim.setValue(closedTranslateXRef.current);
    openFallbackTimerRef.current = setTimeout(() => {
      openFallbackTimerRef.current = null;
      if (drawerAnimationGenerationRef.current === animationGeneration && animatedVisibleRef.current) {
        finalizeDrawerOpen(animationGeneration);
      }
    }, DRAWER_OPEN_ANIMATION_MS + DRAWER_OPEN_COMMIT_FALLBACK_BUFFER_MS);
    RNAnimated.timing(translateXAnim, {
      toValue: 0,
      duration: DRAWER_OPEN_ANIMATION_MS,
      easing: LEGACY_DRAWER_EASING,
      useNativeDriver: true,
    }).start(() => {
      finalizeDrawerOpen(animationGeneration);
    });
    quotesWsService.deferReconnectForInteraction?.(SIDEBAR_RECONNECT_DEFER_MS);
  }, [clearCloseFallbackTimer, clearOpenFallbackTimer, clearPendingNavSlide, finalizeDrawerOpen, translateXAnim]);

  const animateClose = useCallback((durationMs: number, afterClose?: () => void) => {
    invalidateSidebarOpenVisualWork();
    clearOpenFallbackTimer();
    clearCloseFallbackTimer();
    clearPendingNavSlide();
    const animationGeneration = drawerAnimationGenerationRef.current + 1;
    drawerAnimationGenerationRef.current = animationGeneration;
    pendingAfterCloseRef.current = afterClose ?? null;
    pendingInterruptedTabCommitRef.current = null;
    animatedVisibleRef.current = false;
    isClosingRef.current = true;
    markAndroidKeyboardGlidePaused(durationMs + 40);
    quotesWsService.deferReconnectForInteraction?.(SIDEBAR_RECONNECT_DEFER_MS);
    try {
      containerRef.current?.setNativeProps({ pointerEvents: 'none' });
    } catch {
      // Ignore transient detached Fabric ShadowNode writes.
    }
    translateXAnim.stopAnimation();
    closeFallbackTimerRef.current = setTimeout(() => {
      closeFallbackTimerRef.current = null;
      if (drawerAnimationGenerationRef.current === animationGeneration && isClosingRef.current) {
        finalizeDrawerClose(animationGeneration);
      }
    }, durationMs + DRAWER_NAV_CLOSE_FALLBACK_BUFFER_MS);
    RNAnimated.timing(translateXAnim, {
      toValue: closedTranslateXRef.current,
      duration: durationMs,
      easing: LEGACY_DRAWER_EASING,
      useNativeDriver: true,
    }).start(() => {
      finalizeDrawerClose(animationGeneration);
    });
  }, [clearCloseFallbackTimer, clearOpenFallbackTimer, clearPendingNavSlide, finalizeDrawerClose, translateXAnim]);

  const handleClose = useCallback((afterClose?: () => void) => {
    if (isClosingRef.current) return;
    animateClose(DRAWER_CLOSE_ANIMATION_MS, afterClose);
  }, [animateClose]);

  const slideOutForNavigation = useCallback((afterClose?: () => void) => {
    animateClose(IOS_DRAWER_NAV_CLOSE_ANIMATION_MS, afterClose);
  }, [animateClose]);

  useEffect(() => registerSidebarOpenHandler(() => {
    if (!animatedVisibleRef.current) revealLegacyDrawerImmediately();
  }), [revealLegacyDrawerImmediately]);

  const didAutoOpenOnMountRef = useRef(false);
  useEffect(() => {
    if (!autoOpenOnMount || didAutoOpenOnMountRef.current) return;
    didAutoOpenOnMountRef.current = true;
    if (!animatedVisibleRef.current) revealLegacyDrawerImmediately();
  }, [autoOpenOnMount, revealLegacyDrawerImmediately]);

  useEffect(() => {
    const unsubscribe = useUIState.subscribe((state, previousState) => {
      if (state.sidebarOpen === previousState.sidebarOpen) return;
      if (state.sidebarOpen) {
        if (!animatedVisibleRef.current) revealLegacyDrawerImmediately();
        return;
      }
      if (!isClosingRef.current && animatedVisibleRef.current) {
        handleClose();
      }
    });
    return unsubscribe;
  }, [handleClose, revealLegacyDrawerImmediately]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!animatedVisibleRef.current) return false;
      handleClose();
      return true;
    });
    return () => subscription.remove();
  }, [handleClose]);

  const triggerPendingNavSlide = useCallback((expectedGeneration: number, postCommitFrames: number) => {
    const pending = pendingNavSlideRef.current;
    if (!pending || pending.generation !== expectedGeneration || pending.cancelFrame) return;
    if (pending.fallbackTimer !== null) {
      clearTimeout(pending.fallbackTimer);
      pending.fallbackTimer = null;
    }
    pending.cancelFrame = scheduleAfterVisualFrames(() => {
      if (pendingNavSlideRef.current?.generation !== expectedGeneration) return;
      pendingNavSlideRef.current = null;
      if (drawerAnimationGenerationRef.current !== expectedGeneration || !animatedVisibleRef.current) return;
      slideOutForNavigation();
    }, postCommitFrames, 36);
  }, [slideOutForNavigation]);

  const handlePathnameCommitted = useCallback((normalizedPath: string) => {
    const pending = pendingNavSlideRef.current;
    if (!pending || pending.targetPath !== normalizedPath) return;
    triggerPendingNavSlide(pending.generation, pending.postCommitFrames);
  }, [triggerPendingNavSlide]);

  const scheduleSlideOutAfterRoutePaint = useCallback((
    targetPath: string,
    postCommitFrames: number,
    fallbackMs: number,
  ) => {
    clearPendingNavSlide();
    const expectedGeneration = drawerAnimationGenerationRef.current;
    try {
      containerRef.current?.setNativeProps({ pointerEvents: 'none' });
    } catch {
      // Ignore transient detached Fabric ShadowNode writes.
    }
    const entry = {
      targetPath,
      generation: expectedGeneration,
      postCommitFrames,
      fallbackTimer: null as ReturnType<typeof setTimeout> | null,
      cancelFrame: null as (() => void) | null,
    };
    entry.fallbackTimer = setTimeout(() => {
      if (pendingNavSlideRef.current?.generation !== expectedGeneration) return;
      pendingNavSlideRef.current = null;
      if (drawerAnimationGenerationRef.current !== expectedGeneration || !animatedVisibleRef.current) return;
      slideOutForNavigation();
    }, fallbackMs);
    pendingNavSlideRef.current = entry;
    if (normalizeSidebarPath(pathnameRef.current) === targetPath) {
      triggerPendingNavSlide(expectedGeneration, postCommitFrames);
    }
  }, [clearPendingNavSlide, slideOutForNavigation, triggerPendingNavSlide]);

  const animateCloseRef = useRef(animateClose);
  animateCloseRef.current = animateClose;

  const drawerSwipePanResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_evt, gestureState) => {
          if (!animatedVisibleRef.current || isClosingRef.current) return false;
          return gestureState.dx <= -16 && Math.abs(gestureState.dx) > Math.abs(gestureState.dy);
        },
        onPanResponderGrant: () => {
          markAndroidKeyboardGlidePaused(1200);
          translateXAnim.stopAnimation();
        },
        onPanResponderMove: (_evt, gestureState) => {
          if (!animatedVisibleRef.current) return;
          const closedX = closedTranslateXRef.current;
          const clampedX = Math.max(closedX, Math.min(0, gestureState.dx));
          translateXValueRef.current = clampedX;
          translateXAnim.setValue(clampedX);
        },
        onPanResponderRelease: (_evt, gestureState) => {
          if (!animatedVisibleRef.current) return;
          const panelWidth = Math.max(200, drawerWidthRef.current);
          const velocityPxPerSec = gestureState.vx * 1000;
          if (gestureState.dx <= -panelWidth * 0.25 || velocityPxPerSec <= -350) {
            const closedX = closedTranslateXRef.current;
            const remaining = Math.max(0, translateXValueRef.current - closedX);
            const ratio = Math.min(1, remaining / panelWidth);
            const velocityFactor = velocityPxPerSec < -900 ? 0.65 : 1;
            const flingDuration = Math.max(
              110,
              Math.min(DRAWER_CLOSE_ANIMATION_MS, Math.round(DRAWER_CLOSE_ANIMATION_MS * ratio * velocityFactor)),
            );
            animateCloseRef.current(flingDuration);
            return;
          }
          RNAnimated.timing(translateXAnim, {
            toValue: 0,
            duration: 180,
            easing: LEGACY_DRAWER_EASING,
            useNativeDriver: true,
          }).start(() => {
            translateXValueRef.current = 0;
            clearAndroidKeyboardGlidePaused();
          });
        },
        onPanResponderTerminate: () => {
          if (!animatedVisibleRef.current) return;
          RNAnimated.timing(translateXAnim, {
            toValue: 0,
            duration: 180,
            easing: LEGACY_DRAWER_EASING,
            useNativeDriver: true,
          }).start(() => {
            translateXValueRef.current = 0;
            clearAndroidKeyboardGlidePaused();
          });
        },
      }),
    [translateXAnim],
  );

  const unlockSidebarNavigation = useCallback(() => {
    if (navigationUnlockTimerRef.current) clearTimeout(navigationUnlockTimerRef.current);
    navigationUnlockTimerRef.current = setTimeout(() => {
      navigationLockedRef.current = false;
      navigationUnlockTimerRef.current = null;
    }, SIDEBAR_NAVIGATION_LOCK_MS);
  }, []);

  const snapClosedForNavigation = useCallback(() => {
    animatedVisibleRef.current = false;
    invalidateSidebarOpenVisualWork();
    clearOpenFallbackTimer();
    clearCloseFallbackTimer();
    clearPendingNavSlide();
    clearAndroidKeyboardGlidePaused();
    isClosingRef.current = false;
    drawerAnimationGenerationRef.current += 1;
    pendingAfterCloseRef.current = null;
    pendingInterruptedTabCommitRef.current = null;
    translateXAnim.stopAnimation();
    translateXValueRef.current = closedTranslateXRef.current;
    translateXAnim.setValue(closedTranslateXRef.current);
  }, [clearCloseFallbackTimer, clearOpenFallbackTimer, clearPendingNavSlide, translateXAnim]);

  const closeForNavigation = useCallback(() => {
    snapClosedForNavigation();
    hideInteractiveNow();
    onClose();
  }, [hideInteractiveNow, onClose, snapClosedForNavigation]);

  const resetDrawerForLifecycle = useCallback((phase: 'suspend' | 'resume') => {
    if (phase !== 'suspend') return;
    invalidatePendingSidebarTabNavigation();
    pendingActiveRoutePathRef.current = null;
    if (animatedVisibleRef.current || isClosingRef.current || translateXValueRef.current !== closedTranslateXRef.current) {
      snapClosedForNavigation();
      hideInteractiveNow();
      onClose();
    }
    navigationLockedRef.current = false;
    if (navigationUnlockTimerRef.current !== null) clearTimeout(navigationUnlockTimerRef.current);
    navigationUnlockTimerRef.current = null;
  }, [hideInteractiveNow, onClose, snapClosedForNavigation]);

  useEffect(() => registerInteractionLifecycleHandler(resetDrawerForLifecycle), [resetDrawerForLifecycle]);

  const runSidebarNavigation = useCallback((route: string) => {
    const currentPath = normalizeSidebarPath(pathnameRef.current);
    if (SIDEBAR_MOUNTED_TAB_ROUTES.has(route) && shouldPushSidebarRoute(currentPath)) {
      safeRouterDismissTo(router, route as any);
      return;
    }
    if (SIDEBAR_MOUNTED_TAB_ROUTES.has(route) && navigateMountedSidebarTab(route)) {
      return;
    }
    if (SIDEBAR_STACK_ROUTES.has(route) || shouldPushSidebarRoute(route)) {
      if (shouldPushSidebarRoute(currentPath)) {
        safeRouterReplace(router, route as any);
        return;
      }
      safeRouterPush(router, route as any);
      return;
    }
    safeRouterNavigate(router, route as any);
  }, [router]);

  const navigateSidebarRoute = useCallback((route: string) => {
    if (navigationLockedRef.current) return;
    if (route === '/login') {
      navigationLockedRef.current = true;
      clearFastTabVisual();
      hideSidebarDestination();
      closeForNavigation();
      unlockSidebarNavigation();
      requestAccountEntry('login');
      return;
    }
    navigationLockedRef.current = true;
    invalidatePendingSidebarTabNavigation();
    const currentPath = normalizeSidebarPath(pathnameRef.current);
    const hostedPath = sidebarDestinationController.getSnapshot().activePath;
    const targetPath = normalizeSidebarPath(route);
    pendingActiveRoutePathRef.current = targetPath;
    const destination = resolveSidebarHostDestination(route);

    if (destination) {
      const nativeStackRoute = SIDEBAR_NATIVE_STACK_ROUTES[destination];
      const pushTarget = { pathname: nativeStackRoute, params: { source: 'sidebar' } } as const;
      pendingActiveRoutePathRef.current = nativeStackRoute;
      hideSidebarDestination();
      if (currentPath === nativeStackRoute) {
        slideOutForNavigation();
        unlockSidebarNavigation();
        return;
      }
      markAndroidKeyboardGlidePaused(IOS_DRAWER_NAV_CLOSE_ANIMATION_MS + 180);
      if (isIosPushedStackPath(currentPath)) {
        safeRouterReplace(router, pushTarget as any);
      } else {
        safeRouterPush(router, pushTarget as any);
      }
      scheduleSlideOutAfterRoutePaint(nativeStackRoute, 1, 110);
      unlockSidebarNavigation();
      return;
    }

    if (SIDEBAR_PRIMARY_TAB_ROUTES.has(route)) {
      if (!hostedPath && currentPath === targetPath && !isIosPushedStackPath(currentPath)) {
        slideOutForNavigation();
        unlockSidebarNavigation();
        return;
      }
      if (isIosPushedStackPath(currentPath)) {
        hideSidebarDestination();
        markAndroidKeyboardGlidePaused(IOS_DRAWER_NAV_CLOSE_ANIMATION_MS + 140);
        if (hasFastTabVisualAppliers()) {
          showFastTabVisualForSidebar(route);
        }
        safeRouterDismissTo(router, route as any);
        scheduleSlideOutAfterRoutePaint(targetPath, 1, 90);
        unlockSidebarNavigation();
        return;
      }
      const revision = showFastTabVisualForSidebar(route);
      const navEpoch = getSidebarTabNavigationEpoch();
      hideSidebarDestination();
      slideOutForNavigation(() => {
        if (getSidebarTabNavigationEpoch() !== navEpoch) return;
        if (revision !== null && fastTabVisualController.getSnapshot().revision !== revision) return;
        runSidebarNavigation(route);
      });
      unlockSidebarNavigation();
      return;
    }

    hideSidebarDestination();
    slideOutForNavigation();
    unlockSidebarNavigation();
    runSidebarNavigation(route);
  }, [closeForNavigation, router, runSidebarNavigation, scheduleSlideOutAfterRoutePaint, slideOutForNavigation, unlockSidebarNavigation]);

  const handleMenuItemPress = useCallback((item: MenuItem) => {
    if (item.action === 'support-email') {
      if (navigationLockedRef.current) return;
      navigationLockedRef.current = true;
      slideOutForNavigation();
      const mailtoUrl = buildHelpMailto({
        appName,
        appVersion,
        platform: Platform.OS,
        supportEmail,
      });
      void Linking.openURL(mailtoUrl)
        .catch(() => Alert.alert('Email support', `Please email ${supportEmail} from your mail app.`))
        .finally(() => unlockSidebarNavigation());
      return;
    }
    if (item.action === 'company-website') {
      if (navigationLockedRef.current) return;
      navigationLockedRef.current = true;
      slideOutForNavigation();
      void openCompanyInBrowser({
        brokerConfig: brokerConfigRef.current,
        openUrl: (targetUrl) => Linking.openURL(targetUrl),
      })
        .then((result) => {
          if (!result.ok) Alert.alert('Company', result.message);
        })
        .finally(() => unlockSidebarNavigation());
      return;
    }
    if (item.route) {
      navigateSidebarRoute(item.route);
    }
  }, [appName, appVersion, navigateSidebarRoute, slideOutForNavigation, supportEmail, unlockSidebarNavigation]);

  const ds = SIDEBAR_STYLES_BY_MODE[themeMode];
  const overlayOpacity = useMemo(
    () =>
      translateXAnim.interpolate({
        inputRange: [closedTranslateX, 0],
        outputRange: [0, 1],
        extrapolate: 'clamp',
      }),
    [closedTranslateX, translateXAnim],
  );

  return (
    <View
      ref={containerRef}
      collapsable={false}
      pointerEvents={interactive ? 'auto' : 'none'}
      importantForAccessibility={interactive ? 'auto' : 'no-hide-descendants'}
      style={[ds.container, { opacity: containerVisible ? 1 : 0 }]}
    >
      <SidebarPathnameSync
        pathnameRef={pathnameRef}
        animatedVisibleRef={animatedVisibleRef}
        isClosingRef={isClosingRef}
        pendingActiveRoutePathRef={pendingActiveRoutePathRef}
        onPathnameCommitted={handlePathnameCommitted}
        onClosedPathnameSettled={handleClosedPathnameSettled}
      />
      <RNAnimated.View
        pointerEvents="box-none"
        needsOffscreenAlphaCompositing={false}
        style={[ds.overlay, { opacity: overlayOpacity }]}
      >
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={() => handleClose()}
          activateOnTouchStart
          latencyLabel="sidebar.closeOverlay"
          unstable_pressDelay={0}
        />
      </RNAnimated.View>
      <View pointerEvents="box-none" style={[StyleSheet.absoluteFillObject, { zIndex: 1, elevation: 1 }]}>
        <RNAnimated.View
          {...drawerSwipePanResponder.panHandlers}
          style={[
            ds.drawer,
            {
              width: drawerWidth,
              paddingTop: insets.top + 12,
              paddingLeft: insets.left,
              transform: [{ translateX: translateXAnim }],
            },
          ]}
        >
          <RNAnimated.View pointerEvents="none" style={[ds.drawerEdgeShadow, { opacity: overlayOpacity }]}>
            <View style={ds.drawerEdgeShadowInner} />
            <View style={ds.drawerEdgeShadowMid} />
            <View style={ds.drawerEdgeShadowOuter} />
          </RNAnimated.View>
          {interactive || containerVisible ? (
            <>
              <ScrollView
                style={ds.menuScroll}
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="always"
                canCancelContentTouches={false}
                removeClippedSubviews={false}
                contentInsetAdjustmentBehavior="never"
                automaticallyAdjustContentInsets={false}
                contentContainerStyle={{ paddingBottom: Math.max(16, insets.bottom) }}
              >
                <SidebarProfileHeader
                  interactive={interactive}
                  themeMode={themeMode}
                  ds={ds}
                  navigateSidebarRoute={navigateSidebarRoute}
                  brokerConfigRef={brokerConfigRef}
                />
                <SidebarThemeSelector
                  appliedThemeMode={themeMode}
                  onSelectThemeMode={handleThemeModePress}
                />
                <View style={ds.divider} />
                <View style={ds.menuContent}>
                  {MENU_ITEMS.map((item) => (
                    <Fragment key={item.label}>
                      {item.label === 'Company' ? <View style={ds.menuGroupDivider} /> : null}
                      <SidebarMenuRow
                        item={item}
                        displayLabel={t(item.label)}
                        onPressItem={handleMenuItemPress}
                        ds={ds}
                        iconColor={T.textSub}
                        isActive={isSidebarMenuItemActive(item, activeRoutePath)}
                        activeIconColor={T.accent}
                        androidRipple={ANDROID_SIDEBAR_ROW_RIPPLE_BY_MODE[themeMode]}
                      />
                    </Fragment>
                  ))}
                </View>
              </ScrollView>
              <View style={[ds.drawerFooter, { paddingBottom: Math.max(12, insets.bottom) }]}>
                <Text style={ds.drawerFooterText} numberOfLines={1}>{appName} · v{appVersion}</Text>
              </View>
            </>
          ) : null}
        </RNAnimated.View>
      </View>
    </View>
  );
});

// Build the complete `StyleSheet` for `SidebarDrawer` for a given theme palette (`GLight` or `GDark`).
function makeStyles(T: ThemeColors, isDark: boolean) {
  return StyleSheet.create({
    // Root full-screen overlay container sitting above tabs and hosted destinations (`zIndex: 9999`).
    container: {
      ...StyleSheet.absoluteFillObject,
      zIndex: 9999,
      elevation: 9999,
    },

    // Semi-transparent Material backdrop scrim (`rgba(0,0,0,0.45)`) dimming the screen smoothly behind the drawer.
    overlay: {
      position: 'absolute',
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
      backgroundColor: 'rgba(0,0,0,0.45)',
      zIndex: 0,
      elevation: 0,
    },

    // Left-anchored elevated sliding drawer panel (`width: 310px` max).
    // Avoid both Android 3D Skia ShadowTessellator cost (`elevation: 1`) and iOS CoreAnimation
    // offscreen alpha-channel shadow rasterization (`shadowRadius` without a `shadowPath` over
    // a moving ScrollView) by pairing the panel with the lightweight 2D `drawerEdgeShadow` strip
    // on both iOS and Android (matching AndroidX `DrawerLayout.mShadowLeft`).
    drawer: {
      position: 'absolute',
      top: 0,
      left: 0,
      bottom: 0,
      zIndex: 1,
      elevation: 1,
      width: DRAWER_WIDTH,
      backgroundColor: isDark ? T.bg : T.glass1,
      borderRightWidth: StyleSheet.hairlineWidth,
      borderRightColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.08)',
    },

    // Lightweight 2D right-edge feathered drop shadow on both iOS and Android.
    drawerEdgeShadow: {
      position: 'absolute',
      top: 0,
      bottom: 0,
      right: -12,
      width: 12,
      flexDirection: 'row',
    },

    drawerEdgeShadowInner: {
      width: 2,
      backgroundColor: isDark ? 'rgba(0,0,0,0.28)' : 'rgba(15,23,42,0.12)',
    },

    drawerEdgeShadowMid: {
      width: 4,
      backgroundColor: isDark ? 'rgba(0,0,0,0.14)' : 'rgba(15,23,42,0.055)',
    },

    drawerEdgeShadowOuter: {
      width: 6,
      backgroundColor: isDark ? 'rgba(0,0,0,0.05)' : 'rgba(15,23,42,0.02)',
    },

    /* Profile */
    profileHeader: {
      paddingHorizontal: 18,

      // Keep the account block compact so the first menu rows sit higher on phone screens.
      paddingBottom: 8,
    },

    // Horizontal flex row pairing the circular avatar with the account details / guest CTA column.
    profileRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
    },

    // 48x48 circular theme-matched emblem housing either the active broker logo or the RTX5 `AppLogo`.
    avatarWrap: {
      width: 48,
      height: 48,
      borderRadius: 24,
      overflow: 'hidden',
      backgroundColor: isDark ? '#161B26' : '#F1F5F9',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255,255,255,0.16)' : '#E2E8F0',
      alignItems: 'center',
      justifyContent: 'center',
    },

    // 34x34 dimensions for the default RTX5 `AppLogo` inside `avatarWrap`.
    avatarImage: {
      width: 34,
      height: 34,
    },

    // 34x34 dimensions for a remote broker logo inside `avatarWrap`.
    brokerAvatarImage: {
      width: 34,
      height: 34,
    },

    // Right-hand text column beside the 48px avatar.
    profileText: {
      flex: 1,
      minWidth: 0,
      marginLeft: 12,
    },

    // Account holder name.
    userName: {
      color: T.text,
      fontSize: FONT_SIZE.title,
      lineHeight: LINE_HEIGHT.title,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: LETTER_SPACING.title,
      ...TEXT_METRICS,
      marginBottom: 3,
    },

    // Secondary account login ID and server/broker name line.
    accountDetails: {
      color: T.textSub,
      ...TYPE.bodyCompact,
      marginBottom: 4,
    },

    // Touch wrapper for the "Manage accounts" link.
    manageBtn: {
      alignSelf: 'flex-start',
      paddingVertical: 2,
    },

    // Blue action link text for "Manage accounts".
    manageText: {
      color: '#2563EB',
      fontSize: FONT_SIZE.base,
      lineHeight: LINE_HEIGHT.base,
      fontWeight: FONT_WEIGHT.uiSemibold,
      ...TEXT_METRICS,
    },

    // Guest-mode prompt text ("Login to an existing account").
    loginText: {
      color: T.text,
      ...TYPE.bodyMedium,
    },

    // Guest-mode pill CTA button ("Get started").
    getStartedBtn: {
      backgroundColor: T.accent,
      paddingHorizontal: 16,
      minHeight: 44,
      borderRadius: 22,
      alignSelf: 'flex-start',
      marginTop: 8,
      alignItems: 'center',
      justifyContent: 'center',
    },

    // White text inside the "Get started" pill button.
    getStartedText: {
      color: '#ffffff',
      ...TYPE.buttonXs,
      fontWeight: FONT_WEIGHT.semibold,
    },

    /* Theme */
    // Container for the "Theme" label and Light/Dark segmented pill.
    themeSection: {
      paddingHorizontal: 18,
      paddingBottom: 14,
    },

    // Small muted section caption ("Theme").
    themeLabel: {
      color: T.textMuted,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      marginBottom: 6,
      letterSpacing: LETTER_SPACING.caps,
      ...TEXT_METRICS,
    },

    // Outer rounded pill track housing the Light and Dark segment buttons.
    themePill: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      backgroundColor: T.glass2,
      borderRadius: 20,
      padding: 3,
      alignSelf: 'flex-start',
      borderWidth: 1,
      borderColor: T.border,
    },

    // Unselected theme segment button style.
    themeOptInactive: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 18,
      gap: 5,
    },

    // Unselected theme segment label style.
    themeOptTextInactive: {
      color: T.textMuted,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.medium,
      ...TEXT_METRICS,
    },

    // Selected theme segment button style (elevated `T.glass3` pill background).
    themeOptActive: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 18,
      backgroundColor: T.glass3,
      gap: 5,
    },

    // Selected theme segment label style.
    themeOptTextActive: {
      color: T.text,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.uiSemibold,
      ...TEXT_METRICS,
    },

    /* Divider */
    // 1px horizontal divider separating the profile/theme header from the navigation menu list.
    divider: {
      height: 1,
      backgroundColor: T.border,
      marginHorizontal: 18,
    },

    /* Menu */
    // Flex-1 vertical scroll area inside the drawer panel.
    menuScroll: {
      flex: 1,
    },

    // Vertical padding around the list of 8 `SidebarMenuRow` items.
    menuContent: {
      paddingVertical: 8,
    },

    // Touch row layout for each sidebar menu item (48px minimum height, icon + label).
    menuItem: {
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: 48,
      paddingVertical: 12,
      paddingHorizontal: 18,
      borderRadius: 10,
      marginHorizontal: 6,
    },

    menuItemPressed: {
      backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.05)',
    },

    menuItemActive: {
      backgroundColor: isDark ? 'rgba(52,125,255,0.14)' : 'rgba(37,99,235,0.10)',
    },

    // Fixed 28px horizontal slot for the row's left Ionicons glyph so all labels align vertically.
    menuIcon: {
      width: 28,
    },

    // Menu row title text.
    menuText: {
      flex: 1,
      minWidth: 0,
      color: T.text,
      ...TYPE.bodyMedium,
    },

    menuTextActive: {
      color: isDark ? '#FFFFFF' : T.accent,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },

    // Subtle trailing indicator for external browser redirect rows (e.g., Company).
    externalLinkIcon: {
      marginLeft: 8,
      opacity: 0.72,
    },

    menuGroupDivider: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: T.border,
      marginHorizontal: 18,
      marginVertical: 6,
    },

    drawerFooter: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: T.border,
      paddingHorizontal: 18,
      paddingTop: 10,
    },

    drawerFooterText: {
      color: T.textMuted,
      fontSize: FONT_SIZE.xs,
      lineHeight: LINE_HEIGHT.xs,
      fontWeight: FONT_WEIGHT.medium,
      ...TEXT_METRICS,
    },

  });
}

// Pre-compile both Light and Dark sidebar stylesheets once at module load time so theme switches never allocate new StyleSheets.
const SIDEBAR_STYLES_BY_MODE: Record<ThemeMode, ReturnType<typeof makeStyles>> = {
  light: makeStyles(GLight, false),
  dark: makeStyles(GDark, true),
};
